from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db import M, get_db, to_dict
from ..security import Ctx, get_ctx
from ..services import push
from ..services.core import audit

router = APIRouter(prefix="/api/push", tags=["push"])


@router.get("/config")
def push_config(ctx: Ctx = Depends(get_ctx)):
    cfg = push.web_config()
    return {"enabled": bool(cfg), **(cfg or {}), "types": push.ALL_TYPES}


@router.get("/devices")
def my_devices(db: Session = Depends(get_db), ctx: Ctx = Depends(get_ctx)):
    rows = db.scalars(select(M.PushDevice).where(M.PushDevice.user_id == ctx.id).order_by(M.PushDevice.last_seen_at.desc()))
    return [{k: v for k, v in to_dict(r).items() if k != "token"} | {"token_tail": r.token[-8:]} for r in rows]


@router.post("/devices")
def register_device(request: Request, token: str = Body(..., embed=True, min_length=20, max_length=512),
                    platform: str | None = Body(None, embed=True), kind: str = Body("web", embed=True),
                    db: Session = Depends(get_db), ctx: Ctx = Depends(get_ctx)):
    if not push.web_config():
        raise HTTPException(400, "Push notifications are not configured on the server")
    push.register(db, ctx.id, token, platform, request.headers.get("user-agent"), kind)
    audit(db, ctx, "push_register", "users", ctx.id, f"Enabled push on {platform or 'a device'}", request=request)
    db.commit()
    return {"ok": True}


@router.delete("/devices")
def unregister_device(token: str = Body(..., embed=True, max_length=512), db: Session = Depends(get_db),
                      ctx: Ctx = Depends(get_ctx)):
    db.execute(delete(M.PushDevice).where(M.PushDevice.token == token, M.PushDevice.user_id == ctx.id))
    db.commit()
    return {"ok": True}


@router.post("/test")
def send_test(db: Session = Depends(get_db), ctx: Ctx = Depends(get_ctx)):
    res = push.push_to_user(db, ctx.id, "Test notification", "Push notifications are working on this device.",
                            "/notifications", "test", wait=True)
    if res.get("error"):
        raise HTTPException(400, res["error"])
    if not res.get("sent") and not res.get("failed"):
        raise HTTPException(400, "No device is registered for push yet. Enable push on this device first.")
    return res


@router.delete("/devices/{device_id}")
def remove_device(device_id: int, db: Session = Depends(get_db), ctx: Ctx = Depends(get_ctx)):
    n = db.execute(delete(M.PushDevice).where(M.PushDevice.id == device_id, M.PushDevice.user_id == ctx.id)).rowcount
    db.commit()
    if not n:
        raise HTTPException(404, "Device not found")
    return {"ok": True}
