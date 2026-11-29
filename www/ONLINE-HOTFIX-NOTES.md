# Guguk Game online hotfix — 29 November 2026

## What changed
- Cloudflare Worker now accepts Apinator's opaque socket ID formats safely (while still validating length and allowed characters), rather than rejecting every socket ID that is not strictly `digits.digits`.
- The auth endpoint accepts the documented snake_case payload and the equivalent camelCase field names.
- A rejected private-channel authorization is now treated as a terminal auth failure in the game client. The client stops its 2-second reconnect loop instead of spamming reconnect/subscription errors.
- Quick Match ticket polling now explicitly stops on `matched`, `timeout`, or `cancelled`, in addition to the existing MatchmakingService unsubscribe. The Durable Object removes both players from the queue when it creates a match.

## Deploy
From the `guguk_work` folder:

```powershell
npx wrangler deploy
```

The deployment should keep the existing `MATCHMAKER` binding and secrets. If Wrangler asks whether to override dashboard configuration, this project keeps the Worker configuration in `wrangler.toml`; verify the listed bindings before confirming.

## Test
1. Deploy the Worker.
2. Open the game in two separate browser sessions and sign in with two different accounts.
3. Start Quick Match in both sessions.
4. Confirm each side reaches the match countdown and the console does not repeat `Apinator subscription error`.

The existing automated network and Worker matchmaking tests pass. A real two-device Apinator subscription still needs to be verified after deployment.
