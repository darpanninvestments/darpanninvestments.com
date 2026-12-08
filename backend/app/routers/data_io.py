"""Import Master & Export Management."""
import csv
import io
import logging
import re
import time
import uuid
from datetime import datetime, timedelta
from urllib.parse import urlencode

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook, load_workbook
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..config import settings
from ..crud import LIST_HANDLERS, build_list_query, paginate
from ..db import M, SessionLocal, get_db, to_dict, utcnow
from ..security import Ctx, require, resolve_company_id
from ..services import storage
from ..services.core import (
    audit,
    find_duplicates,
    get_setting,
    muted_notifications,
    name_map,
    notify,
    set_setting,
    status_scope,
)
from .leads import (
    create_lead_record,
    enrich_followups,
    enrich_leads,
    fu_query,
    lead_query,
)

router = APIRouter(tags=["data"])
log = logging.getLogger("crm.imports")

EXTRA = "_extra"  # any number of columns may map here; stored in leads.custom_fields under the column header
LEAD_FIELDS = {
    "name": "Name", "mobile": "Mobile", "alt_mobile": "Alternate Mobile", "email": "Email", "city": "City",
    "state": "State", "country": "Country", "preferred_location": "Preferred Location", "property_type": "Property Type",
    "budget_min": "Budget Min", "budget_max": "Budget Max", "purpose": "Purpose", "requirement": "Requirement",
    "priority": "Priority", "source": "Source (name)", "project": "Project (name)", "status": "Status (name)",
    "sub_status": "Sub-status (name)", "assigned_to": "Assigned To (email or name)", "sub_source": "Sub-source",
    "campaign": "Campaign", "ad_set": "Ad Set", "ad_name": "Ad", "notes": "Notes", "external_id": "External ID",
    "created_at": "Lead Date", "next_followup_at": "Next Follow-up Date",
    EXTRA: "➕ Extra detail (save on lead as-is)",
}
PROPERTY_FIELDS = {
    "project": "Project (name)", "code": "Property ID", "unit_no": "Unit No", "property_type": "Type", "size": "Size",
    "size_unit": "Size Unit", "facing": "Facing", "floor": "Floor", "bedrooms": "Bedrooms", "bathrooms": "Bathrooms",
    "base_price": "Base Price", "offer_price": "Offer Price", "availability": "Availability",
    "description": "Description",
}
MODULE_FIELDS = {"leads": LEAD_FIELDS, "properties": PROPERTY_FIELDS}
IMPORT_PREFIX = "_imports/"


def _read_table(raw: bytes, name: str) -> tuple[list[str], list[list]]:
    if name.lower().endswith((".xlsx", ".xlsm")):
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        rows = [list(r) for r in wb.active.iter_rows(values_only=True)]
    else:
        text = raw.decode("utf-8-sig", errors="replace")
        rows = list(csv.reader(io.StringIO(text)))
    rows = [r for r in rows if any(c not in (None, "") for c in r)]
    if not rows:
        raise HTTPException(422, "The file is empty")
    headers = [str(h or f"Column {i + 1}").strip() for i, h in enumerate(rows[0])]
    return headers, [[("" if c is None else c) for c in r] + [""] * (len(headers) - len(r)) for r in rows[1:]]


ALIASES = {"phone": "mobile", "phonenumber": "mobile", "mobileno": "mobile", "contact": "mobile",
           "contactnumber": "mobile", "fullname": "name", "customername": "name", "leadname": "name",
           "emailid": "email", "emailaddress": "email", "budget": "budget_max", "location": "preferred_location",
           "propertylocation": "preferred_location", "leadsource": "source", "assignedto": "assigned_to",
           "owner": "assigned_to", "agent": "assigned_to", "remarks": "notes", "remark": "notes", "comments": "notes",
           "adset": "ad_set", "adname": "ad_name", "leadid": "external_id", "date": "created_at",
           "createdtime": "created_at", "propertyid": "code", "unit": "unit_no", "alternatenumber": "alt_mobile",
           "alternatemobile": "alt_mobile", "altmobile": "alt_mobile", "disposition": "status", "leadstatus": "status",
           "subdisposition": "sub_status", "substatus": "sub_status", "category": "priority",
           "enquirytype": "purpose", "followup": "next_followup_at", "nextfollowup": "next_followup_at",
           "followupdate": "next_followup_at"}


def _guess_one(header: str, fields: dict) -> tuple[str | None, int]:
    h = re.sub(r"[^a-z]", "", header.lower())
    if h in ALIASES and ALIASES[h] in fields:
        return ALIASES[h], 2
    for k, label in fields.items():
        if k != EXTRA and h in (re.sub(r"[^a-z]", "", k), re.sub(r"[^a-z]", "", label.lower())):
            return k, 1
    return None, 0


