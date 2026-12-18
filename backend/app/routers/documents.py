import html as html_lib
import mimetypes
import re
import secrets
import uuid
from datetime import timedelta
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..crud import paginate
from ..db import M, get_db, parse_dt, to_dict, utcnow
from ..security import Ctx, can_access_row, ensure_access, require, resolve_company_id, scope_filter
from ..services.core import activity, audit, name_map
from ..services import storage
from ..services.email import send_email_async

router = APIRouter(prefix="/api/documents", tags=["documents"])

ALLOWED_EXT = {".pdf", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".doc", ".docx", ".xls", ".xlsx", ".csv",
               ".ppt", ".pptx", ".txt", ".zip", ".mp4", ".mov", ".dwg", ".heic"}
MAGIC_BLOCK = (b"MZ", b"\x7fELF", b"#!")  # executables / scripts
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm", ".3gp", ".mkv"}
ALLOWED_EXT |= VIDEO_EXT
MAX_FILE_MB = 300  # chunked uploads (videos, big brochures)
UPLOAD_ID = re.compile(r"(\d+)/(\d{6})/([0-9a-f]{32})(\.[a-z0-9]{1,5})")


def _safe_name(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._ -]", "_", Path(name or "file").name)[:200]


async def save_upload(file: UploadFile, company_id: int) -> tuple[str, int, str]:
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(422, f"File type {ext or '(none)'} is not allowed")
    data = await file.read()
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(413, f"File exceeds {settings.max_upload_bytes // (1024 * 1024)} MB")
    if not data:
        raise HTTPException(422, "File is empty")
    if data[:4].startswith(MAGIC_BLOCK):
        raise HTTPException(422, "Executable files are not allowed")
    mime = file.content_type or mimetypes.guess_type(file.filename or "")[0] or "application/octet-stream"
    stored = storage.save_bytes(f"{company_id}/{utcnow():%Y%m}/{uuid.uuid4().hex}{ext}", data, mime)
    return stored, len(data), mime


def _doc_access(db, ctx, doc, action="view"):
    """A document is visible if its parent record is visible (lead/client) or by documents scope."""
    if doc is None or doc.deleted_at:
        raise HTTPException(404, "Document not found")
    if not ctx.can("documents", action):
        raise HTTPException(403, f"You do not have permission to {action} documents")
    if doc.lead_id and not doc.client_id:
        lead = db.get(M.Lead, doc.lead_id)
        if lead and not can_access_row(db, ctx, lead, "leads"):
            raise HTTPException(403, "No access")
    elif doc.client_id:
        cl = db.get(M.Client, doc.client_id)
        if cl and not can_access_row(db, ctx, cl, "clients"):
            raise HTTPException(403, "No access")
    elif not can_access_row(db, ctx, doc, "documents", action, ("uploaded_by",)):
        raise HTTPException(403, "No access")
    return doc


def read_document_bytes(db, ctx, doc_id: int):
    doc = _doc_access(db, ctx, db.get(M.Document, doc_id), "download")
    if not doc.storage_path:
        raise HTTPException(422, f"'{doc.title}' has no file uploaded yet")
    return doc, storage.read_bytes(doc.storage_path)


def _enrich(db, items):
    users = name_map(db, M.User, [i["uploaded_by"] for i in items])
    projects = name_map(db, M.Project, [i["project_id"] for i in items])
    clients = name_map(db, M.Client, [i["client_id"] for i in items])
    now = utcnow().isoformat()
    for i in items:
        i["uploaded_by_name"] = users.get(i["uploaded_by"])
        i["project_name"] = projects.get(i["project_id"])
        i["client_name"] = clients.get(i["client_id"])
        i["has_file"] = bool(i["storage_path"])
        i["is_expired"] = bool(i["expires_at"] and i["expires_at"] < now)
        i.pop("storage_path", None)
    return items


