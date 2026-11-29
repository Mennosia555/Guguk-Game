/* =====================================================================
 * Guguk Online - core
 * ---------------------------------------------------------------------
 * Namespace, event emitter, error type, helpers and the SERVICE CONTRACTS.
 *
 * ARCHITECTURE OVERVIEW
 *
 *   game (index.html) <-> game-bridge.js <-> SessionManager <-> services
 *                                                |
 *   ui.js (canvas screens) ----reads state-------+
 *
 *   services = { auth, matchmaking, rooms, friends, matches, realtime, results }
 *   Every service is an object that satisfies G.CONTRACT below. There are two
 *   interchangeable backends:
 *      'mock'     (mock-backend.js)     - dev only, runs in the browser
 *      'firebase' (firebase-backend.js) - skeleton for the real thing
 *   Nothing outside the backend files knows which one is active.
 *
 *   The networking layer (this folder, except game-bridge.js and ui.js)
 *   never touches the canvas, the save file or gameplay code.
 * ===================================================================== */
(function (root) {
  'use strict';
  const G = root.GugukOnline = root.GugukOnline || {};
  G.VERSION = '1.0.0';
  G.PROTOCOL = 1;

  const DEF = {
    mode: 'mock', devTools: true, queueTimeoutMs: 60000, countdownMs: 5000, loadTimeoutMs: 20000,
    heartbeatMs: 3000, peerAwayMs: 2500, reconnectGraceMs: 20000, resultTimeoutMs: 8000,
    inviteTtlMs: 60000, snapshotHz: 30, maxHistory: 50, arenaCount: 4, debug: false,
    firebase: { databaseURL: '', functionsRegion: 'us-central1' }
  };
  G.cfg = Object.assign({}, DEF, root.GUGUK_ONLINE_CONFIG || {});

  /* ---------- logging ---------- */
  const mk = lvl => (...a) => { if (lvl === 'error' || lvl === 'warn' || G.cfg.debug) try { console[lvl === 'debug' ? 'log' : lvl]('[GugukOnline]', ...a); } catch (e) {} };
  G.log = { debug: mk('debug'), info: mk('info'), warn: mk('warn'), error: mk('error') };

  /* ---------- event emitter ---------- */
  class Emitter {
    constructor() { this._h = {}; }
    on(e, f) { (this._h[e] = this._h[e] || []).push(f); return () => this.off(e, f); }
    off(e, f) { this._h[e] = (this._h[e] || []).filter(x => x !== f); }
    emit(e, ...a) { for (const f of (this._h[e] || []).slice()) { try { f(...a); } catch (err) { G.log.error('listener for', e, err); } } }
  }
  G.Emitter = Emitter;

  /* ---------- errors ---------- */
  const TEXT = {
    OFFLINE: 'No internet connection.',
    NETWORK: 'Network error. Please try again.',
    NOT_CONFIGURED: 'Online services are not set up yet.',
    AUTH_REQUIRED: 'Sign in to your account to play online.',
    ALREADY_ACTIVE: 'You are already in a match, room or queue (maybe on another device).',
    QUEUE_TIMEOUT: 'No opponent found. Try again in a moment.',
    ROOM_NOT_FOUND: 'Room not found. Check the code.',
    ROOM_FULL: 'This room is already full.',
    ROOM_CLOSED: 'This room was closed.',
    ROOM_IN_MATCH: 'A match is already running in this room.',
    NOT_HOST: 'Only the host can do that.',
    NOT_READY: 'Both players must be READY.',
    NOT_AVAILABLE: 'This feature is not available yet.',
    BAD_REQUEST: 'Invalid request.',
    MATCH_NOT_FOUND: 'This match no longer exists.',
    FRIEND_OFFLINE: 'That friend is not online right now.',
    LOAD_TIMEOUT: 'The opponent failed to load the match.',
    VERSION: 'The opponent uses an incompatible game version.'
  };
  class OnlineError extends Error {
    constructor(code, msg, extra) { super(msg || TEXT[code] || code); this.name = 'OnlineError'; this.code = code; if (extra) Object.assign(this, extra); }
  }
  G.OnlineError = OnlineError;
  G.errorText = e => (e && (TEXT[e.code] || e.message)) || 'Something went wrong.';

  /* ---------- helpers ---------- */
  const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
  const rnd = n => {
    try { const a = new Uint32Array(1); root.crypto.getRandomValues(a); return a[0] % n; } catch (e) { return Math.floor(Math.random() * n); }
  };
  G.util = {
    rid(n = 10) { let s = ''; for (let i = 0; i < n; i++) s += ALPH[rnd(ALPH.length)].toLowerCase(); return s; },
    roomCode() { let s = ''; for (let i = 0; i < 6; i++) s += ALPH[rnd(ALPH.length)]; return s; },
    normCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); },
    fmtCode(c) { c = String(c || ''); return c.length === 6 ? c.slice(0, 3) + '-' + c.slice(3) : c; },
    sanitizeName(s) { return String(s || '').replace(/[^\w \-.]/g, '').trim().slice(0, 14) || 'Player'; },
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    clone: o => JSON.parse(JSON.stringify(o)),
    fmtTime(ms) { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  };

  /* ---------- service contracts ----------
   * A backend factory must return an object with these members. Signatures:
   *
   * auth        getIdentity() -> {uid,name,av,lv,ttl,guest}   (sync, always current)
   *             getToken() -> Promise<string|null>             (ID token for the backend)
   *             isSignedIn() -> bool
   * matchmaking join({character}) -> Promise<Ticket>
   *             cancel(ticketId) -> Promise
   *             watchTicket(ticketId, cb(ticket|null)) -> unsubscribe
   * matches     get(id) / watch(id, cb(match|null)) -> unsubscribe
   *             setLoadout(id,{ch}) / ready(id) / rematch(id) / leave(id) / heartbeat(d)
   *             findActive() -> Promise<match|null>   (for resume after a reload)
   * rooms       create({kind,loadout}) / join(code,loadout) / leave(code)
   *             setReady(code,bool) / setLoadout(code,{ch}) / setArena(code,i) / start(code)
   *             watch(code, cb(room|null)) -> unsubscribe
   * friends     setPresence(state) / watchPresence(uids, cb(map)) -> unsubscribe
   *             invite({to,kind,code}) / watchInvites(cb(list)) -> unsubscribe / respond(id,accept)
   * realtime    open({matchId,seat,uid}) -> RawChannel   (see realtime-sync.js)
   *             serverTime() -> ms   isOnline() -> bool   onConnection(cb) -> unsubscribe
   * results     report(matchId,{game,winnerSeat,durationMs,rounds}) -> Promise
   *             getStats(uid) -> Promise<Stats|null>   getHistory(uid) -> Promise<Entry[]>
   * ------------------------------------------------------------------ */
  G.CONTRACT = {
    auth: ['getIdentity', 'getToken', 'isSignedIn'],
    matchmaking: ['join', 'cancel', 'watchTicket'],
    matches: ['get', 'watch', 'setLoadout', 'ready', 'rematch', 'leave', 'heartbeat', 'findActive'],
    rooms: ['create', 'join', 'leave', 'setReady', 'setLoadout', 'setArena', 'start', 'watch'],
    friends: ['setPresence', 'watchPresence', 'invite', 'watchInvites', 'respond'],
    realtime: ['open', 'serverTime', 'isOnline', 'onConnection'],
    results: ['report', 'getStats', 'getHistory']
  };
  G.assertServices = function (svc) {
    const miss = [];
    for (const k of Object.keys(G.CONTRACT)) {
      if (!svc[k]) { miss.push(k); continue; }
      for (const m of G.CONTRACT[k]) if (typeof svc[k][m] !== 'function') miss.push(k + '.' + m);
    }
    if (miss.length) throw new OnlineError('NOT_CONFIGURED', 'Backend is missing: ' + miss.join(', '));
    return svc;
  };

  /* ---------- backend registry ---------- */
  G.backends = {};
  G.registerBackend = (name, factory) => { G.backends[name] = factory; };

  /* ---------- dev switches shared by the mock backend ---------- */
  G.dev = G.dev || {};
})(typeof window !== 'undefined' ? window : globalThis);
