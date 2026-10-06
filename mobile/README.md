# Darpann CRM – Android & iOS app

React Native (Expo SDK 57, Expo Router) app for the sales team. It talks to the same FastAPI backend as the
web CRM (`https://darpanninvestmentscom.vercel.app` by default).

## What's in the app
- **Sign in** with a one-time email code (no password). Codes only work on the phone that requested them;
  the session token is kept in the Keychain / Android Keystore (expo-secure-store) and lasts 30 days.
- **Home** – today's follow-ups, overdue items, new/hot leads, visits, meetings, pipeline, recent leads.
- **Leads** – search, status filters with counts, overdue filter, one-tap Call / WhatsApp, infinite scroll, add lead
  (with duplicate warning).
- **Lead details** – Call, WhatsApp (with your message template), SMS, Email (all logged on the timeline),
  change status, add note, schedule / complete follow-ups, full timeline.
- **Follow-ups** – Overdue / Due now / Later today / Upcoming, mark done with outcome, reschedule.
- **Schedule** – today's and upcoming site visits and meetings; record outcomes, open map / meeting link.
- **Notifications** – in-app list plus **Firebase push notifications** that open the right screen.

## Run it
```bash
npm install
npx expo run:ios        # iPhone simulator (needs Xcode)
npx expo run:android    # Android emulator / phone (needs Android SDK)
EXPO_PUBLIC_API_URL=http://<your-mac-ip>:3000 npx expo run:ios   # against a local CRM
```

## Push notifications (Firebase)
In the Firebase console (project `darpann-investments`) → Project settings → **Add app**:
1. **Android** – package name `com.darpanninvestments.crm` → download `google-services.json` into this folder.
2. **iOS** – bundle ID `com.darpanninvestments.crm` → download `GoogleService-Info.plist` into this folder.
   Then Project settings → Cloud Messaging → **Apple app configuration → upload your APNs Auth Key (.p8)**
   (Apple Developer account → Keys → Apple Push Notifications service).
3. Rebuild the app. `app.config.ts` detects the files and turns push on automatically.

Both files are git-ignored. For cloud builds, upload them as EAS file environment variables.

## Release builds (EAS)
```bash
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview      # installable APK for testing
npx eas-cli@latest build --platform all --profile production       # Play Store (.aab) + App Store builds
npx eas-cli@latest submit --platform all                            # upload to the stores
```
Publishing needs a **Google Play Console** account ($25 one-time) and an **Apple Developer Program**
membership ($99/year).
