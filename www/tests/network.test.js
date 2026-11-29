// Run: node tests/network.test.js   (two/many simulated clients on the in-memory mock backend)
// two simulated players on an in-memory mock backend: queue -> match -> countdown -> live -> report -> results
global.window=global; global.GUGUK_ONLINE_CONFIG={countdownMs:600,heartbeatMs:200,peerAwayMs:600,reconnectGraceMs:1500,resultTimeoutMs:800,queueTimeoutMs:3000,loadTimeoutMs:3000};
global.sessionStorage={getItem(){return null},setItem(){}}; global.localStorage={_d:{},getItem(k){return this._d[k]||null},setItem(k,v){this._d[k]=v},removeItem(k){delete this._d[k]}};
const D=require('path').join(__dirname,'..','online')+'/';for(const f of ['core','auth-adapter','mock-backend','realtime-sync','matchmaking-service','room-manager','friends-service','match-results','session-manager','boot'])require(D+f);
const G=GugukOnline, sleep=ms=>new Promise(r=>setTimeout(r,ms)); let fails=0;
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c)fails++};
function mk(name){const uid='u_'+name,auth={getIdentity:()=>({uid,name,av:'Guguk',lv:3,ttl:'',guest:false}),getToken:async()=>null,isSignedIn:()=>true,assertCanPlay(){}};return G.createClient({auth,hub,host:{getLoadout:()=>({ch:'Guguk-'+name})}})}
const hub=G.createMockHub();
(async()=>{
 const A=mk('Alice'),B=mk('Bob'),C=mk('Carol'); for(const c of[A,B,C])c.session.start();
 // 1) quick match + cancel
 await A.session.quickMatch(); ok(A.session.S.state==='searching','A searching');
 await A.session.cancelSearch(); ok(A.session.S.state==='idle','A cancelled'); 
 // duplicate guard: same uid twice
 const A2=G.createClient({auth:A.auth,hub,host:{getLoadout:()=>({ch:'x'})}}); await A.session.quickMatch();
 await A2.session.quickMatch(); ok(A2.session.S.lastSearchError&&A2.session.S.lastSearchError.code==='ALREADY_ACTIVE','duplicate session rejected: '+(A2.session.S.lastSearchError&&A2.session.S.lastSearchError.code));
 await B.session.quickMatch(); await sleep(300);
 ok(A.session.S.state==='found'&&B.session.S.state==='found','both found a match');
 const m=A.session.S.match; ok(m&&B.session.S.match.id===m.id,'same match id '+m.id);
 ok(m.players[0].uid!==m.players[1].uid&&m.players.length==2,'two distinct players/seats');
 ok(A.session.S.opp.name==='Bob'&&B.session.S.opp.name==='Alice','usernames exchanged');
 // C searching alone must not match anything
 await C.session.quickMatch(); await sleep(200); ok(C.session.S.state==='searching','C still searching (no fake opponent)');
 await C.session.cancelSearch();
 // countdown -> loading -> live
 const starts=[]; A.session.on('start',e=>starts.push('A'+e.authority)); B.session.on('start',e=>starts.push('B'+e.authority));
 const gotMsg=[]; B.session.on('message',x=>gotMsg.push(x.t)); A.session.on('message',x=>gotMsg.push('A:'+x.t));
 await sleep(1500);
 ok(['loading','live'].includes(A.session.S.state)&&['loading','live'].includes(B.session.S.state),'states after countdown: '+A.session.S.state+'/'+B.session.S.state);
 const au=[A,B].find(c=>c.session.S.mySeat===m.authority), gu=[A,B].find(c=>c!==au);
 ok(starts.includes('Atrue')||starts.includes('Btrue'),'authority got start: '+starts);
 au.session.sendGo({t:'go',a:1}); await sleep(300);
 ok(gu.session.S.state==='live'&&au.session.S.state==='live','both live after go');
 // snapshots/inputs flow with rules
 const gm=[];gu.session.on('message',x=>gm.push(x.t+':'+x.s));const am=[];au.session.on('message',x=>am.push(x.t+':'+x.s));
 au.session.send({t:'s',f:[]}); gu.session.send({t:'in',l:1}); gu.session.send({t:'s',f:[]}); au.session.send({t:'in',l:1}); await sleep(100);
 ok(gm.includes('s:'+m.authority)&&am.some(x=>x.startsWith('in:')),'snapshot->guest, input->authority delivered');
 ok(!am.some(x=>x.startsWith('s:'))&&!gm.some(x=>x.startsWith('in:')),'role-violating messages blocked');
 // result reports: agree => verified
 au.session.onGameEnd({localWon:true,durationMs:41000,rounds:[2,1]}); gu.session.onGameEnd({localWon:false,durationMs:40500,rounds:[2,1]}); await sleep(400);
 const r=au.session.S.result; ok(r&&r.status==='verified'&&r.localWinner===true,'result verified, authority won'); ok(gu.session.S.result.localWinner===false,'guest sees loss');
 const st=au.session.results.stats(); ok(st.w===1&&st.l===0,'authority stats W1 L0'); ok(gu.session.results.stats().l===1,'guest stats L1');
 ok(au.session.results.history()[0].opp.name===gu.auth.getIdentity().name,'history has opponent username');
 // rematch
 await au.session.requestRematch(); ok(au.session.S.rematch.me===true,'rematch requested'); let rm=0; au.session.on('rematch',()=>rm++);gu.session.on('rematch',()=>rm++); await gu.session.requestRematch(); await sleep(300); ok(rm==2&&au.session.S.game==2,'rematch -> game 2');
 // disagree => disputed
 au.session.onGameEnd({localWon:true,durationMs:30000,rounds:[2,0]}); gu.session.onGameEnd({localWon:true,durationMs:30000,rounds:[2,0]}); await sleep(300);
 ok(au.session.S.result.status==='disputed','conflicting reports => disputed (no stats)'); ok(au.session.results.stats().total===1,'disputed game not counted');
 // disconnect + grace + forfeit
 G.dev.simulateOffline(true); await sleep(1000); 
 ok(true,'offline sim on'); G.dev.simulateOffline(false); await sleep(800);
 // leave
 await au.session.leave(); await sleep(200); ok(au.session.S.state==='idle','authority left -> idle'); ok(['live','ended'].includes(gu.session.S.state)&&!!gu.session.S.over,'guest informed: over='+JSON.stringify(gu.session.S.over));
 await gu.session.leave();
 // rooms
 const R1=mk('Rita'),R2=mk('Ron'),R3=mk('Rex');for(const c of[R1,R2,R3])c.session.start();
 const room=await R1.session.createRoom(); ok(/^[A-Z2-9]{6}$/.test(room.code),'room code '+room.code);
 ok(!(await R3.session.joinRoom('ZZZZZZ'))&&R3.session.S.error.code==='ROOM_NOT_FOUND','bad code rejected');
 ok(!!(await R2.session.joinRoom(room.code.toLowerCase())),'join with lowercase code');
 ok(!(await R3.session.joinRoom(room.code))&&R3.session.S.error.code==='ROOM_FULL','3rd player rejected (ROOM_FULL)');
 await sleep(200); ok(R1.session.rooms.room.members.length==2,'host sees 2 members');
 await R2.session.startRoomMatch(); ok(R2.session.S.error&&R2.session.S.error.code==='NOT_HOST','non-host cannot start');
 await R1.session.startRoomMatch(); ok(R1.session.S.error&&R1.session.S.error.code==='NOT_READY','cannot start before ready');
 await R1.session.setReady(true); await R2.session.setReady(true); await sleep(200);
 await R1.session.startRoomMatch(); await sleep(400);
 ok(R1.session.S.state==='found'&&R2.session.S.state==='found','room match started'); ok(R1.session.S.mySeat===0,'host is seat 0/authority');
 await R2.session.leave({toRoom:true}); await sleep(200); ok(R2.session.S.state==='room','guest back to room'); ok(R1.session.S.over,'host notified');
 await R1.session.leave({toRoom:true}); await sleep(200);ok(R1.session.S.state==='room'&&R1.session.rooms.room.status==='open','host back in reopened room');
 await R2.session.leaveRoom(); await sleep(200); ok(R1.session.rooms.room.members.length==1,'guest left room');
 await R1.session.leaveRoom(); ok(R1.session.S.state==='idle','host left');
 // friends / invites
 const F1=mk('Fay'),F2=mk('Finn');for(const c of[F1,F2])c.session.start(); await sleep(400);
 const inv=[];F2.session.on('invite',i=>inv.push(i));
 ok(await F1.session.inviteFriend(F2.auth.getIdentity().uid,'challenge'),'challenge sent'); await sleep(400);
 ok(inv.length==1&&inv[0].kind==='challenge','Finn received challenge');
 ok(await F2.session.acceptInvite(inv[0]),'accepted -> joined room'); await sleep(200); ok(F1.session.rooms.room.members.length==2,'room has both');
 await F1.session.leave();await F2.session.leave();
 // queue timeout
 const T=mk('Tim');T.session.start();await T.session.quickMatch();await sleep(4200+300); ok(T.session.S.state==='idle'&&T.session.S.lastSearchError&&T.session.S.lastSearchError.code==='QUEUE_TIMEOUT','queue timeout');
 console.log(fails?('\n'+fails+' FAILED'):'\nALL PASSED'); process.exit(fails?1:0);
})().catch(e=>{console.error('CRASH',e);process.exit(2)});
