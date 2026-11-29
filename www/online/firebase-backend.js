/* =====================================================================
 * Guguk Online - FIREBASE BACKEND (skeleton, NOT functional yet)
 * ---------------------------------------------------------------------
 * Every method here satisfies the same contract as the mock backend
 * (core.js -> G.CONTRACT) but throws NOT_CONFIGURED until you implement it.
 * When mode:'firebase' is set in config.js the game boots with this
 * backend and the Multiplayer menu shows "Online services are not set up
 * yet" instead of pretending to work.
 *
 * WHAT GOES WHERE (see FIREBASE_SETUP.md for the step by step)
 *
 *   Authentication   -> already working (existing account system, REST).
 *                       GameAuthAdapter reads uid + ID token from it.
 *   Cloud Functions  -> the rules in mock-backend.js FN{} ported to callable
 *                       functions: firebase/functions/index.js
 *   Firestore        -> documents: matchmaking_queue, rooms, matches, invites,
 *                       playerStats. Clients may READ their own, WRITE only via
 *                       Functions (rules in firebase/firestore.online.rules).
 *   Realtime DB      -> matches/{id}/rt   (game messages)
 *                       presence/{uid}     (online/in_room/in_match + onDisconnect)
 *                       rules in firebase/database.rules.json
 *
 * Implementation hints per service are written next to each method.
 * Use the Firebase JS SDK (modular, v10+) or the REST/SSE APIs - the game
 * has no bundler, so the simplest route is the compat CDN scripts or REST.
 * ===================================================================== */
(function (G) {
  'use strict';
  const NC = what => () => { throw new G.OnlineError('NOT_CONFIGURED', 'Firebase backend: "' + what + '" is not implemented yet. See FIREBASE_SETUP.md.'); };
  const NCP = what => () => Promise.reject(new G.OnlineError('NOT_CONFIGURED', 'Firebase backend: "' + what + '" is not implemented yet. See FIREBASE_SETUP.md.'));

  G.registerBackend('firebase', function (cfg, ctx) {
    const auth = ctx.auth;
    /* callable('name', data): httpsCallable(functions,'name')(data).then(r=>r.data)  <- implement once */
    const callable = NCP('httpsCallable');
    return G.assertServices({
      auth,
      matchmaking: {
        join: NCP('matchmaking.join'),            // callable 'joinQueue' -> writes matchmaking_queue/{uid}
        cancel: NCP('matchmaking.cancel'),        // callable 'cancelQueue'
        watchTicket: NC('matchmaking.watchTicket') // onSnapshot(doc(matchmaking_queue, uid))
      },
      matches: {
        get: NCP('matches.get'), watch: NC('matches.watch'),      // getDoc/onSnapshot(matches/{id})
        setLoadout: NCP('matches.setLoadout'), ready: NCP('matches.ready'), rematch: NCP('matches.rematch'),
        leave: NCP('matches.leave'), heartbeat: NCP('matches.heartbeat'), // heartbeat can be RTDB presence instead
        findActive: NCP('matches.findActive')                     // query matches where players contains uid and status in (countdown,live)
      },
      rooms: {
        create: NCP('rooms.create'), join: NCP('rooms.join'), leave: NCP('rooms.leave'),
        setReady: NCP('rooms.setReady'), setLoadout: NCP('rooms.setLoadout'), setArena: NCP('rooms.setArena'),
        start: NCP('rooms.start'), watch: NC('rooms.watch')       // callables + onSnapshot(rooms/{code})
      },
      friends: {
        setPresence: NCP('friends.setPresence'),                  // RTDB presence/{uid} + onDisconnect().set(offline)
        watchPresence: NC('friends.watchPresence'),               // onValue(presence/{friendUid}) for each friend
        invite: NCP('friends.invite'), respond: NCP('friends.respond'), // callables 'sendInvite' / 'respondInvite'
        watchInvites: NC('friends.watchInvites')                  // onSnapshot(invites where to==uid)
      },
      realtime: {
        // RawChannel: send(env) -> push(ref(db,'matches/'+id+'/rt/'+seat)); onMessage -> onChildAdded on the OTHER seat's node
        // onConnection -> onValue(ref(db,'.info/connected')); reconnect() -> goOnline(); serverTime -> Date.now()+offset (.info/serverTimeOffset)
        open: NC('realtime.open'), serverTime: () => Date.now(), isOnline: () => navigator.onLine !== false,
        onConnection: cb => { const f = () => cb(navigator.onLine !== false ? 'connected' : 'offline'); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }
      },
      results: {
        report: NCP('results.report'),                            // callable 'reportResult'
        getStats: NCP('results.getStats'), getHistory: NCP('results.getHistory') // playerStats/{uid}, playerStats/{uid}/history
      }
    });
  });
})(window.GugukOnline);
