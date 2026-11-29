/* =====================================================================
 * Guguk Online - game bridge
 * ---------------------------------------------------------------------
 * The ONLY file that connects the networking layer to the existing fight
 * code. The fight code already has a complete 2-player PvP implementation
 * (authority simulates, guest sends inputs and renders snapshots; built for
 * LAN). The bridge reuses it as is:
 *
 *   SessionManager ---'start'-----> pvpStart()           (create the 2 fighters)
 *   SessionManager ---'message'---> netMsg()             ('in' inputs / 's' snapshots)
 *   netSend() hook ----------------> SessionManager.send()
 *   pvpReward() hook --------------> SessionManager.onGameEnd()
 *
 * It sets NET.online = 1 so the few LAN-only code paths (LAN ping/timeouts,
 * LAN lobby) stay out of the way. Usernames shown in the fight come from the
 * server's match document (the players' profile names), not from the
 * messages a peer sends.
 * ===================================================================== */
(function (G) {
  'use strict';
  const bridge = G.bridge = { t0: 0, game: 1 };

  /** What the session needs to know about the game. */
  G.gameHost = {
    getLoadout() { try { return { ch: CH[g.pick].name }; } catch (e) { return { ch: '' }; } }
  };
  try { G.cfg.arenaCount = AR.length; } catch (e) {}

  const S = () => G.session && G.session.S;
  const known = n => CH.some(c => c.name === n && !c.foe);
  const safeCh = n => known(n) ? n : (CH.find(c => OWN(c)) || CH[0]).name;

  function attach(match, seat) {
    const opp = match.players[1 - seat];
    Object.assign(NET, { on: 1, online: 1, role: seat === match.authority ? 'host' : 'guest', st: 'fight', peer: 1, code: match.id, err: '', dc: '', ping: 0, weak: 0, hold: 0, forced: 0, ready: 0, th: { nm: opp.name }, rin: {}, rpr: {}, ia: {}, sa: 0, is: 0 });
    NET.sint = 1 / Math.max(5, Math.min(60, G.cfg.snapshotHz || 30));
    g.mode = 'pvp';
  }
  function detach() {
    if (!NET.online) return;
    Object.assign(NET, { on: 0, online: 0, role: '', st: 'idle', peer: 0, fight: 0, ready: 0, th: {}, rin: {}, rpr: {}, err: '', dc: '', ping: 0, weak: 0, hold: 0, forced: 0 });
    if (g.mode === 'pvp') g.mode = 'quick';
  }
  const goMsg = (m, extra) => Object.assign({ t: 'go', a: m.arena | 0, c0: safeCh(m.players[0].ch), c1: safeCh(m.players[1].ch), n0: m.players[0].name, n1: m.players[1].name }, extra || {});

  function onStart(ev) {
    const m = ev.match, seat = S().mySeat;
    attach(m, seat); bridge.game = S().game; bridge.t0 = performance.now();
    if (ev.authority) {
      const go = goMsg(m);
      pvpStart(go);                      // existing: builds fighters, starts round 1 (host)
      G.session.sendGo(go);              // resent until the guest acknowledges
    } else {
      const go = goMsg(m, ev.go ? { a: ev.go.a | 0, c0: safeCh(ev.go.c0), c1: safeCh(ev.go.c1) } : null);
      pvpStart(go);                      // existing: guest renders what the authority sends
    }
    g.state = 'fight';
  }
  G.session_bind = function (session) {
    session.on('start', onStart);
    session.on('message', m => {
      if (!NET.online) return;
      if (m.t === 'in' && NET.role === 'host') netMsg(m);
      else if (m.t === 's' && NET.role === 'guest' && !NET.forced && g.mode === 'pvp' && g.state === 'fight') { NET.last = performance.now(); netMsg(m); }
    });
    session.on('hold', h => { NET.hold = h ? 1 : 0; });
    session.on('rematch', game => {
      bridge.game = game; bridge.t0 = performance.now(); NET.forced = 0;
      if (NET.role === 'host') { try { pvpRematch(); } catch (e) { G.log.error(e); } }
      else { g.rdone = 0; g.res = null; }
    });
    session.on('forceEnd', r => {            // the server ended the game (opponent left/disconnected)
      if (!NET.online || g.state !== 'fight') return;
      NET.forced = 1; g.phase = 'match'; g.rdone = 1; g.res = { w: !!r.localWinner, co: 0, fl: 0, first: 0, xp: 0, mx: 0, ns: 0, lu: 0, forfeit: 1 };
    });
    session.on('closed', detach);
  };

  /** Called from pvpReward() when a game finishes (w = did the LOCAL player win). */
  bridge.gameEnded = function (w) {
    const dur = Math.max(0, Math.round(performance.now() - bridge.t0));
    const seat = S().mySeat, fs = g.fs || [];
    G.session.onGameEnd({ localWon: !!w, durationMs: dur, rounds: [fs[0] ? fs[0].wins | 0 : 0, fs[1] ? fs[1].wins | 0 : 0] });
  };
  bridge.send = o => { const s = G.session; if (s) s.send(o); };
})(window.GugukOnline);
