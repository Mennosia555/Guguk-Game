# Guguk Game – Account system setup (5 minutes)

Accounts = **Firebase Authentication (email + password)** + **Cloud Firestore cloud save**.
It talks to Firebase through its REST API, so there is **no SDK/CDN** and it works in a normal browser,
with `node server.js`, and inside the Android WebView (`file://`). If the player is offline or not signed in,
the game works exactly as before (guest mode, save stays in localStorage).

## 1. Create the Firebase project
1. https://console.firebase.google.com → **Add project**.
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable**.
3. **Build → Firestore Database → Create database** (production mode, any region).
4. Firestore → **Rules** tab → paste the contents of `firestore.rules` → **Publish**.
5. **Project settings (gear) → General → Your apps → Web app (</>)** → register → copy `apiKey` and `projectId`.

## 2. Put the keys in the game
Open `index.html`, search for `FIREBASE_CONFIG` (near the end of the file) and replace:
```js
const FIREBASE_CONFIG={apiKey:"AIza...",projectId:"my-guguk-game"};
```
(The apiKey is not a secret; the security rules above are what protect player data.)
Optional: in Google Cloud Console → Credentials, restrict that key to the *Identity Toolkit API*,
*Token Service API* and *Cloud Firestore API*. Don't use "Android app" or "HTTP referrer" restrictions: WebView/file:// requests would be blocked.

## 3. Android
`MainActivity.kt` already got `allowUniversalAccessFromFileURLs = true` (needed for the REST calls). `INTERNET` permission was already in the manifest.

## How it behaves
- **☁ icon** (main menu, bottom right) or **Settings → ACCOUNT** opens the account screen: sign in, create account, sync now, sign out, reset password, delete account.
- Save is uploaded automatically ~20 s after it changes, when the app goes to background, and when internet returns. Never during a fight/dodge run.
- New device + existing account → cloud save loads automatically.
- Guest progress + existing cloud progress that differ → a dialog asks **USE CLOUD / USE THIS DEVICE / LATER**. Nothing is overwritten silently (the previous local save is kept as `guguk_save_v2_bak`).
- A brand-new/empty save never overwrites a cloud save.
- Settings → RESET PROGRESS also erases the cloud copy when signed in.
- EXPORT/IMPORT SAVE still work.

## Honest notes
- I could not test against a real Firebase project here (no network). The logic was tested against a mocked Firebase server; do one real sign-up on your side first.
- Saves are trusted from the client (single-player game), so a determined player could edit their own save. Fine for a personal progress save; a leaderboard would need server-side validation.
- Google/Apple sign-in is not included: it needs OAuth redirects that don't work inside a plain WebView. Email + password does.

---

# Friends system (new)

Friends build on the account system above, so they need **a signed-in account** and the **same Firebase project**. Nothing else to install.

## ONE REQUIRED STEP: re-publish the Firestore rules
`firestore.rules` was extended (new collections `profiles`, `codes`, `requests`, `friendships`).
Firebase console → Firestore Database → **Rules** → paste the whole new `firestore.rules` → **Publish**.
Until you do, the Friends screen shows "Cloud access denied (check Firestore rules)". The old `users` rule is unchanged, so cloud saves keep working.

## How it works for players
- **Menu → 👥 icon** (bottom right, next to ☁), or **Profile → 👥 FRIENDS**.
- First time: **CREATE PUBLIC PROFILE** (opt-in). It publishes name, level, title, avatar, stats and the list of owned Guguks. Email and save data are never shared.
- **ADD FRIEND tab**: your 6-character **friend code** (COPY CODE), **ENTER A FRIEND'S CODE**, or **SEARCH BY NAME** (matches the start of a name).
  Both open the other player's **profile** first, where you tap **ADD FRIEND**.
- **REQUESTS tab**: accept / decline incoming, cancel outgoing. A red badge on the menu 👥 icon shows pending requests.
- **FRIENDS tab**: friends with online status (online = seen in the last ~6 min), tap a row to open their profile (stats, mastery, trophies, Dodge best, full Guguk collection by rarity).
- A profile has **REMOVE FRIEND** / **ACCEPT** / **DECLINE** / **CANCEL REQUEST** as fits the relationship.
- **LAN lobby**: if both players are signed in, the opponent's card has a **👤 PROFILE** button, so you can look them up and add them.
- **HIDE MY PROFILE** (ADD FRIEND tab) deletes your public profile, code, friendships and pending requests. Deleting your account does the same.

## Data model (Firestore)
| Collection / doc | Purpose |
|---|---|
| `profiles/{uid}` | public profile: name, nameLower, code, level, seen, `p` (JSON stats). Readable by any signed-in player |
| `codes/{CODE}` | friend code → uid (get only, no listing) |
| `requests/{toUid}_{fromUid}` | pending request, visible only to the two players |
| `friendships/{uidA}_{uidB}` | sorted pair; created by the player who accepted (the request must exist) |

Profile is re-published automatically ~every minute while playing and only when something changed (plus a ~2.5 min heartbeat for "online"). Limit: 50 friends.

## Honest notes
- Tested here against a **mocked** Firebase server with two simulated players (create profile, add by code, request, accept, list, view profile, name search, remove, hide). I could **not** test the real security rules (no Firebase emulator/network here), so do one real run with two accounts after publishing the rules.
- Profile stats are client-written, like the save itself: a determined player could fake their own numbers. Fine for friends; don't use them for competitive rankings.
- "Online" uses each device's clock, so a badly wrong phone clock can show a wrong status.
- Any signed-in player who has created a profile can be found by name search (that's what makes search work). Players who don't want that can simply not create a profile, or hide it.
- No chat, no blocking, no "invite to match" yet.
