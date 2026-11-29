/* =====================================================================
 * Guguk Online - Matchmaking service (client side)
 * ---------------------------------------------------------------------
 * Flow:  start() -> ticket in the queue -> server pairs two tickets and
 *        creates the match -> 'matched' (matchId).
 *
 * The CLIENT never picks its opponent. It only (1) files a ticket,
 * (2) watches that ticket, (3) can cancel it. Pairing is done by the
 * backend (MockServer.pair() in dev, a Cloud Function on Firebase), which
 * also guarantees a player is never queued twice and never paired with
 * themselves.
 *
 * Events: 'matched'(matchId)  'timeout'  'cancelled'  'error'(err)
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter, OnlineError } = G;

  class MatchmakingService extends Emitter {
    constructor(services) { super(); this.svc = services; this.reset(); }
    reset() { this._stop(); this.ticket = null; this.startedAt = 0; this.timeoutAt = 0; this.active = false; }
    _stop() { if (this._unsub) { this._unsub(); this._unsub = null; } clearTimeout(this._to); this._to = null; }
    get searching() { return this.active; }
    elapsed() { return this.active ? Date.now() - this.startedAt : 0; }

    /** Join the queue. Rejects with OnlineError (ALREADY_ACTIVE, OFFLINE, NOT_AVAILABLE...). */
    async start({ character, mode = 'casual' } = {}) {
      if (this.active) throw new OnlineError('BAD_REQUEST', 'Already searching.');
      if (mode !== 'casual') throw new OnlineError('NOT_AVAILABLE', 'Ranked matchmaking is not available yet.');
      this.active = true; this.startedAt = Date.now(); this.timeoutAt = this.startedAt + G.cfg.queueTimeoutMs;
      let t;
      try { t = await this.svc.matchmaking.join({ character, mode }); }
      catch (e) { this.reset(); throw e; }
      if (!this.active) { try { await this.svc.matchmaking.cancel(t.id); } catch (e) {} return t; }  // cancelled while joining
      this.ticket = t;
      this._unsub = this.svc.matchmaking.watchTicket(t.id, x => this._onTicket(x));
      // local safety net in case the server never answers
      this._to = setTimeout(() => { if (this.active) { this._giveUp(); this.emit('timeout'); } }, G.cfg.queueTimeoutMs + 2500);
      return t;
    }
    _onTicket(t) {
      if (!this.active) return;
      if (!t) { this.reset(); this.emit('cancelled'); return; }
      if (t.status === 'matched' && t.matchId) { const id = t.matchId; this.reset(); this.emit('matched', id); }
      else if (t.status === 'timeout') { this.reset(); this.emit('timeout'); }
    }
    _giveUp() { const t = this.ticket; this.reset(); if (t) this.svc.matchmaking.cancel(t.id).catch(() => {}); }
    /**
     * Cancel the search. Returns {matched, matchId}: if the server paired us a split
     * second earlier, the match already exists and the caller must leave it properly.
     */
    async cancel() {
      if (!this.active) return { ok: true };
      const t = this.ticket; this.reset();
      if (!t) return { ok: true };
      try { return await this.svc.matchmaking.cancel(t.id) || { ok: true }; } catch (e) { return { ok: false, error: e }; }
    }
  }
  G.MatchmakingService = MatchmakingService;
})(window.GugukOnline);
