from playwright.sync_api import sync_playwright
URL='http://localhost:47800/'
def mk(ctx,q,errs,tag):
    P=ctx.new_page(); P.on('pageerror',lambda e:errs.append(tag+': '+str(e)))
    P.goto(URL+q); P.wait_for_timeout(700); P.evaluate("sv.set.help=1;g.state='menu';GugukOnline.session.start()"); return P
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={'width':1000,'height':600}); errs=[]
    ctx.add_init_script("if(!sessionStorage.getItem('init')){localStorage.removeItem('guguk_mock_db_v1');localStorage.removeItem('guguk_online_devfriends');sessionStorage.setItem('init','1')}")
    A=mk(ctx,'?devuser=Alice',errs,'A'); B=mk(ctx,'?devuser=Bob',errs,'B')
    for P in (A,B): P.mouse.click(500,135); P.wait_for_timeout(200); P.mouse.click(500,225); P.wait_for_timeout(1500)
    A.screenshot(path='/tmp/f_nearby.png')
    A.mouse.click(850,150); A.wait_for_timeout(1500)   # ADD (DEV) first row
    print('friends A',A.evaluate("JSON.stringify(GugukOnline.session.friends.list().map(f=>[f.name,f.status]))"))
    A.screenshot(path='/tmp/f_list.png')
    A.mouse.click(640,150); A.wait_for_timeout(1500)  # INVITE
    print('A state',A.evaluate("[g.state,GugukOnline.session.S.state]"),'B incoming',B.evaluate("GugukOnline.session.friends.incoming().length"))
    B.screenshot(path='/tmp/f_banner.png')
    B.mouse.click(650,37); B.wait_for_timeout(1200)
    print('B',B.evaluate("[g.state,GugukOnline.session.S.state,GugukOnline.session.rooms.room.members.length]"))
    # leave & test private room dev bot + countdown-phase leave
    print('errors',errs[:5]); b.close()
