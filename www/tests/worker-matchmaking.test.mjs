import { GugukMatchmaker } from '../cloudflare/worker.js';
const values = new Map();
const state = {
  storage: { async get(k) { return values.get(k); }, async put(k, v) { values.set(k, structuredClone(v)); } },
  blockConcurrencyWhile(fn) { return fn(); }
};
const server = new GugukMatchmaker(state);
async function call(body) {
  const response = await server.fetch(new Request('https://local.test/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }));
  const json = await response.json();
  if (!response.ok) throw new Error(json.error || 'request failed');
  return json;
}
const first = await call({ action: 'join', uid: 'test-user-a', identity: { name: 'Player A' }, data: { character: 'Guguk' } });
const second = await call({ action: 'join', uid: 'test-user-b', identity: { name: 'Player B' }, data: { character: 'Guguk 2' } });
if (second.ticket.status !== 'matched' || !second.ticket.matchId) throw new Error('Players were not paired.');
const matchId = second.ticket.matchId;
if (!(await call({ action: 'isMember', uid: 'test-user-a', data: { matchId } })).ok) throw new Error('Member check failed.');
server.data.matches[matchId].startAt = Date.now() - 1000;
await call({ action: 'ready', uid: 'test-user-a', data: { matchId } });
await call({ action: 'ready', uid: 'test-user-b', data: { matchId } });
const live = await call({ action: 'getMatch', uid: 'test-user-a', data: { matchId } });
if (live.match.status !== 'live') throw new Error('Match did not become live.');
await call({ action: 'report', uid: 'test-user-a', data: { matchId, game: 1, winnerSeat: 0, durationMs: 12000, rounds: [2, 1] } });
await call({ action: 'report', uid: 'test-user-b', data: { matchId, game: 1, winnerSeat: 0, durationMs: 12000, rounds: [2, 1] } });
const finished = await call({ action: 'getMatch', uid: 'test-user-b', data: { matchId } });
if (finished.match.status !== 'finished' || finished.match.results['1'].status !== 'verified') throw new Error('Result verification failed.');
if (!values.has('state')) throw new Error('State was not persisted.');

// Private room lifecycle + friend invitations/presence.
const host = { uid: 'host-user', identity: { name: 'Host' }, data: { kind: 'private', character: 'Guguk' } };
const guest = { uid: 'guest-user', identity: { name: 'Guest' }, data: { code: '', character: 'Guguk 2' } };
const made = await call({ action: 'roomCreate', ...host });
const code = made.room.code;
if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) throw new Error('Private room code invalid.');
guest.data.code = code;
const joined = await call({ action: 'roomJoin', ...guest });
if (joined.room.members.length !== 2) throw new Error('Room did not admit second player.');
let thirdRejected = false;
try { await call({ action: 'roomJoin', uid: 'third-user', identity: { name: 'Third' }, data: { code, character: 'Guguk 3' } }); }
catch (e) { thirdRejected = /ROOM_FULL/.test(e.message); }
if (!thirdRejected) throw new Error('Room accepted a third player.');
await call({ action: 'roomSetReady', uid: 'host-user', data: { code, ready: true } });
await call({ action: 'roomSetReady', uid: 'guest-user', data: { code, ready: true } });
const started = await call({ action: 'roomStart', uid: 'host-user', data: { code } });
if (!started.matchId) throw new Error('Host could not start the room match.');
const roomMatch = await call({ action: 'getMatch', uid: 'guest-user', data: { matchId: started.matchId } });
if (roomMatch.match.kind !== 'room' || roomMatch.match.players.length !== 2) throw new Error('Room match was not created correctly.');
server.data.matches[started.matchId].startAt = Date.now() - 1000;
await call({ action: 'ready', uid: 'host-user', data: { matchId: started.matchId } });
await call({ action: 'ready', uid: 'guest-user', data: { matchId: started.matchId } });
await call({ action: 'report', uid: 'host-user', data: { matchId: started.matchId, game: 1, winnerSeat: 0, durationMs: 10000 } });
await call({ action: 'report', uid: 'guest-user', data: { matchId: started.matchId, game: 1, winnerSeat: 0, durationMs: 10000 } });
const reopened = await call({ action: 'watchRoom', uid: 'host-user', data: { code } });
if (!reopened.room || reopened.room.status !== 'open') throw new Error('Room did not reopen after match completion.');

// A separate online friend can be invited to a friend room.
const inviterRoom = await call({ action: 'roomCreate', uid: 'inviter-user', identity: { name: 'Inviter' }, data: { kind: 'friend', character: 'Guguk' } });
await call({ action: 'heartbeat', uid: 'friend-user', identity: { name: 'Friend' }, data: { st: 'online' } });
const sent = await call({ action: 'inviteSend', uid: 'inviter-user', identity: { name: 'Inviter' },
  data: { to: 'friend-user', kind: 'challenge', code: inviterRoom.room.code } });
const inbox = await call({ action: 'watchInvites', uid: 'friend-user' });
if (!inbox.invites.some(i => i.id === sent.invite.id)) throw new Error('Friend invitation did not reach recipient.');
const accepted = await call({ action: 'inviteRespond', uid: 'friend-user', data: { id: sent.invite.id, accept: true } });
if (accepted.status !== 'accepted' || accepted.code !== inviterRoom.room.code) throw new Error('Friend invitation response failed.');
const friendJoined = await call({ action: 'roomJoin', uid: 'friend-user', identity: { name: 'Friend' },
  data: { code: inviterRoom.room.code, character: 'Guguk 2' } });
if (friendJoined.room.members.length !== 2) throw new Error('Friend could not join invited room.');
console.log('PASS: private room code, two-player cap, ready checks, host start, presence and friend invitations.');

console.log('PASS: two accounts paired, member auth checked, match became live, results verified, state persisted.');
