# Cloudflare Worker — Apinator channel authorization

This is an additional backend component for Guguk Game. It does **not** replace
the existing game or switch it out of mock mode.

## Deploy

1. In Cloudflare, open **Workers & Pages** and create a Worker named
   `guguk-game-auth`.
2. Replace its starter code with `cloudflare/worker.js` and deploy.
3. Open the Worker settings and add these **Variables**:
   - `APINATOR_APP_KEY` — your public key beginning `app_`
   - `FIREBASE_API_KEY` — the Web API key from Firebase Project settings
   - `FIREBASE_PROJECT_ID` — `gugukgame`
4. Add this as a **Secret**, not a normal variable:
   - `APINATOR_SECRET` — the App Secret from the Apinator dashboard
5. Save and redeploy if Cloudflare requests it.

The App Secret must stay in Cloudflare. Do not put it in `index.html`, any
JavaScript file, an APK, GitHub, or a chat message.

## What it authorizes

Only signed-in Firebase users listed in the Firestore document
`matches/<matchId>` under the `uids` array can subscribe to
`private-match-<matchId>`.

The endpoint expects the Apinator client to send the Firebase ID token as
`Authorization: Bearer <ID_TOKEN>`. The response is the Apinator channel
signature `{ "auth": "app-key:hmac-signature" }`.

## Current limitation

The current project still uses `mode: 'mock'`. Its matchmaking, room records,
and match records are local mock data; they are not written to Firestore.
Therefore this Worker is a prepared authorization component, not a working
online multiplayer backend yet. Do not switch `mode` to `firebase` until a
real server-side match/room backend and the Apinator client transport are
implemented and tested. Firebase Cloud Functions are not used here, so this
does not require upgrading Firebase to Blaze.
