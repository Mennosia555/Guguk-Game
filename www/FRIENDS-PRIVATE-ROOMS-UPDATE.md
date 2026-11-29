# Guguk Game — Friends & Private Rooms update

This update enables the existing Play with Friends and Private Room UI against the Cloudflare Durable Object backend.

## Included
- Six-character private room creation and joining
- Two-player room cap
- Live room polling and member presence/ready state
- Host-only arena selection and match start
- Friend invite/challenge creation
- Incoming invitation polling and accept/decline
- Online/in-room/in-match presence from authenticated heartbeats
- Room returns to the lobby after the match is completed or left
- Host departure closes the room; guest departure frees the second seat

## Deploy
From `guguk_work` run:

```powershell
npx wrangler deploy
```

Keep the existing `APINATOR_SECRET` secret in Cloudflare. Do not paste it into source code or chat. The existing Firebase Auth and Apinator configuration are reused.

## Test
```powershell
node tests/worker-matchmaking.test.mjs
node tests/network.test.js
```

Both tests passed in the packaged source. Real two-device friend invitation and private-room testing still needs to be performed after deployment.
