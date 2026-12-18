"""Background loop: follow-up / visit / meeting reminders and overdue escalation to TL/Manager."""
import asyncio
import logging
from datetime import timedelta

from sqlalchemy import select

from ..config import settings
from ..db import M, SessionLocal, engine, local_time, utcnow
from .core import get_setting, live_followups, notify

log = logging.getLogger("crm.scheduler")

# On Vercel the tick runs from a 15-minute schedule (vercel.json) plus whenever someone has the CRM open,
# so a reminder may go out up to this many minutes early rather than late; the message says the exact time.
LOOKAHEAD = timedelta(minutes=10)


def acquire_lock(min_interval_seconds: int = 55) -> bool:
    """Atomic compare-and-set on a settings row: only one instance runs a tick per interval."""
    from sqlalchemy import text
    with engine.begin() as c:
        # company_id 0 (never a real company) so the (company_id, key) unique index guarantees one lock row
        c.execute(text("INSERT IGNORE INTO settings (company_id, `key`, value, updated_at) "
                       "VALUES (0, 'scheduler_lock', NULL, :old)"), {"old": utcnow() - timedelta(days=1)})
        n = c.execute(text("UPDATE settings SET updated_at=:now WHERE company_id=0 AND `key`='scheduler_lock' "
                           "AND updated_at < :cutoff"),
                      {"now": utcnow(), "cutoff": utcnow() - timedelta(seconds=min_interval_seconds)}).rowcount
    return n == 1


def run_if_due() -> bool:
    """Called opportunistically (while people use the CRM) and by the cron endpoint."""
    try:
        if not acquire_lock():
            return False
    except Exception:  # noqa: BLE001
        log.exception("scheduler lock failed")
        return False
    run_once()
    return True


def run_once():
    db = SessionLocal()
    now = utcnow()
    try:
        # follow-up reminders
        for fu in db.scalars(select(M.FollowUp).where(
                M.FollowUp.status == "pending", M.FollowUp.reminder_sent_at.is_(None),
                M.FollowUp.due_at <= now + timedelta(minutes=1440) + LOOKAHEAD, M.FollowUp.due_at >= now - timedelta(hours=2),
                *live_followups())):
            if fu.due_at - timedelta(minutes=fu.reminder_minutes or 0) > now + LOOKAHEAD:
                continue
            rec = db.get(M.Lead, fu.lead_id) if fu.lead_id else db.get(M.Client, fu.client_id)
            name = rec.name if rec else "Follow-up"
            link = f"/leads/{fu.lead_id}" if fu.lead_id else f"/clients/{fu.client_id}"
            notify(db, fu.assigned_to_id, f"Follow-up due: {name}",
                   f"{fu.type.capitalize()} {rec.mobile if rec else ''} at {local_time(fu.due_at, '%I:%M %p')}\n{fu.notes or ''}",
                   type="followup_reminder", link=link, company_id=fu.company_id)
            fu.reminder_sent_at = now
        # visit / meeting reminders
        for model, owner, label, ntype in ((M.Visit, "agent_id", "Site visit", "visit_reminder"),
                                           (M.Meeting, "host_id", "Meeting", "meeting_reminder")):
            for ev in db.scalars(select(model).where(
                    model.status.in_(["Scheduled", "Confirmed", "Rescheduled"]), model.reminder_sent_at.is_(None),
                    model.scheduled_at >= now, model.scheduled_at <= now + timedelta(days=1) + LOOKAHEAD)):
                if ev.scheduled_at - timedelta(minutes=ev.reminder_minutes or 0) > now + LOOKAHEAD:
                    continue
                rec = db.get(M.Lead, ev.lead_id) if ev.lead_id else (db.get(M.Client, ev.client_id) if ev.client_id else None)
                extra = getattr(ev, "meeting_link", None) or ev.location or ""
                notify(db, getattr(ev, owner), f"{label} at {local_time(ev.scheduled_at, '%I:%M %p')}",
                       f"{rec.name if rec else ''} {rec.mobile if rec else ''}\n{extra}", type=ntype,
                       link=f"/{label.split()[-1].lower()}s", company_id=ev.company_id)
                ev.reminder_sent_at = now
        # overdue escalation (Settings → escalation: {"enabled": true, "after_hours": 4})
        companies = [c for c, in db.execute(select(M.FollowUp.company_id).where(
            M.FollowUp.status == "pending", M.FollowUp.escalated_at.is_(None), M.FollowUp.due_at < now,
            *live_followups()).distinct())]
        for cid in companies:
            cfg = get_setting(db, cid, "escalation", {"enabled": True, "after_hours": 4}) or {}
            if not cfg.get("enabled", True):
                continue
            cutoff = now - timedelta(hours=float(cfg.get("after_hours", 4)))
            overdue = list(db.scalars(select(M.FollowUp).where(
                M.FollowUp.company_id == cid, M.FollowUp.status == "pending", M.FollowUp.escalated_at.is_(None),
                M.FollowUp.due_at < cutoff, *live_followups()).limit(500)))
            by_owner: dict[int, list] = {}
            for fu in overdue:
                by_owner.setdefault(fu.assigned_to_id, []).append(fu)
                fu.escalated_at = now
            for uid, items in by_owner.items():
                user = db.get(M.User, uid)
                boss = user.reports_to_id if user else None
                if not boss and user and user.team_id:
                    team = db.get(M.Team, user.team_id)
                    boss = (team.lead_id if team and team.lead_id != uid else None) or (team.manager_id if team else None)
                if boss:
                    notify(db, boss, f"{len(items)} overdue follow-up(s) – {user.name}",
                           f"{user.name} has {len(items)} follow-up(s) overdue by more than {cfg.get('after_hours', 4)}h.",
                           type="escalation", link=f"/followups?assigned_to_id={uid}&bucket=overdue", company_id=cid)
        db.commit()
    except Exception:  # noqa: BLE001
        log.exception("scheduler tick failed")
        db.rollback()
    finally:
        db.close()


async def loop():
    while True:
        await asyncio.to_thread(run_if_due)
        await asyncio.sleep(settings.reminder_interval_seconds)

