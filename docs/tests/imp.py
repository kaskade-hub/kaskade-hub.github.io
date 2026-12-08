import asyncio,json,urllib.request,time
from playwright.async_api import async_playwright
C=json.load(open('/tmp/gas/codes.json'))
def backend(b):return urllib.request.urlopen(urllib.request.Request('http://localhost:8790/',data=b.encode(),method='POST')).read().decode()
def api(**k):return json.loads(backend(json.dumps(k)))
R=[];t=lambda n,c,i='':R.append(('PASS' if c else 'FAIL',n,str(i)[:300]))
async def m():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    async def mk(who,code,q=''):
      ctx=await b.new_context(viewport={'width':1400,'height':950},accept_downloads=True);pg=await ctx.new_page();e=[];sent=[];pg.on('pageerror',lambda x:e.append(str(x)))
      async def h(r):
        sent.append(r.request.post_data or '');await r.fulfill(body=backend(r.request.post_data or '{}'),content_type='application/json')
      await pg.route('https://script.google.com/**',h)
      await pg.route('https://cdnjs.cloudflare.com/**',lambda r: r.fulfill(path='/tmp/e2e/node_modules/xlsx/dist/xlsx.full.min.js',content_type='application/javascript'))
      await pg.add_init_script("if(!sessionStorage.getItem('init')){sessionStorage.setItem('init',1);localStorage.setItem('kx-guide','1');"+f"localStorage.setItem('kx-sync',JSON.stringify({{url:'https://script.google.com/x',code:'{code}',who:'{who}',on:true}}))"+"}")
      await pg.goto('http://localhost:8765/index.html'+q+'#pipe');await pg.wait_for_timeout(3000);return ctx,pg,e,sent
    # 1. environment guard: staging page vs production-env backend
    ctx,pg,e,sent=await mk('Max',C['Max'],'?env=staging')
    t('staging banner visible on staging page',await pg.is_visible('#kxenv'))
    t('staging page never sent an access code to a production backend',not any(C['Max'] in s for s in sent),[s[:80] for s in sent][:3])
    await ctx.close()
    # 2. server-side import by Admin
    ctx,pg,e,sent=await mk('Nae',C['Nae'])
    await pg.evaluate("location.hash='hist'");await pg.wait_for_timeout(800)
    await pg.select_option('#htype','historical');await pg.set_input_files('#hfile','/tmp/e2e/synthetic_hist.csv');await pg.wait_for_timeout(600)
    await pg.check('#hsynth');await pg.click('#hgo');await pg.wait_for_timeout(2500)
    rep=await pg.inner_text('#hrep');t('preview shows counts before anything is written','Preview' in rep and 'invalid' in rep and 'Nothing has been written yet' in rep,rep)
    t('preview labels synthetic data','SYNTHETIC TEST DATA' in rep)
    async with pg.expect_download() as dl: await pg.click('#hpvx')
    f='/tmp/e2e/pv.xlsx';await (await dl.value).save_as(f)
    import openpyxl;rows=list(openpyxl.load_workbook(f).active.values)
    t('row-level report downloadable with actions and errors',rows[0][2]=='Action' and any(r[2]=='invalid' for r in rows[1:]) and any(r[2]=='skip-repeat' for r in rows[1:]),rows[:3])
    await pg.click('#hcommit');await pg.wait_for_timeout(4000)
    rep=await pg.inner_text('#hrep');t('commit runs on the server and reaches screened','screened' in rep,rep[:300])
    d=api(action='pull',key=C['Nae']);items={x['k']:x['v'] for x in d['items']}
    beta=[v for k,v in items.items() if k.startswith('lead:') and v and v.get('name')=='Synthfix Beta']
    t('created company is suppressed REJECTED and keeps original row',beta and beta[0]['suppression']['suppressed'] and beta[0]['suppression']['status']=='REJECTED' and beta[0]['original']['values']['notes']=='SYNTHETIC row 2')
    t('repeat row in file did not create a second company',len([v for k,v in items.items() if k.startswith('lead:') and v and v.get('name')=='Synthfix Alpha Holdings'])==1)
    cons=[v for k,v in items.items() if k.startswith('contact:') and v and v.get('batch')]
    t('contacts created as separate records',len(cons)>=3)
    await pg.evaluate("location.hash='pipe'");await pg.wait_for_timeout(800)
    sc=await pg.inner_text('#pscreen');t('screening still NOT YET IMPORTED (synthetic does not count)','NOT YET IMPORTED' in sc,sc)
    a=[v for k,v in items.items() if k.startswith('lead:') and v and v.get('name')=='Synthfix Beta'][0]
    await pg.evaluate(f"lp({a['id']})");await pg.wait_for_timeout(500);body=await pg.inner_text('#lpbody')
    t('profile shows suppression + contacts list','SUPPRESSED · DO NOT CONTACT' in body and 'Contacts (' in body,body[:200])
    await ctx.close()
    # 3. Gloria cannot import
    t('Gloria import refused by server',api(action='import_stage',key=C['Gloria'],bid='GX',rows=[]).get('ok') is False)
    t('no page errors',not e,e[:3])
    await b.close()
  for r in R:print(*r)
asyncio.run(m())
