/* =====================================================================
 * Guguk Online - Match results manager
 * ---------------------------------------------------------------------
 * Responsibilities
 *   1. Report each finished game to the server (both players report; the
 *      server compares: agree => 'verified', differ => 'disputed',
 *      only one report => 'unverified').
 *   2. Remember the FINAL result the server decided for every game, and
 *      derive win/loss statistics + multiplayer match history from it.
 *   3. Keep a local copy in its OWN storage key (guguk_online_v1) so the
 *      existing save file (guguk_save_v2) and cloud-save format are never
 *      touched. Existing profile stats (matches / wins / pvpw) are still
 *      updated by the game's own pvpReward(), exactly as before.
 *
 * When Firebase is connected, the server-side stats/history are the source
 * of truth: refreshRemote() overwrites the local numbers with them.
 *
 * Clients never decide a competitive result. They only REPORT what they saw.
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter } = G, KEY = 'guguk_online_v1';

  class MatchResultsManager extends Emitter {
    constructor(services) {
      super(); this.svc = services; this.pending = {}; this.recorded = {};
      this.data = this._load();
    }
    _uid() { return this.svc.auth.getIdentity().uid; }
    _load() {
      try { const o = JSON.parse(localStorage.getItem(KEY)); if (o && typeof o === 'object') return Object.assign({ w: 0, l: 0, streak: 0, best: 0, hist: [], rec: {} }, o); } catch (e) {}
      return { w: 0, l: 0, streak: 0, best: 0, hist: [], rec: {} };
    }
    _save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) {} }
    stats() { const d = this.data, t = d.w + d.l; return { w: d.w, l: d.l, total: t, rate: t ? Math.round(100 * d.w / t) : 0, streak: d.streak, best: d.best }; }
    history() { return this.data.hist.slice(); }

    /** Report my view of a finished game. Safe to call twice (idempotent per game). */
    async report(match, game, mySeat, localWon, durationMs, rounds) {
      const key = match.id + '#' + game;
      if (this.pending[key]) return this.pending[key];
      const winnerSeat = localWon ? mySeat : 1 - mySeat;
      const p = (async () => {
        for (let i = 0; i < 4; i++) {
          try { return await this.svc.results.report(match.id, { game, winnerSeat, durationMs, rounds }); }
          catch (e) { if (e && (e.code === 'BAD_REQUEST' || e.code === 'MATCH_NOT_FOUND')) throw e; await G.util.sleep(1200); }
        }
        return null;
      })();
      this.pending[key] = p; p.catch(() => {});
      return p;
    }

    /**
     * Called whenever the match document changes. When a game has a FINAL result
     * (anything except 'pending') we record it once into stats + history.
     */
    consume(match, mySeat) {
      if (!match || !match.results) return;
      for (const [g, r] of Object.entries(match.results)) {
        const key = match.id + '#' + g;
        if (this.recorded[key] || this.data.rec[key]) continue;
        this.recorded[key] = 1;
        if (r.status === 'disputed' || r.winnerSeat == null) { this.emit('recorded', { key, r, disputed: true }); continue; }
        const me = match.players[mySeat], opp = match.players[1 - mySeat], win = r.winnerSeat === mySeat, d = this.data;
        if (win) { d.w++; d.streak++; d.best = Math.max(d.best, d.streak); } else { d.l++; d.streak = 0; }
        d.hist.unshift({ id: match.id, game: +g, ts: Date.now(), opp: { uid: opp.uid, name: opp.name, av: opp.av }, me: me.ch, oc: opp.ch, win, dur: r.durationMs | 0, status: r.status, reason: r.reason || '', kind: match.kind, mock: G.cfg.mode === 'mock' });
        d.hist.length = Math.min(d.hist.length, G.cfg.maxHistory || 50);
        d.rec[key] = 1; const ks = Object.keys(d.rec); if (ks.length > 200) for (const k of ks.slice(0, ks.length - 200)) delete d.rec[k];
        this._save(); this.emit('recorded', { key, r, win });
      }
    }
    /** Pull authoritative stats/history from the backend (no-op harm in mock mode). */
    async refreshRemote() {
      try {
        const uid = this._uid(), [s, h] = await Promise.all([this.svc.results.getStats(uid), this.svc.results.getHistory(uid)]);
        if (G.cfg.mode === 'firebase' && s) { Object.assign(this.data, { w: s.w | 0, l: s.l | 0, streak: s.streak | 0, best: s.best | 0 }); if (Array.isArray(h) && h.length) this.data.hist = h.slice(0, G.cfg.maxHistory); this._save(); this.emit('refreshed'); }
      } catch (e) { G.log.debug('refreshRemote', e); }
    }
    clearLocal() { this.data = { w: 0, l: 0, streak: 0, best: 0, hist: [], rec: {} }; this._save(); }
  }
  G.MatchResultsManager = MatchResultsManager;
})(window.GugukOnline);
