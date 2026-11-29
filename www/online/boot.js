/* =====================================================================
 * Guguk Online - bootstrap
 * ---------------------------------------------------------------------
 * createClient() builds one complete online client (auth + backend
 * services + session manager). The game page creates exactly one
 * (GugukOnline.client). Automated tests / the DEV tools can create more:
 * each one behaves like a separate player on a separate device.
 *
 * Switching to Firebase = set mode:'firebase' in config.js (and finish
 * FIREBASE_SETUP.md). Nothing else in the game changes.
 * ===================================================================== */
(function (G) {
  'use strict';

  /** @param opts {auth?, hub?, host?, mode?, sess?} */
  G.createClient = function (opts) {
    opts = opts || {};
    const mode = opts.mode || G.cfg.mode, factory = G.backends[mode];
    if (!factory) throw new G.OnlineError('NOT_CONFIGURED', 'No backend registered for mode "' + mode + '".');
    const auth = opts.auth || new G.GameAuthAdapter({ requireSignIn: mode === 'firebase' || mode === 'cloudflare' });
    const services = G.assertServices(factory(G.cfg, { auth, hub: opts.hub, sess: opts.sess }));
    const session = new G.SessionManager(services, opts.host || G.gameHost);
    return { auth, services, session, mode };
  };

  /** Create the page's client (once). */
  G.init = function () {
    if (G.client) return G.client;
    try {
      const q = new URLSearchParams(location.search), u = q.get('devuser');
      if (u && G.cfg.mode === 'mock') { G.dev.userOverride = u; try { if (typeof NOSAVE !== 'undefined') NOSAVE = 1; } catch (e) {} }   // dev tab: never overwrite the real save
    } catch (e) {}
    G.client = G.createClient({ host: G.gameHost });
    G.session = G.client.session; G.services = G.client.services; G.auth = G.client.auth;
    return G.client;
  };

  /* ---------- DEV helpers (mock mode) ---------- */
  /**
   * Spawn an additional, headless online client in this page (a "second player")
   * that uses the SAME mock database. It speaks the real protocol (queues, rooms,
   * heartbeats) - it is a test client, not a fake opponent injected into results.
   * It is only used by the DEV TOOLS panel / automated tests.
   */
  G.dev.spawnClient = function (name) {
    if (G.cfg.mode !== 'mock') throw new Error('spawnClient is mock-mode only');
    const uid = 'sim_' + G.util.rid(6);
    const auth = { getIdentity: () => ({ uid, name: G.util.sanitizeName(name || 'TestBot'), av: 'Guguk', lv: 1, ttl: '', guest: true }), getToken: async () => null, isSignedIn: () => false, assertCanPlay() {} };
    const c = G.createClient({ auth, host: { getLoadout: () => ({ ch: 'Guguk' }) } });
    c.session.start(); return c;
  };
})(window.GugukOnline);

/* ---------- page start-up (runs after all modules are loaded) ---------- */
(function (G) {
  'use strict';
  try {
    G.init();
    G.session_bind(G.session);
    window.GugukOnlineUI.bind(G.session);
    /** Dev: add an idle test opponent to MY room. It follows the real protocol (joins, readies, acks 'go', reports). */
    G.dev.spawnRoomBot = async function (code) {
      const c = G.dev.spawnClient('TestBot'), s = c.session;
      s.on('message', m => { if (m.t === 's' && m.f && m.f[0] && m.f[1] && m.ph === 'match' && !s.S.gameEnded) { const w1 = m.f[1][16] >= 2; s.onGameEnd({ localWon: w1, durationMs: Math.round(m.tm || 0), rounds: [m.f[0][16], m.f[1][16]] }); } });
      s.on('rematch', () => { s.S.gameEnded = 0; });
      s.S.error = null; const r = await s.joinRoom(code); if (r) await s.setReady(true); else G.log.warn('bot join failed', s.S.error);
      G.dev.bots = (G.dev.bots || []).concat(c); return c;
    };
  } catch (e) { G.log.error('online init failed', e); window.GugukOnlineFailed = e; }
})(window.GugukOnline);