@router.get("")
def list_documents(request: Request, db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents"))):
    p = dict(request.query_params)
    stmt = scope_filter(select(M.Document), M.Document, db, ctx, "documents", "view", ("uploaded_by",))
    stmt = stmt.where(M.Document.deleted_at.is_(None))
    if p.get("latest_only", "1") == "1":
        # hide superseded versions
        stmt = stmt.where(~M.Document.id.in_(select(M.Document.parent_id).where(M.Document.parent_id.is_not(None),
                                                                              M.Document.deleted_at.is_(None))))
    for k in ("project_id", "property_id", "client_id", "lead_id", "category", "status"):
        if p.get(k):
            stmt = stmt.where(getattr(M.Document, k).in_(p[k].split(",")))
    if p.get("scope") == "project":
        stmt = stmt.where(M.Document.project_id.is_not(None), M.Document.client_id.is_(None))
    elif p.get("scope") == "client":
        stmt = stmt.where(M.Document.client_id.is_not(None))
    if p.get("q"):
        stmt = stmt.where(or_(M.Document.title.like(f"%{p['q']}%"), M.Document.file_name.like(f"%{p['q']}%")))
    rows, meta = paginate(db, stmt, M.Document, p, "-created_at")
    return {"items": _enrich(db, [to_dict(r) for r in rows]), **meta}


@router.get("/for-lead/{lead_id}")
def documents_for_lead(lead_id: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents"))):
    """Documents relevant to a lead: its interested project/property + anything attached to the lead."""
    lead = ensure_access(db, ctx, db.get(M.Lead, lead_id), "leads")
    conds = [M.Document.lead_id == lead_id]
    if lead.project_id:
        conds.append((M.Document.project_id == lead.project_id) & M.Document.client_id.is_(None))
    if lead.property_id:
        conds.append(M.Document.property_id == lead.property_id)
    rows = db.scalars(select(M.Document).where(or_(*conds), M.Document.deleted_at.is_(None),
                                               M.Document.storage_path != "").order_by(M.Document.category))
    return _enrich(db, [to_dict(r) for r in rows])


def _target_company(db, ctx, *, replace_id=None, fill_id=None, client_id=None, lead_id=None, project_id=None,
                    company_id=None) -> int:
    """Company the new file belongs to (and the permission check for where it is going)."""
    if replace_id or fill_id:
        return _doc_access(db, ctx, db.get(M.Document, replace_id or fill_id), "edit" if replace_id else "add").company_id
    if client_id:
        return ensure_access(db, ctx, db.get(M.Client, client_id), "clients").company_id
    if lead_id:
        return ensure_access(db, ctx, db.get(M.Lead, lead_id), "leads").company_id
    if project_id:
        proj = db.get(M.Project, project_id)
        if not proj:
            raise HTTPException(422, "Invalid project")
        if not ctx.is_global and proj.company_id != ctx.company_id:
            raise HTTPException(403, "No access")
        return proj.company_id
    return resolve_company_id(ctx, company_id)


def _create_document(db, ctx, request, cid, rel, size, mime, fname, *, title="", category="General", project_id=None,
                     property_id=None, client_id=None, lead_id=None, expires_at=None, is_sensitive=False,
                     replace_id=None, fill_id=None):
    if fill_id:
        doc = _doc_access(db, ctx, db.get(M.Document, fill_id), "add")
        doc.file_name, doc.storage_path, doc.size_bytes, doc.mime_type = fname, rel, size, mime
        doc.status, doc.uploaded_by = "Uploaded", ctx.id
        if expires_at:
            doc.expires_at = parse_dt(expires_at)
    else:
        parent = None
        if replace_id:
            parent = _doc_access(db, ctx, db.get(M.Document, replace_id), "edit")
        doc = M.Document(
            company_id=cid, project_id=parent.project_id if parent else project_id,
            property_id=parent.property_id if parent else property_id,
            client_id=parent.client_id if parent else client_id, lead_id=parent.lead_id if parent else lead_id,
            category=parent.category if parent else (category or "General"),
            title=(title or (parent.title if parent else Path(fname).stem))[:255], file_name=fname, mime_type=mime,
            size_bytes=size, storage_path=rel, version=(parent.version + 1) if parent else 1,
            parent_id=parent.id if parent else None, is_sensitive=is_sensitive or (parent.is_sensitive if parent else False),
            expires_at=parse_dt(expires_at), uploaded_by=ctx.id, status="Uploaded")
        db.add(doc)
    db.flush()
    if doc.client_id or doc.lead_id:
        activity(db, ctx, company_id=cid, client_id=doc.client_id, lead_id=doc.lead_id, type="document",
                 title=f"Document uploaded: {doc.title}" + (f" (v{doc.version})" if doc.version > 1 else ""),
                 meta={"document_id": doc.id})
    audit(db, ctx, "upload", "documents", doc.id, f"{doc.title} ({fname})", company_id=cid, request=request)
    db.commit()
    return _enrich(db, [to_dict(doc)])[0]


@router.post("")
async def upload_document(request: Request, file: UploadFile = File(...), title: str = Form(""),
                          category: str = Form("General"), project_id: int | None = Form(None),
                          property_id: int | None = Form(None), client_id: int | None = Form(None),
                          lead_id: int | None = Form(None), company_id: int | None = Form(None),
                          expires_at: str | None = Form(None), is_sensitive: bool = Form(False),
                          replace_id: int | None = Form(None), fill_id: int | None = Form(None),
                          db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents", "add"))):
    """Small files in one request. replace_id → new version; fill_id → upload into a pending checklist slot.
    Large files use /uploads (pieces of 4 MB) because Vercel caps request bodies at 4.5 MB."""
    cid = _target_company(db, ctx, replace_id=replace_id, fill_id=fill_id, client_id=client_id, lead_id=lead_id,
                          project_id=project_id, company_id=company_id)
    rel, size, mime = await save_upload(file, cid)
    return _create_document(db, ctx, request, cid, rel, size, mime, _safe_name(file.filename), title=title,
                            category=category, project_id=project_id, property_id=property_id, client_id=client_id,
                            lead_id=lead_id, expires_at=expires_at, is_sensitive=is_sensitive, replace_id=replace_id,
                            fill_id=fill_id)


# ── Chunked uploads (any size up to MAX_FILE_MB) ─────────────────────────────────
def _int(v):
    return int(v) if v not in (None, "", "null") else None


def _upload_target(db, ctx, data: dict) -> int:
    return _target_company(db, ctx, replace_id=_int(data.get("replace_id")), fill_id=_int(data.get("fill_id")),
                           client_id=_int(data.get("client_id")), lead_id=_int(data.get("lead_id")),
                           project_id=_int(data.get("project_id")), company_id=_int(data.get("company_id")))


def _check_upload_id(ctx, upload_id: str) -> re.Match:
    m = UPLOAD_ID.fullmatch(upload_id or "")
    if not m or m[4] not in ALLOWED_EXT:
        raise HTTPException(422, "Invalid upload")
    if not ctx.is_global and int(m[1]) != ctx.company_id:
        raise HTTPException(403, "No access")
    return m


@router.post("/uploads")
def start_upload(data: dict = Body(...), db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents", "add"))):
    """Step 1: check the file and where it goes; returns an upload id and the piece size."""
    ext = Path(data.get("file_name") or "").suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(422, f"File type {ext or '(none)'} is not allowed")
    size = int(data.get("size") or 0)
    if size <= 0:
        raise HTTPException(422, "File is empty")
    if size > MAX_FILE_MB * 1024 * 1024:
        raise HTTPException(413, f"File exceeds {MAX_FILE_MB} MB")
    cid = _upload_target(db, ctx, data)
    upload_id = f"{cid}/{utcnow():%Y%m}/{uuid.uuid4().hex}{ext}"
    return {"upload_id": upload_id, "chunk_size": storage.CHUNK_SIZE,
            "parts": -(-size // storage.CHUNK_SIZE)}


@router.put("/uploads/{upload_id:path}/part/{index}")
async def upload_part(upload_id: str, index: int, request: Request, ctx: Ctx = Depends(require("documents", "add"))):
    """Step 2: one piece (raw bytes, at most chunk_size)."""
    _check_upload_id(ctx, upload_id)
    if not 0 <= index < -(-MAX_FILE_MB * 1024 * 1024 // storage.CHUNK_SIZE):
        raise HTTPException(422, "Invalid part")
    data = await request.body()
    if not data:
        raise HTTPException(422, "Empty part")
    if len(data) > storage.CHUNK_SIZE:
        raise HTTPException(413, "Part too large")
    if index == 0 and data[:4].startswith(MAGIC_BLOCK):
        raise HTTPException(422, "Executable files are not allowed")
    storage.save_part(upload_id, index, data)
    return {"ok": True, "index": index, "size": len(data)}


@router.post("/uploads/complete")
def complete_upload(request: Request, data: dict = Body(...), db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("documents", "add"))):
    """Step 3: check every piece arrived, then create the document."""
    upload_id = data.get("upload_id") or ""
    m = _check_upload_id(ctx, upload_id)
    cid = _upload_target(db, ctx, data)
    if int(m[1]) != cid:
        raise HTTPException(422, "Upload does not match the selected record")
    size = int(data.get("size") or 0)
    parts = -(-size // storage.CHUNK_SIZE) if size > 0 else 0
    if not parts:
        raise HTTPException(422, "File is empty")
    stored = storage.chunked(upload_id, parts)
    if db.scalar(select(M.Document.id).where(M.Document.storage_path == stored)):
        raise HTTPException(409, "This upload was already saved")
    sizes = storage.part_sizes(upload_id, parts)
    missing = [i for i in range(parts) if i not in sizes]
    if missing:
        raise HTTPException(409, f"Part {missing[0] + 1} of {parts} is missing, please retry")
    if sum(sizes[i] for i in range(parts)) != size:
        raise HTTPException(409, "Upload is incomplete, please retry")
    fname = _safe_name(data.get("file_name"))
    if Path(fname).suffix.lower() != m[4]:
        raise HTTPException(422, "File name does not match the upload")
    mime = (data.get("mime_type") or mimetypes.guess_type(fname)[0] or "application/octet-stream")[:100]
    return _create_document(db, ctx, request, cid, stored, size, mime, fname,
                            title=(data.get("title") or "").strip(), category=data.get("category") or "General",
                            project_id=_int(data.get("project_id")), property_id=_int(data.get("property_id")),
                            client_id=_int(data.get("client_id")), lead_id=_int(data.get("lead_id")),
                            expires_at=data.get("expires_at"), is_sensitive=bool(data.get("is_sensitive")),
                            replace_id=_int(data.get("replace_id")), fill_id=_int(data.get("fill_id")))


def serve_file(doc, request: Request, disposition: str):
    """Stream a stored file (with HTTP Range support so videos can seek). Streaming responses are not
    held to the 4.5 MB response limit on Vercel."""
    size = int(doc.size_bytes or 0)
    headers = {"Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(doc.file_name or 'file')}",
               "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes"}
    media = doc.mime_type or "application/octet-stream"
    if not size:  # legacy rows without a size: small files, read in one go
        return Response(storage.read_bytes(doc.storage_path), media_type=media, headers=headers)
    start, end, status = 0, size - 1, 200
    rng = re.fullmatch(r"bytes=(\d*)-(\d*)", (request.headers.get("range") or "").strip())
    if rng and (rng[1] or rng[2]):
        if rng[1]:
            start, end = int(rng[1]), min(int(rng[2]) if rng[2] else size - 1, size - 1)
        else:  # suffix range: last N bytes
            start = max(size - int(rng[2]), 0)
        if start > end or start >= size:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    headers["Content-Length"] = str(end - start + 1)
    return StreamingResponse(storage.iter_bytes(doc.storage_path, start, end), status_code=status,
                             media_type=media, headers=headers)


@router.post("/checklist")
def add_checklist_item(data: dict = Body(...), db: Session = Depends(get_db),
                       ctx: Ctx = Depends(require("documents", "add"))):
    c = ensure_access(db, ctx, db.get(M.Client, int(data["client_id"])), "clients")
    doc = M.Document(company_id=c.company_id, client_id=c.id, category=data.get("category", "General"),
                     title=data["title"], file_name="", storage_path="", status="Pending", is_sensitive=True,
                     uploaded_by=ctx.id, expires_at=parse_dt(data.get("expires_at")))
    db.add(doc)
    db.commit()
    return _enrich(db, [to_dict(doc)])[0]


@router.get("/{doc_id}/versions")
def versions(doc_id: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents"))):
    doc = _doc_access(db, ctx, db.get(M.Document, doc_id))
    chain, cur = [], doc
    while cur:
        chain.append(cur)
        cur = db.get(M.Document, cur.parent_id) if cur.parent_id else None
    return _enrich(db, [to_dict(d) for d in chain])


@router.get("/{doc_id}/file")
def download(doc_id: int, request: Request, inline: bool = False, db: Session = Depends(get_db),
             ctx: Ctx = Depends(require("documents"))):
    doc = _doc_access(db, ctx, db.get(M.Document, doc_id), "view" if inline else "download")
    if not doc.storage_path:
        raise HTTPException(404, "No file uploaded yet")
    if not inline:
        audit(db, ctx, "download", "documents", doc.id, doc.title, company_id=doc.company_id, request=request)
        db.commit()
    return serve_file(doc, request, "inline" if inline else "attachment")


@router.patch("/{doc_id}")
def update_document(doc_id: int, request: Request, data: dict = Body(...), db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("documents", "edit"))):
    doc = _doc_access(db, ctx, db.get(M.Document, doc_id), "edit")
    for k in ("title", "category", "status", "is_sensitive"):
        if k in data:
            setattr(doc, k, data[k])
    if "expires_at" in data:
        doc.expires_at = parse_dt(data["expires_at"])
    if "status" in data and (doc.client_id or doc.lead_id):
        activity(db, ctx, company_id=doc.company_id, client_id=doc.client_id, lead_id=doc.lead_id, type="document",
                 title=f"Document {doc.title}: {data['status']}")
    audit(db, ctx, "update", "documents", doc.id, doc.title, data, company_id=doc.company_id, request=request)
    db.commit()
    return _enrich(db, [to_dict(doc)])[0]


@router.delete("/{doc_id}")
def delete_document(doc_id: int, request: Request, db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("documents", "delete"))):
    doc = _doc_access(db, ctx, db.get(M.Document, doc_id), "delete")
    doc.deleted_at = utcnow()
    audit(db, ctx, "delete", "documents", doc.id, doc.title, company_id=doc.company_id, request=request)
    db.commit()
    return {"ok": True}


@router.post("/share")
def share_documents(request: Request, data: dict = Body(...), db: Session = Depends(get_db),
                    ctx: Ctx = Depends(require("documents", "share"))):
    """One-click share from a lead/client. channel: whatsapp|email|link.
    Returns tokenised public links (+ a wa.me deep link for WhatsApp)."""
    channel = data.get("channel", "link")
    lead = ensure_access(db, ctx, db.get(M.Lead, int(data["lead_id"])), "leads") if data.get("lead_id") else None
    client = ensure_access(db, ctx, db.get(M.Client, int(data["client_id"])), "clients") if data.get("client_id") else None
    rec = lead or client
    days = int(data.get("valid_days") or 7)
    links = []
    for did in data.get("document_ids") or []:
        doc = _doc_access(db, ctx, db.get(M.Document, int(did)), "share")
        if not doc.storage_path:
            continue
        token = secrets.token_urlsafe(24)
        db.add(M.DocumentShare(document_id=doc.id, lead_id=lead.id if lead else None,
                               client_id=client.id if client else None, channel=channel,
                               recipient=data.get("recipient") or (rec.mobile if channel == "whatsapp" and rec else
                                                                   rec.email if rec else None),
                               share_token=token, expires_at=utcnow() + timedelta(days=days), shared_by=ctx.id))
        links.append({"id": doc.id, "title": doc.title, "url": f"{settings.app_url}/api/public/doc/{token}"})
    if not links:
        raise HTTPException(422, "Select at least one uploaded document")
    text = (data.get("message") or f"Hello{(' ' + rec.name) if rec else ''}, please find the documents from "
            f"Darpann Investments:") + "\n\n" + "\n".join(f"• {l['title']}: {l['url']}" for l in links)
    out = {"links": links, "message": text}
    if channel == "whatsapp" and rec:
        phone = re.sub(r"\D", "", rec.mobile or "")
        if len(phone) == 10:
            phone = "91" + phone
        out["whatsapp_url"] = f"https://wa.me/{phone}?text={quote(text)}"
        out["whatsapp_phone"] = phone
    if channel == "email":
        to = data.get("recipient") or (rec.email if rec else None)
        if not to:
            raise HTTPException(422, "No email address on record")
        html = "<div style='font-family:Arial,sans-serif'>" + html_lib.escape(text).replace("\n", "<br>") + "</div>"
        send_email_async(to, data.get("subject") or "Documents from Darpann Investments", html)
        out["emailed_to"] = to
    if rec:
        activity(db, ctx, company_id=rec.company_id, lead_id=lead.id if lead else (client.lead_id if client else None),
                 client_id=client.id if client else None, type="document",
                 title=f"Shared {len(links)} document(s) via {channel}",
                 description=", ".join(l["title"] for l in links), meta={"document_ids": [l["id"] for l in links]},
                 is_internal=False)
    audit(db, ctx, "share", "documents", None, f"Shared {len(links)} docs via {channel}",
          {"document_ids": [l["id"] for l in links]}, request=request)
    db.commit()
    return out


@router.get("/{doc_id}/shares")
def share_history(doc_id: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("documents"))):
    _doc_access(db, ctx, db.get(M.Document, doc_id))
    rows = list(db.scalars(select(M.DocumentShare).where(M.DocumentShare.document_id == doc_id)
                           .order_by(M.DocumentShare.id.desc())))
    users = name_map(db, M.User, [r.shared_by for r in rows])
    return [to_dict(r, {"shared_by_name": users.get(r.shared_by), "share_token": None}) for r in rows]
