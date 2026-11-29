# Guguk Game — Apinator connection test

1. Extract this ZIP.
2. Open `apinator-test.html` in Chrome while online.
3. The page connects to the Apinator app in the `eu` cluster and subscribes to the public channel `guguk-game-connection-test`.
4. In the Apinator dashboard, publish a test event named `guguk-test-event` to that exact channel. The browser log should show it.

This is a connectivity smoke test only. It does NOT yet enable real multiplayer. Apinator client-to-client events require private/presence channels, which require a secure server-side channel-auth endpoint. Do not put the Apinator App Secret in browser code. The game's existing online mode remains `mock` so existing gameplay is not accidentally switched to an unfinished backend. Firebase URL/project config is preserved.

App key and EU cluster are configured in `online/config.js` and `apinator-test.html`. If the app key ever needs rotating, update both locations.
