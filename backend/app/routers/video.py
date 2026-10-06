"""Darpann Meet – built-in video calls for online meetings (web + Android + iOS).

Media runs on LiveKit (LiveKit Cloud or self-hosted); this API only decides who may join which room and hands
out short-lived LiveKit access tokens. Staff join with their CRM session; leads/clients join through a signed
guest link, no account or app needed. Every meeting maps to one room, so no extra database columns are needed.
"""
import html
import re
import secrets
import time
from datetime import timedelta
from urllib.parse import quote

import jwt
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..config import settings
from ..db import M, get_db, local_time, utcnow
from ..security import Ctx, RateLimiter, client_ip, ensure_access, require
from ..services.core import activity, audit, notify
from ..services.email import send_email_async

router = APIRouter(tags=["video"])
public = APIRouter(prefix="/api/public/meet", tags=["public"])

TOKEN_TTL = timedelta(hours=6)          # how long one LiveKit join token is valid
GUEST_EARLY = timedelta(hours=1)        # guests can enter up to an hour before the start time
CLOSED = ("Cancelled", "Completed", "No Show")
_guest_limit = RateLimiter(limit=20, window_seconds=600)


def _configured():
    if not (settings.livekit_url and settings.livekit_api_key and settings.livekit_api_secret):
        raise HTTPException(503, "Video calls are not set up yet. Ask your administrator to add the LiveKit keys.")


def room_name(meeting) -> str:
    return f"darpann-meeting-{meeting.id}"


def livekit_token(meeting, identity: str, name: str, *, host: bool) -> dict:
    """Mint a LiveKit access token (HS256 JWT signed with the API secret) for one room."""
    _configured()
    now = int(time.time())
    claims = {
        "iss": settings.livekit_api_key, "sub": identity, "name": name[:80],
        "nbf": now - 10, "exp": now + int(TOKEN_TTL.total_seconds()),
        "metadata": '{"role":"host"}' if host else '{"role":"guest"}',
        "video": {"room": room_name(meeting), "roomJoin": True, "canPublish": True, "canSubscribe": True,
                  "canPublishData": True, "canUpdateOwnMetadata": False},
    }
    return {"url": settings.livekit_url, "token": jwt.encode(claims, settings.livekit_api_secret, algorithm="HS256"),
            "room": room_name(meeting), "identity": identity}


def _meeting_info(db, m) -> dict:
    host = db.get(M.User, m.host_id) if m.host_id else None
    company = db.get(M.Company, m.company_id) if m.company_id else None
    return {"id": m.id, "title": m.title, "scheduled_at": m.scheduled_at.isoformat() + "Z" if m.scheduled_at else None,
            "scheduled_label": local_time(m.scheduled_at), "duration_minutes": m.duration_minutes, "status": m.status,
            "host_name": host.name if host else None, "company_name": company.name if company else "Darpann Investments"}


def _guest_link(m) -> tuple[str, int]:
    end = (m.scheduled_at or utcnow()) + timedelta(minutes=m.duration_minutes or 30)
    exp = max(end, utcnow()) + timedelta(days=2)
    # PyJWT reads a naive datetime as UTC, which is how the database stores times
    token = jwt.encode({"mid": m.id, "typ": "meet", "exp": exp}, settings.jwt_secret, algorithm="HS256")
    return f"{settings.app_url}/join/{token}", max(1, (exp - utcnow()).days)


def _guest_meeting(db, token: str):
    try:
        data = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(410, "This meeting link has expired. Please ask for a new one.")
    except jwt.PyJWTError:
        raise HTTPException(404, "This meeting link is not valid.")
    if data.get("typ") != "meet":
        raise HTTPException(404, "This meeting link is not valid.")
    m = db.get(M.Meeting, int(data["mid"]))
    if not m or getattr(m, "deleted_at", None):
        raise HTTPException(404, "This meeting no longer exists.")
    return m


# ── Staff ──────────────────────────────────────────────────────────────────────
@router.get("/api/meetings/{mid}/video")
def meeting_video(mid: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("meetings"))):
    """Meeting details for the call screen (no token yet)."""
    m = ensure_access(db, ctx, db.get(M.Meeting, mid), "meetings", "view", ("host_id",))
    return {**_meeting_info(db, m), "enabled": bool(settings.livekit_url and settings.livekit_api_key),
            "your_name": ctx.user.name or ctx.user.email, "can_invite": ctx.can("meetings", "edit")}


