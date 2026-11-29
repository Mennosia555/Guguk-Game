#!/usr/bin/env node
// Guguk Game - PC test host (no dependencies).  Usage:  node server.js [port]
// Serves index.html and relays WebSocket messages between ONE host and ONE guest per room code.
// Open http://<PC-IP>:47800 on two phones (same Wi-Fi) -> MULTIPLAYER. Same relay protocol as the Android LanServer.kt.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),url=require('url'),os=require('os');
const PORT=+process.argv[2]||47800,rooms={};
const srv=http.createServer((q,r)=>{if(q.url.split('?')[0]=='/rooms'){const l=Object.entries(rooms).filter(([c,o])=>o.host&&!o.host.destroyed).map(([c,o])=>({code:c,name:o.name||'Player',full:o.guest&&!o.guest.destroyed?1:0}));r.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});r.end(JSON.stringify(l));return}const p0=q.url.split('?')[0],m=/^\/online\/[\w.-]+\.js$/.test(p0),f=m?path.join(__dirname,p0):path.join(__dirname,'index.html');fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);r.end(m?'online file not found':'index.html must be next to server.js');return}r.writeHead(200,{'Content-Type':m?'application/javascript; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'});r.end(d)})});
function frame(s){const b=Buffer.from(s),n=b.length;let h;if(n<126)h=Buffer.from([0x81,n]);else if(n<65536){h=Buffer.alloc(4);h[0]=0x81;h[1]=126;h.writeUInt16BE(n,2)}else{h=Buffer.alloc(10);h[0]=0x81;h[1]=127;h.writeBigUInt64BE(BigInt(n),2)}return Buffer.concat([h,b])}
const send=(c,o)=>{if(c&&!c.destroyed)c.write(frame(typeof o=='string'?o:JSON.stringify(o)))};
srv.on('upgrade',(req,sock)=>{const u=url.parse(req.url,true),role=u.query.role,code=u.query.code,key=req.headers['sec-websocket-key'];if(!key){sock.destroy();return}
sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');sock.setNoDelay(true);
let room=rooms[code];
if(role=='host'){if(room&&room.host&&!room.host.destroyed){send(sock,{t:'_err',m:'Room code already in use'});sock.end();return}room=rooms[code]={host:sock,guest:null,name:String(u.query.name||'Player').slice(0,14)}}
else if(role=='guest'){if(!room||!room.host||room.host.destroyed){send(sock,{t:'_err',m:'Room not found'});sock.end();return}if(room.guest&&!room.guest.destroyed){send(sock,{t:'_err',m:'Room is full'});sock.end();return}room.guest=sock;send(room.host,{t:'_peer',on:1});send(sock,{t:'_peer',on:1})}
else{sock.destroy();return}
let buf=Buffer.alloc(0);
sock.on('data',d=>{buf=Buffer.concat([buf,d]);for(;;){if(buf.length<2)return;const op=buf[0]&15,mk=buf[1]&128;let n=buf[1]&127,o=2;
if(n==126){if(buf.length<4)return;n=buf.readUInt16BE(2);o=4}else if(n==127){if(buf.length<10)return;n=Number(buf.readBigUInt64BE(2));o=10}
const hl=o+(mk?4:0);if(buf.length<hl+n)return;let p=Buffer.from(buf.slice(hl,hl+n));if(mk){const m=buf.slice(o,o+4);for(let i=0;i<p.length;i++)p[i]^=m[i&3]}buf=buf.slice(hl+n);
if(op==8){sock.end();return}if(op==9){sock.write(Buffer.concat([Buffer.from([0x8A,p.length]),p]));continue}
if(op==1)send(role=='host'?room.guest:room.host,p.toString())}});
const gone=()=>{if(room.host===sock){send(room.guest,{t:'_peer',on:0});if(room.guest)room.guest.end();if(rooms[code]===room)delete rooms[code]}else if(room.guest===sock){room.guest=null;send(room.host,{t:'_peer',on:0})}};
sock.on('close',gone);sock.on('error',()=>{})});
srv.listen(PORT,'0.0.0.0',()=>{console.log('Guguk LAN test host on port '+PORT);for(const l of Object.values(os.networkInterfaces()))for(const a of l)if(a.family=='IPv4'&&!a.internal)console.log('  open on phones:  http://'+a.address+':'+PORT)});
module.exports=srv;
