/* =====================================================================
 * Guguk Online - UI (canvas screens, same style as the rest of the game)
 * ---------------------------------------------------------------------
 * Screens (g.state values):
 *   on_menu  on_search  on_found  on_loading  on_room  on_private
 *   on_friends  on_hist  on_ranked  on_dev
 * Overlays: invitation banner, reconnecting / connection lost / opponent
 * disconnected, and the multiplayer results screen (drawn over the fight).
 * The UI only READS GugukOnline.session.S and calls session methods.
 * ===================================================================== */
(function (G) {
  'use strict';
  const UI = window.GugukOnlineUI = {};
  const Sx = () => G.session.S, ses = () => G.session;
  const REASON = { opponent_left: 'Your opponent left before the match started.', load_timeout: 'The match could not start (loading timed out).', cancelled: 'The match was cancelled.', left: 'Your opponent left the match.', disconnect: 'Your opponent disconnected.', peer_gone: 'Your opponent is gone.', gone: 'The match no longer exists.' };
  const STAT = { online: ['Online', [90, 230, 120]], in_room: ['In a room', [255, 215, 80]], in_match: ['In a match', [255, 150, 90]], offline: ['Offline', [120, 120, 140]] };

  /* ---------- drawing helpers ---------- */
  const title = t => { menuBg(); T(t, 44, '#ffdc50', W / 2, 45); coinHud(); };
  const wrap = (s, n) => { const o = []; let l = ''; for (const w of String(s).split(' ')) { if ((l + ' ' + w).trim().length > n) { o.push(l); l = w; } else l = (l + ' ' + w).trim(); } if (l) o.push(l); return o; };
  const para = (s, sz, c, x, y, n, lh) => wrap(s, n).forEach((l, i) => T(l, sz, c, x, y + i * (lh || sz + 6), 0));
  function spinner(x, y, r, col) {
    const t = g.t * 5; X.lineCap = 'round'; X.lineWidth = 8; X.strokeStyle = 'rgba(255,255,255,.15)'; X.beginPath(); X.arc(x, y, r, 0, 7); X.stroke();
    X.strokeStyle = C(col || [255, 220, 80]); X.beginPath(); X.arc(x, y, r, t, t + 1.8); X.stroke(); X.lineCap = 'butt';
  }
  function dots() { return '.'.repeat(1 + Math.floor(g.t * 2.5) % 3); }
  /** Profile picture = the player's avatar Guguk inside a round frame. */
  function avatar(name, cx, cy, r, col) {
    const i = Math.max(0, CH.findIndex(c => c.name === name)), p = g.pv[i];
    cir(cx, cy, r + 5, col || [255, 215, 80]); cir(cx, cy, r, [45, 35, 90]);
    X.save(); X.beginPath(); X.arc(cx, cy, r, 0, 7); X.clip();
    const s = r / 55; p.x = cx; p.y = cy + 40 * s + Math.sin(g.t * 3 + cx) * 2; p.face = 1; p.anim = g.t;
    X.translate(cx, cy); X.scale(s, s); X.translate(-cx, -cy); p.draw(); X.restore();
  }
  function card(x, y, w, h, who, tag, ready) {
    rr(x, y, w, h, [70, 60, 120], 14); rr(x + 4, y + 4, w - 8, h - 8, [45, 35, 90], 12);
    if (tag) T(tag, 14, '#ffc85a', x + 20 + tag.length * 4.4, y + 20, 0);
    if (!who) { T('Waiting for a player' + dots(), 18, '#b4b4d8', x + w / 2, y + h / 2, 0); return; }
    avatar(who.av, x + w / 2, y + 80, 52);
    T(who.name || 'Player', 24, '#fff', x + w / 2, y + 150, 0);
    T('Level ' + (who.lv || 1) + (who.ttl ? '  «' + who.ttl + '»' : ''), 14, '#b4dcff', x + w / 2, y + 175, 0);
    if (who.ch) T('Fighting as: ' + who.ch, 14, '#ffd75a', x + w / 2, y + 197, 0);
    if (ready != null) T(ready ? 'READY ✔' : 'not ready', 16, ready ? '#78ff96' : '#ffb0a0', x + w / 2, y + h - 16, 0);
  }
  const meCard = () => Object.assign({}, ses().ident(), { ch: CH[g.pick] ? CH[g.pick].name : '' });
  const modeChip = () => {
    const mock = G.cfg.mode === 'mock';
    cir(W / 2 - 150, 88, 6, mock ? [255, 200, 60] : [90, 230, 120]);
    T(mock ? 'DEV MODE - local mock server (not online)' : 'ONLINE', 15, mock ? '#ffd87a' : '#9dffb0', W / 2 + 10, 88, 0);
  };
  const errLine = (e, y) => { if (e) para(e.text, 17, '#ff8a7a', W / 2, y, 60, 22); };
  const canPlay = () => { try { ses().svc.auth.assertCanPlay && ses().svc.auth.assertCanPlay(); return true; } catch (e) { return false; } };
  function authBtn(y) { if (Sx().error && Sx().error.code === 'AUTH_REQUIRED' || Sx().lastSearchError && Sx().lastSearchError.code === 'AUTH_REQUIRED') btn(W / 2, y, 280, 48, 'OPEN ACCOUNT', () => gugukAcct.open('on_menu'), [140, 230, 150], 20); }

  /* ---------- navigation ---------- */
  const INFLOW = ['on_menu', 'on_search', 'on_found', 'on_loading', 'on_room', 'on_private', 'on_friends', 'on_hist', 'on_ranked', 'on_dev'];
  UI.open = function () { ses().start(); if (!NET.on) g.mode = 'quick'; Sx().error = null; g.state = 'on_menu'; ses().results.refreshRemote(); };
  UI.pickReturn = () => { const s = Sx && G.session ? Sx().state : 'idle'; return s === 'room' ? 'on_room' : s === 'found' ? 'on_found' : null; };
  UI.picked = () => { if (G.session) ses().setCharacter(CH[g.pick].name); };
  UI.back = function () {
    const s = g.state;
    if (s === 'on_menu') { g.state = 'menu'; return true; }
    if (s === 'on_search') { leaveSearch(); return true; }
    if (s === 'on_found' || s === 'on_loading') { ses().leave().then(() => { g.state = 'on_menu'; }); return true; }
    if (s === 'on_room') { ses().leave().then(() => { g.state = 'on_menu'; }); return true; }
    if (s === 'on_friends') { g.state = Sx().state === 'room' ? 'on_room' : 'on_menu'; return true; }
    if (s === 'select') { g.state = UI.pickReturn() || 'lobby'; return true; }
    if (INFLOW.includes(s)) { g.state = 'on_menu'; return true; }
    return false;
  };
  function leaveSearch() { const had = Sx().state === 'searching'; (had ? ses().cancelSearch() : Promise.resolve()).then(() => { Sx().lastSearchError = null; g.state = 'on_menu'; }); }
  function route(n, o) {
    if (n === o) return;
    const s = g.state, inFight = s === 'fight' && NET.online;
    if (n === 'searching') g.state = 'on_search';
    else if (n === 'found') g.state = 'on_found';
    else if (n === 'room') g.state = INFLOW.includes(s) || s === 'select' || inFight || s === 'fight' ? (s === 'on_friends' ? s : 'on_room') : s;
    else if (n === 'loading') g.state = 'on_loading';
    else if (n === 'idle') { if (s === 'on_search' && Sx().lastSearchError) return; if (INFLOW.includes(s) || inFight || s === 'select') { g.state = 'on_menu'; if (g.mode === 'pvp' && !NET.on) g.mode = 'quick'; } }
  }
  UI.bind = function (session) {
    session.on('state', route);
    session.on('toast', t => toast(t));
    session.on('invite', i => { toast((i.kind === 'challenge' ? i.from.name + ' challenges you!' : i.from.name + ' invites you to play!')); });
    session.on('inviteResult', i => toast(i.status === 'accepted' ? 'Friend accepted your invitation!' : 'Invitation declined.'));
    session.on('error', e => { if (e && e.text && !['QUEUE_TIMEOUT'].includes(e.code) && g.state !== 'on_search') toast(e.text); });
    session.on('closed', () => { if (g.state === 'fight' && !NET.online) g.state = Sx().state === 'room' ? 'on_room' : 'on_menu'; });
    session.on('start', () => { /* bridge switches to the fight screen */ });
  };

  /* ---------- MULTIPLAYER MENU ---------- */
  function drawMenu() {
    title('MULTIPLAYER'); modeChip();
    const st = ses().results.stats();
    btn(500, 150, 440, 62, 'QUICK MATCH', () => { g.state = 'on_search'; Sx().lastSearchError = null; ses().quickMatch(); }, [120, 220, 110], 30);
    btn(500, 225, 440, 62, 'PLAY WITH FRIENDS', () => { ses().friends.refreshAccount(); g.pg = 0; g.state = 'on_friends'; }, [90, 170, 255], 28);
    btn(500, 300, 440, 62, 'PRIVATE ROOM', () => { Sx().error = null; g.state = 'on_private'; }, [255, 215, 80], 28);
    btn(500, 375, 440, 62, 'RANKED   (COMING SOON)', () => g.state = 'on_ranked', [150, 140, 175], 24);
    btn(300, 450, 270, 48, 'LAN / WI-FI (local)', () => { g.state = 'mp'; NET.err = ''; }, [200, 200, 230], 18);
    btn(700, 450, 270, 48, 'MATCH HISTORY', () => g.state = 'on_hist', [200, 200, 230], 18);
    const id = ses().ident();
    T('Playing as ' + id.name + (id.guest ? '  (guest)' : '  (account)') + '   |   Online record: ' + st.w + 'W - ' + st.l + 'L' + (st.total ? '  (' + st.rate + '%)' : ''), 15, '#ffe678', W / 2, 500, 0);
    if (G.cfg.mode === 'mock') T('Dev mode: open the game in a SECOND browser tab to play against yourself.', 14, '#b4b4d8', W / 2, 525, 0);
    if (G.cfg.mode === 'mock' && G.cfg.devTools) btn(930, 100, 90, 34, 'DEV', () => g.state = 'on_dev', [255, 200, 60], 15);
    errLine(Sx().error, 548); backBtn(() => { g.state = 'menu'; });
  }

  /* ---------- SEARCHING ---------- */
  function drawSearch() {
    const S = Sx(); title('QUICK MATCH'); modeChip();
    if (S.state === 'searching') {
      const i = ses().searchInfo(), left = Math.max(0, i.total - i.elapsed);
      card(70, 120, 270, 250, meCard(), 'YOU');
      rr(660, 120, 270, 250, [70, 60, 120], 14); rr(664, 124, 262, 242, [45, 35, 90], 12);
      T('?', 100, [255, 255, 255, 0], 795, 245, 0); X.globalAlpha = .25 + .2 * Math.sin(g.t * 4); T('?', 110, '#ffffff', 795, 240, 0); X.globalAlpha = 1;
      T('Opponent', 18, '#b4b4d8', 795, 330, 0);
      spinner(500, 215, 42); T('VS', 28, '#fff', 500, 215, 0);
      T('SEARCHING FOR OPPONENT' + dots(), 30, '#ffe678', 500, 300, 0);
      T('Looking for a real player   -   ' + G.util.fmtTime(i.elapsed), 17, '#b4dcff', 500, 335, 0);
      rr(300, 360, 400, 10, [30, 25, 55], 5); rr(300, 360, 400 * (1 - left / i.total), 10, [120, 220, 110], 5);
      T('Search ends in ' + Math.ceil(left / 1000) + ' s', 13, '#9a9ab8', 500, 385, 0);
      if (G.cfg.mode === 'mock') para('Dev mode: you will only be matched with another game tab / window on this device.', 15, '#ffd87a', 500, 420, 70, 20);
      btn(500, 500, 260, 56, 'CANCEL', leaveSearch, [255, 130, 110], 26);
    } else {
      const e = S.lastSearchError || S.error;
      rr(160, 140, 680, 300, [45, 35, 90], 18);
      T(e && e.code === 'QUEUE_TIMEOUT' ? 'NO OPPONENT FOUND' : 'COULD NOT SEARCH', 38, '#ff8a7a', 500, 200);
      para(e ? e.text : 'Not searching.', 20, '#fff', 500, 260, 50, 26);
      authBtn(345);
      btn(340, 395, 260, 54, 'TRY AGAIN', () => { S.lastSearchError = null; ses().quickMatch(); }, [120, 220, 110], 24);
      btn(660, 395, 260, 54, 'BACK', () => { S.lastSearchError = null; g.state = 'on_menu'; }, [200, 200, 230], 24);
    }
  }

  /* ---------- OPPONENT FOUND / countdown ---------- */
  function drawFound() {
    const S = Sx(); title('OPPONENT FOUND!');
    if (!S.match) { spinner(500, 300, 40); return; }
    const me = Object.assign({}, S.me), op = Object.assign({}, S.opp);
    card(70, 100, 290, 250, me, 'YOU'); card(640, 100, 290, 250, op, 'OPPONENT');
    T('VS', 54, '#ff8fd8', 500, 200);
    if (S.over) {
      T(REASON[S.over.reason] || 'The match was cancelled.', 22, '#ff8a7a', 500, 400, 0);
      btn(500, 480, 280, 56, 'BACK', () => ses().leave().then(() => g.state = 'on_menu'), [200, 200, 230], 24); return;
    }
    const secs = Math.ceil(S.countdown / 1000);
    if (S.state === 'found') { T('Match starts in', 20, '#b4dcff', 500, 395, 0); T(String(secs), 80, '#ffe650', 500, 460); }
    else { T('Loading match' + dots(), 30, '#ffe678', 500, 430, 0); }
    if (S.state === 'found' && S.countdown > 1200) btn(220, 400, 220, 46, 'CHANGE GUGUK', () => { g.mode = 'pvp'; g.state = 'select'; }, [160, 200, 255], 18);
    btn(780, 400, 220, 46, 'LEAVE', () => ses().leave().then(() => g.state = 'on_menu'), [255, 130, 110], 20);
    T(G.cfg.mode === 'mock' ? 'Match ID ' + S.match.id + '  (dev)' : 'Match ' + S.match.id, 12, '#8a8aa8', 500, 575, 0);
  }

  /* ---------- MATCH LOADING ---------- */
  function drawLoading() {
    const S = Sx(); title('LOADING MATCH');
    if (!S.match) { spinner(500, 300, 40); return; }
    card(70, 100, 290, 250, S.me, 'YOU'); card(640, 100, 290, 250, S.opp, 'OPPONENT');
    if (S.over) { T(REASON[S.over.reason] || 'The match could not start.', 22, '#ff8a7a', 500, 420, 0); btn(500, 500, 280, 56, 'BACK', () => ses().leave().then(() => g.state = 'on_menu'), [200, 200, 230], 24); return; }
    spinner(500, 215, 44, [120, 220, 110]); T('VS', 26, '#fff', 500, 215, 0);
    T('Preparing the arena' + dots(), 28, '#ffe678', 500, 400, 0);
    T('Waiting for both players to finish loading', 16, '#b4dcff', 500, 435, 0);
    if (S.error) errLine(S.error, 470);
    btn(500, 520, 220, 46, 'LEAVE', () => ses().leave().then(() => g.state = 'on_menu'), [255, 130, 110], 18);
  }

  /* ---------- ROOM (waiting room / private room) ---------- */
  function drawRoom() {
    const S = Sx(), R = ses().rooms, room = R.room;
    title(room && room.kind === 'friend' ? 'FRIENDLY MATCH ROOM' : 'PRIVATE ROOM'); modeChip();
    if (!room) { spinner(500, 300, 40); backBtn(() => ses().leave().then(() => g.state = 'on_menu')); return; }
    const host = R.isHost(), me = R.me(), other = R.other(), hostM = room.members.find(m => m.uid === room.hostUid);
    rr(250, 105, 500, 66, [30, 25, 55], 14);
    T('ROOM CODE', 12, '#b4b4d8', 500, 114, 0); T(G.util.fmtCode(room.code), 40, '#ffe650', 500, 146, 0);
    btn(690, 138, 110, 38, 'COPY', () => { try { navigator.clipboard.writeText(room.code); toast('Room code copied'); } catch (e) { toast('Code: ' + room.code); } }, [200, 200, 230], 16);
    const mc = m => m ? Object.assign({}, m, { ch: m.ch }) : null;
    card(60, 185, 410, 245, mc(hostM), 'HOST', hostM && hostM.ready); card(530, 185, 410, 245, mc(room.members.find(m => m.uid !== room.hostUid)), 'GUEST', other && other.ready || (!host && me && me.ready));
    if (!other) T('Share the room code with a friend, or invite one.', 16, '#ffe678', 500, 445, 0);
    else T(R.ready() ? 'Both players are ready!' : 'Waiting for both players to press READY', 16, R.ready() ? '#9dffb0' : '#ffe678', 500, 445, 0);
    btn(170, 490, 220, 50, 'CHOOSE GUGUK', () => { g.mode = 'pvp'; g.state = 'select'; }, [200, 200, 230], 18);
    btn(405, 490, 220, 50, me && me.ready ? 'NOT READY' : 'READY', () => ses().setReady(!(me && me.ready)), me && me.ready ? [255, 150, 100] : [120, 220, 110], 22);
    if (host) {
      btn(640, 490, 230, 50, 'ARENA: ' + AR[room.arena | 0].name, () => ses().setArena(((room.arena | 0) + 1) % AR.length), [255, 215, 80], 15);
      const ok = R.ready(); btn(860, 490, 200, 50, 'START MATCH', () => ok ? ses().startRoomMatch() : toast('Both players must be READY'), ok ? [255, 110, 140] : [130, 120, 150], 20);
    } else T('Arena: ' + AR[room.arena | 0].name + '  -  host starts', 15, '#ffe678', 745, 490, 0);
    if (host && !other) btn(500, 548, 260, 40, 'INVITE FRIEND', () => { ses().friends.refreshAccount(); g.pg = 0; g.state = 'on_friends'; }, [140, 200, 255], 16);
    if (G.cfg.mode === 'mock' && G.cfg.devTools && host && !other) btn(840, 548, 240, 34, 'DEV: ADD TEST OPPONENT', () => G.dev.spawnRoomBot(room.code), [255, 200, 60], 12);
    errLine(S.error, 575);
    btn(80, 568, 130, 44, 'Leave', () => ses().leave().then(() => g.state = 'on_menu'), [255, 110, 110], 20);
  }

  /* ---------- PRIVATE ROOM entry ---------- */
  function drawPrivate() {
    const S = Sx(); title('PRIVATE ROOM'); modeChip();
    rr(120, 120, 760, 150, [45, 35, 90], 18);
    T('CREATE A ROOM', 24, '#ffdc50', 500, 150, 0); T('You become the host. Share the code with your friend.', 16, '#b4dcff', 500, 180, 0);
    btn(500, 230, 360, 54, 'CREATE ROOM', () => { S.error = null; ses().createRoom('private'); }, [120, 220, 110], 26);
    rr(120, 295, 760, 200, [45, 35, 90], 18);
    T('JOIN WITH A CODE', 24, '#ffdc50', 500, 325, 0);
    rr(330, 350, 340, 62, [30, 25, 55], 12); T(G.util.fmtCode(g.joinCode || '') || '- - - - - -', 38, g.joinCode ? '#ffe650' : '#6a6a8a', 500, 381, 0);
    ui.push([330, 350, 340, 62, () => askText('Room code (6 characters)', g.joinCode || '', 7, 0, v => { g.joinCode = G.util.normCode(v); })]);
    btn(340, 455, 260, 48, 'ENTER CODE', () => askText('Room code (6 characters)', g.joinCode || '', 7, 0, v => { g.joinCode = G.util.normCode(v); }), [200, 200, 230], 18);
    btn(660, 455, 260, 48, 'JOIN ROOM', () => { if (!g.joinCode || g.joinCode.length !== 6) { toast('Enter the 6-character room code'); return; } S.error = null; ses().joinRoom(g.joinCode); }, g.joinCode && g.joinCode.length === 6 ? [255, 215, 80] : [130, 120, 150], 20);
    errLine(S.error, 530); authBtn(555); backBtn(() => { S.error = null; g.state = 'on_menu'; });
  }

  /* ---------- FRIENDS ---------- */
  function drawFriends() {
    const F = ses().friends, S = Sx(); title('PLAY WITH FRIENDS'); modeChip();
    const acc = F.accountState(), list = F.list(), near = F.isMock ? F.nearbyList() : [];
    const rows = list.map(f => ({ f, t: 'f' })).concat(near.map(f => ({ f, t: 'n' })));
    if (!rows.length) {
      rr(120, 130, 760, 330, [45, 35, 90], 18);
      if (acc === 'signedout') { T('Sign in to see your friends', 30, '#ffdc50', 500, 190); para('Friends use your account. Sign in, create a public profile and add friends from the Friends screen (👥).', 17, '#fff', 500, 240, 62, 24); btn(500, 340, 300, 54, 'OPEN ACCOUNT', () => gugukAcct.open('on_friends'), [140, 230, 150], 22); }
      else if (acc === 'noprofile') { T('Create your public profile', 30, '#ffdc50', 500, 190); para('Your friend list is part of the Friends screen (👥). Create a public profile there first.', 17, '#fff', 500, 240, 62, 24); btn(500, 340, 300, 54, 'OPEN FRIENDS', () => gugukFr.open('on_friends'), [140, 200, 255], 22); }
      else { T('No friends yet', 30, '#ffdc50', 500, 190); para('Add friends in the Friends screen (👥). Friends who have this Multiplayer section open show as online here.', 17, '#fff', 500, 240, 62, 24); btn(500, 340, 300, 54, 'OPEN FRIENDS', () => gugukFr.open('on_friends'), [140, 200, 255], 22); }
      if (F.isMock) T('Dev mode: other open game tabs appear here automatically.', 15, '#ffd87a', 500, 410, 0);
    } else {
      pager(rows.length, 5);
      rows.slice(g.pg * 5, g.pg * 5 + 5).forEach(({ f, t }, k) => {
        const y = 115 + k * 78, st = STAT[f.status] || STAT.offline, can = f.status === 'online' || f.status === 'in_room';
        rr(40, y, 920, 70, [70, 60, 120], 14); rr(44, y + 4, 912, 62, [45, 35, 90], 12);
        avatar(f.av, 92, y + 35, 25); T(f.name, 22, '#fff', 250, y + 22, 0); T('Level ' + (f.lv || 1) + (t === 'n' ? '   (other tab - dev)' : f.source === 'dev' ? '   (dev friend)' : ''), 13, '#b4dcff', 250, y + 48, 0);
        cir(420, y + 35, 7, st[1]); T(st[0], 16, C(st[1]), 475, y + 35, 0);
        if (t === 'n') btn(850, y + 35, 160, 40, 'ADD (DEV)', () => { F.addDevFriend(f); toast('Added dev friend'); }, [255, 200, 60], 15);
        else {
          btn(640, y + 35, 140, 42, 'INVITE', () => can ? ses().inviteFriend(f.uid, 'invite').then(ok => { if (ok) g.state = 'on_room'; }) : toast(f.name + ' is not available'), can ? [120, 220, 110] : [110, 105, 130], 17);
          btn(800, y + 35, 150, 42, 'CHALLENGE', () => can ? ses().inviteFriend(f.uid, 'challenge').then(ok => { if (ok) g.state = 'on_room'; }) : toast(f.name + ' is not available'), can ? [255, 140, 90] : [110, 105, 130], 16);
        }
      });
    }
    T('Friends show as online while they have the Multiplayer menu open.', 13, '#9a9ab8', 500, 520, 0);
    errLine(S.error, 545);
    backBtn(() => { g.state = S.state === 'room' ? 'on_room' : 'on_menu'; });
  }

  /* ---------- HISTORY ---------- */
  function drawHist() {
    title('MATCH HISTORY'); const R = ses().results, st = R.stats(), h = R.history();
    rr(40, 80, 920, 60, [45, 35, 90], 14);
    [['WINS', st.w], ['LOSSES', st.l], ['WIN RATE', st.total ? st.rate + '%' : '-'], ['STREAK', st.streak], ['BEST STREAK', st.best]].forEach(([a, b], i) => { T(a, 12, '#b4dcff', 120 + i * 190, 98, 0); T(String(b), 26, '#fff', 120 + i * 190, 123, 0); });
    if (!h.length) T('No multiplayer matches yet.', 22, '#b4b4d8', 500, 300, 0);
    pager(h.length, 6);
    h.slice(g.pg * 6, g.pg * 6 + 6).forEach((e, k) => {
      const y = 152 + k * 62; rr(40, y, 920, 56, e.win ? [50, 110, 70] : [110, 55, 65], 12, .9);
      T(e.win ? 'WIN' : 'LOSS', 22, e.win ? '#9dffb0' : '#ff9a8a', 100, y + 28, 0);
      T('vs ' + e.opp.name, 20, '#fff', 330, y + 20, 0); T(new Date(e.ts).toLocaleString(), 12, '#cfcfe8', 330, y + 42, 0);
      T(G.util.fmtTime(e.dur), 18, '#ffe678', 560, y + 28, 0);
      T(e.status === 'verified' ? 'verified ✔' : e.status === 'forfeit' ? 'forfeit' : 'unverified', 13, e.status === 'verified' ? '#9dffb0' : '#ffd87a', 690, y + 22, 0);
      T((e.kind === 'quick' ? 'Quick Match' : e.kind === 'friend' ? 'Friend match' : 'Private room') + (e.mock ? ' (dev)' : ''), 12, '#cfcfe8', 690, y + 42, 0);
      T(e.me || '', 13, '#b4dcff', 870, y + 28, 0);
    });
    backBtn(() => g.state = 'on_menu');
  }

  /* ---------- RANKED (prepared) ---------- */
  function drawRanked() {
    title('RANKED'); rr(100, 100, 800, 380, [45, 35, 90], 18);
    T('COMING SOON', 46, '#ffd87a', 500, 160);
    para('Ranked needs a server that runs the fight itself, so nobody can fake a result. The menu, matchmaking mode flag and result pipeline are already prepared for it.', 18, '#fff', 500, 225, 64, 25);
    ['Rating (Elo) and divisions', 'Seasons and leaderboards', 'Server-verified results only', 'Anti-cheat checks before rewards'].forEach((s, i) => T('•  ' + s, 18, '#b4dcff', 500, 340 + i * 30, 0));
    backBtn(() => g.state = 'on_menu');
  }

  /* ---------- DEV TOOLS (mock mode) ---------- */
  function drawDev() {
    title('DEV TOOLS'); const d = G.dev.net;
    T('Mock backend only - for testing the networking client', 16, '#ffd87a', 500, 90, 0);
    btn(500, 150, 520, 48, 'Simulate offline: ' + (d.offline ? 'ON' : 'off'), () => G.dev.simulateOffline(!d.offline), d.offline ? [255, 110, 110] : [200, 200, 230], 20);
    btn(500, 210, 520, 48, 'Latency: ' + d.latency + ' ms (tap to cycle)', () => G.dev.setNetwork({ latency: d.latency >= 300 ? 0 : d.latency + 100 }), [200, 200, 230], 20);
    btn(500, 270, 520, 48, 'Packet loss: ' + Math.round(d.loss * 100) + '% (tap to cycle)', () => G.dev.setNetwork({ loss: d.loss >= .2 ? 0 : d.loss + .05 }), [200, 200, 230], 20);
    btn(500, 330, 520, 48, 'Reset mock database (all tabs)', () => { G.dev.resetMockServer(); toast('Mock database cleared'); }, [255, 160, 100], 20);
    btn(500, 390, 520, 48, 'Clear my local online stats', () => { ses().results.clearLocal(); toast('Cleared'); }, [255, 160, 100], 20);
    para('Two players on one device: open this game in a second tab with ?devuser=Bob added to the address.', 15, '#b4dcff', 500, 460, 70, 20);
    backBtn(() => g.state = 'on_menu');
  }

  /* ---------- RESULTS (drawn over the fight) ---------- */
  UI.drawResults = function () {
    const S = Sx(), r = g.res || {}, R = S.result, win = R ? !!R.localWinner : !!r.w, over = S.over;
    X.fillStyle = 'rgba(0,0,0,.9)'; X.fillRect(0, 0, W, H);
    const forfeit = R && R.status === 'forfeit';
    T(win ? 'YOU WIN!' : 'YOU LOSE', 68, win ? '#ffd700' : '#ff5a46', W / 2, 62);
    const me = S.me || {}, op = S.opp || {}, w = win ? me : op;
    T((w.name || 'Player') + ' wins the match!', 26, '#fff', W / 2, 118, 0);
    const sc = (g.fs || []).map(f => f.wins | 0), my = sc[S.mySeat] != null ? sc[S.mySeat] : 0, ot = sc[1 - S.mySeat] != null ? sc[1 - S.mySeat] : 0;
    [[me, 220, win], [op, 780, !win]].forEach(([p, x, wn]) => { avatar(p.av, x, 205, 42, wn ? [255, 215, 0] : [120, 110, 150]); T(p.name || 'Player', 22, '#fff', x, 268, 0); if (wn) T('👑 WINNER', 14, '#ffd700', x, 290, 0); });
    if (!forfeit) { T(my + '  -  ' + ot, 56, '#fff', W / 2, 205); T('rounds won', 13, '#b4b4d8', W / 2, 238, 0); } else T('FORFEIT', 34, '#ffd87a', W / 2, 205);
    const dur = R ? (R.durationMs || S.localDuration) : S.localDuration;
    T('Match time  ' + (dur ? G.util.fmtTime(dur) : '-'), 20, '#ffe678', W / 2, 262, 0);
    const vs = !R || R.status === 'pending' ? ['Verifying result' + dots(), '#b4dcff'] : R.status === 'verified' ? ['Result verified by the server ✔', '#9dffb0'] : R.status === 'forfeit' ? [REASON[R.reason] || 'Win by forfeit', '#ffd87a'] : R.status === 'unverified' ? ['Unverified: your opponent did not confirm the result', '#ffd87a'] : ['Result disputed - not counted in statistics', '#ff9a8a'];
    T(vs[0], 17, vs[1], W / 2, 305, 0);
    if (r.co || r.xp) T('+' + (r.co | 0) + ' coins    +' + (r.xp | 0) + ' XP' + (r.lu ? '    LEVEL UP! Lv ' + sv.pl : ''), 22, '#ffe650', W / 2, 340, 0);
    const st = ses().results.stats(); T('Online record   ' + st.w + ' W  -  ' + st.l + ' L' + (st.total ? '   (' + st.rate + '%)' : '') + '   streak ' + st.streak, 16, '#b4dcff', W / 2, 372, 0);
    if (over && !forfeit) T(REASON[over.reason] || 'Your opponent left.', 17, '#ff8a7a', W / 2, 400, 0);
    const canRe = !over && !S.roomClosed && S.conn === 'ok';
    const reLabel = S.rematch.me ? 'Waiting for opponent' + dots() : S.rematch.opp ? 'ACCEPT REMATCH' : 'REMATCH';
    btn(235, 470, 290, 62, reLabel, () => canRe && !S.rematch.me ? ses().requestRematch() : 0, canRe ? (S.rematch.opp ? [255, 140, 90] : [120, 220, 110]) : [110, 105, 130], S.rematch.me ? 18 : 26);
    const room = S.match && S.match.kind !== 'quick';
    btn(555, 470, 270, 62, room ? 'BACK TO ROOM' : 'FIND NEW MATCH', () => { if (room && ses().canReturnToRoom()) ses().leave({ toRoom: true }).then(() => g.state = 'on_room'); else ses().leave().then(() => { if (!room) { g.state = 'on_search'; Sx().lastSearchError = null; ses().quickMatch(); } else g.state = 'on_menu'; }); }, [255, 215, 80], 22);
    btn(835, 470, 170, 62, 'MENU', () => ses().leave().then(() => g.state = 'on_menu'), [200, 200, 230], 22);
    if (S.rematch.opp && !S.rematch.me && canRe) T('Your opponent wants a rematch!', 15, '#ffd87a', 235, 520, 0);
    btn(500, 552, 280, 34, 'MATCH HISTORY', () => { ses().leave().then(() => { g.pg = 0; g.state = 'on_hist'; }); }, [160, 160, 190], 14);
  };

  /* ---------- in-fight status HUD + connection overlays ---------- */
  /** Returns true when a modal overlay was drawn (fight result is hidden behind it). */
  UI.fightOverlay = function () {
    const S = Sx(); if (!S.match) return false;
    const ended = g.phase === 'match' && g.res;
    if (S.conn !== 'ok') {
      X.fillStyle = 'rgba(0,0,0,.8)'; X.fillRect(0, 0, W, H); ui.push([0, 0, W, H, () => {}]);
      if (S.conn === 'reconnecting') {
        spinner(500, 190, 36, [255, 200, 80]); T('RECONNECTING' + dots(), 52, '#ffd87a', W / 2, 250);
        T('Trying to rejoin your match - ' + Math.ceil(ses().graceLeft() / 1000) + ' s left', 22, '#fff', W / 2, 310, 0);
        T('Your opponent is waiting. The fight is paused.', 16, '#b4dcff', W / 2, 345, 0);
      } else {
        T('CONNECTION LOST', 58, '#ff5a46', W / 2, 170); para('You could not reconnect in time. If the server ended the match you will see the result after reconnecting.', 20, '#fff', W / 2, 235, 56, 26);
        btn(W / 2, 340, 340, 62, 'TRY AGAIN', () => ses().retryConnection(), [120, 220, 110], 26);
      }
      btn(W / 2, 430, 340, 62, (S.result && S.result.status !== 'pending') ? 'LEAVE' : 'LEAVE (forfeit)', () => ses().leave().then(() => g.state = 'on_menu'), [255, 110, 110], 24);
      return true;
    }
    if (S.peer !== 'ok' && !ended && !S.over) {
      X.fillStyle = 'rgba(0,0,0,.65)'; X.fillRect(0, 0, W, H); ui.push([0, 0, W, H, () => {}]);
      spinner(500, 190, 36, [255, 150, 90]); T('OPPONENT DISCONNECTED', 46, '#ffb070', W / 2, 250);
      T('Waiting for them to come back - ' + Math.ceil(ses().graceLeft() / 1000) + ' s', 22, '#fff', W / 2, 305, 0);
      T('If they do not return you win by forfeit.', 16, '#b4dcff', W / 2, 340, 0);
      btn(W / 2, 430, 340, 58, 'LEAVE (forfeit)', () => ses().leave().then(() => g.state = 'on_menu'), [255, 110, 110], 22); return true;
    }
    if (S.over && !ended && !(S.result && S.result.status !== 'pending')) {
      X.fillStyle = 'rgba(0,0,0,.75)'; X.fillRect(0, 0, W, H); ui.push([0, 0, W, H, () => {}]);
      T('MATCH ENDED', 54, '#ffb070', W / 2, 190); T(REASON[S.over.reason] || 'The match is over.', 22, '#fff', W / 2, 260, 0);
      btn(W / 2, 360, 340, 62, 'MENU', () => ses().leave().then(() => g.state = 'on_menu'), [200, 200, 230], 26); return true;
    }
    return false;
  };
  /** Small status line shown at the top of the fight. */
  UI.hud = function () {
    const S = Sx(); if (!S.match) return;
    const bad = S.peer !== 'ok' || S.conn !== 'ok' || S.rtt > 250;
    T('ONLINE  ' + (S.rtt ? S.rtt + ' ms' : '...') + (bad ? '  weak signal' : ''), 13, bad ? '#ff8a7a' : '#9dffb0', W / 2, 196, 0);
  };

  /* ---------- overlays on ordinary screens ---------- */
  UI.overlays = function () {
    if (!G.session || g.state === 'fight' || g.state === 'dodge') return;
    const S = Sx(), s = g.state;
    if (S.match && S.conn !== 'ok' && (s === 'on_found' || s === 'on_loading' || s === 'select')) {
      X.fillStyle = 'rgba(0,0,0,.78)'; X.fillRect(0, 0, W, H); ui.push([0, 0, W, H, () => {}]);
      spinner(500, 200, 40, [255, 200, 80]); T(S.conn === 'lost' ? 'CONNECTION LOST' : 'RECONNECTING' + dots(), 48, '#ffd87a', W / 2, 290);
      if (S.conn === 'lost') btn(W / 2, 360, 300, 54, 'TRY AGAIN', () => ses().retryConnection(), [120, 220, 110], 22);
      btn(W / 2, 440, 300, 54, 'LEAVE', () => ses().leave().then(() => g.state = 'on_menu'), [255, 110, 110], 22);
    }
    const inv = ses().friends.incoming()[0];
    if (inv && !(s === 'menu' && !INFLOW.includes(s) && false)) {
      const busy = S.state !== 'idle', left = Math.max(0, Math.ceil((inv.expiresAt - Date.now()) / 1000));
      rr(150, 6, 700, 62, [20, 15, 45], 14, .95); rr(152, 8, 696, 58, [60, 50, 120], 12);
      avatar(inv.from.av, 190, 37, 20);
      T((inv.kind === 'challenge' ? inv.from.name + ' challenges you!' : inv.from.name + ' invites you to play!'), 18, '#fff', 400, 26, 0); T(busy ? 'Finish what you are doing first (' + left + 's)' : 'Room ' + G.util.fmtCode(inv.code) + '  -  ' + left + 's', 12, '#b4dcff', 400, 48, 0);
      btn(650, 37, 110, 38, 'ACCEPT', () => { if (!busy) ses().acceptInvite(inv).then(ok => { if (ok) g.state = 'on_room'; }); else toast('Finish your current activity first.'); }, busy ? [110, 105, 130] : [120, 220, 110], 15);
      btn(775, 37, 100, 38, 'DECLINE', () => ses().declineInvite(inv), [255, 130, 110], 15);
    }
  };

  UI.screens = { on_menu: drawMenu, on_search: drawSearch, on_found: drawFound, on_loading: drawLoading, on_room: drawRoom, on_private: drawPrivate, on_friends: drawFriends, on_hist: drawHist, on_ranked: drawRanked, on_dev: drawDev };
  window.GugukOnlineScreens = UI.screens;
})(window.GugukOnline);
