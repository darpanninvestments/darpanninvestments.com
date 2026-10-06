# Darpann Investments – Real Estate CRM

Multi-company real-estate CRM: leads → follow-ups → visits/meetings → booking → client onboarding,
with projects, inventory, documents, forms, imports/exports, reports, notifications and full RBAC.

| Layer | Tech |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, Tailwind v4, TanStack Query, Recharts |
| API | Python 3.12+ · FastAPI · SQLAlchemy 2 (reflects the Prisma-managed tables) |
| Database | TiDB Cloud (MySQL-compatible) · schema owned by **Prisma** |
| Email | Gmail SMTP (app password) – password-reset OTPs, welcome mails, reminders, lead emails |

```
database/   prisma/schema.prisma  ← single source of truth for tables
backend/    FastAPI app (app/), seed.py
frontend/   Next.js app (src/app/(app) = signed-in pages, src/app/f/[slug] = public forms)
.env        secrets (git-ignored) – see .env.example
```

## First-time setup

```bash
# 1. Database schema → TiDB
cd database && npm install && npm run db:push

# 2. API
cd ../backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python seed.py                     # roles, permissions, super admin, masters (idempotent)
.venv/bin/uvicorn app.main:app --port 8000 --reload --reload-dir app

# 3. Web
cd ../frontend && npm install && npm run dev  # http://localhost:3000
```

The browser only talks to Next.js; `/api/*` is rewritten to FastAPI (`BACKEND_URL`, default
`http://127.0.0.1:8000`), so the httpOnly session cookie is first-party. API docs: `http://localhost:8000/api/docs`.

## Changing the schema
Edit `database/prisma/schema.prisma` → `npm run db:push` (from `database/`) → restart the API.
SQLAlchemy reflects tables at startup, so no Python model changes are needed for new columns.

## Sign-in & security
* **Passwordless:** users sign in with a 6-digit code emailed via Gmail SMTP (`PASSWORD_LOGIN_ENABLED=false`, the default).
  Codes expire in 10 minutes, are single-use, allow 5 tries, and only work in the browser that requested them.
* New-device sign-ins trigger an alert email; sessions end after `SESSION_IDLE_MINUTES` (default 240) of inactivity.
* Rate limits: 3 codes per account / 15 min, 60 per IP / hour, 20 code checks per IP / 10 min (in-process – use Redis
  if you run several API instances).
* **Emergency access** (email outage): `cd backend && .venv/bin/python login_code.py user@company.com` prints a
  10-minute code; enter the email on the login page, click "Email me a code", then type the printed code. It is audit-logged.
* CSRF origin check, CSP / anti-clickjacking headers, sandboxed file downloads, HTML-escaped emails and
  formula-safe Excel/CSV exports are built in. Set `ENVIRONMENT=production` in production (hides API docs, HSTS, secure cookies).

## Roles & access
System roles (editable in **Roles & Permissions**): Super Admin › CRM Admin › Company Admin › Manager › Team Lead › Agent.
Each role has, per module and action, a data scope: `all › company › team › own › none`.
"Team" = the user, everyone reporting to them (recursively) and members of teams they lead/manage.
Re-apply defaults for system roles: `.venv/bin/python seed.py --reset-permissions`.

## Integrations
* **Incoming leads webhook** – `POST /api/public/leads` with header `X-API-Key` (generate in Settings → Integrations).
  Body: one object or an array `{name, mobile, email, source, project, campaign, external_id, …}`; idempotent on `external_id`.
  Point Meta Lead Ads / Google Ads lead forms (via Zapier/Make/your server) at this endpoint.
* **Website forms** – build in Forms, share the hosted link / QR, or embed the iframe snippet.
* **WhatsApp** – one-click WhatsApp uses `wa.me` deep links with templates and is logged on the timeline.
  Per-user QR (WhatsApp-Web style) sessions are Phase 2 and need a separate session service.
* **Reminders/escalations** – a background loop in the API sends in-app + email reminders for follow-ups,
  visits and meetings, and escalates overdue follow-ups to the TL/manager (Settings → Automation).

## Push notifications (Firebase Cloud Messaging)
Every in-app notification (new lead, assignment, follow-up / visit / meeting reminders, escalations, conversions,
form submissions, imports) is also sent as a web push to each device the user turned push on for.

1. Create a Firebase project → **Add app → Web**. Copy the config values into `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`,
   `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`.
2. Project settings → **Cloud Messaging → Web Push certificates → Generate key pair** → `FIREBASE_VAPID_KEY`.
3. Project settings → **Service accounts → Generate new private key** → put the JSON (or its base64) in
   `FIREBASE_SERVICE_ACCOUNT`. This is a secret – never commit it.
