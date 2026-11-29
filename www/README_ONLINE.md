# Guguk Online Multiplayer (client side)

## Run it
`node server.js` then open `http://localhost:47800/` in TWO tabs; add `?devuser=Alice` / `?devuser=Bob` to the
addresses (own identity, never overwrites the real save). MULTIPLAYER -> QUICK MATCH in both, or PRIVATE ROOM.
Android: copy the `online/` folder next to `index.html` in `assets/`. The game works without the folder (falls back to LAN menu).
Tests: `node tests/network.test.js` (simulated clients), `python3 tests/browser-two-tabs.py` (needs Playwright + server running).

## Architecture
`ui.js` -> `SessionManager` -> services (`auth, matchmaking, rooms, friends, matches, realtime, results`) -> backend (`mock` | `firebase` | `cloudflare`).
`game-bridge.js` reuses the existing PvP code (authority sim + guest renders snapshots) through hooks in index.html.
Authority = seat 0, chosen by the server. Server decides pairing, seats, unique rooms, duplicate guard, forfeits; results need both
players to agree (verified) else unverified/disputed. Disconnect: opponent away -> fight paused -> 20 s grace -> server forfeit.
Own drop -> auto reconnect. Guest reload -> resumes; authority reload -> forfeit.

## Current real online build

- Quick Match pairs two signed-in accounts across devices.
- Cloudflare Durable Objects store the queue and match state.
- Apinator private channels carry live game messages.
- The Cloudflare App Secret stays in Worker Secrets. Never put it in the APK, source files, or chat.
- Private rooms, friend invitations, and live friend presence are enabled in this build. Rematches, server-side stats/history, and Ranked remain unavailable.
- The client-side authority model is not cheat-proof; this mode should remain casual.

See `CLOUDFLARE_ONLINE_DEPLOY.md` for deployment and testing. The Cloudflare Free plan and Apinator free tier have daily limits; this is not unlimited hosting.
