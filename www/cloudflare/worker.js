/**
 * Guguk Game online Worker.
 * - Verifies Firebase ID tokens.
 * - Proxies authenticated matchmaking operations to a Durable Object.
 * - Authorizes Apinator private match channels.
 *
 * Secrets/vars: APINATOR_APP_KEY, APINATOR_SECRET (secret), FIREBASE_API_KEY.
 * Binding: MATCHMAKER -> GugukMatchmaker Durable Object.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Content-Type": "application/json"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });
const cleanName = s => String(s || 'Player').replace(/[^\w .-]/g, '').trim().slice(0, 14) || 'Player';

async function verifyFirebaseIdToken(idToken, env) {
  if (!idToken) throw new Error('AUTH_REQUIRED');
  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const result = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) });
  if (!result.ok) throw new Error('INVALID_FIREBASE_TOKEN');
  const data = await result.json();
  const user = data.users && data.users[0];
  if (!user || !user.localId || user.disabled) throw new Error('INVALID_FIREBASE_USER');
  return user.localId;
}
async function readPayload(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const f = await request.formData(); return { socket_id: f.get('socket_id'), channel_name: f.get('channel_name') };
  }
  return await request.json();
}
async function signChannel(socketId, channelName, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${socketId}:${channelName}`));
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function callMatchmaker(env, body) {
  const id = env.MATCHMAKER.idFromName('global-guguk-matchmaking');
  const stub = env.MATCHMAKER.get(id);
  return stub.fetch('https://matchmaker.internal/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    try {
      if (!env.FIREBASE_API_KEY || !env.MATCHMAKER) return json({ error: 'WORKER_NOT_CONFIGURED' }, 503);
      const authorization = request.headers.get('Authorization') || '';
      const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      const uid = await verifyFirebaseIdToken(idToken, env);
      const url = new URL(request.url);

      if (url.pathname === '/api/online') {
        const body = await request.json();
        const identity = {
          uid,
          name: cleanName(body.identity && body.identity.name),
          av: String(body.identity && body.identity.av || '').slice(0, 30),
          lv: Math.max(1, Math.min(9999, Number(body.identity && body.identity.lv) || 1)),
          ttl: String(body.identity && body.identity.ttl || '').slice(0, 24)
        };
        const result = await callMatchmaker(env, { action: body.action, uid, identity, data: body.data || {} });
        return new Response(result.body, { status: result.status, headers: CORS });
      }

      if (url.pathname === '/api/realtime/auth') {
        if (!env.APINATOR_APP_KEY || !env.APINATOR_SECRET) return json({ error: 'APINATOR_NOT_CONFIGURED' }, 503);
        const payload = await readPayload(request);
        const socketId = String(payload.socket_id ?? payload.socketId ?? '').trim();
        const channelName = String(payload.channel_name ?? payload.channelName ?? '').trim();
        // Apinator normally uses Pusher-style numeric IDs (e.g. 12345.67890),
        // but authorization only needs the exact opaque socket ID to sign.
        // Avoid rejecting valid future SDK formats; reject empty/unsafe values.
        if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(socketId)) return json({ error: 'INVALID_SOCKET_ID' }, 400);
        const match = /^private-match-([A-Za-z0-9_-]{1,100})$/.exec(channelName);
        if (!match) return json({ error: 'CHANNEL_NOT_ALLOWED' }, 403);
        const check = await callMatchmaker(env, { action: 'isMember', uid, data: { matchId: match[1] } });
        const membership = await check.json();
        if (!check.ok || !membership.ok) return json({ error: 'NOT_A_MATCH_MEMBER' }, 403);
        const signature = await signChannel(socketId, channelName, env.APINATOR_SECRET);
        return json({ auth: `${env.APINATOR_APP_KEY}:${signature}` });
      }
      return json({ error: 'NOT_FOUND' }, 404);
    } catch (error) {
      const message = String(error && error.message || 'REQUEST_FAILED');
      const status = message === 'AUTH_REQUIRED' || message.includes('TOKEN') || message.includes('USER') ? 401 : 400;
      return json({ error: message }, status);
    }
  }
};

/** One globally named Durable Object serializes matchmaking and stores matches. */
export class GugukMatchmaker {
  constructor(state) {
    this.state = state;
    this.data = { queue: {}, tickets: {}, matches: {}, active: {}, rooms: {}, presence: {}, invites: {} };
    this.chain = Promise.resolve();
    this.dirty = false;
    this.ready = state.blockConcurrencyWhile(async () => {
      this.data = Object.assign(this.data, await state.storage.get('state') || {});
    });
  }
  async fetch(request) {
    await this.ready;
    if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'BAD_JSON' }, 400); }
    const run = async () => {
      try {
        this.dirty = false;
        const result = await this.handle(body || {});
        if (this.dirty) await this.state.storage.put('state', this.data);
        return json(result);
      } catch (e) { return json({ error: String(e.message || 'FAILED') }, 400); }
    };
    const p = this.chain.then(run, run); this.chain = p.then(() => {}, () => {}); return p;
  }
  now() { return Date.now(); }
  rid(prefix) { return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 12); }
  member(match, uid) { return !!(match && match.players.some(p => p.uid === uid)); }
  cleanup() {
    const now = this.now();
    for (const [id, t] of Object.entries(this.data.tickets)) {
      if (t.status === 'waiting' && now > t.expiresAt) { t.status = 'timeout'; t.doneAt = now; delete this.data.queue[t.uid]; delete this.data.active[t.uid]; this.dirty = true; }
      if (t.status !== 'waiting' && now - (t.doneAt || t.ts) > 60000) { delete this.data.tickets[id]; this.dirty = true; }
    }
    for (const [uid, p] of Object.entries(this.data.presence)) {
      if (now - p.seen > 60000) { delete this.data.presence[uid]; this.dirty = true; }
    }
    for (const [id, inv] of Object.entries(this.data.invites)) {
      if (inv.status === 'pending' && now > inv.expiresAt) { inv.status = 'expired'; this.dirty = true; }
      if (now - inv.createdAt > 300000) { delete this.data.invites[id]; this.dirty = true; }
    }
    for (const [code, room] of Object.entries(this.data.rooms)) {
      if (room.status === 'closed') {
        if (now - room.closedAt > 30000) { delete this.data.rooms[code]; this.dirty = true; }
      } else if (room.status === 'open') {
        for (const member of room.members.slice()) {
          if (now - member.hb > 45000) { this.removeRoomMember(room, member.uid, 'timeout', now); this.dirty = true; }
        }
      }
    }
    for (const [id, m] of Object.entries(this.data.matches)) {
      if (m.status === 'countdown' || m.status === 'live') {
        const staleSeat = m.hb.findIndex(seen => now - seen > 25000);
        if (staleSeat >= 0) {
          m.status = m.status === 'countdown' ? 'abandoned' : 'finished';
          m.reason = 'disconnect'; m.leftBy = staleSeat; m.endedAt = now;
          for (const player of m.players) delete this.data.active[player.uid];
          this.reopenRoomForMatch(m, now);
          this.dirty = true;
        }
      }
      if (m.status === 'live' && m.reportAt[m.game] && !m.results[m.game] && now - m.reportAt[m.game] > 8000) {
        const reports = m.reports[m.game] || {};
        const one = reports[m.authority] || Object.values(reports)[0];
        if (one) m.results[m.game] = { winnerSeat: one.w, durationMs: one.d, rounds: one.r, status: 'unverified', reason: 'single_report', at: now };
        m.status = 'finished'; m.reason = 'completed'; m.endedAt = now;
        for (const player of m.players) delete this.data.active[player.uid];
        this.reopenRoomForMatch(m, now);
        this.dirty = true;
      }
      if (now - m.createdAt > 6 * 60 * 60 * 1000) { delete this.data.matches[id]; this.dirty = true; }
    }
  }
  roomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }
  slimIdentity(uid, identity) {
    return { uid, name: cleanName(identity && identity.name), av: String(identity && identity.av || '').slice(0,30),
      lv: Math.max(1, Math.min(9999, Number(identity && identity.lv) || 1)), ttl: String(identity && identity.ttl || '').slice(0,24) };
  }
  roomMember(uid, identity, character, now) {
    return Object.assign(this.slimIdentity(uid, identity), { ch: String(character || '').slice(0,40), ready: false, hb: now });
  }
  removeRoomMember(room, uid, reason, now) {
    const idx = room.members.findIndex(m => m.uid === uid);
    if (idx < 0) return;
    room.members.splice(idx, 1);
    delete this.data.active[uid];
    if (room.hostUid === uid) {
      room.status = 'closed'; room.closedReason = reason === 'timeout' ? 'timeout' : 'host_left'; room.closedAt = now;
      for (const m of room.members) delete this.data.active[m.uid];
      room.members = [];
    }
  }
  makeMatch(a, b) {
    const now = this.now(), id = this.rid('M');
    const players = [a, b].map((t, seat) => ({ uid: t.uid, name: t.identity.name, av: t.identity.av, lv: t.identity.lv, ttl: t.identity.ttl, ch: t.ch, seat }));
    const match = { id, kind: 'quick', ranked: false, roomCode: null, createdAt: now, startAt: now + 5000, status: 'countdown', reason: '', authority: 0, game: 1, arena: Math.floor(Math.random() * 4), ready: [false, false], hb: [now, now], rematch: [false, false], reports: {}, reportAt: {}, results: {}, leftBy: -1, players };
    this.data.matches[id] = match;
    for (const p of players) this.data.active[p.uid] = { k: 'match', id };
    for (const t of [a, b]) { t.status = 'matched'; t.matchId = id; t.doneAt = now; delete this.data.queue[t.uid]; }
    return match;
  }
  reopenRoomForMatch(match, now) {
    if (!match || !match.roomCode) return;
    const room = this.data.rooms[match.roomCode];
    if (!room || room.matchId !== match.id) return;
    room.status = 'open'; room.matchId = null;
    for (const member of room.members) {
      member.ready = false; member.hb = now;
      this.data.active[member.uid] = { k: 'room', id: room.code };
    }
  }
  async handle({ action, uid, identity, data = {} }) {
    this.cleanup();
    if (!uid) throw new Error('AUTH_REQUIRED');
    const now = this.now();
    if (['join', 'cancel', 'ready', 'setLoadout', 'heartbeat', 'leave', 'report',
      'roomCreate','roomJoin','roomLeave','roomSetReady','roomSetLoadout','roomSetArena','roomStart',
      'inviteSend','inviteRespond'].includes(action)) this.dirty = true;
    switch (action) {
      case 'join': {
        if (this.data.active[uid]) throw new Error('ALREADY_ACTIVE');
        const ticket = { id: this.rid('T'), uid, identity: identity || { uid, name: 'Player', av: '', lv: 1, ttl: '' }, ch: String(data.character || '').slice(0, 40), ts: now, hb: now, expiresAt: now + 60000, status: 'waiting', matchId: null, mode: 'casual' };
        this.data.tickets[ticket.id] = ticket; this.data.queue[uid] = ticket.id; this.data.active[uid] = { k: 'queue', id: ticket.id };
        const waiting = Object.values(this.data.tickets).filter(t => t.status === 'waiting' && now <= t.expiresAt).sort((x, y) => x.ts - y.ts);
        if (waiting.length >= 2) this.makeMatch(waiting[0], waiting[1]);
        return { ticket: this.publicTicket(ticket) };
      }
      case 'watchTicket': {
        const t = this.data.tickets[data.ticketId]; if (!t || t.uid !== uid) return { ticket: null };
        return { ticket: this.publicTicket(t) };
      }
      case 'cancel': {
        const t = this.data.tickets[data.ticketId];
        if (!t || t.uid !== uid) return { ok: true };
        if (t.status === 'matched') return { ok: false, matched: true, matchId: t.matchId };
        t.status = 'cancelled'; t.doneAt = now; delete this.data.queue[uid]; delete this.data.active[uid]; return { ok: true };
      }
      case 'getMatch': { const m = this.data.matches[data.matchId]; if (!this.member(m, uid)) throw new Error('MATCH_NOT_FOUND'); return { match: m }; }
      case 'watchMatch': { const m = this.data.matches[data.matchId]; if (!this.member(m, uid)) return { match: null }; return { match: m }; }
      case 'isMember': { const m = this.data.matches[data.matchId]; return { ok: this.member(m, uid) }; }
      case 'ready': {
        const m = this.requireMatch(data.matchId, uid); if (m.status !== 'countdown') return { status: m.status };
        if (now < m.startAt - 800) throw new Error('TOO_EARLY');
        m.ready[m.players.findIndex(p => p.uid === uid)] = true;
        if (m.ready[0] && m.ready[1]) { m.status = 'live'; m.liveAt = now; }
        return { status: m.status };
      }
      case 'setLoadout': { const m = this.requireMatch(data.matchId, uid); if (m.status !== 'countdown' || now >= m.startAt) throw new Error('TOO_LATE'); m.players.find(p => p.uid === uid).ch = String(data.character || '').slice(0, 40); return { ok: true }; }
      case 'heartbeat': {
        const who = this.slimIdentity(uid, identity);
        const p = this.data.presence[uid] || {};
        Object.assign(p, who, { st: ['online','in_room','in_match'].includes(data.st) ? data.st : (p.st || 'online'), seen: now });
        this.data.presence[uid] = p;
        const a = this.data.active[uid];
        if (a && a.k === 'queue') { const t = this.data.tickets[a.id]; if (t) t.hb = now; }
        if (a && a.k === 'room') { const r = this.data.rooms[a.id], rm = r && r.members.find(x => x.uid === uid); if (rm) rm.hb = now; }
        if (a && a.k === 'match') { const m = this.data.matches[a.id]; if (m) m.hb[m.players.findIndex(p => p.uid === uid)] = now; }
        return { now };
      }
      case 'findActive': { const a = this.data.active[uid]; const m = a && a.k === 'match' ? this.data.matches[a.id] : null; return { match: m && ['countdown', 'live'].includes(m.status) ? m : null }; }
      case 'leave': { const m = this.data.matches[data.matchId]; if (!this.member(m, uid)) return { ok: true }; const seat = m.players.findIndex(p => p.uid === uid); if (m.status === 'countdown') { m.status = 'abandoned'; m.reason = 'cancelled'; m.leftBy = seat; } else if (m.status === 'live') { m.status = 'finished'; m.reason = 'left'; m.leftBy = seat; } for (const p of m.players) delete this.data.active[p.uid]; this.reopenRoomForMatch(m, now); return { ok: true }; }
      case 'report': {
        const m = this.requireMatch(data.matchId, uid), seat = m.players.findIndex(p => p.uid === uid), game = Number(data.game) || 1;
        if (m.status !== 'live' && m.status !== 'finished') throw new Error('MATCH_NOT_LIVE');
        if (m.results[game]) return { status: m.results[game].status };
        if (data.winnerSeat !== 0 && data.winnerSeat !== 1) throw new Error('BAD_RESULT');
        const reports = m.reports[game] || (m.reports[game] = {});
        reports[seat] = { w: data.winnerSeat, d: Math.max(0, Math.min(3600000, Number(data.durationMs) || 0)), r: Array.isArray(data.rounds) ? data.rounds.slice(0, 2).map(x => Number(x) | 0) : null };
        m.reportAt[game] = m.reportAt[game] || now;
        if (reports[0] && reports[1]) {
          m.results[game] = { winnerSeat: reports[0].w === reports[1].w ? reports[0].w : null, durationMs: reports[m.authority].d, rounds: reports[m.authority].r, status: reports[0].w === reports[1].w ? 'verified' : 'disputed', reason: reports[0].w === reports[1].w ? '' : 'reports_differ', at: now };
          m.status = 'finished'; m.reason = 'completed'; m.endedAt = now;
          for (const player of m.players) delete this.data.active[player.uid];
          this.reopenRoomForMatch(m, now);
        }
        return { status: m.results[game] ? m.results[game].status : 'pending' };
      }
      case 'roomCreate': {
        if (this.data.active[uid]) throw new Error('ALREADY_ACTIVE');
        let code = '', tries = 0;
        do { code = this.roomCode(); tries++; } while (this.data.rooms[code] && tries < 100);
        if (this.data.rooms[code]) throw new Error('ROOM_CODE_UNAVAILABLE');
        const room = { code, kind: data.kind === 'friend' ? 'friend' : 'private', hostUid: uid, arena: 0,
          status: 'open', createdAt: now, matchId: null, members: [this.roomMember(uid, identity, data.character, now)] };
        this.data.rooms[code] = room; this.data.active[uid] = { k: 'room', id: code };
        return { room };
      }
      case 'roomJoin': {
        const code = String(data.code || '').toUpperCase().replace(/[^A-Z2-9]/g,'').slice(0,6);
        const room = this.data.rooms[code];
        if (!room || room.status === 'closed') throw new Error('ROOM_NOT_FOUND');
        const existing = room.members.find(m => m.uid === uid);
        if (!existing) {
          if (room.status !== 'open') throw new Error('ROOM_IN_MATCH');
          if (room.members.length >= 2) throw new Error('ROOM_FULL');
          if (this.data.active[uid]) throw new Error('ALREADY_ACTIVE');
          room.members.push(this.roomMember(uid, identity, data.character, now));
          this.data.active[uid] = { k: 'room', id: code };
        } else { existing.hb = now; this.data.active[uid] = { k: 'room', id: code }; }
        return { room };
      }
      case 'watchRoom': {
        const code = String(data.code || '').toUpperCase();
        const room = this.data.rooms[code];
        return { room: room && room.members.some(m => m.uid === uid) ? room : null };
      }
      case 'roomLeave': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        if (room) this.removeRoomMember(room, uid, 'left', now);
        return { ok: true };
      }
      case 'roomSetReady': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        const m = room && room.members.find(x => x.uid === uid);
        if (!m || room.status !== 'open') throw new Error('ROOM_NOT_FOUND');
        m.ready = !!data.ready; return { room };
      }
      case 'roomSetLoadout': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        const m = room && room.members.find(x => x.uid === uid);
        if (!m || room.status !== 'open') throw new Error('ROOM_NOT_FOUND');
        m.ch = String(data.character || '').slice(0,40); m.ready = false; return { room };
      }
      case 'roomSetArena': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        if (!room || room.hostUid !== uid) throw new Error('NOT_HOST');
        if (room.status !== 'open') throw new Error('ROOM_IN_MATCH');
        room.arena = Math.max(0, Math.min(3, Number(data.arena) | 0));
        room.members.forEach(m => { if (m.uid !== uid) m.ready = false; });
        return { room };
      }
      case 'roomStart': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        if (!room || room.hostUid !== uid) throw new Error('NOT_HOST');
        if (room.status !== 'open') throw new Error('ROOM_IN_MATCH');
        if (room.members.length !== 2 || !room.members.every(m => m.ready)) throw new Error('NOT_READY');
        const [a,b] = room.members;
        const ta = { uid:a.uid, identity:this.slimIdentity(a.uid,a), ch:a.ch };
        const tb = { uid:b.uid, identity:this.slimIdentity(b.uid,b), ch:b.ch };
        const m = this.makeMatch(ta,tb); m.kind = room.kind === 'friend' ? 'friend' : 'room'; m.roomCode = room.code; m.arena = room.arena;
        room.status = 'in_match'; room.matchId = m.id;
        for (const member of room.members) this.data.active[member.uid] = { k:'match', id:m.id };
        return { matchId:m.id };
      }
      case 'inviteSend': {
        const room = this.data.rooms[String(data.code || '').toUpperCase()];
        if (!room || room.hostUid !== uid || room.status !== 'open') throw new Error('NOT_HOST');
        if (room.members.length >= 2) throw new Error('ROOM_FULL');
        const to = String(data.to || '');
        const target = this.data.presence[to];
        if (!target || now - target.seen > 20000) throw new Error('FRIEND_OFFLINE');
        const inv = { id:this.rid('I'), from:this.slimIdentity(uid,identity), to,
          kind:data.kind === 'challenge' ? 'challenge' : 'invite', code:room.code,
          status:'pending', createdAt:now, expiresAt:now + 60000 };
        this.data.invites[inv.id] = inv; return { invite:inv };
      }
      case 'watchInvites': {
        return { invites:Object.values(this.data.invites).filter(i => (i.to === uid || i.from.uid === uid) && now - i.createdAt < 120000) };
      }
      case 'inviteRespond': {
        const inv = this.data.invites[String(data.id || '')];
        if (!inv || inv.to !== uid) throw new Error('INVITE_NOT_FOUND');
        if (inv.status !== 'pending' || now > inv.expiresAt) throw new Error('INVITE_EXPIRED');
        inv.status = data.accept ? 'accepted' : 'declined'; return { status:inv.status, code:inv.code };
      }
      case 'watchPresence': {
        const uids = Array.isArray(data.uids) ? data.uids.slice(0,100) : [];
        const presence = {};
        for (const id of uids) { const p = this.data.presence[id]; presence[id] = p && now - p.seen < 20000 ? p : null; }
        return { presence };
      }
      default: throw new Error('UNKNOWN_ACTION');
    }
  }
  publicTicket(t) { return { id: t.id, uid: t.uid, status: t.status, matchId: t.matchId, ts: t.ts, mode: t.mode }; }
  requireMatch(id, uid) { const m = this.data.matches[id]; if (!this.member(m, uid)) throw new Error('MATCH_NOT_FOUND'); return m; }
}
