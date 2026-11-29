/* =====================================================================
 * Guguk Online - Authentication adapter
 * ---------------------------------------------------------------------
 * Turns "who is playing" into one stable object for every other module:
 *     { uid, name, av, lv, ttl, guest }
 *   uid   Firebase Auth uid when the player is signed in (existing account
 *         system, email+password). Otherwise a per-tab guest id.
 *   name  the username from the PLAYER PROFILE (sv.nm) - never the Guguk
 *         species name.
 *   av    profile picture = the avatar Guguk chosen in the profile (sv.av)
 *
 * The existing account module (index.html) already talks to Firebase Auth
 * through REST, so this adapter simply reads from it (window.gugukAcct).
 * Real online play must NOT accept guests: the server needs a verified uid.
 * Options when you connect Firebase: require sign-in (default for
 * mode 'firebase') or add Firebase Anonymous Auth (see FIREBASE_SETUP.md).
 * ===================================================================== */
(function (G) {
  'use strict';
  const U = G.util;

  class GameAuthAdapter {
    constructor(opts = {}) {
      this.requireSignIn = !!opts.requireSignIn;
      this._guest = null;
    }
    _guestId() {
      if (this._guest) return this._guest;
      let id = '';
      try { id = sessionStorage.getItem('guguk_guest_uid') || ''; } catch (e) {}
      if (!id) { id = 'g_' + U.rid(12); try { sessionStorage.setItem('guguk_guest_uid', id); } catch (e) {} }
      return (this._guest = id);
    }
    isSignedIn() { const a = window.gugukAcct; return !!(a && a.signedIn && a.signedIn()); }
    /** Always-current identity (cheap, synchronous). */
    getIdentity() {
      const a = window.gugukAcct, signed = this.isSignedIn();
      const sv_ = (typeof sv !== 'undefined' && sv) ? sv : {};
      let name = U.sanitizeName(sv_.nm), uid = signed && a.uid ? a.uid() : this._guestId();
      // DEV ONLY: ?devuser=Bob gives a 2nd browser tab its own identity (mock mode only).
      if (G.cfg.mode === 'mock' && G.dev.userOverride) { name = U.sanitizeName(G.dev.userOverride); uid = 'dev_' + name.toLowerCase().replace(/\W/g, '') + '_' + this._guestId().slice(2, 6); }
      return {
        uid, name, guest: !signed || !!G.dev.userOverride,
        av: String(sv_.av || '').slice(0, 30), lv: Math.max(1, sv_.pl | 0 || 1), ttl: String(sv_.ttl || '').slice(0, 24)
      };
    }
    /** Firebase ID token for backend calls (null for guests). */
    async getToken() {
      const a = window.gugukAcct;
      if (this.isSignedIn() && a.idToken) { try { return await a.idToken(); } catch (e) { return null; } }
      return null;
    }
    /** Throws AUTH_REQUIRED when the backend needs a real account. */
    assertCanPlay() {
      if (this.requireSignIn && !this.isSignedIn()) throw new G.OnlineError('AUTH_REQUIRED');
    }
  }
  G.GameAuthAdapter = GameAuthAdapter;
  // Same class serves both backends; Firebase mode just turns requireSignIn on.
  G.FirebaseAuthAdapter = GameAuthAdapter;
})(window.GugukOnline);
