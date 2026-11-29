/* =====================================================================
 * Guguk Online - configuration
 * ---------------------------------------------------------------------
 * mode:
 *   'mock'     -> development backend that runs entirely in the browser
 *                 (cross-tab through localStorage + BroadcastChannel).
 *                 NOT a real online service. Two tabs/windows on the SAME
 *                 device can play each other; nothing leaves the device.
 *   'firebase' -> legacy Firebase backend skeleton.
 *   'cloudflare' -> real two-player Quick Match using Cloudflare DO + Apinator.
 * ===================================================================== */
window.GUGUK_ONLINE_CONFIG = {
  mode: 'cloudflare', // Real online Quick Match (requires the Cloudflare Worker deployment below).

  // Show the small DEV TOOLS panel in the Multiplayer menu (mock mode only).
  devTools: false,

  // ---- timing (milliseconds) ----
  queueTimeoutMs: 60000,      // matchmaking gives up after this long
  countdownMs: 5000,          // "opponent found" countdown before the match loads
  loadTimeoutMs: 20000,       // both players must finish loading within this time
  heartbeatMs: 10000,          // how often a client tells the server it is alive
  peerAwayMs: 12000,           // no data from the opponent for this long => "away"
  reconnectGraceMs: 20000,    // how long a dropped player may come back before forfeiting
  resultTimeoutMs: 8000,      // wait this long for the 2nd result report
  inviteTtlMs: 60000,         // friend invitation lifetime
  snapshotHz: 30,             // authority -> guest game snapshots per second
  maxHistory: 50,             // local multiplayer history entries kept

  // Apinator public client settings. The app key is safe in browser code; NEVER add the App Secret here.
  apinator: {
    appKey: 'app_7b7e843d8e86520ba48e2e08ee6ca53108a8992f',
    cluster: 'eu',
    testChannel: 'guguk-game-connection-test'
  },

  // Cloudflare Worker and Apinator public client configuration.
  cloudflare: { workerUrl: 'https://guguk-game-auth.gugukgame.workers.dev' },

  // Firebase project values (only used when mode === 'firebase').
  // The existing account system already has apiKey/projectId in index.html;
  // the Realtime Database URL is the only extra value you must add.
  firebase: {
    databaseURL: 'https://gugukgame-default-rtdb.europe-west1.firebasedatabase.app',          // e.g. https://gugukgame-default-rtdb.firebaseio.com
    functionsRegion: 'us-central1'
  }
};
