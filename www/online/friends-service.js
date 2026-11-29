/* =====================================================================
 * Guguk Online - Friends service
 * ---------------------------------------------------------------------
 * Combines three things behind one interface:
 *   1. WHO my friends are  -> the existing friends system (Firestore
 *      `friendships` + `profiles`, window.gugukFr.friends()). Not duplicated.
 *   2. WHERE they are      -> backend presence: 'online' | 'in_room' |
 *      'in_match' | 'offline'.  Presence only exists while a friend has the
 *      Multiplayer section open or is in a match.
 *   3. INVITATIONS         -> invite / challenge / accept / decline.
 *
 * Mock mode extras (clearly "DEV"): other tabs/windows that are online show
 * up as "nearby players" and can be saved as dev friends, because real
 * Firebase friendships cannot be created without a backend.
 *
 * Events: 'update' (friend statuses changed)  'invites'(list)  'invite'(inv)
 *         'inviteResult'(inv)
 * ===================================================================== */
(function (G) {
  'use strict';
  const { Emitter, OnlineError } = G;
  const DEVKEY = 'guguk_online_devfriends';

  class FriendsService extends Emitter {
    constructor(services) {
      super(); this.svc = services; this.presence = {}; this.nearby = {}; this.invites = []; this.seen = {};
      this._uids = ''; this._subs = []; this.started = false;
    }
    _devFriends() { try { const a = JSON.parse(localStorage.getItem(DEVKEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
    _saveDev(a) { try { localStorage.setItem(DEVKEY, JSON.stringify(a.slice(0, 50))); } catch (e) {} }
    get isMock() { return G.cfg.mode === 'mock'; }
    /** Real friends from the account/friends system (may be empty if not signed in / no public profile). */
    accountFriends() {
      const fr = window.gugukFr;
      try { return (fr && fr.friends ? fr.friends() : []).map(f => ({ uid: f.uid, name: f.name, av: f.av || '', lv: f.lv || 1, source: 'account' })); } catch (e) { return []; }
    }
    accountState() {
      const a = window.gugukAcct, fr = window.gugukFr;
      if (!a || !a.signedIn()) return 'signedout';
      if (fr && fr.hasProfile && !fr.hasProfile()) return 'noprofile';
      return 'ok';
    }
    refreshAccount() { try { return window.gugukFr && window.gugukFr.refresh ? window.gugukFr.refresh() : null; } catch (e) { return null; } }

    start() {
      if (this.started) return; this.started = true;
      this._subs.push(this.svc.friends.watchInvites(l => this._onInvites(l)));
      if (this.isMock && this.svc.friends.watchAllPresence) this._subs.push(this.svc.friends.watchAllPresence(m => { const me = this.svc.auth.getIdentity().uid; this.nearby = Object.fromEntries(Object.entries(m || {}).filter(([u]) => u !== me)); this.emit('update'); }));
      this._poll = setInterval(() => this._resub(), 4000); this._resub();
    }
    stop() { this.started = false; clearInterval(this._poll); for (const f of this._subs) try { f(); } catch (e) {} this._subs = []; if (this._psub) { this._psub(); this._psub = null; } this._uids = ''; }
    _resub() {
      const uids = this.all().map(f => f.uid).sort().join(',');
      if (uids === this._uids) return; this._uids = uids;
      if (this._psub) this._psub();
      this._psub = this.svc.friends.watchPresence(uids ? uids.split(',') : [], m => { this.presence = m || {}; this.emit('update'); });
    }
    all() {
      const a = this.accountFriends(), seen = new Set(a.map(f => f.uid));
      const d = this.isMock ? this._devFriends().filter(f => !seen.has(f.uid)).map(f => Object.assign({}, f, { source: 'dev' })) : [];
      return a.concat(d);
    }
    /** Friends with live status. status: online | in_room | in_match | offline */
    list() {
      return this.all().map(f => {
        const p = this.presence[f.uid];
        const st = p ? (p.st === 'in_match' ? 'in_match' : p.st === 'in_room' ? 'in_room' : 'online') : 'offline';
        return Object.assign({}, f, { status: st, name: (p && p.name) || f.name, av: (p && p.av) || f.av, lv: (p && p.lv) || f.lv });
      }).sort((a, b) => (a.status === 'offline') - (b.status === 'offline') || String(a.name).localeCompare(b.name));
    }
    nearbyList() { const have = new Set(this.all().map(f => f.uid)); return Object.entries(this.nearby).filter(([u]) => !have.has(u)).map(([u, p]) => ({ uid: u, name: p.name, av: p.av, lv: p.lv, status: p.st === 'in_match' ? 'in_match' : p.st === 'in_room' ? 'in_room' : 'online' })); }
    addDevFriend(f) { if (!this.isMock) return; const a = this._devFriends(); if (!a.some(x => x.uid === f.uid)) { a.push({ uid: f.uid, name: f.name, av: f.av || '', lv: f.lv || 1 }); this._saveDev(a); this._uids = ''; this._resub(); this.emit('update'); } }
    removeDevFriend(uid) { this._saveDev(this._devFriends().filter(f => f.uid !== uid)); this._uids = ''; this._resub(); this.emit('update'); }

    /* ---- invitations ---- */
    _onInvites(list) {
      const me = this.svc.auth.getIdentity().uid; this.invites = list || [];
      for (const i of this.invites) {
        const key = i.id + ':' + i.status;
        if (this.seen[key]) continue; this.seen[key] = 1;
        if (i.to === me && i.status === 'pending') this.emit('invite', i);
        else if (i.from.uid === me && (i.status === 'accepted' || i.status === 'declined')) this.emit('inviteResult', i);
      }
      this.emit('invites', this.invites);
    }
    incoming() { const me = this.svc.auth.getIdentity().uid, now = Date.now(); return this.invites.filter(i => i.to === me && i.status === 'pending' && now < i.expiresAt); }
    /** Send an invite for a room YOU host. kind: 'invite' | 'challenge'. */
    async invite(uid, kind, code) { return (await this.svc.friends.invite({ to: uid, kind, code })).invite; }
    async respond(id, accept) { return this.svc.friends.respond(id, accept); }
    setStatus(st) { return this.svc.friends.setPresence(st); }
  }
  G.FriendsService = FriendsService;
})(window.GugukOnline);
