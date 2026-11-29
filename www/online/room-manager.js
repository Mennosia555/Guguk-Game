/* =====================================================================
 * Guguk Online - Room manager (private rooms / friend rooms)
 * ---------------------------------------------------------------------
 * A room holds exactly 2 players. The HOST (creator) is also the match
 * authority (seat 0). Room codes are 6 characters from an alphabet without
 * look-alikes (no 0/O/1/I) and are made unique by the backend.
 *
 * All mutations go through the backend (so rules like "only the host may
 * start", "both must be READY", "room is full" cannot be bypassed by a
 * modified client). This class keeps a live copy of the room document and
 * turns changes into events.
 *
 * Events: 'update'(room)  'started'(matchId)  'closed'(reason)  'error'(err)
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter, OnlineError } = G, U = G.util;

  class RoomManager extends Emitter {
    constructor(services) { super(); this.svc = services; this.room = null; this._unsub = null; this._startedFor = null; }
    get code() { return this.room ? this.room.code : null; }
    me() { const uid = this.svc.auth.getIdentity().uid; return this.room ? this.room.members.find(m => m.uid === uid) || null : null; }
    isHost() { return !!this.room && this.room.hostUid === this.svc.auth.getIdentity().uid; }
    other() { const uid = this.svc.auth.getIdentity().uid; return this.room ? this.room.members.find(m => m.uid !== uid) || null : null; }
    ready() { return !!this.room && this.room.members.length === 2 && this.room.members.every(m => m.ready); }

    async create({ kind = 'private', loadout } = {}) { return this._adopt(await this.svc.rooms.create({ kind, loadout })); }
    async join(code, loadout) {
      code = U.normCode(code);
      if (code.length !== 6) throw new OnlineError('ROOM_NOT_FOUND', 'Room codes have 6 characters.');
      return this._adopt(await this.svc.rooms.join(code, loadout));
    }
    _adopt(room) {
      this._detach(); this.room = room; this._startedFor = null;
      this._unsub = this.svc.rooms.watch(room.code, r => this._onDoc(r));
      this.emit('update', room); return room;
    }
    _detach() { if (this._unsub) { this._unsub(); this._unsub = null; } }
    _onDoc(r) {
      if (!this.room) return;
      const uid = this.svc.auth.getIdentity().uid;
      if (!r) { this._closed('closed'); return; }
      if (r.status === 'closed') { this._closed(r.closedReason || 'closed'); return; }
      if (!r.members.some(m => m.uid === uid)) { this._closed('removed'); return; }
      this.room = r; this.emit('update', r);
      if (r.status === 'in_match' && r.matchId && this._startedFor !== r.matchId) { this._startedFor = r.matchId; this.emit('started', r.matchId); }
    }
    _closed(reason) { this._detach(); this.room = null; this.emit('closed', reason); }

    async leave() {
      const c = this.code; this._detach(); this.room = null;
      if (c) try { await this.svc.rooms.leave(c); } catch (e) { G.log.warn('leave room', e); }
    }
    setReady(b) { return this.svc.rooms.setReady(this.code, !!b); }
    setCharacter(ch) { return this.svc.rooms.setLoadout(this.code, { ch }); }
    setArena(i) { return this.svc.rooms.setArena(this.code, i); }
    /** Host only. Resolves with the new match id (also announced via 'started'). */
    async start() { return this.svc.rooms.start(this.code); }
  }
  G.RoomManager = RoomManager;
})(window.GugukOnline);
