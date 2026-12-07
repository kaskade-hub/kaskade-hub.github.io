import asyncio,json,urllib.request,time
from playwright.async_api import async_playwright
C=json.load(open('/tmp/gas/codes.json'))
def backend(b):return urllib.request.urlopen(urllib.request.Request('http://localhost:8790/',data=b.encode(),method='POST')).read().decode()
def api(**k):return json.loads(backend(json.dumps(k)))
def lead(i):
  d=api(action='pull',key=C['Nae']);it=d.get('items') or []
  for x in it:
    if x.get('k')=='lead:%d'%i:return x.get('v')
R=[];t=lambda n,c,i='':R.append(('PASS' if c else 'FAIL',n,str(i)[:300]))
B=int(time.time())%100000*10+7
async def m():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    async def mk(who,code):
      ctx=await b.new_context(viewport={'width':1400,'height':950},accept_downloads=True);pg=await ctx.new_page();e=[];pg.on('pageerror',lambda x:e.append(str(x)));pg.on('dialog',lambda d:asyncio.ensure_future(d.accept('Max confirmed by phone: different group')))
      async def h(r):await r.fulfill(body=backend(r.request.post_data or '{}'),content_type='application/json')
      await pg.route('https://script.google.com/**',h)
      await pg.route('https://cdnjs.cloudflare.com/**',lambda r: r.fulfill(path='/tmp/e2e/node_modules/xlsx/dist/xlsx.full.min.js',content_type='application/javascript'))
      await pg.add_init_script("if(!sessionStorage.getItem('init')){sessionStorage.setItem('init',1);localStorage.setItem('kx-guide','1');"+f"localStorage.setItem('kx-sync',JSON.stringify({{url:'https://script.google.com/x',code:'{code}',who:'{who}',on:true}}))"+"}")
      await pg.goto('http://localhost:8765/index.html#pipe');await pg.wait_for_timeout(3000);return ctx,pg,e
    errs=[]
    ctx,pg,e=await mk('Nae',C['Nae']);errs+=e
    hasHist=await pg.evaluate("recs().some(r=>r.historical||['historical','customer','active','lost','dnc'].includes(r.listType))")
    sc=await pg.inner_text('#pscreen')
    t('screening label is honest (NOT YET IMPORTED when no files)',('NOT YET IMPORTED' in sc) if not hasHist else ('SCREENED AGAINST' in sc),sc)
    await ctx.close()
    api(action='push',key=C['Nae'],items=[{'k':'lead:%d'%B,'v':{'id':B,'name':'Hist Rejecto %d Ltd'%B,'domain':'hist%d.com'%B,'listType':'historical','historical':True,'importStatus':'rejected','source':'Max CRM','original':{'Email':'ceo@hist%d.com'%B}}}])
    api(action='push',key=C['Nae'],items=[{'k':'lead:%d'%(B+1),'v':{'id':B+1,'name':'Fresh Prospect %d'%B,'file':'Live search','email':'sales@hist%d.com'%B,'stage':'Max Approval'}}])
    t('prospect matched via other email is suppressed on server',(lead(B+1).get('suppression') or {}).get('suppressed') is True,lead(B+1).get('suppression'))
    ctx,pg,e=await mk('Gloria',C['Gloria']);errs+=e
    await pg.evaluate(f"lp({B+1})");await pg.wait_for_timeout(500);body=await pg.inner_text('#lpbody')
    t('profile shows SUPPRESSED · DO NOT CONTACT prominently with reason/source','SUPPRESSED · DO NOT CONTACT' in body and 'REJECTED' in body and 'Historical contact screening' in body)
    t('Gloria has no release control',await pg.locator('#lpbody [data-suprel]').count()==0 and 'Only Max or an administrator' in body)
    t('Gloria direct release refused by server',api(action='release',key=C['Gloria'],id=B+1,reason='trying').get('ok') is False)
    sc=await pg.inner_text('#pscreen');t('screening label shows IN PROGRESS (not complete) after a real file, until signed off','IN PROGRESS' in sc and 'not yet signed off' in sc,sc)
    await ctx.close()
    ctx,pg,e=await mk('Max',C['Max']);errs+=e
    pc=await pg.inner_text('#pcount');t('counts show suppressed and outreach-ready separately','Suppressed: do not contact' in pc and 'Outreach-ready (not suppressed)' in pc and 'Direct merchant prospects' in pc and 'Platform integration candidates' in pc)
    ready=await pg.evaluate(f"outreachReady(recs().find(r=>r.id=={B+1}))");t('suppressed record not counted outreach-ready',ready is False)
    dash=await pg.inner_text('#pdash');t('dashboard separates prospect types','Prospect types' in dash and 'Formal platform partners' in dash and 'Activated merchants' in dash)
    await pg.evaluate(f"lp({B+1})");await pg.wait_for_timeout(500)
    await pg.click('#lpbody [data-suprel]');await pg.wait_for_timeout(1500)
    s=lead(B+1)['suppression'];t('Max release via UI → server released with reviewer and reason',s['suppressed'] is False and s['reviewer']=='Max' and 'different group' in s['releaseReason'],s)
    await pg.select_option(f'#lpbody [data-supst="{B+1}"]','DO NOT CONTACT');await pg.wait_for_timeout(1500)
    s=lead(B+1)['suppression'];t('Max re-suppresses as DO NOT CONTACT, history keeps both',s['suppressed'] and s['status']=='DO NOT CONTACT' and len(s['history'])==2)
    await pg.keyboard.press('Escape');await pg.evaluate("location.hash='pipe'");await pg.wait_for_timeout(500)
    async with pg.expect_download() as dl: await pg.click('#pexp [data-px="0"]')
    f='/tmp/e2e/sup.xlsx';await (await dl.value).save_as(f)
    import openpyxl;rows=list(openpyxl.load_workbook(f).active.values);hdr=rows[0];ix={h:i for i,h in enumerate(hdr)}
    row=[r for r in rows[1:] if str(r[ix['merchant_id']])==str(B+1)]
    t('export: suppression + integration columns',row and row[0][ix['suppressed']]=='YES' and row[0][ix['suppression_status']]=='DO NOT CONTACT' and row[0][ix['integration_type']] and row[0][ix['historical_screening']].startswith('IN PROGRESS'))
    await ctx.close()
    a=json.dumps(api(action='audit',key=C['Nae']))
    t('audit has release and suppress by Max with reasons',('release suppression' in a) and ('lead:%d'%(B+1)) in a and 'different group' in a)
    t('no page errors',not errs,errs[:3])
    await b.close()
  for r in R:print(*r)
asyncio.run(m())
