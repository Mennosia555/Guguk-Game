/**
 * Guguk Game - Cloud Functions for online multiplayer  (SKELETON - UNTESTED)
 * ---------------------------------------------------------------------------
 * This ports the rules of online/mock-backend.js (the FN{} table and purge())
 * to real Firebase. Read that file side by side: every function here has a
 * same-named twin there that IS tested.
 *
 * Deploy:  cd firebase/functions && npm i firebase-admin firebase-functions
 *          firebase deploy --only functions
 * Needs the Blaze plan. Region must match online/config.js -> functionsRegion.
 *
 * Data model (Firestore):
 *   matchmaking_queue/{uid}   {uid, who, ch, ts, hb, expiresAt, status, matchId}
 *   rooms/{code}              {code, kind, hostUid, arena, status, members[], matchId}
 *   matches/{id}              same shape as the mock match document
 *   invites/{id}              {from, to, kind, code, status, expiresAt}
 *   playerStats/{uid}         {w, l, total, streak, best, rating:null}
 *   playerStats/{uid}/history/{auto}  one entry per game
 * Clients READ these; ONLY functions WRITE them (see firestore.online.rules).
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();
const CFG = { queueTimeoutMs: 60000, countdownMs: 5000, reconnectGraceMs: 20000, arenaCount: 4 };
const region = 'us-central1';
const need = req => { if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first'); return req.auth.uid; };
const who = (req, d) => ({ uid: req.auth.uid, name: String(d.name || req.auth.token.name || 'Player').replace(/[^\w \-.]/g, '').slice(0, 14) || 'Player' });
// TODO: take name/avatar/level from profiles/{uid} (written by the existing friends system) instead of trusting the client.

exports.joinQueue = onCall({ region }, async req => {
  const uid = need(req), d = req.data || {};
  if (d.mode && d.mode !== 'casual') throw new HttpsError('failed-precondition', 'Ranked is not available yet');
  return db.runTransaction(async tx => {
    const mine = db.doc('matchmaking_queue/' + uid), snap = await tx.get(mine);
    if (snap.exists && snap.data().status === 'waiting' && Date.now() - snap.data().hb < 12000 && snap.data().sess !== d.sess)
      throw new HttpsError('already-exists', 'ALREADY_ACTIVE');                       // duplicate-assignment guard
    // TODO: also reject if the uid is in an unfinished match or a room (query matches/rooms).
    const waiting = await tx.get(db.collection('matchmaking_queue').where('status', '==', 'waiting').orderBy('ts').limit(5));
    const opp = waiting.docs.find(x => x.id !== uid && Date.now() - x.data().hb < 12000);
    const now = Date.now(), me = { uid, who: who(req, d), ch: String(d.ch || '').slice(0, 40), ts: now, hb: now, sess: d.sess || '', expiresAt: now + CFG.queueTimeoutMs, status: 'waiting', matchId: null };
    if (!opp) { tx.set(mine, me); return { ticket: Object.assign({ id: uid }, me) }; }
    const o = opp.data(), flip = Math.random() < .5, P = flip ? [o, me] : [me, o], mref = db.collection('matches').doc();
    tx.set(mref, {
      id: mref.id, kind: 'quick', ranked: false, roomCode: null, createdAt: now, startAt: now + CFG.countdownMs, status: 'countdown', reason: '', authority: 0, game: 1,
      arena: Math.floor(Math.random() * CFG.arenaCount), ready: [false, false], hb: [now, now], rematch: [false, false], reports: {}, reportAt: {}, results: {}, leftBy: -1,
      players: P.map((p, i) => Object.assign({}, p.who, { ch: p.ch, seat: i })), uids: P.map(p => p.uid)
    });
    tx.update(opp.ref, { status: 'matched', matchId: mref.id });
    tx.set(mine, Object.assign(me, { status: 'matched', matchId: mref.id }));
    return { ticket: Object.assign({ id: uid }, me, { status: 'matched', matchId: mref.id }) };
  });
});
exports.cancelQueue = onCall({ region }, async req => { const uid = need(req); const r = db.doc('matchmaking_queue/' + uid), s = await r.get(); if (s.exists && s.data().status === 'matched') return { ok: false, matched: true, matchId: s.data().matchId }; await r.delete(); return { ok: true }; });

// ---- rooms: port roomCreate / roomJoin / roomLeave / roomSetReady / roomSetLoadout / roomSetArena / roomStart from mock-backend.js ----
// Each one = a transaction on rooms/{code}. Room code: 6 chars of 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', retry while the doc exists.
// ---- invites: inviteSend / inviteRespond (check presence in RTDB: presence/{uid}.seen) ----
// ---- matches: matchSetLoadout / matchReady / matchRematch / matchLeave (forfeit) ----

exports.reportResult = onCall({ region }, async req => {
  const uid = need(req), d = req.data || {};
  return db.runTransaction(async tx => {
    const ref = db.doc('matches/' + d.id), s = await tx.get(ref); if (!s.exists) throw new HttpsError('not-found', 'MATCH_NOT_FOUND');
    const m = s.data(), seat = m.players.findIndex(p => p.uid === uid); if (seat < 0) throw new HttpsError('permission-denied', 'Not your match');
    const g = d.game | 0; if (m.results[g]) return { status: m.results[g].status };
    if (d.winnerSeat !== 0 && d.winnerSeat !== 1) throw new HttpsError('invalid-argument', 'winnerSeat');
    m.reports[g] = Object.assign(m.reports[g] || {}, { [seat]: { w: d.winnerSeat, d: Math.max(0, Math.min(3600000, d.durationMs | 0)), r: d.rounds || null } });
    m.reportAt[g] = m.reportAt[g] || Date.now();
    const rp = m.reports[g];
    if (rp[0] && rp[1]) {
      const ok = rp[0].w === rp[1].w;
      m.results[g] = { at: Date.now(), winnerSeat: ok ? rp[0].w : null, durationMs: rp[m.authority].d, rounds: rp[m.authority].r, status: ok ? 'verified' : 'disputed', reason: ok ? '' : 'reports_differ' };
      if (ok) { /* TODO: update playerStats/{uid} + history for both players (see bump()/finalize() in mock-backend.js) */ }
    }
    tx.set(ref, m); return { status: m.results[g] ? m.results[g].status : 'pending' };
  });
});

/** Replaces purge(): runs every minute. Port the stale-queue / stale-room / forfeit / single-report rules. */
exports.housekeeping = onSchedule({ region, schedule: 'every 1 minutes' }, async () => {
  // TODO: delete queue tickets with hb older than 12 s; mark expired tickets 'timeout';
  //       forfeit live matches whose hb[seat] is older than CFG.reconnectGraceMs (needs hb mirrored from RTDB presence);
  //       finalize results with a single report older than 8 s as 'unverified'; delete old invites/rooms.
});
