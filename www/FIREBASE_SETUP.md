# Connecting Firebase to Guguk Online (step by step)

Your account system already uses Firebase Auth + Firestore (project `gugukgame`). Online multiplayer
adds a Realtime Database, Cloud Functions and a few Firestore collections. Nothing in the game UI changes:
you implement the `firebase` backend and flip one setting.

## 0. What is already done / what is not
Done and tested (mock): UI, session manager, matchmaking client, rooms, friends/invites, realtime sync layer,
results manager, reconnect logic. NOT done: everything in `online/firebase-backend.js` (skeleton) and
`firebase/functions/index.js` (partial, untested).

## 1. Prerequisites
1. Firebase console -> upgrade to the **Blaze** plan (Cloud Functions need it; free quota is generous).
2. Install the CLI: `npm i -g firebase-tools`, then `firebase login` and `firebase init` in this folder
   (choose Functions, Firestore, Realtime Database; keep existing rules files).

## 2. Realtime Database
1. Console -> Build -> Realtime Database -> Create (pick a region near your players).
2. Copy the URL into `online/config.js -> firebase.databaseURL`.
3. Publish `firebase/database.rules.json` (`firebase deploy --only database`).
4. Functions must write `matchPlayers/{matchId}/{uid} = seat` when a match is created (Admin SDK) - the rules use it.

## 3. Firestore rules
Append the blocks from `firebase/firestore.online.rules` to your existing `firestore.rules`
(keep the old rules!) and publish. Clients can then only READ online documents; only functions write them.

## 4. Cloud Functions
1. `cd firebase/functions && npm install`
2. Finish `index.js`: port the remaining functions from `online/mock-backend.js` (`FN` table): roomCreate, roomJoin,
   roomLeave, roomSetReady, roomSetLoadout, roomSetArena, roomStart, inviteSend, inviteRespond, matchSetLoadout,
   matchReady, matchRematch, matchLeave, plus the stale/forfeit rules of `purge()` in `housekeeping`.
   Update `playerStats` in `reportResult` when a result is verified.
   Take name/avatar/level from `profiles/{uid}` instead of the client.
3. `firebase deploy --only functions`

## 5. Implement `online/firebase-backend.js`
Replace each `NC`/`NCP` stub (comments say which SDK call). Easiest route without a bundler: add the Firebase
compat scripts (app, auth, firestore, database, functions) to `index.html`, initialise with the apiKey/projectId already
in `FIREBASE_CONFIG`, and sign in the SDK with the existing session token
(`signInWithCustomToken` is NOT needed: use `firebase.auth().signInWithCredential` or switch the account module to the SDK;
simplest is to let the SDK own sign-in and have `gugukAcct` read from it).
`realtime.open()` returns an object with `send(env)`, `onMessage(cb)`, `onConnection(cb)`, `reconnect()`, `close()` -
see `MockRaw` in `mock-backend.js` for the exact behaviour. `SyncChannel` then adds ordering, validation and heartbeat.
Run `GugukOnline.assertServices()` (done automatically) - it lists any missing method.

## 6. Switch on
`online/config.js`: `mode: 'firebase'`. Guests are refused (AUTH_REQUIRED) - players must be signed in
(or add Anonymous Auth and relax `requireSignIn`).

## 7. Test with two real accounts on two devices
Quick Match, cancel, timeout, private room, invite, kill Wi-Fi on one device mid-fight (expect: pause, 20 s grace, forfeit),
reload the guest mid-fight (expect: resume), result "verified" on both.

## 8. Before Ranked
Do NOT enable ranked with this architecture: one client simulates the fight. Needs a dedicated authoritative server
(Node/Colyseus on Cloud Run) running the same fight rules; keep `reportResult` for non-ranked play.
