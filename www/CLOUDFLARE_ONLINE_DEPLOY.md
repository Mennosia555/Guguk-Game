# Guguk Game — Cloudflare Quick Match deployment

This build supports Quick Match plus **Private Rooms and Play with Friends** for two signed-in players.
It uses Firebase Authentication for account identity, a Cloudflare SQLite-backed Durable Object for queue/match state, and Apinator private channels for live gameplay messages.

## Free-plan note

This is designed for the Cloudflare Workers Free plan and Firebase Spark plan, but free plans have daily usage limits. Cloudflare currently lists 100,000 Durable Object requests/day, 13,000 GB-s/day, 5 million SQLite row reads/day and 100,000 SQLite row writes/day for the free tier. Apinator advertises 500 concurrent connections and 500,000 messages/day on its free tier. If usage exceeds a free allowance, requests may stop working until the limit resets. No plan is unlimited.

## Before deploying

- Keep Firebase on Spark. Do not enable billing or upgrade to Blaze for this setup.
- Keep the Apinator App Secret only in Cloudflare as a Secret named `APINATOR_SECRET`.
- The Firebase Web API key and Apinator App Key are public client configuration values; the App Secret is not.

## Deploy the Worker update

The current deployed Worker is only the old channel-auth endpoint. This project now requires a Durable Object binding and a SQLite migration, so simply pasting the old `worker.js` without the binding is not enough.

1. In Cloudflare, open **Workers & Pages** and select `guguk-game-auth`.
2. Update the Worker source with `cloudflare/worker.js`.
3. The included `wrangler.toml` already defines the `MATCHMAKER` binding, SQLite migration, Firebase Web API key, and public Apinator key. The App Secret is deliberately not included.
4. Add the Durable Object binding:
   - Variable name: `MATCHMAKER`
   - Durable Object class: `GugukMatchmaker`
   - Create a new SQLite-backed Durable Object namespace if prompted.
5. Add the migration tag `v1` creating SQLite class `GugukMatchmaker` (the included `wrangler.toml` contains the exact configuration).
6. Confirm these variables/secrets exist:
   - `FIREBASE_API_KEY` (existing Firebase Web API key)
   - `APINATOR_APP_KEY` (public Apinator key)
   - `APINATOR_SECRET` (Secret; never paste it into source or chat)
7. Deploy the Worker. Its URL must remain `https://guguk-game-auth.gugukgame.workers.dev` because the game config points there.

**Recommended Windows deployment:** open PowerShell in the extracted project folder, run `npx wrangler login` once, then `npx wrangler deploy`. Wrangler reads the included `wrangler.toml` and applies the SQLite migration. If prompted to install Wrangler, allow the install. If `APINATOR_SECRET` is missing after deploy, run `npx wrangler secret put APINATOR_SECRET` and paste the secret directly into the terminal prompt (never into chat).

If you use the dashboard instead, configure the same binding and SQLite migration exactly as shown in `wrangler.toml`. Do not create a KV-backed namespace; Workers Free supports SQLite-backed Durable Objects.

## Test

1. Open the game on two different devices or two separate browsers.
2. Sign in with two different Guguk Game accounts. Guests are rejected in real online mode.
3. Open Multiplayer and choose Quick Match on both devices.
4. Both should leave the queue and show the opponent-found countdown.
5. Complete the ready/loading flow and check that the game starts on both devices.

## Private rooms and friends

- Both players must be signed in and have public profiles.
- To use **Private Room**, one player creates a room and shares its six-character code. The other enters the code and joins.
- The lobby supports exactly two players. Both must press READY; only the host can start.
- To use **Play with Friends**, add each other through the existing Friends screen first. Both players should have the Multiplayer menu open so presence is current.
- The host can invite an online friend from the friends list. The recipient can accept or decline the invitation banner.
- Invitations expire after 60 seconds. A room closes if its host leaves.

The game still keeps its local save and account UI. The online service supports Quick Match, six-character private rooms, two-player room lobbies, ready checks, host-only start, friend invitations, accept/decline, and online presence. Rematches, remote stats/history and ranked matchmaking remain unavailable.

## Troubleshooting

- `WORKER_NOT_CONFIGURED`: check the `MATCHMAKER` binding and Worker variables.
- `AUTH_REQUIRED` / `INVALID_FIREBASE_TOKEN`: sign in again; verify `FIREBASE_API_KEY`.
- `APINATOR_NOT_CONFIGURED`: check the Apinator key and secret bindings.
- `NOT_A_MATCH_MEMBER`: make sure the match was created by this updated Worker, not by mock mode or the old endpoint.
- If the Worker returns `METHOD_NOT_ALLOWED` in a browser address bar, that is expected for a GET. The game sends authenticated POST requests.