4. Restart / redeploy. Users turn push on in **Profile → Notifications** (or the banner shown once after sign-in),
   pick which notification types they want, and can test with **Send test**.

Notes: works in Chrome, Edge, Firefox and Safari on desktop and Android. On iPhone/iPad (iOS 16.4+) the user must first
**Share → Add to Home Screen** and open the CRM from that icon. Signing out removes the device; dead tokens are cleaned
up automatically.

## Video meetings (Darpann Meet)
Online meetings have a built-in WebRTC video call on the web CRM, the Android app and the iOS app. Leads and clients
join from a guest link in any browser (no account, no app). Audio/video goes through [LiveKit](https://livekit.io),
an open-source WebRTC media server; the CRM only issues short-lived join tokens.

- **Staff:** Meetings → an online meeting → **Video call** (web opens `/meet/<id>`; app: Schedule → **Video call**).
  Leaving the "External meeting link" empty uses Darpann Meet.
- **Guests:** **Invite** → WhatsApp / email / copy link. The `/join/<token>` link is signed, works until 2 days after
  the meeting, opens 1 hour before the start time and stops working for cancelled or completed meetings. The host gets
  a notification when a guest joins.
- **Features:** camera/mic preview, mute, video on/off, camera flip (app), screen sharing and chat (web), active speaker,
  adaptive quality.

Setup: create a free project at **cloud.livekit.io** → Settings → **API keys** → create a key, then set
`LIVEKIT_URL` (`wss://<project>.livekit.cloud`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (secret, never commit).
To run your own server instead, install LiveKit on a VPS, use its URL/keys, and set `NEXT_PUBLIC_LIVEKIT_HOST` to its
host name so the browser is allowed to connect. Local development: `brew install livekit && livekit-server --dev`, then
`LIVEKIT_URL=ws://127.0.0.1:7880`, `LIVEKIT_API_KEY=devkey`, `LIVEKIT_API_SECRET=secret`.

## Deploy to Vercel
One Vercel project, two **Services** (see `vercel.json`): `frontend` (Next.js) and `backend` (FastAPI).
`/api/*` goes to the backend, everything else to the frontend, functions run in Singapore (`sin1`) next to TiDB.

1. Vercel → Add New → Project → import `darpanninvestments/darpanninvestments.com`, keep Root Directory `./`.
2. Storage → Create → **Blob** (access: *Private*) → connect it to the project. Make sure the project has
   `BLOB_READ_WRITE_TOKEN` (Store → Settings → copy the read-write token into the project's environment variables
   if it was not added automatically). Without it, uploaded documents are lost between requests.
3. Project → Settings → Environment Variables (Production + Preview):

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | TiDB URL (same as local `.env`) |
   | `JWT_SECRET` | new random string, 48+ characters |
   | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM_NAME` | Gmail settings |
   | `ENVIRONMENT` | `production` |
   | `PASSWORD_LOGIN_ENABLED` | `false` |
   | `APP_URL` | your public URL, e.g. `https://crm.darpanninvestments.com` (optional – defaults to the Vercel production URL) |
   | `CRON_SECRET` | random string (protects `/api/cron/reminders`) |
   | `BLOB_READ_WRITE_TOKEN` | from step 2 |
   | `FIREBASE_*` (7 variables) | see "Push notifications" above |
   | `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | see "Video meetings" above |
4. Deploy. Sign in with your email code.

**Reminders on Vercel:** there is no always-on process, so follow-up/visit/meeting reminders and escalations run
whenever someone has the CRM open (the notification bell polls every minute; a database lock guarantees each runs once).
For reminders when nobody is online, call `GET https://<your-domain>/api/cron/reminders` with header
`Authorization: Bearer <CRON_SECRET>` every 5 minutes – Vercel Cron on the Pro plan, or a free external scheduler
(e.g. cron-job.org). The Hobby plan only allows daily Vercel Cron jobs.

**Limits on Vercel:** uploads are capped at 4 MB per file (Vercel request-body limit); rate limits for IPs are
per instance (per-account email-code limits are enforced in the database).

## Production notes
* Set `COOKIE_SECURE=true`, a long random `JWT_SECRET`, and `APP_URL` to the public URL.
* Run the API with several workers behind a reverse proxy; keep **one** instance running the reminder loop
  (or move it to a scheduled job). Uploaded files live in `backend/uploads/` – mount persistent storage or move to S3.
* Rotate the database password and Gmail app password if they have ever been shared in plain text.
