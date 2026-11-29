/* Real online backend: Cloudflare Durable Object matchmaking + Apinator transport. */
(function (G) {
  'use strict';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fail = (code, message) => new G.OnlineError(code, message || code);
  G.registerBackend('cloudflare', function (cfg, ctx) {
    const auth = ctx.auth;
    const base = String(cfg.cloudflare.workerUrl || '').replace(/\/$/, '');
    let apiClient = null;
    async function request(action, data = {}) {
      if (!base) throw fail('NOT_CONFIGURED', 'Cloudflare Worker URL is missing.');
      const token = await auth.getToken();
      if (!token) throw fail('AUTH_REQUIRED');
      const response = await fetch(base + '/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ action, data, identity: auth.getIdentity() }) });
      let body = {}; try { body = await response.json(); } catch (e) {}
      if (!response.ok) throw fail(body.error || 'NETWORK', body.error || 'Online request failed.');
      return body;
    }
    function poll(action, data, pick, cb, interval = 800, terminal = null) {
      let stopped = false, last = '';
      const loop = async () => {
        while (!stopped) {
          try {
            const v = pick(await request(action, data));
            const key = JSON.stringify(v);
            if (key !== last) { last = key; cb(v); }
            // Terminal queue states must stop polling immediately. The
            // MatchmakingService also unsubscribes on 'matched' as a second guard.
            if (terminal && terminal(v)) { stopped = true; return; }
          } catch (e) { if (!stopped) G.log.debug('online poll retry', e); }
          if (!stopped) await sleep(interval);
        }
      };
      loop(); return () => { stopped = true; };
    }
    function getApinator(token) {
      if (typeof window.Apinator !== 'function') throw fail('NOT_CONFIGURED', 'Apinator SDK did not load. Check your internet connection.');
      if (apiClient) { try { apiClient.disconnect(); } catch (e) {} }
      apiClient = new window.Apinator({ appKey: cfg.apinator.appKey, cluster: cfg.apinator.cluster, authEndpoint: base + '/api/realtime/auth', authHeaders: { Authorization: 'Bearer ' + token }, authEncoding: 'json' });
      return apiClient;
    }
    const unavailable = name => async () => { throw fail('NOT_AVAILABLE', name + ' is not enabled in this first online build.'); };
    return G.assertServices({
      auth,
      matchmaking: {
        async join({ character, mode }) { auth.assertCanPlay(); if (mode && mode !== 'casual') throw fail('NOT_AVAILABLE'); return (await request('join', { character })).ticket; },
        cancel: ticketId => request('cancel', { ticketId }),
        watchTicket: (ticketId, cb) => poll(
          'watchTicket', { ticketId }, r => r.ticket, cb, 900,
          ticket => !ticket || ['matched', 'timeout', 'cancelled'].includes(ticket.status)
        )
      },
      matches: {
        async get(matchId) { return (await request('getMatch', { matchId })).match; },
        watch: (matchId, cb) => poll('watchMatch', { matchId }, r => r.match, cb, 700),
        setLoadout: (matchId, loadout) => request('setLoadout', { matchId, character: loadout.ch }),
        ready: matchId => request('ready', { matchId }),
        rematch: unavailable('Rematch'),
        leave: matchId => request('leave', { matchId }),
        heartbeat: () => request('heartbeat'),
        async findActive() { return (await request('findActive')).match; }
      },
      rooms: {
        async create({ kind, loadout }) { return (await request('roomCreate', { kind, character: loadout && loadout.ch })).room; },
        async join(code, loadout) { return (await request('roomJoin', { code, character: loadout && loadout.ch })).room; },
        leave: code => request('roomLeave', { code }),
        setReady: (code, ready) => request('roomSetReady', { code, ready }),
        setLoadout: (code, loadout) => request('roomSetLoadout', { code, character: loadout && loadout.ch }),
        setArena: (code, arena) => request('roomSetArena', { code, arena }),
        async start(code) { return (await request('roomStart', { code })).matchId; },
        watch(code, cb) { return poll('watchRoom', { code }, r => r.room, cb, 1000); }
      },
      friends: {
        setPresence: st => request('heartbeat', { st }),
        watchPresence(uids, cb) { return poll('watchPresence', { uids }, r => r.presence || {}, cb, 2500); },
        async invite(data) { return request('inviteSend', data); },
        watchInvites(cb) { return poll('watchInvites', {}, r => r.invites || [], cb, 2500); },
        respond(id, accept) { return request('inviteRespond', { id, accept }); }
      },
      realtime: {
        open({ matchId }) {
          const raw = new G.Emitter(); raw.state = 'connecting'; let client = null, channel = null, closed = false, authFailed = false;
          const start = async () => {
            const token = await auth.getToken(); if (!token) throw fail('AUTH_REQUIRED');
            client = getApinator(token);
            client.bind('state_change', ({ current }) => { raw.state = current === 'connected' ? 'connected' : current; raw.emit('conn', raw.state); });
            client.connect();
            channel = client.subscribe('private-match-' + matchId);
            channel.bind('client-guguk', data => raw.emit('msg', data));
            channel.bind('realtime:subscription_succeeded', () => {
              authFailed = false;
              if (client && client.state === 'connected') { raw.state = 'connected'; raw.emit('conn', 'connected'); }
            });
            channel.bind('realtime:subscription_error', e => {
              authFailed = true;
              raw.state = 'auth_error';
              raw.emit('conn', 'auth_error');
              G.log.error('Apinator private-channel authorization failed. Check Worker auth response and match membership.', e);
            });
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(fail('NETWORK', 'Apinator connection timed out.')), 15000);
              const off = raw.on('conn', s => { if (s === 'connected') { clearTimeout(timer); off(); resolve(); } if (s === 'error') { clearTimeout(timer); off(); reject(fail('NETWORK', 'Apinator private channel authorization failed.')); } });
            });
            return true;
          };
          start().catch(e => {
            if (!authFailed) { raw.state = 'error'; raw.emit('conn', 'error'); }
            G.log.warn('realtime open failed', e);
          });
          raw.send = message => { if (closed || !channel || raw.state !== 'connected') return false; try { channel.trigger('client-guguk', message); return true; } catch (e) { return false; } };
          raw.onMessage = cb => raw.on('msg', cb); raw.onConnection = cb => raw.on('conn', cb);
          raw.reconnect = async () => {
            if (closed || authFailed) return false;
            try {
              if (client) client.disconnect();
              raw.state = 'connecting'; raw.emit('conn', raw.state);
              await start();
              return !authFailed;
            } catch (e) { return false; }
          };
          raw.close = () => { closed = true; try { if (client) client.disconnect(); } catch (e) {} raw.state = 'closed'; };
          return raw;
        },
        serverTime: () => Date.now(), isOnline: () => navigator.onLine !== false,
        onConnection(cb) { const on = () => cb(navigator.onLine !== false ? 'connected' : 'offline'); addEventListener('online', on); addEventListener('offline', on); return () => { removeEventListener('online', on); removeEventListener('offline', on); }; }
      },
      results: { report: (matchId, r) => request('report', Object.assign({ matchId }, r)), getStats: async () => null, getHistory: async () => [] }
    });
  });
})(window.GugukOnline);