def _suggest(headers: list[str], fields: dict) -> dict:
    """One column per CRM field (strongest match wins, e.g. "Disposition" beats a call-log "Status");
    every other column is kept as an extra detail on the lead, so nothing in the file is lost."""
    guesses = {h: _guess_one(h, fields) for h in headers}
    best: dict[str, str] = {}
    for h, (f, score) in guesses.items():
        if f and (f not in best or score > guesses[best[f]][1]):
            best[f] = h
    winners = {h: f for f, h in best.items()}
    fallback = EXTRA if EXTRA in fields else None
    return {h: winners.get(h, fallback) for h in headers}


@router.get("/api/imports/fields")
def import_fields(module: str = "leads", db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports"))):
    templates = get_setting(db, ctx.company_id, "import_templates", []) or []
    return {"fields": MODULE_FIELDS.get(module, LEAD_FIELDS), "templates": [t for t in templates if t.get("module", "leads") == module]}


@router.post("/api/imports/preview")
async def preview(file: UploadFile = File(...), module: str = "leads", ctx: Ctx = Depends(require("imports", "import"))):
    ext = (file.filename or "").lower().rsplit(".", 1)[-1]
    if ext not in ("csv", "xlsx", "xlsm"):
        raise HTTPException(422, "Upload a .csv or .xlsx file")
    data = await file.read()
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(413, f"File exceeds {settings.max_upload_bytes // (1024 * 1024)} MB")
    headers, rows = _read_table(data, file.filename or f"file.{ext}")
    # kept in storage between the preview and run steps (may be different serverless instances)
    token = storage.save_bytes(f"{IMPORT_PREFIX}{uuid.uuid4().hex}.{ext}", data)
    fields = MODULE_FIELDS.get(module, LEAD_FIELDS)
    return {"token": token, "file_name": file.filename, "headers": headers, "total_rows": len(rows),
            "sample": [[str(c) for c in r] for r in rows[:10]],
            "suggested_mapping": _suggest(headers, fields)}


@router.post("/api/imports/templates")
def save_template(data: dict = Body(...), db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports", "import"))):
    templates = get_setting(db, ctx.company_id, "import_templates", []) or []
    templates = [t for t in templates if t.get("name") != data["name"]]
    templates.append({"name": data["name"], "module": data.get("module", "leads"), "mapping": data["mapping"]})
    set_setting(db, ctx.company_id, "import_templates", templates)
    db.commit()
    return {"ok": True}


def _num(v):
    if v in (None, ""):
        return None
    s = str(v).lower().replace(",", "").replace("₹", "").strip()
    mult = 1
    for suf, m in (("cr", 1e7), ("crore", 1e7), ("lac", 1e5), ("lakh", 1e5), ("l", 1e5), ("k", 1e3)):
        if s.endswith(suf):
            s, mult = s[: -len(suf)].strip(), m
            break
    try:
        return float(s) * mult
    except ValueError:
        return None


def _plain(v) -> str:
    """Readable text for values kept as extra details (Excel numbers/dates included)."""
    if isinstance(v, datetime):
        return v.strftime("%d-%m-%Y %H:%M") if (v.hour or v.minute) else v.strftime("%d-%m-%Y")
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()[:1000]


def _date(v):
    if isinstance(v, datetime):
        return v
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M",
                "%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y", "%d-%m-%Y", "%m/%d/%Y"):
        try:
            return datetime.strptime(str(v).strip()[:19], fmt)
        except ValueError:
            continue
    return None


# ── Import engine ──────────────────────────────────────────────────────────────
# Imports run in short, resumable chunks so they survive serverless time limits: the job row keeps the
# uploaded file path and a row cursor in `defaults` (keys starting with "_"), and every BATCH_ROWS rows are
# committed together with the progress. Whoever calls process_chunk() (the request that started the import,
# the Import page while it is open, or the cron endpoint) takes a short lease first, so two workers never
# import the same rows. A worker that loses its lease, or whose job was paused/stopped/deleted, discards its
# uncommitted batch and stops.
ACTIVE = "Processing"
CHUNK_SECONDS = 20      # work per call – well inside the function time limit
BATCH_ROWS = 25         # rows per commit: progress checkpoint and the pause/stop reaction time
LEASE_SECONDS = 90      # a worker that died mid-chunk is taken over after this
STALE_LEGACY_MINUTES = 10


def _ms(dt: datetime) -> datetime:
    """updated_at is DATETIME(3); store exactly what we compare against later."""
    return dt.replace(microsecond=dt.microsecond // 1000 * 1000)


class _Lost(Exception):
    """The lease was lost or the job is no longer active."""


class _Worker:
    def __init__(self, db: Session, jid: int):
        self.db, self.jid, self.stamp = db, jid, None

    def _next_stamp(self) -> datetime:
        now = _ms(utcnow())
        if self.stamp and now <= self.stamp:
            now = self.stamp + timedelta(milliseconds=1)
        return now

    def claim(self):
        db = self.db
        job = db.get(M.ImportJob, self.jid)
        if not job or job.status != ACTIVE:
            db.rollback()
            return None
        d = dict(job.defaults or {})
        if float(d.get("_busy_until") or 0) > time.time():
            db.rollback()
            return None
        d["_busy_until"] = time.time() + LEASE_SECONDS
        seen, stamp = job.updated_at, self._next_stamp()
        try:
            n = db.execute(update(M.ImportJob).where(
                M.ImportJob.id == self.jid, M.ImportJob.status == ACTIVE, M.ImportJob.updated_at == seen)
                .values(defaults=d, updated_at=stamp).execution_options(synchronize_session=False)).rowcount
            db.commit()
        except Exception:
            db.rollback()
            return None
        if n != 1:
            return None
        self.stamp = stamp
        db.expire_all()
        return db.get(M.ImportJob, self.jid)

    def save(self, **values) -> None:
        """Commits the pending rows together with the job update – only while we still own the job."""
        stamp = self._next_stamp()
        n = self.db.execute(update(M.ImportJob).where(
            M.ImportJob.id == self.jid, M.ImportJob.status == ACTIVE, M.ImportJob.updated_at == self.stamp)
            .values(updated_at=stamp, **values).execution_options(synchronize_session=False)).rowcount
        if n != 1:
            self.db.rollback()
            raise _Lost()
        self.db.commit()
        self.stamp = stamp


def _lookups(db: Session, cid: int, user_id: int) -> dict:
    lookup = lambda model, extra=None: {str(n).strip().lower(): i for i, n in db.execute(
        select(model.id, model.name).where(*(extra or [])))}
    users_by = {}
    for u in db.scalars(select(M.User).where(M.User.company_id == cid)):
        users_by[u.email.lower()] = u.id
        users_by[u.name.lower()] = u.id

    class _Ctx:  # minimal actor for timeline/audit
        id = user_id
        company_id = cid

    return {"sources": lookup(M.LeadSource), "projects": lookup(M.Project, [M.Project.company_id == cid]),
            "statuses": lookup(M.LeadStatus, [status_scope(db, cid)]),
            "subs": {(s.status_id, s.name.lower()): s.id for s in db.scalars(select(M.LeadSubStatus))},
            "users": users_by, "actor": _Ctx()}


def _import_row(db: Session, job: dict, lk: dict, headers: list, row: list, idx: int, st: dict) -> None:
    mapping, defaults, cid, uid = job["mapping"], job["defaults"], job["company_id"], job["uploaded_by"]
    rec, extra = {}, {}
    header_of = {f: h for h, f in mapping.items() if f and f != EXTRA}
    for h, val in zip(headers, row):
        f = mapping.get(h)
        if val in (None, "") or (isinstance(val, str) and not val.strip()):
            continue
        if f == EXTRA:
            extra[h] = _plain(val)
        elif f:
            rec[f] = val

    def keep(field: str, raw) -> None:  # value that matched nothing in the CRM: keep the text, don't lose it
        extra[header_of.get(field, field)] = _plain(raw)

    def look(field: str, table: dict, key=None):
        raw = rec.pop(field)
        hit = table.get(key if key is not None else str(raw).strip().lower())
        if hit is None:
            keep(field, raw)
        return hit
    try:
        with db.begin_nested():
            if job["module"] == "properties":
                proj = lk["projects"].get(str(rec.pop("project", "") or defaults.get("project", "")).lower()) \
                    or defaults.get("project_id")
                if not proj:
                    raise ValueError("Project not found")
                for k in ("size", "base_price", "offer_price"):
                    if k in rec:
                        rec[k] = _num(rec[k])
                for k in ("bedrooms", "bathrooms"):
                    if k in rec:
                        rec[k] = int(_num(rec[k]) or 0)
                rec = {k: (str(v) if isinstance(v, (int, float)) and k in ("code", "unit_no", "floor") else v)
                       for k, v in rec.items()}
                existing = db.scalar(select(M.Property).where(M.Property.project_id == proj,
                                                              M.Property.code == str(rec.get("code")))) if rec.get("code") else None
                if existing:
                    for k, v in rec.items():
                        setattr(existing, k, v)
                else:
                    n = db.scalar(select(func.count()).select_from(M.Property).where(M.Property.project_id == proj)) or 0
                    rec.setdefault("code", f"P{proj}-{n + 1:03d}")
                    db.add(M.Property(company_id=cid, project_id=proj, created_by=uid, **rec))
                db.flush()
                st["ok"] += 1
                return
            # leads
            rec["mobile"] = re.sub(r"[^\d+]", "", str(rec.get("mobile", "")).split(".")[0])
            if not rec.get("name") or not rec.get("mobile"):
                raise ValueError("Name and mobile are required")
            if "source" in rec:
                rec["source_id"] = look("source", lk["sources"])
            if "project" in rec:
                rec["project_id"] = look("project", lk["projects"])
            if "status" in rec:
                rec["status_id"] = look("status", lk["statuses"])
            if "sub_status" in rec:
                rec["sub_status_id"] = look("sub_status", lk["subs"],
                                            (rec.get("status_id"), str(rec["sub_status"]).strip().lower()))
            if "assigned_to" in rec:
                rec["assigned_to_id"] = look("assigned_to", lk["users"])
            if "priority" in rec:
                p = str(rec["priority"]).strip().capitalize()
                if p in ("Hot", "Warm", "Cold"):
                    rec["priority"] = p
                else:
                    keep("priority", rec.pop("priority"))
            if "alt_mobile" in rec:
                rec["alt_mobile"] = re.sub(r"[^\d+]", "", str(rec["alt_mobile"]).split(".")[0])[:32] or None
            for k in ("budget_min", "budget_max"):
                if k in rec:
                    raw, rec[k] = rec[k], _num(rec[k])
                    if rec[k] is None:
                        keep(k, raw)
            if "created_at" in rec:
                raw, rec["created_at"] = rec["created_at"], _date(rec["created_at"])
                if rec["created_at"] is None:
                    keep("created_at", raw)
            if "next_followup_at" in rec:  # only upcoming follow-ups become tasks; old dates are kept as text
                raw = rec.pop("next_followup_at")
                due = _date(raw)
                if due and due > utcnow():
                    rec["next_followup_at"] = due
                else:
                    keep("next_followup_at", raw)
            if extra:
                rec["custom_fields"] = extra
            for k, v in defaults.items():
                if not k.startswith("_") and k != "skip_duplicates" and v not in (None, "") and not rec.get(k):
                    rec[k] = v
            rec = {k: (str(v) if isinstance(v, float) and k not in ("budget_min", "budget_max") else v)
                   for k, v in rec.items()}
            rec["import_job_id"] = job["id"]
            if job["mode"] == "update" and job["match_key"] in ("mobile", "email", "external_id"):
                key_val = rec.get(job["match_key"])
                existing = None
                if job["match_key"] == "mobile":
                    found = find_duplicates(db, cid, key_val, None, limit=1)
                    existing = found[0] if found else None
                elif key_val:
                    existing = db.scalar(select(M.Lead).where(M.Lead.company_id == cid, M.Lead.deleted_at.is_(None),
                                                              getattr(M.Lead, job["match_key"]) == key_val))
                if existing:
                    for k, v in rec.items():
                        if k == "custom_fields":
                            existing.custom_fields = {**(existing.custom_fields or {}), **v}
                        elif k not in ("import_job_id", "created_at", "next_followup_at") and v not in (None, "") \
                                and hasattr(existing, k):
                            setattr(existing, k, v)
                    existing.updated_by = uid
                    db.flush()
                    st["ok"] += 1
                    return
            if job["mode"] != "update" and defaults.get("skip_duplicates") and find_duplicates(
                    db, cid, rec.get("mobile"), rec.get("email"), limit=1):
                st["dups"] += 1
                st["errors"].append({"row": idx, "error": "Duplicate – skipped", "data": [str(c) for c in row]})
                return
            created_at = rec.pop("created_at", None)
            lead = create_lead_record(db, lk["actor"], rec, company_id=cid, source_label=f"import #{job['id']}")
            if created_at:
                lead.created_at = created_at
            if lead.is_duplicate:
                st["dups"] += 1
            db.flush()
            st["ok"] += 1
            if lead.assigned_to_id and lead.assigned_to_id != uid:
                key = str(lead.assigned_to_id)
                st["assigned"][key] = st["assigned"].get(key, 0) + 1
    except Exception as e:
        st["failed"] += 1
        msg = getattr(e, "detail", None) or str(e)
        st["errors"].append({"row": idx, "error": str(msg)[:300], "data": [str(c) for c in row]})


def _fail(db: Session, jid: int, message: str) -> None:
    db.rollback()
    job = db.get(M.ImportJob, jid)
    if not job or job.status != ACTIVE:
        return
    d = {k: v for k, v in (job.defaults or {}).items() if k != "_busy_until"}
    job.status, job.defaults = "Failed", d
    job.errors = [*(job.errors or [])[:4999], {"row": 0, "error": message[:500]}]
    notify(db, job.uploaded_by, f"Import #{job.id} failed", f"{job.file_name}: {message[:200]}", type="import",
           link="/imports", company_id=job.company_id)
    db.commit()
    if d.get("_stored"):
        storage.delete(d["_stored"])


def process_chunk(jid: int, budget: float = CHUNK_SECONDS) -> str:
    """Imports rows of one job for about `budget` seconds. Returns "more", "done", "busy" (someone else holds
    the lease or the job is not running) or "stopped" (lost the job midway)."""
    db = SessionLocal()
    w = _Worker(db, jid)
    try:
        job = w.claim()
        if not job:
            return "busy"
        d = dict(job.defaults or {})
        J = {"id": job.id, "module": job.module, "mode": job.mode, "match_key": job.match_key,
             "mapping": job.mapping or {}, "defaults": d, "company_id": job.company_id, "uploaded_by": job.uploaded_by,
             "file_name": job.file_name}
        stored = d.get("_stored")
        try:
            headers, rows = _read_table(storage.read_bytes(stored), stored)
        except Exception as e:
            log.warning("Import #%s: cannot read %s: %s", jid, stored, e)
            _fail(db, jid, "The uploaded file could not be read – please upload it again")
            return "done"
        J["total"] = len(rows)
        st = {"ok": job.success_count or 0, "failed": job.failed_count or 0, "dups": job.duplicate_count or 0,
              "errors": list(job.errors or []), "assigned": dict(d.get("_assigned") or {})}
        cursor = int(d.get("_cursor") or 0)
        lk = _lookups(db, J["company_id"], J["uploaded_by"])
        started = time.monotonic()

        def progress(busy_until: float) -> dict:
            return {"success_count": st["ok"], "failed_count": st["failed"], "duplicate_count": st["dups"],
                    "errors": st["errors"][:5000], "total_rows": len(rows),
                    "defaults": {**d, "_cursor": cursor, "_assigned": st["assigned"], "_busy_until": busy_until}}

        with muted_notifications():
            while cursor < len(rows):
                end = min(cursor + BATCH_ROWS, len(rows))
                while cursor < end:  # checkpoint early when the time budget runs out
                    _import_row(db, J, lk, headers, rows[cursor], cursor + 2, st)
                    cursor += 1
                    if time.monotonic() - started >= budget:
                        break
                more = cursor < len(rows) and time.monotonic() - started < budget
                w.save(**progress(time.time() + LEASE_SECONDS if more else 0))
                if not more:
                    break
        if cursor < len(rows):
            return "more"
        _finish(db, w, J, st)
        return "done"
    except _Lost:
        return "stopped"
    except Exception as e:
        log.exception("Import #%s failed", jid)
        _fail(db, jid, str(e))
        return "done"
    finally:
        db.close()


def _finish(db: Session, w: _Worker, J: dict, st: dict) -> None:
    d = J["defaults"]
    status = "Completed" if st["ok"] or not st["failed"] else "Failed"
    replace_id = d.get("_replace_job_id")
    if replace_id and status == "Completed":
        db.execute(update(M.Lead).where(M.Lead.import_job_id == replace_id, M.Lead.deleted_at.is_(None))
                   .values(deleted_at=utcnow()).execution_options(synchronize_session=False))
        db.execute(update(M.ImportJob).where(M.ImportJob.id == replace_id).values(status="Replaced")
                   .execution_options(synchronize_session=False))
    stored = d.get("_stored")
    w.save(status=status, defaults={k: v for k, v in d.items() if k not in ("_busy_until", "_assigned", "_stored")}
           | {"_cursor": J["total"]})
    if stored:
        storage.delete(stored)
    notify(db, J["uploaded_by"], f"Import #{J['id']} {status.lower()}",
           f"{J['file_name']}: {st['ok']} imported, {st['failed']} failed, {st['dups']} duplicates", type="import",
           link="/imports", company_id=J["company_id"])
    for uid, n in st["assigned"].items():
        notify(db, int(uid), f"{n} new lead{'s' if n != 1 else ''} assigned to you",
               f"From import #{J['id']} ({J['file_name']})", type="assignment",
               link=f"/leads?import_job_id={J['id']}", company_id=J["company_id"])
    db.commit()


def _drive(jid: int, seconds: float = 240) -> None:
    """Background kick-off right after the upload; the Import page and cron continue if this gets cut off."""
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        if process_chunk(jid, min(CHUNK_SECONDS, seconds - (time.monotonic() - started))) != "more":
            return


def process_pending(seconds: float = CHUNK_SECONDS) -> int:
    """Advances every running import a little (cron / page heartbeat)."""
    db = SessionLocal()
    try:
        ids = list(db.scalars(select(M.ImportJob.id).where(M.ImportJob.status == ACTIVE).order_by(M.ImportJob.id)))
    finally:
        db.close()
    started, n = time.monotonic(), 0
    for jid in ids:
        left = seconds - (time.monotonic() - started)
        if left <= 2:
            break
        if process_chunk(jid, left) != "busy":
            n += 1
    return n


def _reap_legacy(db: Session) -> None:
    """Imports started before resumable processing kept no file path and can never finish – mark them failed."""
    cutoff = utcnow() - timedelta(minutes=STALE_LEGACY_MINUTES)
    stuck = [j for j in db.scalars(select(M.ImportJob).where(M.ImportJob.status == ACTIVE, M.ImportJob.updated_at < cutoff))
             if not (j.defaults or {}).get("_stored")]
    for j in stuck:
        j.status = "Failed"
        j.errors = [*(j.errors or []), {"row": 0, "error": "The import was interrupted before it finished – please upload the file again"}]
    if stuck:
        db.commit()


def _public(job, extra: dict | None = None) -> dict:
    d = job.defaults or {}
    return to_dict(job, {"defaults": {k: v for k, v in d.items() if not k.startswith("_") or k == "_replace_job_id"},
                         "processed_rows": int(d.get("_cursor") or 0) if job.status in (ACTIVE, "Paused") else None,
                         **(extra or {})})


@router.post("/api/imports/run")
def run_import(request: Request, background: BackgroundTasks, data: dict = Body(...), db: Session = Depends(get_db),
               ctx: Ctx = Depends(require("imports", "import"))):
    module = data.get("module", "leads")
    if module == "leads" and not ctx.can("leads", "import") and not ctx.can("imports", "import"):
        raise HTTPException(403, "No permission to import leads")
    stored = str(data.get("token") or "")
    name_part = stored.removeprefix(storage.BLOB_PREFIX)
    if not re.fullmatch(r"_imports/[a-f0-9]{32}\.(csv|xlsx|xlsm)", name_part):
        raise HTTPException(422, "Upload expired – please upload the file again")
    mapping = {h: f for h, f in (data.get("mapping") or {}).items() if f}
    targets = set(mapping.values())
    if module == "leads" and not {"name", "mobile"} <= targets:
        raise HTTPException(422, "Map at least the Name and Mobile columns")
    cid = resolve_company_id(ctx, data.get("company_id"))
    mode = data.get("mode", "append")
    defaults = {k: v for k, v in dict(data.get("defaults") or {}).items() if not str(k).startswith("_")}
    if mode == "replace":  # old records are removed only after the new import succeeds (see _finish)
        prev = db.get(M.ImportJob, int(data.get("replace_job_id") or 0))
        if not prev or prev.company_id != cid:
            raise HTTPException(422, "Choose the previous import to replace")
        defaults["_replace_job_id"] = prev.id
    defaults.update({"_stored": stored, "_cursor": 0})
    job = M.ImportJob(company_id=cid, module=module, file_name=data.get("file_name") or name_part.rsplit("/", 1)[-1], mode=mode,
                      match_key=data.get("match_key"), mapping=mapping, defaults=defaults,
                      total_rows=int(data.get("total_rows") or 0), status=ACTIVE, uploaded_by=ctx.id)
    db.add(job)
    db.flush()
    audit(db, ctx, "import", module, job.id, f"Import #{job.id}: {job.file_name}", {"mode": mode}, company_id=cid,
          request=request)
    db.commit()
    background.add_task(_drive, job.id)
    return _public(job)


@router.post("/api/imports/process")
def process_imports(ids: list[int] = Body(default=[], embed=True), db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("imports"))):
    """Heartbeat from the Import page: advances running imports the user can see, for up to ~20 seconds."""
    ids = [j.id for j in (_job(db, ctx, int(i)) for i in dict.fromkeys(ids)) if j.status == ACTIVE]
    db.rollback()
    started, results = time.monotonic(), {}
    for jid in ids:
        left = CHUNK_SECONDS - (time.monotonic() - started)
        if left <= 2:
            break
        results[jid] = process_chunk(jid, left)
    return {"results": results}


def _set_status(db, ctx, request, jid: int, allowed: tuple, status: str, action: str) -> dict:
    job = _job(db, ctx, jid)
    if job.status not in allowed:
        raise HTTPException(409, f"Import #{jid} is {job.status.lower()} – it can't be {action}")
    d = {k: v for k, v in (job.defaults or {}).items() if k != "_busy_until"}
    job.status, job.defaults = status, d
    audit(db, ctx, action, "imports", jid, f"Import #{jid} {action}", company_id=job.company_id, request=request)
    db.commit()
    if status == "Cancelled" and d.get("_stored"):
        storage.delete(d["_stored"])
    return _public(job)


@router.post("/api/imports/{jid}/pause")
def pause_import(jid: int, request: Request, db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports", "import"))):
    return _set_status(db, ctx, request, jid, (ACTIVE,), "Paused", "paused")


@router.post("/api/imports/{jid}/resume")
def resume_import(jid: int, request: Request, background: BackgroundTasks, db: Session = Depends(get_db),
                  ctx: Ctx = Depends(require("imports", "import"))):
    res = _set_status(db, ctx, request, jid, ("Paused",), ACTIVE, "resumed")
    background.add_task(_drive, jid)
    return res


@router.post("/api/imports/{jid}/cancel")
def cancel_import(jid: int, request: Request, db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports", "import"))):
    """Stops for good. Rows imported so far stay (roll back or delete the import to remove them)."""
    return _set_status(db, ctx, request, jid, (ACTIVE, "Paused"), "Cancelled", "stopped")


@router.get("/api/imports")
def list_imports(request: Request, db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports"))):
    p = dict(request.query_params)
    _reap_legacy(db)
    stmt = build_list_query(db, ctx, M.ImportJob, "imports", p, search=("file_name",), owner_cols=("uploaded_by",))
    rows, meta = paginate(db, stmt, M.ImportJob, p, "-id")
    users = name_map(db, M.User, [r.uploaded_by for r in rows])
    comps = name_map(db, M.Company, [r.company_id for r in rows])
    live = dict(db.execute(select(M.Lead.import_job_id, func.count()).where(
        M.Lead.import_job_id.in_([r.id for r in rows] or [0]), M.Lead.deleted_at.is_(None))
        .group_by(M.Lead.import_job_id)).all())
    return {"items": [_public(r, {"errors": None, "error_count": len(r.errors or []),
                                  "uploaded_by_name": users.get(r.uploaded_by), "company_name": comps.get(r.company_id),
                                  "live_records": live.get(r.id, 0)}) for r in rows], **meta}


def _job(db, ctx, jid):
    job = db.get(M.ImportJob, jid)
    if not job or (not ctx.is_global and job.company_id != ctx.company_id):
        raise HTTPException(404, "Import not found")
    return job


@router.get("/api/imports/{jid}")
def import_detail(jid: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports"))):
    return _public(_job(db, ctx, jid))


@router.get("/api/imports/{jid}/errors.csv")
def import_errors(jid: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("imports"))):
    job = _job(db, ctx, jid)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Row", "Error", *(list((job.mapping or {}).keys()))])
    for e in job.errors or []:
        w.writerow([e.get("row"), e.get("error"), *(e.get("data") or [])])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="import-{jid}-errors.csv"'})


@router.post("/api/imports/{jid}/rollback")
def rollback_import(jid: int, request: Request, db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("imports", "delete"))):
    """Soft-deletes every record created by this import (restorable from the DB)."""
    job = _job(db, ctx, jid)
    stored = (job.defaults or {}).get("_stored") if job.status in (ACTIVE, "Paused") else None
    n = db.execute(update(M.Lead).where(M.Lead.import_job_id == jid, M.Lead.deleted_at.is_(None))
                   .values(deleted_at=utcnow())).rowcount
    job.status = "Rolled Back"  # a running import stops at its next checkpoint
    audit(db, ctx, "rollback", "imports", jid, f"Rolled back import #{jid} ({n} records)", company_id=job.company_id,
          request=request)
    db.commit()
    if stored:
        storage.delete(stored)
    return {"deleted": n}


def _delete_jobs(db, ctx, request, ids: list[int], with_records: bool) -> dict:
    """Removes import history entries. Leads an import created are only removed with `with_records`;
    otherwise an import that still has live leads is refused so nothing disappears by surprise.
    Running or paused imports may be deleted too: their worker stops at its next checkpoint."""
    jobs = [_job(db, ctx, int(i)) for i in dict.fromkeys(ids)]
    files = [(j.defaults or {}).get("_stored") for j in jobs if j.status in (ACTIVE, "Paused")]
    job_ids = [j.id for j in jobs] or [0]
    live = db.scalar(select(func.count()).select_from(M.Lead).where(
        M.Lead.import_job_id.in_(job_ids), M.Lead.deleted_at.is_(None)))
    if live and not with_records:
        raise HTTPException(409, f"{live} lead(s) from these imports are still in the CRM – delete them too, or roll back first")
    removed = db.execute(update(M.Lead).where(M.Lead.import_job_id.in_(job_ids), M.Lead.deleted_at.is_(None))
                         .values(deleted_at=utcnow())).rowcount if live else 0
    for j in jobs:
        audit(db, ctx, "delete", "imports", j.id, f"Deleted import #{j.id}: {j.file_name} ({removed} leads removed)"
              if len(jobs) == 1 else f"Deleted import #{j.id}: {j.file_name}", {"with_records": with_records},
              company_id=j.company_id, request=request)
        db.delete(j)
    db.commit()
    for f in files:
        if f:
            storage.delete(f)
    return {"deleted": len(jobs), "records_removed": removed}


@router.delete("/api/imports/{jid}")
def delete_import(jid: int, request: Request, with_records: bool = False, db: Session = Depends(get_db),
                  ctx: Ctx = Depends(require("imports", "delete"))):
    return _delete_jobs(db, ctx, request, [jid], with_records)


@router.post("/api/imports/bulk-delete")
def bulk_delete_imports(request: Request, ids: list[int] = Body(..., embed=True),
                        with_records: bool = Body(False, embed=True), db: Session = Depends(get_db),
                        ctx: Ctx = Depends(require("imports", "delete"))):
    if not ids:
        raise HTTPException(422, "Select at least one import")
    return _delete_jobs(db, ctx, request, ids, with_records)


# ── Exports ────────────────────────────────────────────────────────────────────
EXPORTABLE = {"leads": "leads", "clients": "clients", "projects": "projects", "properties": "properties",
              "visits": "visits", "meetings": "meetings", "followups": "followups", "documents": "documents",
              "users": "users"}


@router.get("/api/exports/{module}/columns")
def export_columns(module: str, ctx: Ctx = Depends(require("dashboard"))):
    if module not in EXPORTABLE:
        raise HTTPException(404, "Unknown module")
    model = {"leads": M.Lead, "clients": M.Client, "projects": M.Project, "properties": M.Property,
             "visits": M.Visit, "meetings": M.Meeting, "followups": M.FollowUp, "documents": M.Document,
             "users": M.User}[module]
    cols = [c for c in model.__table__.columns.keys() if c not in ("password_hash", "storage_path", "deleted_at",
                                                                     "custom_fields", "preferences", "onboarding_data")]
    extra = {"leads": ["status_name", "sub_status_name", "source_name", "project_name", "assigned_to_name",
                       "company_name", "visit_count", "meeting_count"],
             "clients": ["project_name", "assigned_to_name", "document_completion"],
             "followups": ["name", "mobile", "assigned_to_name", "status_name"],
             "visits": ["contact_name", "contact_mobile", "project_name", "agent_name"],
             "meetings": ["contact_name", "contact_mobile", "project_name", "host_name"],
             "projects": ["process_name", "city_name", "property_count", "lead_count"],
             "properties": ["project_name"]}.get(module, [])
    return {"columns": extra + cols}


@router.post("/api/exports/{module}")
def export(module: str, request: Request, data: dict = Body(default={}), db: Session = Depends(get_db),
           ctx: Ctx = Depends(require("dashboard"))):
    if module not in EXPORTABLE:
        raise HTTPException(404, "Unknown module")
    if not ctx.can(module, "export") and not (module == "followups" and ctx.can("leads", "export")):
        raise HTTPException(403, f"You do not have permission to export {module}")
    filters = {k: str(v) for k, v in (data.get("filters") or {}).items() if v not in (None, "")}
    filters["page_size"] = "0"
    if module == "leads":
        rows, _ = paginate(db, lead_query(db, ctx, filters), M.Lead, {**filters, "page_size": 50000}, "-created_at")
        items = enrich_leads(db, [to_dict(r) for r in rows])
    elif module == "followups":
        rows, _ = paginate(db, fu_query(db, ctx, filters), M.FollowUp, {**filters, "page_size": 50000}, "due_at")
        items = enrich_followups(db, rows)
    else:
        # reuse each module's list endpoint (same scoping + enrichment as the screen)
        from .admin import list_users
        from .documents import list_documents
        handler = {"/api/users": list_users, "/api/documents": list_documents}.get(f"/api/{module}") \
            or LIST_HANDLERS[f"/api/{module}"]
        req = Request({"type": "http", "query_string": urlencode(filters).encode(), "headers": [], "method": "GET",
                       "path": f"/api/{module}"})
        res = handler(request=req, db=db, ctx=ctx)
        items = res["items"]
    cols = data.get("columns") or (list(items[0].keys()) if items else [])
    cols = [c for c in cols if c not in ("password_hash", "storage_path")]
    fmt = data.get("format", "xlsx")
    db.add(M.ExportLog(company_id=ctx.company_id, user_id=ctx.id, module=module, filters=filters, columns=cols,
                       record_count=len(items), format=fmt))
    audit(db, ctx, "export", module, None, f"Exported {len(items)} {module}", {"filters": filters}, request=request)
    db.commit()
    stamp = f"{utcnow():%Y%m%d-%H%M}"

    def cell(v):
        v = ", ".join(map(str, v)) if isinstance(v, list) else (str(v) if isinstance(v, dict) else v)
        # neutralise spreadsheet formulas (CSV/Excel injection) in user-entered text
        if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
            return "'" + v
        return v

    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(cols)
        for it in items:
            w.writerow([cell(it.get(c)) for c in cols])
        return StreamingResponse(iter(["﻿" + buf.getvalue()]), media_type="text/csv",
                                 headers={"Content-Disposition": f'attachment; filename="{module}-{stamp}.csv"'})
    wb = Workbook()
    ws = wb.active
    ws.title = module.capitalize()
    ws.append([c.replace("_", " ").title() for c in cols])
    for it in items:
        ws.append([cell(it.get(c)) for c in cols])
    ws.freeze_panes = "A2"
    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(out, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": f'attachment; filename="{module}-{stamp}.xlsx"'})


@router.get("/api/exports")
def export_history(request: Request, db: Session = Depends(get_db), ctx: Ctx = Depends(require("exports"))):
    p = dict(request.query_params)
    stmt = build_list_query(db, ctx, M.ExportLog, "exports", p, search=("module",), owner_cols=("user_id",))
    rows, meta = paginate(db, stmt, M.ExportLog, p, "-id")
    users = name_map(db, M.User, [r.user_id for r in rows])
    return {"items": [to_dict(r, {"user_name": users.get(r.user_id)}) for r in rows], **meta}
