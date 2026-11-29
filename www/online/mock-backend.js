/* =====================================================================
 * Guguk Online - MOCK BACKEND  (development only)
 * ---------------------------------------------------------------------
 * This is NOT a real online service. It is a stand-in for Firebase that
 * runs inside the browser so the whole client can be developed and tested
 * before the real backend exists:
 *
 *   MockStore   - the "database" (Firestore stand-in). Lives in localStorage
 *                 so TWO TABS of the game on the same device share it, or in
 *                 memory for automated tests with several simulated players.
 *   MockServer  - the "Cloud Functions" stand-in. Every rule that must be
 *                 enforced by a server (pairing, unique room codes, seats,
 *                 duplicate-assignment guard, result arbitration, forfeits)
 *                 lives here, in ONE place, as plain functions that operate
 *                 on the database state. firebase/functions/index.js ports
 *                 the same rules to real Cloud Functions.
 *   MockRaw     - the "Realtime Database" stand-in: a low-latency pipe
 *                 between the two players of a match (BroadcastChannel).
 *
 * Clients only talk to it through the service contracts in core.js, exactly
 * as they will talk to Firebase later. No fake opponents are ever created:
 * a match only exists when two real client instances queued for it.
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter, OnlineError } = G, U = G.util, cfg = G.cfg;
  const dev = G.dev;

  /* ---------------- dev network simulation (per page) ---------------- */
  dev.events = dev.events || new Emitter();
  dev.net = { latency: 0, jitter: 0, loss: 0, offline: false };
  dev.setNetwork = o => { Object.assign(dev.net, o); dev.events.emit('net'); };
  dev.simulateOffline = (b = true) => { dev.net.offline = !!b; G.log.warn('simulated offline =', !!b); dev.events.emit('net'); };
  const isOffline = () => dev.net.offline || (typeof navigator !== 'undefined' && navigator.onLine === false);
  const lat = () => dev.net.latency + (dev.net.jitter ? Math.random() * dev.net.jitter : 0);
  if (typeof window !== 'undefined' && window.addEventListener) for (const e of ['online', 'offline']) window.addEventListener(e, () => dev.events.emit('net'));
  const netGate = async () => { if (isOffline()) throw new OnlineError('OFFLINE'); const d = lat(); if (d > 0) await U.sleep(d); if (isOffline()) throw new OnlineError('OFFLINE'); };

  /* ---------------- database ---------------- */
  const KEY = 'guguk_mock_db_v1';
  const fresh = () => ({ v: 1, queue: {}, matches: {}, rooms: {}, invites: {}, presence: {}, active: {}, stats: {}, history: {} });
  const localStores = new Set();
  G.createMockHub = () => ({ state: fresh(), chain: Promise.resolve(), stores: new Set(), rt: new Map() });
  const sharedChain = { c: Promise.resolve() };

  class MockStore {
    /** opts.hub -> in-memory (tests). No hub -> localStorage (cross-tab dev). */
    constructor(opts = {}) {
      this.hub = opts.hub || null; this.subs = new Set();
      if (this.hub) this.hub.stores.add(this);
      else {
        localStores.add(this);
        if (!MockStore._ev && typeof window !== 'undefined' && window.addEventListener) {
          MockStore._ev = 1;
          window.addEventListener('storage', e => { if (e.key === KEY) for (const s of localStores) s._notify(); });
        }
      }
    }
    _load() {
      if (this.hub) return this.hub.state;
      try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 1) return s; } catch (e) {}
      return fresh();
    }
    _save(st) { if (this.hub) this.hub.state = st; else try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { G.log.warn('mock db save failed', e); } }
    read() { return this._load(); }
    /** Run fn(state) exclusively; commit only if it does not throw. */
    async transact(fn) {
      const run = async () => {
        const st = JSON.parse(JSON.stringify(this._load()));
        const out = fn(st);
        this._save(st);
        this._broadcast();
        return out;
      };
      if (this.hub) { const p = this.hub.chain.then(run, run); this.hub.chain = p.catch(() => {}); return p; }
      if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(KEY, run);
      const p = sharedChain.c.then(run, run); sharedChain.c = p.catch(() => {}); return p;
    }
    _broadcast() { if (this.hub) for (const s of this.hub.stores) s._notify(); else for (const s of localStores) s._notify(); }
    _notify() { setTimeout(() => { if (isOffline()) return; const st = this._load(); for (const f of Array.from(this.subs)) f(st); }, lat()); }
    /** Calls cb(value) now and whenever sel(state) changes. */
    watchSlice(sel, cb) {
      let last;
      const fire = st => { let v; try { v = sel(st); } catch (e) { v = null; } if (v === undefined) v = null; const s = JSON.stringify(v); if (s !== last) { last = s; cb(JSON.parse(s)); } };
      this.subs.add(fire);
      setTimeout(() => { if (!isOffline()) fire(this._load()); }, 0);
      const off = () => { this.subs.delete(fire); };
      dev.events.on('net', () => { if (!isOffline() && this.subs.has(fire)) setTimeout(() => fire(this._load()), 0); });
      return off;
    }
  }
  G.MockStore = MockStore;

  /* ---------------- server rules (the "Cloud Functions") ---------------- */
  const slim = id => ({ uid: id.uid, name: U.sanitizeName(id.name), av: String(id.av || '').slice(0, 30), lv: Math.max(1, id.lv | 0 || 1), ttl: String(id.ttl || '').slice(0, 24) });
  const seatOf = (m, uid) => { const p = m.players.find(p => p.uid === uid); return p ? p.seat : -1; };
  const STALE = () => cfg.heartbeatMs * 4;

  function release(st, uid, now) {
    delete st.active[uid];
    for (const [id, t] of Object.entries(st.queue)) if (t.uid === uid && t.status === 'waiting') delete st.queue[id];
    for (const r of Object.values(st.rooms)) if (r.members.some(m => m.uid === uid)) roomRemove(st, r, uid, 'left', now);
  }
  /** One player/room/match "slot" per account: prevents duplicate assignments. */
  function claim(st, id, sess, kind, key, now) {
    const a = st.active[id.uid];
    if (a) {
      if (a.k === 'match') {
        const m = st.matches[a.id];
        if (m && m.status !== 'finished' && m.status !== 'abandoned') throw new OnlineError('ALREADY_ACTIVE', null, { matchId: a.id });
      } else if (a.sess !== sess && now - (a.at || 0) < STALE()) throw new OnlineError('ALREADY_ACTIVE');
      release(st, id.uid, now);
    }
    st.active[id.uid] = { k: kind, id: key, sess, at: now };
  }
  function roomRemove(st, r, uid, reason, now) {
    r.members = r.members.filter(m => m.uid !== uid);
    const a = st.active[uid]; if (a && a.k === 'room' && a.id === r.code) delete st.active[uid];
    if (r.hostUid === uid) {
      for (const m of r.members) { const b = st.active[m.uid]; if (b && b.k === 'room' && b.id === r.code) delete st.active[m.uid]; }
      r.status = 'closed'; r.closedAt = now; r.closedReason = reason === 'left' ? 'host_left' : reason;
    } else if (!r.members.length) delete st.rooms[r.code];
  }
  function makeMatch(st, A, B, kind, room, now, arena) {
    const flip = kind !== 'room' && Math.random() < .5, P = flip ? [B, A] : [A, B];
    const m = {
      id: 'M' + U.rid(10), kind, ranked: false, roomCode: room || null, createdAt: now, startAt: now + cfg.countdownMs,
      status: 'countdown', reason: '', authority: 0, game: 1, arena: arena != null ? arena : Math.floor(Math.random() * (cfg.arenaCount || 4)),
      ready: [false, false], hb: [now, now], rematch: [false, false], reports: {}, reportAt: {}, results: {}, leftBy: -1,
      players: P.map((p, i) => Object.assign({}, p.who, { ch: p.ch, seat: i }))
    };
    st.matches[m.id] = m;
    for (const p of m.players) st.active[p.uid] = { k: 'match', id: m.id, sess: (P[p.seat].sess || ''), at: now };
    return m;
  }
  function pair(st, now) {
    const w = Object.values(st.queue).filter(t => t.status === 'waiting').sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
    while (w.length >= 2) {
      const a = w.shift(), b = w.shift();
      if (a.uid === b.uid) continue;
      const m = makeMatch(st, a, b, 'quick', null, now);
      for (const t of [a, b]) { t.status = 'matched'; t.matchId = m.id; t.doneAt = now; }
    }
  }
  function reopenRoom(st, m, now) {
    const r = m.roomCode && st.rooms[m.roomCode];
    if (!r || r.matchId !== m.id) return;
    r.status = 'open'; r.matchId = null; r.members.forEach(x => { x.ready = false; x.hb = now; });
    for (const x of r.members) st.active[x.uid] = { k: 'room', id: r.code, sess: (st.active[x.uid] && st.active[x.uid].sess) || '', at: now };
  }
  function endMatch(st, m, status, reason, by, now) {
    m.status = status; m.reason = reason; m.leftBy = by; m.endedAt = now;
    for (const p of m.players) { const a = st.active[p.uid]; if (a && a.k === 'match' && a.id === m.id) delete st.active[p.uid]; }
    reopenRoom(st, m, now);
  }
  function bump(st, uid, win, now) {
    const s = st.stats[uid] || (st.stats[uid] = { w: 0, l: 0, total: 0, streak: 0, best: 0, rating: null /* reserved for ranked Elo */ });
    s.total++; if (win) { s.w++; s.streak++; s.best = Math.max(s.best, s.streak); } else { s.l++; s.streak = 0; } s.at = now;
  }
  function finalize(st, m, game, res, now) {
    m.results[game] = Object.assign({ at: now }, res);
    if (res.status === 'disputed' || res.winnerSeat == null) return;
    for (const p of m.players) {
      const win = p.seat === res.winnerSeat, o = m.players[1 - p.seat];
      bump(st, p.uid, win, now);
      const h = st.history[p.uid] || (st.history[p.uid] = []);
      h.unshift({ id: m.id, game, ts: now, opp: { uid: o.uid, name: o.name, av: o.av }, me: p.ch, oc: o.ch, win, dur: res.durationMs | 0, status: res.status, reason: res.reason || '', kind: m.kind });
      h.length = Math.min(h.length, cfg.maxHistory || 50);
    }
  }
  function forfeit(st, m, seat, reason, now) {
    if (!m.results[m.game]) finalize(st, m, m.game, { winnerSeat: 1 - seat, durationMs: 0, status: 'forfeit', reason }, now);
    endMatch(st, m, 'finished', reason, seat, now);
  }

  /** Housekeeping the real backend does with TTL policies + scheduled functions. */
  function purge(st, now) {
    const stale = STALE();
    for (const [id, t] of Object.entries(st.queue)) {
      const a = st.active[t.uid];
      if (t.status === 'waiting') {
        if (now - t.hb > stale) { delete st.queue[id]; if (a && a.k === 'queue') delete st.active[t.uid]; }
        else if (now > t.expiresAt) { t.status = 'timeout'; t.doneAt = now; if (a && a.k === 'queue') delete st.active[t.uid]; }
      } else if (now - (t.doneAt || t.ts) > 20000) delete st.queue[id];
    }
    for (const [u, p] of Object.entries(st.presence)) if (now - p.seen > 60000) delete st.presence[u];
    for (const [id, i] of Object.entries(st.invites)) { if (i.status === 'pending' && now > i.expiresAt) i.status = 'expired'; if (now - i.createdAt > 300000) delete st.invites[id]; }
    for (const r of Object.values(st.rooms)) {
      if (r.status === 'closed') { if (now - r.closedAt > 30000) delete st.rooms[r.code]; continue; }
      if (r.status === 'open') for (const m of r.members.slice()) if (now - m.hb > stale * 1.5) roomRemove(st, r, m.uid, 'timeout', now);
    }
    for (const [id, m] of Object.entries(st.matches)) {
      if (m.status === 'countdown') {
        const gone = m.hb.findIndex(h => now - h > stale);
        if (gone >= 0) endMatch(st, m, 'abandoned', 'opponent_left', gone, now);
        else if (now > m.startAt + cfg.loadTimeoutMs) endMatch(st, m, 'abandoned', 'load_timeout', -1, now);
      } else if (m.status === 'live') {
        const g = m.game, rp = m.reports[g] || {}, n = Object.keys(rp).length;
        if (!m.results[g]) {
          if (n === 1 && now - m.reportAt[g] > cfg.resultTimeoutMs) {
            const r = m.reports[g][m.authority] || Object.values(rp)[0];
            finalize(st, m, g, { winnerSeat: r.w, durationMs: r.d, rounds: r.r, status: 'unverified', reason: 'single_report' }, now);
          } else if (!n) {
            const gone = m.hb.findIndex(h => now - h > cfg.reconnectGraceMs);
            if (gone >= 0) forfeit(st, m, gone, 'disconnect', now);
          }
        } else if (m.hb.some(h => now - h > cfg.reconnectGraceMs * 2)) endMatch(st, m, 'finished', 'peer_gone', -1, now);
      } else if (now - (m.endedAt || m.createdAt) > 3600000) delete st.matches[id];
    }
    for (const [u, a] of Object.entries(st.active)) if (a.k === 'match' && !st.matches[a.id]) delete st.active[u];
  }

  const getMatch = (st, id, ident) => {
    const m = st.matches[id];
    if (!m) throw new OnlineError('MATCH_NOT_FOUND');
    if (seatOf(m, ident.uid) < 0) throw new OnlineError('BAD_REQUEST', 'You are not part of this match.');
    return m;
  };
  const getRoom = (st, code) => { const r = st.rooms[U.normCode(code)]; if (!r) throw new OnlineError('ROOM_NOT_FOUND'); if (r.status === 'closed') throw new OnlineError('ROOM_CLOSED'); return r; };
  const member = (id, ch, now, sess) => Object.assign(slim(id), { ch: String(ch || '').slice(0, 40), ready: false, hb: now, sess });

  /** Each function = one callable Cloud Function. (st, caller identity, session id, data, now) */
  const FN = {
    heartbeat(st, id, sess, d, now) {
      const p = st.presence[id.uid] || (st.presence[id.uid] = {});
      Object.assign(p, slim(id), { seen: now }); if (d.st) p.st = d.st; if (!p.st) p.st = 'online';
      for (const t of Object.values(st.queue)) if (t.uid === id.uid) t.hb = now;
      for (const r of Object.values(st.rooms)) { const m = r.members.find(m => m.uid === id.uid); if (m) m.hb = now; }
      for (const m of Object.values(st.matches)) { const s = seatOf(m, id.uid); if (s >= 0 && (m.status === 'countdown' || m.status === 'live')) m.hb[s] = now; }
      return { now };
    },
    /* ---- matchmaking ---- */
    joinQueue(st, id, sess, d, now) {
      if (d.mode && d.mode !== 'casual') throw new OnlineError('NOT_AVAILABLE', 'Ranked matchmaking is not available yet.');
      claim(st, id, sess, 'queue', '', now);
      const t = { id: 'T' + U.rid(10), uid: id.uid, who: slim(id), ch: String(d.ch || '').slice(0, 40), sess, ts: now, hb: now, expiresAt: now + cfg.queueTimeoutMs, status: 'waiting', matchId: null, mode: 'casual' };
      st.queue[t.id] = t; st.active[id.uid].id = t.id;
      pair(st, now);
      return { ticket: st.queue[t.id] };
    },
    cancelQueue(st, id, sess, d, now) {
      const t = st.queue[d.id];
      if (!t || t.uid !== id.uid) return { ok: true };
      if (t.status === 'matched') return { ok: false, matched: true, matchId: t.matchId };
      delete st.queue[d.id]; const a = st.active[id.uid]; if (a && a.k === 'queue') delete st.active[id.uid];
      return { ok: true };
    },
    /* ---- match lifecycle ---- */
    matchSetLoadout(st, id, sess, d, now) {
      const m = getMatch(st, d.id, id);
      if (m.status !== 'countdown' || now >= m.startAt) throw new OnlineError('BAD_REQUEST', 'Too late to change your Guguk.');
      m.players[seatOf(m, id.uid)].ch = String(d.ch || '').slice(0, 40); return { ok: true };
    },
    matchReady(st, id, sess, d, now) {
      const m = getMatch(st, d.id, id);
      if (m.status !== 'countdown') return { status: m.status };
      if (now < m.startAt - 800) throw new OnlineError('BAD_REQUEST', 'Too early.');
      m.ready[seatOf(m, id.uid)] = true;
      if (m.ready[0] && m.ready[1]) { m.status = 'live'; m.liveAt = now; }
      return { status: m.status };
    },
    matchRematch(st, id, sess, d, now) {
      const m = getMatch(st, d.id, id);
      if (m.status !== 'live' || !m.results[m.game]) throw new OnlineError('BAD_REQUEST', 'No finished game to rematch.');
      m.rematch[seatOf(m, id.uid)] = true;
      if (m.rematch[0] && m.rematch[1]) { m.game++; m.rematch = [false, false]; }
      return { game: m.game };
    },
    matchLeave(st, id, sess, d, now) {
      const m = st.matches[d.id]; if (!m || seatOf(m, id.uid) < 0) return { ok: true };
      const seat = seatOf(m, id.uid);
      if (m.status === 'live') forfeit(st, m, seat, m.results[m.game] ? 'left' : 'left', now);
      else if (m.status === 'countdown') endMatch(st, m, 'abandoned', 'cancelled', seat, now);
      return { ok: true };
    },
    reportResult(st, id, sess, d, now) {
      const m = getMatch(st, d.id, id), seat = seatOf(m, id.uid), g = d.game | 0;
      if (m.status !== 'live' && m.status !== 'finished') throw new OnlineError('BAD_REQUEST', 'Match is not live.');
      if (g !== m.game && !m.results[g]) throw new OnlineError('BAD_REQUEST', 'Wrong game number.');
      if (m.results[g]) return { status: m.results[g].status };
      if (d.winnerSeat !== 0 && d.winnerSeat !== 1) throw new OnlineError('BAD_REQUEST');
      const rp = m.reports[g] || (m.reports[g] = {});
      rp[seat] = { w: d.winnerSeat, d: Math.max(0, Math.min(3600000, d.durationMs | 0)), r: Array.isArray(d.rounds) ? d.rounds.slice(0, 2).map(x => x | 0) : null };
      m.reportAt[g] = m.reportAt[g] || now;
      if (rp[0] && rp[1]) {
        const ok = rp[0].w === rp[1].w;
        finalize(st, m, g, { winnerSeat: ok ? rp[0].w : null, durationMs: rp[m.authority].d, rounds: rp[m.authority].r, status: ok ? 'verified' : 'disputed', reason: ok ? '' : 'reports_differ' }, now);
        // NOTE: "verified" here means two clients AGREE. Both could still be modified clients;
        // real competitive trust needs a dedicated authoritative game server (ranked, later).
      }
      return { status: m.results[g] ? m.results[g].status : 'pending' };
    },
    /* ---- rooms ---- */
    roomCreate(st, id, sess, d, now) {
      let code, n = 0; do { code = U.roomCode(); } while (st.rooms[code] && ++n < 50);
      if (st.rooms[code]) throw new OnlineError('NETWORK', 'Could not allocate a room code.');
      claim(st, id, sess, 'room', code, now);
      st.rooms[code] = { code, kind: d.kind === 'friend' ? 'friend' : 'private', hostUid: id.uid, arena: 0, status: 'open', createdAt: now, matchId: null, members: [member(id, d.ch, now, sess)] };
      return { room: st.rooms[code] };
    },
    roomJoin(st, id, sess, d, now) {
      const r = getRoom(st, d.code), mine = r.members.find(m => m.uid === id.uid);
      if (!mine) {
        if (r.status !== 'open') throw new OnlineError('ROOM_IN_MATCH');
        if (r.members.length >= 2) throw new OnlineError('ROOM_FULL');
        claim(st, id, sess, 'room', r.code, now);
        r.members.push(member(id, d.ch, now, sess));
      } else { mine.hb = now; mine.sess = sess; st.active[id.uid] = { k: 'room', id: r.code, sess, at: now }; }
      return { room: r };
    },
    roomLeave(st, id, sess, d, now) {
      const r = st.rooms[U.normCode(d.code)]; if (r && r.members.some(m => m.uid === id.uid)) roomRemove(st, r, id.uid, 'left', now);
      return { ok: true };
    },
    roomSetReady(st, id, sess, d, now) { const r = getRoom(st, d.code), m = r.members.find(m => m.uid === id.uid); if (!m) throw new OnlineError('BAD_REQUEST'); if (r.status === 'open') m.ready = !!d.ready; return { ok: true }; },
    roomSetLoadout(st, id, sess, d, now) { const r = getRoom(st, d.code), m = r.members.find(m => m.uid === id.uid); if (!m) throw new OnlineError('BAD_REQUEST'); m.ch = String(d.ch || '').slice(0, 40); m.ready = false; return { ok: true }; },
    roomSetArena(st, id, sess, d, now) { const r = getRoom(st, d.code); if (r.hostUid !== id.uid) throw new OnlineError('NOT_HOST'); r.arena = Math.max(0, Math.min((cfg.arenaCount || 4) - 1, d.arena | 0)); r.members.forEach(m => { if (m.uid !== id.uid) m.ready = false; }); return { ok: true }; },
    roomStart(st, id, sess, d, now) {
      const r = getRoom(st, d.code);
      if (r.hostUid !== id.uid) throw new OnlineError('NOT_HOST');
      if (r.status !== 'open') throw new OnlineError('ROOM_IN_MATCH');
      if (r.members.length < 2 || !r.members.every(m => m.ready)) throw new OnlineError('NOT_READY');
      const [h, g] = r.members;
      const m = makeMatch(st, { who: h, ch: h.ch, sess: h.sess }, { who: g, ch: g.ch, sess: g.sess }, r.kind === 'friend' ? 'friend' : 'room', r.code, now, r.arena);
      r.status = 'in_match'; r.matchId = m.id;
      return { matchId: m.id };
    },
    /* ---- friends / presence ---- */
    inviteSend(st, id, sess, d, now) {
      const r = getRoom(st, d.code);
      if (r.hostUid !== id.uid) throw new OnlineError('NOT_HOST');
      if (r.status !== 'open' || r.members.length >= 2) throw new OnlineError('ROOM_FULL');
      const p = st.presence[d.to];
      if (!p || now - p.seen > 20000) throw new OnlineError('FRIEND_OFFLINE');
      for (const i of Object.values(st.invites)) if (i.status === 'pending' && i.to === d.to && i.from.uid === id.uid) i.status = 'expired';
      const inv = { id: 'I' + U.rid(10), from: slim(id), to: d.to, kind: d.kind === 'challenge' ? 'challenge' : 'invite', code: r.code, status: 'pending', createdAt: now, expiresAt: now + cfg.inviteTtlMs };
      st.invites[inv.id] = inv; return { invite: inv };
    },
    inviteRespond(st, id, sess, d, now) {
      const i = st.invites[d.id];
      if (!i || i.to !== id.uid) throw new OnlineError('BAD_REQUEST');
      if (i.status !== 'pending') return { status: i.status };
      i.status = d.accept ? 'accepted' : 'declined'; return { status: i.status, code: i.code };
    }
  };

  class MockServer {
    constructor(store) { this.store = store; }
    async call(name, ident, sess, data) {
      await netGate();
      if (!FN[name]) throw new OnlineError('BAD_REQUEST', 'Unknown function ' + name);
      const out = await this.store.transact(st => { const now = Date.now(); purge(st, now); return FN[name](st, ident, sess, data || {}, now); });
      return out;
    }
  }
  G.MockServer = MockServer;

  /* ---------------- realtime pipe (Realtime Database stand-in) ---------------- */
  class MockRaw extends Emitter {
    constructor(o, hub) {
      super(); this.o = o; this.hub = hub; this.cid = 'c' + U.rid(8); this.closed = false;
      this.state = isOffline() ? 'offline' : 'connected';
      if (hub) { let s = hub.rt.get(o.matchId); if (!s) hub.rt.set(o.matchId, s = new Set()); s.add(this); }
      else { this.bc = new BroadcastChannel('guguk_mock_rt'); this.bc.onmessage = e => this._recv(e.data); }
      this._off = dev.events.on('net', () => this._net());
    }
    _net() {
      const s = isOffline() ? 'offline' : (this.state === 'offline' ? 'reconnecting' : this.state);
      if (s !== this.state) { this.state = s; this.emit('conn', s); }
    }
    send(env) {
      if (this.closed || this.state !== 'connected') return false;
      if (dev.net.loss && Math.random() < dev.net.loss) return true;
      const pkt = { m: this.o.matchId, c: this.cid, e: env }, go = () => this._post(pkt), d = lat();
      d > 0 ? setTimeout(go, d) : go(); return true;
    }
    _post(pkt) {
      if (this.hub) { for (const ch of this.hub.rt.get(this.o.matchId) || []) if (ch !== this) ch._recv(pkt); }
      else if (this.bc) try { this.bc.postMessage(pkt); } catch (e) {}
    }
    _recv(pkt) {
      if (this.closed || this.state !== 'connected' || !pkt || pkt.m !== this.o.matchId || pkt.c === this.cid) return;
      const d = lat(); d > 0 ? setTimeout(() => !this.closed && this.emit('msg', pkt.e), d) : this.emit('msg', pkt.e);
    }
    onMessage(cb) { return this.on('msg', cb); }
    onConnection(cb) { return this.on('conn', cb); }
    /** Re-establish after a drop. Resolves true when connected again. */
    async reconnect() {
      if (this.closed) return false;
      await U.sleep(250);
      if (isOffline()) return false;
      if (this.state !== 'connected') { this.state = 'connected'; this.emit('conn', 'connected'); }
      return true;
    }
    close() {
      this.closed = true; if (this._off) this._off();
      if (this.hub) { const s = this.hub.rt.get(this.o.matchId); if (s) s.delete(this); }
      if (this.bc) try { this.bc.close(); } catch (e) {}
    }
  }

  /* ---------------- service factory ---------------- */
  G.registerBackend('mock', function (config, ctx) {
    const auth = ctx.auth, hub = ctx.hub || null, sess = ctx.sess || ('s' + U.rid(8));
    const store = ctx.store || new MockStore({ hub });
    const server = new MockServer(store);
    const call = (n, d) => server.call(n, auth.getIdentity(), sess, d);
    const online = () => !isOffline();
    const slice = (sel, cb) => store.watchSlice(sel, cb);
    const svc = {
      auth,
      matchmaking: {
        async join({ character, mode }) { auth.assertCanPlay && auth.assertCanPlay(); return (await call('joinQueue', { ch: character, mode })).ticket; },
        cancel: id => call('cancelQueue', { id }),
        watchTicket: (id, cb) => slice(st => st.queue[id] || null, cb)
      },
      matches: {
        async get(id) { await netGate(); return store.read().matches[id] || null; },
        watch: (id, cb) => slice(st => st.matches[id] || null, cb),
        setLoadout: (id, l) => call('matchSetLoadout', { id, ch: l.ch }),
        ready: id => call('matchReady', { id }),
        rematch: id => call('matchRematch', { id }),
        leave: id => call('matchLeave', { id }),
        heartbeat: d => call('heartbeat', d),
        async findActive() {
          await netGate(); const st = store.read(), uid = auth.getIdentity().uid, a = st.active[uid];
          const m = a && a.k === 'match' && st.matches[a.id];
          return m && (m.status === 'live' || m.status === 'countdown') ? m : null;
        }
      },
      rooms: {
        async create({ kind, loadout }) { auth.assertCanPlay && auth.assertCanPlay(); return (await call('roomCreate', { kind, ch: loadout && loadout.ch })).room; },
        async join(code, loadout) { auth.assertCanPlay && auth.assertCanPlay(); return (await call('roomJoin', { code, ch: loadout && loadout.ch })).room; },
        leave: code => call('roomLeave', { code }),
        setReady: (code, ready) => call('roomSetReady', { code, ready }),
        setLoadout: (code, l) => call('roomSetLoadout', { code, ch: l.ch }),
        setArena: (code, arena) => call('roomSetArena', { code, arena }),
        async start(code) { return (await call('roomStart', { code })).matchId; },
        watch: (code, cb) => slice(st => st.rooms[code] || null, cb)
      },
      friends: {
        setPresence: stt => call('heartbeat', { st: stt }),
        watchPresence: (uids, cb) => slice(st => { const o = {}, now = Date.now(); for (const u of uids) { const p = st.presence[u]; o[u] = p && now - p.seen < 20000 ? { st: p.st || 'online', seen: p.seen, name: p.name, av: p.av, lv: p.lv } : null; } return o; }, cb),
        watchAllPresence: cb => slice(st => { const o = {}, now = Date.now(); for (const [u, p] of Object.entries(st.presence)) if (now - p.seen < 20000) o[u] = p; return o; }, cb),
        invite: d => call('inviteSend', d),
        watchInvites: cb => slice(st => { const uid = auth.getIdentity().uid, now = Date.now(); return Object.values(st.invites).filter(i => (i.to === uid || i.from.uid === uid) && now - i.createdAt < 120000); }, cb),
        respond: (id, accept) => call('inviteRespond', { id, accept })
      },
      realtime: {
        open: o => new MockRaw(o, hub),
        serverTime: () => Date.now(),
        isOnline: online,
        onConnection: cb => dev.events.on('net', () => cb(online() ? 'connected' : 'offline'))
      },
      results: {
        report: (matchId, r) => call('reportResult', Object.assign({ id: matchId }, r)),
        async getStats(uid) { await netGate(); return store.read().stats[uid] || null; },
        async getHistory(uid) { await netGate(); return store.read().history[uid] || []; }
      },
      _mock: { store, server, sess }
    };
    return svc;
  });

  /** Dev helper: wipe the shared mock database (all tabs). */
  dev.resetMockServer = () => { try { localStorage.removeItem(KEY); } catch (e) {} for (const s of localStores) s._notify(); };
})(window.GugukOnline);
