/* =====================================================================
 * Guguk Online - Multiplayer session manager
 * ---------------------------------------------------------------------
 * The single owner of "what is my online state right now". It ties the
 * services together and exposes ONE plain state object (S) that the UI
 * reads every frame, plus methods the UI calls. It knows nothing about the
 * canvas, the save file or fight code: the game talks to it only through
 * events (see game-bridge.js).
 *
 *   state   idle | searching | found | room | loading | live | ended
 *   S.conn  ok | reconnecting | lost     (MY connection)
 *   S.peer  ok | away                    (OPPONENT's connection)
 *
 *   quick match:  idle -> searching -> found(countdown) -> loading -> live
 *   private room: idle -> room -> (host starts) found -> loading -> live
 *   after a game: results (S.result) -> rematch (same match) | leave
 *
 * Disconnects: every client heartbeats to the server. A silent opponent is
 * "away": the authority PAUSES the fight and waits up to reconnectGraceMs.
 * If they do not return the SERVER (not the surviving client) declares the
 * forfeit. My own drop => 'reconnecting' (auto-retry) and the same grace
 * window applies to me.
 *
 * Events: 'state'(new,old) 'error'(err) 'toast'(text) 'start'({authority,resume,match})
 *         'message'(msg)  'hold'(bool)  'rematch'(game)  'forceEnd'(result)
 *         'over'(info)  'closed'  'conn'(state)  'invite'(inv) 'inviteResult'(inv)
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter, OnlineError } = G, cfg = G.cfg;

  class SessionManager extends Emitter {
    /** @param services contract-checked backend services  @param host game adapter {getLoadout()} */
    constructor(services, host) {
      super();
      this.svc = services; this.host = host || { getLoadout: () => ({ ch: '' }) };
      this.mm = new G.MatchmakingService(services);
      this.rooms = new G.RoomManager(services);
      this.friends = new G.FriendsService(services);
      this.results = new G.MatchResultsManager(services);
      this.channel = null; this.started = false;
      this.S = {
        state: 'idle', conn: 'ok', peer: 'ok', error: null, match: null, mySeat: -1, me: null, opp: null, countdown: 0,
        game: 1, result: null, rematch: { me: false, opp: false }, over: null, startedAt: 0, rtt: 0, roomClosed: '', lastSearchError: null
      };
      this._wire();
    }
    get S_() { return this.S; }
    ident() { return this.svc.auth.getIdentity(); }
    now() { return this.svc.realtime.serverTime(); }
    active() { return this.S.state !== 'idle'; }
    inMatch() { return ['found', 'loading', 'live', 'ended'].includes(this.S.state) && !!this.S.match; }

    _set(s) { const o = this.S.state; if (o === s) return; this.S.state = s; this.emit('state', s, o); this._presence(); }
    _err(e) { const code = (e && e.code) || 'NETWORK'; this.S.error = { code, text: G.errorText(e) }; this.emit('error', this.S.error); return this.S.error; }
    clearError() { this.S.error = null; }

    _wire() {
      this.mm.on('matched', id => this._enterMatch(id));
      this.mm.on('timeout', () => { this._set('idle'); this.S.lastSearchError = this._err(new OnlineError('QUEUE_TIMEOUT')); });
      this.mm.on('cancelled', () => { if (this.S.state === 'searching') { this._set('idle'); this.S.lastSearchError = this._err(new OnlineError('NETWORK', 'Search cancelled (connection problem).')); } });
      this.rooms.on('started', id => { if (this.S.state === 'room') this._enterMatch(id); });
      this.rooms.on('closed', reason => {
        const txt = { host_left: 'The host left the room.', timeout: 'The room closed (connection lost).', removed: 'You were removed from the room.', closed: 'The room was closed.' }[reason] || 'The room was closed.';
        if (this.S.state === 'room') { this._set('idle'); this.emit('toast', txt); this.S.roomClosed = txt; }
        else if (this.inMatch()) { this.S.roomClosed = txt; }
      });
      this.rooms.on('update', () => { if (this.S.state === 'room') this.emit('state', 'room', 'room'); });
      this.friends.on('invite', i => this.emit('invite', i));
      this.friends.on('inviteResult', i => this.emit('inviteResult', i));
      this.results.on('recorded', () => this.emit('state', this.S.state, this.S.state));
    }

    /* ---------------- lifecycle ---------------- */
    /** Start background duties (heartbeat, presence, invites). Safe to call repeatedly. */
    start() {
      if (this.started) return; this.started = true;
      this.friends.start();
      this._hb = setInterval(() => this._beat(), cfg.heartbeatMs);
      this._tk = setInterval(() => { try { this._tick(); } catch (e) { G.log.error('tick', e); } }, 250);
      this._beat(); this._resumeCheck();
      this.results.refreshRemote();
    }
    stop() { clearInterval(this._hb); clearInterval(this._tk); this.friends.stop(); this.started = false; }
    _presenceState() { const s = this.S.state; return (s === 'found' || s === 'loading' || s === 'live') ? 'in_match' : s === 'room' ? 'in_room' : 'online'; }
    _presence() { if (this.started) this._beat(); }
    async _beat() {
      if (!this.started) return;
      const S = this.S, d = { st: this._presenceState() };
      try { await this.svc.matches.heartbeat(d); this._fails = 0; }
      catch (e) { this._fails = (this._fails || 0) + 1; }
    }
    async _resumeCheck() {
      try {
        const m = await this.svc.matches.findActive();
        if (!m || this.S.state !== 'idle') return;
        const seat = m.players.findIndex(p => p.uid === this.ident().uid);
        if (seat < 0) return;
        if (m.status === 'live' && seat !== m.authority) { this.emit('toast', 'Rejoining your match...'); await this._enterMatch(m, { resume: true }); }
        else if (m.status === 'live') { this.emit('toast', 'Your previous match could not be resumed (host left the app).'); await this.svc.matches.leave(m.id); }
        else if (m.status === 'countdown') { await this._enterMatch(m, {}); }
      } catch (e) { G.log.debug('resume', e); }
    }

    /* ---------------- quick match ---------------- */
    async quickMatch() {
      if (this.S.state !== 'idle') return;
      this.S.error = null; this.S.lastSearchError = null; this.S.roomClosed = '';
      try {
        this.svc.auth.assertCanPlay && this.svc.auth.assertCanPlay();
        this._set('searching');
        await this.mm.start({ character: this.host.getLoadout().ch, mode: 'casual' });
      } catch (e) { this._set('idle'); this.S.lastSearchError = this._err(e); }
    }
    async cancelSearch() {
      if (this.S.state !== 'searching') return;
      const r = await this.mm.cancel();
      if (r && r.matched && r.matchId) {                 // lost the race: server already made the match
        try { await this.svc.matches.leave(r.matchId); } catch (e) {}
      }
      this.S.error = null; this._set('idle');
    }
    searchInfo() { return { elapsed: this.mm.elapsed(), total: cfg.queueTimeoutMs }; }

    /* ---------------- rooms ---------------- */
    async createRoom(kind = 'private') {
      if (this.S.state !== 'idle') return null; this.S.error = null; this.S.roomClosed = '';
      try { this.svc.auth.assertCanPlay && this.svc.auth.assertCanPlay(); const r = await this.rooms.create({ kind, loadout: this.host.getLoadout() }); this._set('room'); return r; }
      catch (e) { this._err(e); return null; }
    }
    async joinRoom(code) {
      if (this.S.state !== 'idle') return null; this.S.error = null; this.S.roomClosed = '';
      try { this.svc.auth.assertCanPlay && this.svc.auth.assertCanPlay(); const r = await this.rooms.join(code, this.host.getLoadout()); this._set('room'); return r; }
      catch (e) { this._err(e); return null; }
    }
    async leaveRoom() { await this.rooms.leave(); if (this.S.state === 'room') this._set('idle'); }
    async setReady(b) { try { await this.rooms.setReady(b); } catch (e) { this._err(e); } }
    async setArena(i) { try { await this.rooms.setArena(i); } catch (e) { this._err(e); } }
    async startRoomMatch() { try { await this.rooms.start(); } catch (e) { this._err(e); } }
    /** Change my Guguk. Works in a room and during the "opponent found" countdown. */
    async setCharacter(ch) {
      try {
        if (this.S.state === 'room') await this.rooms.setCharacter(ch);
        else if (this.S.state === 'found' && this.S.match) await this.svc.matches.setLoadout(this.S.match.id, { ch });
      } catch (e) { this._err(e); }
    }

    /* ---------------- friends ---------------- */
    /** Create (or reuse) my room and invite a friend into it. */
    async inviteFriend(uid, kind = 'invite') {
      try {
        if (this.S.state === 'idle') { const r = await this.createRoom(kind === 'challenge' ? 'friend' : 'private'); if (!r) return false; }
        if (this.S.state !== 'room' || !this.rooms.isHost()) throw new OnlineError('NOT_HOST');
        await this.friends.invite(uid, kind, this.rooms.code); this.emit('toast', kind === 'challenge' ? 'Challenge sent!' : 'Invitation sent!'); return true;
      } catch (e) { this._err(e); return false; }
    }
    async acceptInvite(inv) {
      if (this.S.state !== 'idle') { this.emit('toast', 'Finish your current activity first.'); return false; }
      try { await this.friends.respond(inv.id, true); const r = await this.joinRoom(inv.code); return !!r; } catch (e) { this._err(e); return false; }
    }
    async declineInvite(inv) { try { await this.friends.respond(inv.id, false); } catch (e) { G.log.debug(e); } }

    /* ---------------- match entry ---------------- */
    async _enterMatch(m, opt = {}) {
      try {
        if (typeof m === 'string') m = await this.svc.matches.get(m);
        if (!m) throw new OnlineError('MATCH_NOT_FOUND');
        const uid = this.ident().uid, seat = m.players.findIndex(p => p.uid === uid);
        if (seat < 0) throw new OnlineError('BAD_REQUEST');
        this._teardownMatch(true);
        const S = this.S; S.match = m; S.mySeat = seat; S.me = m.players[seat]; S.opp = m.players[1 - seat];
        S.game = m.game; S.result = null; S.over = null; S.error = null; S.peer = 'ok'; S.conn = 'ok';
        S.rematch = { me: !!m.rematch[seat], opp: !!m.rematch[1 - seat] };
        this._started = false; this._goAcked = false; this._goTries = 0; this._go = null; this._holding = false; this._ready = false;
        this.channel = G.openSyncChannel(this.svc, m, seat);
        this.channel.on('message', x => this._onMessage(x));
        this.channel.on('connection', s => { if (s !== 'connected') this._holdFor('conn'); });
        this._unwatch = this.svc.matches.watch(m.id, d => this._onMatchDoc(d));
        this._set(opt.resume ? 'loading' : 'found');
        if (opt.resume) { S.resume = true; this._loadStart = Date.now(); this._doReady(); }
      } catch (e) { this._err(e); this._teardownMatch(); this._set('idle'); }
    }
    _beginLoading() {
      if (this.S.state !== 'found') return;
      this._loadStart = Date.now(); this._set('loading'); this._doReady();
      if (this.channel) this.channel.send({ t: 'hello', g: this.S.game });
    }
    async _doReady() {
      const m = this.S.match; if (!m || this._ready) return;
      for (let i = 0; i < 6; i++) {
        try { const r = await this.svc.matches.ready(m.id); if (r) { this._ready = true; return; } }
        catch (e) { if (e && e.code === 'MATCH_NOT_FOUND') return; await G.util.sleep(500); }
      }
    }
    _goLive() {
      const S = this.S;
      if (this._started || (S.state !== 'loading' && S.state !== 'found')) return;
      if (S.mySeat !== S.match.authority && !S.resume) return;   // a guest goes live when the authority's 'go' arrives
      this._started = true; S.startedAt = Date.now(); this._set('live');
      const auth = S.mySeat === S.match.authority;
      if (auth) this.emit('start', { authority: true, resume: false, match: S.match });
      else if (S.resume) { S.resume = false; this.emit('start', { authority: false, resume: true, match: S.match }); }
    }
    /** Authority calls this after it started the sim: the 'go' message is resent until the guest acknowledges. */
    sendGo(msg) { this._go = msg; this._goAcked = false; this._goTries = 0; this._resendGo(); clearInterval(this._goT); this._goT = setInterval(() => this._resendGo(), 1000); }
    _resendGo() {
      if (this._goAcked || !this._go || !this.channel) { clearInterval(this._goT); return; }
      if (++this._goTries > 20) { clearInterval(this._goT); this.S.error = { code: 'LOAD_TIMEOUT', text: G.errorText({ code: 'LOAD_TIMEOUT' }) }; this.emit('error', this.S.error); return; }
      this.channel.send(this._go);
    }
    _onMessage(m) {
      if (m.t === 'go') {
        if (!this._started && (this.S.state === 'loading' || this.S.state === 'found' || this.S.state === 'live')) {
          this._started = true; this.S.startedAt = Date.now(); this._set('live'); this.emit('start', { authority: false, resume: false, match: this.S.match, go: m });
        }
        this.channel && this.channel.send({ t: 'ga' }); return;
      }
      if (m.t === 'ga') { this._goAcked = true; return; }
      if (m.t === 'hello') { return; }
      this.emit('message', m);
    }

    /* ---------------- match document updates ---------------- */
    _onMatchDoc(d) {
      const S = this.S; if (!S.match) return;
      if (!d) { this._over({ reason: 'gone', by: -1 }); return; }
      const seat = S.mySeat; S.match = d; S.me = d.players[seat]; S.opp = d.players[1 - seat];
      S.rematch = { me: !!d.rematch[seat], opp: !!d.rematch[1 - seat] };
      this.results.consume(d, seat);
      if (d.game > S.game) { S.game = d.game; S.result = null; this.emit('rematch', d.game); }
      const r = d.results && d.results[S.game];
      if (r) { const was = S.result; S.result = Object.assign({ game: S.game }, r, { localWinner: r.winnerSeat === seat }); if (!was || was.status !== r.status) this.emit('result', S.result); if (r.status === 'forfeit' && S.gameEnded !== S.game) this.emit('forceEnd', S.result); }
      if (d.status === 'live' && (S.state === 'loading' || S.state === 'found')) { if (S.state === 'found' && Date.now() < d.startAt) return; this._goLive(); }
      if (d.status === 'abandoned') this._over({ reason: d.reason, by: d.leftBy });
      else if (d.status === 'finished') this._over({ reason: d.reason, by: d.leftBy });
      this.emit('state', S.state, S.state);
    }
    _over(info) {
      const S = this.S; if (S.over || !S.match) return;
      S.over = info; this._holdFor('over');
      if (S.state === 'found' || S.state === 'loading') this._set('ended');
      this.emit('over', info);
    }

    /* ---------------- game events from the bridge ---------------- */
    /** The fight sim reached a final result (local view). */
    onGameEnd({ localWon, durationMs, rounds }) {
      const S = this.S; if (!S.match || S.gameEnded === S.game) return;
      S.gameEnded = S.game;
      if (!S.result) S.result = { game: S.game, status: 'pending', winnerSeat: localWon ? S.mySeat : 1 - S.mySeat, durationMs, localWinner: !!localWon, rounds };
      S.localDuration = durationMs;
      this.results.report(S.match, S.game, S.mySeat, localWon, durationMs, rounds).catch(e => this._err(e));
    }
    async requestRematch() {
      const S = this.S; if (!S.match || S.over) return;
      try { S.rematch.me = true; await this.svc.matches.rematch(S.match.id); } catch (e) { S.rematch.me = false; this._err(e); }
    }
    gameStarted() { const S = this.S; S.gameEnded = 0; }

    /* ---------------- liveness / reconnection ---------------- */
    _holdFor(why) {
      const S = this.S;
      const hold = S.conn !== 'ok' || S.peer !== 'ok' || !!S.over;
      if (hold !== this._holding) { this._holding = hold; this.emit('hold', hold); }
    }
    _tick() {
      const S = this.S, now = this.now();
      if (S.state === 'found') {
        S.countdown = Math.max(0, S.match.startAt - now);
        if (S.countdown <= 0 && !S.over) this._beginLoading();
      }
      if ((S.state === 'loading' || S.state === 'live') && this.channel && (!S.over || S.conn !== 'ok')) this._liveness();
      if (S.state === 'loading' && !S.over && Date.now() - this._loadStart > cfg.loadTimeoutMs + 4000) { this._over({ reason: 'load_timeout', by: -1 }); }
      if (this.channel) S.rtt = this.channel.rtt;
    }
    _liveness() {
      const S = this.S, ch = this.channel, grace = cfg.reconnectGraceMs, t = Date.now();
      // A rejected private-channel authorization is not a transient socket drop.
      // Retrying it every two seconds creates an endless 400/error/reconnect loop.
      if (ch.state === 'auth_error') {
        if (S.conn !== 'lost') {
          S.conn = 'lost'; S.connSince = t;
          S.error = { code: 'CHANNEL_AUTH_FAILED', text: 'Online channel authorization failed. Please leave this match and try again after the server configuration is fixed.' };
          this.emit('conn', 'lost'); this.emit('error', S.error);
        }
        this._holdFor('auth'); return;
      }
      const down = ch.state !== 'connected' || (this._fails || 0) >= 3 || !this.svc.realtime.isOnline();
      if (down) {
        if (S.conn === 'ok') { S.conn = 'reconnecting'; S.connSince = t; this._lastRe = 0; this.emit('conn', 'reconnecting'); }
        if (ch.state !== 'auth_error' && t - this._lastRe > 2000) { this._lastRe = t; this._tryReconnect(); }
        if (S.conn === 'reconnecting' && t - S.connSince > grace) { S.conn = 'lost'; this.emit('conn', 'lost'); }
        this._holdFor('conn'); return;
      }
      if (S.conn !== 'ok') { S.conn = 'ok'; this.emit('conn', 'ok'); }
      if (S.over) { this._holdFor('over'); return; }
      const age = ch.peerAge();
      if (age > cfg.peerAwayMs && !(S.result && S.result.status !== 'pending')) {
        if (S.peer === 'ok') { S.peer = 'away'; S.peerSince = t - age; this.emit('toast', 'Opponent connection lost...'); }
      } else if (S.peer !== 'ok') { S.peer = 'ok'; this.emit('toast', 'Opponent is back!'); }
      this._holdFor('peer');
    }
    async _tryReconnect() {
      const ch = this.channel; if (!ch) return;
      let ok = false; try { ok = await ch.reconnect(); } catch (e) {}
      if (ok && this.channel === ch) {
        this._fails = 0; this._beat();
        ch.send({ t: 'hello', resume: 1 });
        if (this.S.conn !== 'ok') { this.S.conn = 'ok'; this.emit('conn', 'ok'); this.emit('toast', 'Reconnected!'); }
        this._holdFor('conn');
        try { const d = await this.svc.matches.get(this.S.match.id); if (d) this._onMatchDoc(d); } catch (e) {}
      }
    }
    /** Player pressed RETRY on the "connection lost" screen. */
    retryConnection() { const S = this.S; S.conn = 'reconnecting'; S.connSince = Date.now(); this._lastRe = 0; this._fails = 0; this._tryReconnect(); }
    graceLeft() { const S = this.S, g = cfg.reconnectGraceMs; const since = S.conn !== 'ok' ? S.connSince : S.peer !== 'ok' ? S.peerSince : 0; return since ? Math.max(0, g - (Date.now() - since)) : g; }
    send(msg) { return this.channel ? this.channel.send(msg) : false; }

    /* ---------------- leaving ---------------- */
    _teardownMatch(silent) {
      if (this._unwatch) { this._unwatch(); this._unwatch = null; }
      if (this.channel) { try { this.channel.close(); } catch (e) {} this.channel = null; }
      clearInterval(this._goT); this._go = null;
      const S = this.S, had = !!S.match;
      Object.assign(S, { match: null, mySeat: -1, me: null, opp: null, countdown: 0, result: null, over: null, gameEnded: 0, rematch: { me: false, opp: false }, peer: 'ok', conn: 'ok', resume: false });
      if (this._holding) { this._holding = false; this.emit('hold', false); }
      if (had && !silent) this.emit('closed');
    }
    /**
     * Leave the current activity. In a running game this is a FORFEIT (the server decides).
     * toRoom=true keeps me in the private room after the match.
     */
    async leave({ toRoom = false } = {}) {
      const S = this.S, st = S.state, m = S.match;
      if (st === 'searching') return this.cancelSearch();
      if (m) {
        const keep = toRoom && !!this.rooms.room && !S.roomClosed;
        this._teardownMatch();
        try { await this.svc.matches.leave(m.id); } catch (e) { G.log.debug('leave match', e); }
        if (keep) { this._set('room'); return; }
      }
      if (this.rooms.room) await this.rooms.leave();
      this.S.error = null; this._set('idle');
    }
    canReturnToRoom() { return !!this.rooms.room && !this.S.roomClosed; }
  }
  G.SessionManager = SessionManager;
})(window.GugukOnline);
