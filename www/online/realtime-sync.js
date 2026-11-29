/* =====================================================================
 * Guguk Online - Real-time synchronization
 * ---------------------------------------------------------------------
 * SyncChannel wraps a RAW transport (Firebase Realtime Database, a
 * WebSocket relay, WebRTC... or the mock pipe) and adds everything the game
 * needs on top of a dumb pipe:
 *
 *   - message envelope  { v, s(seat), n(seq), t(type), ...payload }
 *   - sender rules      who may send which message type (server-style
 *                       validation on the receiving side):
 *                         authority only : 'go', 's' (state snapshots), 'rg'
 *                         guest only     : 'in' (inputs)
 *   - ordering          snapshots are "latest wins": stale/out-of-order
 *                       snapshots are dropped, control messages are kept
 *   - rate limiting & size caps (a hostile peer cannot flood the game)
 *   - liveness          1 Hz heartbeat + peerAge() (ms since anything arrived)
 *   - round-trip time   ping/pong
 *
 * AUTHORITY MODEL
 *   One client of the two (seat 0, chosen by the SERVER, not by the players)
 *   runs the fight simulation. The other sends inputs and renders snapshots.
 *   This is the same model as the existing LAN mode. It is cheap and works
 *   with Firebase, but it is NOT cheat-proof: a modified authority client
 *   can fake a fight. Final results are therefore cross-checked by the server
 *   (both players report; see match-results.js) and Ranked must wait for a
 *   dedicated server simulation. Nothing here makes that claim for you.
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter } = G;

  const AUTH_ONLY = new Set(['go', 's', 'rg']);
  const GUEST_ONLY = new Set(['in', 'ga']);
  const LATEST_ONLY = new Set(['s', 'in']);      // droppable: newer state supersedes older
  const MAX_BYTES = 12000;
  const LIMITS = { s: 60, in: 90, default: 30 };  // messages per second per type

  class SyncChannel extends Emitter {
    /**
     * @param raw       transport channel (send/onMessage/onConnection/close/reconnect)
     * @param o         { seat, authoritySeat, matchId }
     */
    constructor(raw, o) {
      super();
      this.raw = raw; this.seat = o.seat; this.authSeat = o.authoritySeat | 0; this.matchId = o.matchId;
      this.seq = 0; this.lastRecv = {}; this.peerSeen = 0; this.openedAt = Date.now();
      this.bucket = {}; this.rtt = 0; this.state = raw.state || 'connected'; this.closed = false;
      this._off = [raw.onMessage(m => this._in(m)), raw.onConnection(s => this._conn(s))];
      this._hb = setInterval(() => { this.send({ t: 'hb' }); this.send({ t: 'p', ts: Date.now() }); }, 3000);
    }
    get isAuthority() { return this.seat === this.authSeat; }
    _conn(s) { this.state = s; this.emit('connection', s); }
    /** ms since the last message from the opponent (counted from channel open if none yet). */
    peerAge() { return Date.now() - (this.peerSeen || this.openedAt); }
    send(msg) {
      if (this.closed || this.state !== 'connected') return false;
      if (AUTH_ONLY.has(msg.t) && !this.isAuthority) return false;
      if (GUEST_ONLY.has(msg.t) && this.isAuthority) return false;
      const env = Object.assign({ v: G.PROTOCOL, s: this.seat, n: ++this.seq }, msg);
      return this.raw.send(env);
    }
    _allow(t) {
      const now = Date.now(), b = this.bucket[t] || (this.bucket[t] = { at: now, n: 0 }), lim = LIMITS[t] || LIMITS.default;
      if (now - b.at >= 1000) { b.at = now; b.n = 0; }
      return ++b.n <= lim;
    }
    _in(m) {
      if (this.closed || !m || typeof m !== 'object' || typeof m.t !== 'string') return;
      if (m.v !== G.PROTOCOL) { this.emit('badversion', m.v); return; }
      if (m.s === this.seat || (m.s !== 0 && m.s !== 1)) return;
      try { if (JSON.stringify(m).length > MAX_BYTES) return; } catch (e) { return; }
      if (AUTH_ONLY.has(m.t) && m.s !== this.authSeat) return;      // only the authority may send these
      if (GUEST_ONLY.has(m.t) && m.s === this.authSeat) return;
      if (!this._allow(m.t)) return;
      this.peerSeen = Date.now();
      if (LATEST_ONLY.has(m.t)) { if (m.n <= (this.lastRecv[m.t] || 0)) return; this.lastRecv[m.t] = m.n; }
      if (m.t === 'hb') return;
      if (m.t === 'p') { this.send({ t: 'q', ts: m.ts }); return; }
      if (m.t === 'q') { const r = Date.now() - m.ts; if (r >= 0 && r < 10000) this.rtt = Math.round(this.rtt ? this.rtt + (r - this.rtt) * .3 : r); return; }
      this.emit('message', m);
    }
    async reconnect() {
      const ok = await this.raw.reconnect();
      if (ok) { this.state = 'connected'; this.lastRecv = {}; this.seq += 1000; }
      return ok;
    }
    close() {
      if (this.closed) return; this.closed = true; clearInterval(this._hb);
      for (const f of this._off) try { f && f(); } catch (e) {}
      try { this.raw.close(); } catch (e) {}
    }
  }
  G.SyncChannel = SyncChannel;

  /** Factory used by the session manager: open a channel for a match. */
  G.openSyncChannel = function (services, match, seat) {
    const raw = services.realtime.open({ matchId: match.id, seat, uid: services.auth.getIdentity().uid });
    return new SyncChannel(raw, { seat, authoritySeat: match.authority, matchId: match.id });
  };
})(window.GugukOnline);