@router.post("/api/meetings/{mid}/video/join")
def join_meeting(mid: int, db: Session = Depends(get_db), ctx: Ctx = Depends(require("meetings"))):
    m = ensure_access(db, ctx, db.get(M.Meeting, mid), "meetings", "view", ("host_id",))
    if m.status in ("Cancelled",):
        raise HTTPException(409, "This meeting was cancelled.")
    out = livekit_token(m, f"u{ctx.id}-{secrets.token_hex(3)}", ctx.user.name or ctx.user.email, host=True)
    if m.mode != "online":  # starting a call turns it into an online meeting
        m.mode = "online"
        db.commit()
    return {**out, "meeting": _meeting_info(db, m)}


@router.post("/api/meetings/{mid}/video/invite")
def invite(mid: int, request: Request, data: dict = Body(default={}), db: Session = Depends(get_db),
           ctx: Ctx = Depends(require("meetings", "edit"))):
    """Guest link for the lead/client. channel: link | email | whatsapp."""
    _configured()
    m = ensure_access(db, ctx, db.get(M.Meeting, mid), "meetings", "edit", ("host_id",))
    url, days = _guest_link(m)
    rec = db.get(M.Lead, m.lead_id) if m.lead_id else (db.get(M.Client, m.client_id) if m.client_id else None)
    when = local_time(m.scheduled_at)
    host = ctx.user.name or "your relationship manager"
    text = (f"Hello{(' ' + rec.name) if rec else ''}, please join our video meeting \"{m.title}\" on {when} "
            f"with {host} from Darpann Investments.\n\nJoin from your phone or computer (no app needed):\n{url}")
    channel = data.get("channel") or "link"
    out: dict = {"url": url, "message": text, "expires_in_days": days}
    if channel == "whatsapp" and rec and rec.mobile:
        phone = re.sub(r"\D", "", rec.mobile)
        if len(phone) == 10:
            phone = "91" + phone
        out["whatsapp_url"] = f"https://wa.me/{phone}?text={quote(text)}"
    if channel == "email":
        to = (data.get("email") or (rec.email if rec else "") or "").strip()
        if not to:
            raise HTTPException(422, "No email address on this lead. Add one, or share the link instead.")
        body = (f"<p>Hello{(' ' + html.escape(rec.name)) if rec else ''},</p>"
                f"<p>You are invited to a video meeting <b>{html.escape(m.title)}</b> with {html.escape(host)} "
                f"on <b>{html.escape(when)}</b>.</p>"
                f'<p><a href="{url}" style="display:inline-block;background:#0f1b3d;color:#fff;padding:12px 22px;'
                f'border-radius:8px;text-decoration:none;font-weight:600">Join video meeting</a></p>'
                f"<p style=\"color:#64748b;font-size:13px\">Works in any browser on phone or computer. No app or "
                f"account needed. Allow camera and microphone when asked.</p>")
        send_email_async(to, f"Video meeting: {m.title} ({when})", body, text=text)
        out["emailed_to"] = to
    activity(db, ctx, company_id=m.company_id, lead_id=m.lead_id, client_id=m.client_id, type="meeting",
             title=f"Video meeting invite sent ({channel})", meta={"meeting_id": m.id, "channel": channel},
             is_internal=False)
    audit(db, ctx, "share", "meetings", m.id, f"Video invite ({channel})", company_id=m.company_id, request=request)
    db.commit()
    return out


# ── Guests (public, signed link) ───────────────────────────────────────────────
@public.get("/{token}")
def guest_info(token: str, db: Session = Depends(get_db)):
    m = _guest_meeting(db, token)
    rec = db.get(M.Lead, m.lead_id) if m.lead_id else (db.get(M.Client, m.client_id) if m.client_id else None)
    return {**_meeting_info(db, m), "guest_name": rec.name if rec else None,
            "enabled": bool(settings.livekit_url and settings.livekit_api_key)}


@public.post("/{token}/join")
def guest_join(token: str, request: Request, data: dict = Body(default={}), db: Session = Depends(get_db)):
    _guest_limit.hit(f"{client_ip(request)}:{token[-16:]}", "Too many attempts. Please wait a few minutes.")
    m = _guest_meeting(db, token)
    if m.status in CLOSED:
        raise HTTPException(409, f"This meeting is {m.status.lower()}.")
    if m.scheduled_at and utcnow() < m.scheduled_at - GUEST_EARLY:
        raise HTTPException(425, f"This meeting opens an hour before it starts ({local_time(m.scheduled_at)}).")
    name = re.sub(r"\s+", " ", str(data.get("name") or "")).strip()[:60]
    if len(name) < 2:
        raise HTTPException(422, "Please enter your name")
    out = livekit_token(m, f"g-{secrets.token_hex(4)}", name, host=False)
    notify(db, m.host_id, f"{name} joined your video meeting", f"{m.title} · {local_time(m.scheduled_at)}",
           type="meeting_update", link=f"/meet/{m.id}", company_id=m.company_id)
    db.commit()
    return {**out, "meeting": _meeting_info(db, m)}
