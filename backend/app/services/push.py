"""Firebase Cloud Messaging web push.

Every in-app notification (services.core.notify) is also pushed to the user's registered browsers/phones.
Messages are data-only so our own service worker (frontend/public/firebase-messaging-sw.js) renders them
consistently, including when the CRM tab is closed."""
import base64
import json
import logging
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import delete, select

from ..config import settings
from ..db import M, SessionLocal, utcnow

log = logging.getLogger("crm.push")
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="push")
_app = None

ALL_TYPES = ["new_lead", "assignment", "followup_reminder", "escalation", "visit_reminder", "meeting_reminder",
             "status", "conversion", "form_submission", "import"]


def web_config() -> dict | None:
    """Public Firebase web config for the browser, or None when push isn't configured."""
    s = settings
    if not (s.firebase_api_key and s.firebase_project_id and s.firebase_messaging_sender_id and s.firebase_app_id
            and s.firebase_vapid_key and s.firebase_service_account):
        return None
    return {
        "config": {"apiKey": s.firebase_api_key, "authDomain": s.firebase_auth_domain or f"{s.firebase_project_id}.firebaseapp.com",
                   "projectId": s.firebase_project_id, "messagingSenderId": s.firebase_messaging_sender_id,
                   "appId": s.firebase_app_id},
        "vapidKey": s.firebase_vapid_key,
    }


def _firebase():
    global _app
    if _app is None:
        import firebase_admin
        from firebase_admin import credentials
        raw = settings.firebase_service_account.strip()
        info = json.loads(raw if raw.startswith("{") else base64.b64decode(raw).decode())
        _app = firebase_admin.initialize_app(credentials.Certificate(info), name="crm")
    return _app


def user_wants_push(user, type: str) -> bool:
    types = (user.preferences or {}).get("push_notifications") if user else None
    return type in (ALL_TYPES if types is None else types) or type not in ALL_TYPES


def _send(tokens: list[str], title: str, body: str, link: str | None, type: str) -> dict:
    """Send to tokens; prune tokens Firebase reports as dead. Runs in its own DB session."""
    from firebase_admin import messaging
    url = link if (link or "").startswith("http") else f"{settings.app_url}{link or '/'}"
    msg = messaging.MulticastMessage(
        tokens=tokens,
        data={"title": title[:200], "body": (body or "")[:500], "link": url, "type": type, "tag": f"{type}"},
        # our service worker opens data.link on click (Firebase's fcm_options.link would also require https)
        webpush=messaging.WebpushConfig(headers={"Urgency": "high", "TTL": "86400"}),
    )
    res = messaging.send_each_for_multicast(msg, app=_firebase())
    dead = [t for t, r in zip(tokens, res.responses) if not r.success and isinstance(
        r.exception, (messaging.UnregisteredError, messaging.SenderIdMismatchError))]
    if dead:
        db = SessionLocal()
        try:
            db.execute(delete(M.PushDevice).where(M.PushDevice.token.in_(dead)))
            db.commit()
        finally:
            db.close()
    for t, r in zip(tokens, res.responses):
        if not r.success and t not in dead:
            log.warning("Push to %s… failed: %s", t[:12], r.exception)
    return {"sent": res.success_count, "failed": res.failure_count, "removed": len(dead)}


def _safe_send(*args) -> dict:
    try:
        return _send(*args)
    except Exception as e:  # noqa: BLE001 – a push failure must never break the request
        log.error("Push failed: %s", e)
        return {"sent": 0, "failed": len(args[0]), "removed": 0, "error": str(e)[:200]}


def push_to_user(db, user_id: int, title: str, body: str = "", link: str | None = None, type: str = "info",
                 wait: bool = False) -> dict:
    if not web_config():
        return {"sent": 0, "failed": 0, "removed": 0, "error": "Push notifications are not configured"}
    user = db.get(M.User, user_id)
    if not user or not user.is_active or not user_wants_push(user, type):
        return {"sent": 0, "failed": 0, "removed": 0}
    tokens = list(db.scalars(select(M.PushDevice.token).where(M.PushDevice.user_id == user_id)))
    if not tokens:
        return {"sent": 0, "failed": 0, "removed": 0}
    if wait or settings.on_vercel:  # serverless: finish before the function returns
        return _safe_send(tokens, title, body, link, type)
    _pool.submit(_safe_send, tokens, title, body, link, type)
    return {"queued": len(tokens)}


def register(db, user_id: int, token: str, platform: str | None, user_agent: str | None):
    dev = db.scalar(select(M.PushDevice).where(M.PushDevice.token == token))
    if dev:  # same browser, possibly a different user now signed in
        dev.user_id, dev.last_seen_at, dev.failed_at = user_id, utcnow(), None
    else:
        db.add(M.PushDevice(user_id=user_id, token=token, platform=(platform or "")[:32] or None,
                            user_agent=(user_agent or "")[:500] or None))
