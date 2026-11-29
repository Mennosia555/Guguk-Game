from playwright.sync_api import sync_playwright
URL='http://localhost:47800/'
def mk(ctx,q,errs,tag):
    P=ctx.new_page(); P.on('pageerror',lambda e:errs.append(tag+': '+str(e)))
    P.goto(URL+q); P.wait_for_timeout(700); P.evaluate("sv.set.help=1;g.state='menu';GugukOnline.cfg.countdownMs=3000;GugukOnline.cfg.reconnectGraceMs=8000;GugukOnline.session.start()"); return P
def win(auth):
    for i in range(60):
        auth.evaluate("(()=>{if(g.phase=='play'&&g.fs[1].alive)g.fs[1].hp=0})()"); auth.wait_for_timeout(400)
        if auth.evaluate("g.phase")=='match': return
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={'width':1000,'height':600}); errs=[]
    ctx.add_init_script("if(!sessionStorage.getItem('init')){localStorage.removeItem('guguk_mock_db_v1');sessionStorage.setItem('init','1')}")
    A=mk(ctx,'?devuser=Alice',errs,'A'); B=mk(ctx,'?devuser=Bob',errs,'B')
    # private room via UI buttons
    A.mouse.click(500,135); A.wait_for_timeout(200); A.mouse.click(500,300); A.wait_for_timeout(200); A.mouse.click(500,230); A.wait_for_timeout(800)
    code=A.evaluate("GugukOnline.session.rooms.code"); print('room',code,A.evaluate("g.state"))
    B.evaluate("g.joinCode='%s'"%code); B.mouse.click(500,135); B.wait_for_timeout(200); B.mouse.click(500,300); B.wait_for_timeout(200); B.mouse.click(660,455); B.wait_for_timeout(1000)
    print('B',B.evaluate("g.state")); A.screenshot(path='/tmp/r_roomA.png')
    A.mouse.click(405,490); B.mouse.click(405,490); A.wait_for_timeout(700)
    A.mouse.click(860,490); A.wait_for_timeout(5500)
    print('fight?',A.evaluate("[g.state,NET.role]"),B.evaluate("[g.state,NET.role]"))
    win(A); A.wait_for_timeout(1200); A.screenshot(path='/tmp/r_res.png')
    # rematch via UI
    A.mouse.click(235,470); B.mouse.click(235,470); A.wait_for_timeout(1500)
    print('rematch',A.evaluate("[GugukOnline.session.S.game,g.phase,g.fs.map(f=>f.wins)]"),B.evaluate("[GugukOnline.session.S.game,g.phase,g.fs.map(f=>f.wins)]"))
    # guest goes offline mid-fight -> authority pauses, then comes back
    B.evaluate("GugukOnline.dev.simulateOffline(true)"); A.wait_for_timeout(4000)
    print('A peer',A.evaluate("[GugukOnline.session.S.peer,NET.hold]"),'B conn',B.evaluate("GugukOnline.session.S.conn")); A.screenshot(path='/tmp/r_peeraway.png'); B.screenshot(path='/tmp/r_reconn.png')
    B.evaluate("GugukOnline.dev.simulateOffline(false)"); B.wait_for_timeout(4500)
    print('after back: A peer',A.evaluate("[GugukOnline.session.S.peer,NET.hold]"),'B conn',B.evaluate("GugukOnline.session.S.conn"))
    # guest offline beyond grace -> server forfeit
    B.evaluate("GugukOnline.dev.simulateOffline(true)"); A.wait_for_timeout(13000)
    print('forfeit A:',A.evaluate("JSON.stringify([GugukOnline.session.S.result&&GugukOnline.session.S.result.status,GugukOnline.session.S.over])"), A.evaluate("[g.phase,!!g.res]"))
    A.screenshot(path='/tmp/r_forfeit.png')
    B.evaluate("GugukOnline.dev.simulateOffline(false)"); B.wait_for_timeout(4000)
    print('B after return:',B.evaluate("JSON.stringify([GugukOnline.session.S.conn,GugukOnline.session.S.result&&GugukOnline.session.S.result.status,GugukOnline.session.S.over])")); B.screenshot(path='/tmp/r_forfeitB.png')
    print('stats',A.evaluate("JSON.stringify(GugukOnline.session.results.stats())"),B.evaluate("JSON.stringify(GugukOnline.session.results.stats())"))
    print('errors',errs[:6]); b.close()
