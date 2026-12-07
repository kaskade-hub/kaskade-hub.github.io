import asyncio,json,urllib.request,time
from playwright.async_api import async_playwright
C=json.load(open('/tmp/gas/codes.json'))
def backend(b):return urllib.request.urlopen(urllib.request.Request('http://localhost:8790/',data=b.encode(),method='POST')).read().decode()
def api(**k):return json.loads(backend(json.dumps(k)))
R=[];t=lambda n,c,i='':R.append(('PASS' if c else 'FAIL',n,str(i)[:300]))
B=int(time.time())%100000*10
L={'web':B+1,'plat':B+2,'e1':B+3,'web2':B+4}
seed=[{'id':L['web'],'name':'V2 Webreview Ltd','file':'Live search','country':'United Kingdom','industry':'gambling','category':'Gambling operator','evidence':[],'recovery':{'status':'review','at':'2026-12-07'},'websiteCandidates':[{'domain':'v2webreview%d.co.uk'%B,'url':'https://v2webreview%d.co.uk/'%B,'why':'name on page, no reg number','confidence':'Medium','date':'2026-12-07'}],'opp':{'cls':'E','sub':'E3','subLabel':'MANUAL INVESTIGATION','label':'NEEDS VALIDATION','reasons':['x']}},
 {'id':L['plat'],'name':'V2 PlatformCo','file':'Live search','domain':'v2plat.test','entityType':'platform','platform':{'evidence':['API/developer documentation found at https://v2plat.test/docs']},'opp':{'cls':'C','label':'PLATFORM INTEGRATION','reasons':['Platform serving third-party merchants']},'evidence':[{'claim':'API docs','label':'CREDIBLE INDICATION','url':'https://v2plat.test/docs','date':'2026-12-07'}]},
 {'id':L['e1'],'name':'V2 Pending Casino','file':'Live search','domain':'v2pend.test','industry':'gambling','category':'Gambling operator','evidence':[],'opp':{'cls':'E','sub':'E1','subLabel':'RESEARCH PENDING','label':'NEEDS VALIDATION','reasons':['not yet researched']}},
 {'id':L['web2'],'name':'V2 Second Ltd','file':'Live search','evidence':[],'recovery':{'status':'review'},'websiteCandidates':[{'domain':'v2second.com','url':'https://v2second.com/','why':'name','confidence':'Medium','date':'2026-12-07'}]}]
r=api(action='push',key=C['Nae'],items=[{'k':'lead:%d'%x['id'],'v':x} for x in seed]);t('seed staging records as admin',r.get('saved')==4,r)
def lead(i):
  d=api(action='pull',key=C['Nae']);items=d.get('items') or d.get('data') or {}
  if isinstance(items,list):
    for it in items:
      if it.get('k')=='lead:%d'%i: return it.get('v')
  else: return items.get('lead:%d'%i)
async def m():
  async with async_playwright() as p:
    b=await p.chromium.launch()
    async def mk(who,code,url='http://localhost:8765/index.html#pipe'):
      ctx=await b.new_context(viewport={'width':1400,'height':950},accept_downloads=True);pg=await ctx.new_page();e=[];pg.on('pageerror',lambda x:e.append(str(x)));pg.on('dialog',lambda d:asyncio.ensure_future(d.accept('checked company footer')))
      async def h(r):await r.fulfill(body=backend(r.request.post_data or '{}'),content_type='application/json')
      await pg.route('https://script.google.com/**',h)
      await pg.route('https://cdnjs.cloudflare.com/**',lambda r: r.fulfill(path='/tmp/e2e/node_modules/xlsx/dist/xlsx.full.min.js',content_type='application/javascript'))
      await pg.add_init_script("if(!sessionStorage.getItem('init')){sessionStorage.setItem('init',1);localStorage.setItem('kx-guide','1');"+(f"localStorage.setItem('kx-sync',JSON.stringify({{url:'https://script.google.com/x',code:'{code}',who:'{who}',on:true}}))" if code else "")+"}")
      await pg.goto(url);await pg.wait_for_timeout(3000);return ctx,pg,e
    errs=[]
    # Gloria
    ctx,pg,e=await mk('Gloria',C['Gloria']);errs+=e
    ws=await pg.inner_text('#pws');t('Gloria sees her qualification workspace','qualification workspace' in ws,ws[:120])
    await pg.evaluate(f"lp({L['web']})");await pg.wait_for_timeout(500);body=await pg.inner_text('#lpbody')
    t('E3 substatus shown on profile','E3' in body and 'MANUAL INVESTIGATION' in body)
    t('Gloria sees candidate website but no Confirm button',('v2webreview%d.co.uk'%B) in body and await pg.locator('#lpbody [data-wc]').count()==0)
    r=api(action='website',key=C['Gloria'],id=L['web'],decision='confirm',idx=0);t('Gloria direct backend website confirm refused',r.get('ok') is False,r)
    r=api(action='website',key=C['Gloria'],id=L['web'],decision='reject');t('Gloria direct backend website reject refused',r.get('ok') is False,r)
    r=api(action='website',id=L['web'],decision='confirm',idx=0);t('unauthenticated website call refused',r.get('ok') is False,r)
    await pg.evaluate(f"lp({L['plat']})");await pg.wait_for_timeout(400)
    t('Gloria cannot change partner stage in UI',await pg.locator('#lpbody [data-ps]').is_disabled())
    lv=lead(L['plat']);lv['partnerStage']='Agreement';r=api(action='push',key=C['Gloria'],items=[{'k':'lead:%d'%L['plat'],'v':lv}]);t('Gloria partner stage → Agreement refused by server',r.get('saved')==0,r)
    await ctx.close()
    # Max
    ctx,pg,e=await mk('Max',C['Max']);errs+=e
    ws=await pg.inner_text('#pws');t('Max sees approval & commercial workspace with partner prospects','approval' in ws and 'Platform partner prospects (1' in ws or 'Platform partner prospects (' in ws,ws[:300])
    dash=await pg.inner_text('#pdash');t('dashboard: stages, eligibility, opportunity, E, partners charts',all(x in dash for x in ['Merchant pipeline stages','Eligibility','Payment opportunity class','Needs validation','Platform partners']),dash[:200])
    pc=await pg.inner_text('#pcount');t('platform partners counted separately from merchants','Formal platform partner prospects (not merchants)' in pc)
    await pg.evaluate(f"lp({L['web']})");await pg.wait_for_timeout(500)
    await pg.click('#lpbody [data-wc]');await pg.wait_for_timeout(3000);print('AFTER',await pg.evaluate("document.getElementById('toast')?.textContent"),json.dumps(lead(L['web']).get('recovery')),[x for x in json.dumps(api(action='audit',key=C['Nae'])).split('], [') if str(L['web']) in x][-3:])
    lv=lead(L['web']);t('Max confirms website via UI → saved on server with history',lv.get('domain')=='v2webreview%d.co.uk'%B and lv['domainHistory'][0]['by']=='Max' and lv['recovery']['reason']=='checked company footer',json.dumps(lv)[:300])
    await pg.evaluate(f"lp({L['web2']})");await pg.wait_for_timeout(400);await pg.click('#lpbody [data-wcx]');await pg.wait_for_timeout(1200)
    t('Max rejects candidates via UI → recorded, not assigned',lead(L['web2'])['recovery']['status']=='rejected' and not lead(L['web2']).get('domain'))
    await pg.evaluate(f"lp({L['plat']})");await pg.wait_for_timeout(400);await pg.select_option('#lpbody [data-ps]','Partner Discussion');await pg.wait_for_timeout(2500)
    await pg.evaluate("typeof syFlush==='function'&&syFlush()");await pg.wait_for_timeout(2000)
    t('Max moves platform partner to Partner Discussion (persisted)',lead(L['plat']).get('partnerStage')=='Partner Discussion',lead(L['plat']).get('partnerStage'))
    await ctx.close()
    # audit
    a=api(action='audit',key=C['Nae']);s=json.dumps(a)
    t('audit: website confirm attributed to Max with previous/proposed/reason',('lead:%d'%L['web']) in s and 'website confirm' in s and 'Max (max)' in s and ('proposed: v2webreview%d.co.uk'%B) in s and 'checked company footer' in s)
    t('audit: no website decision attributed to Gloria','Gloria (gloria)\", \"website' not in s and not any('website' in str(x) and 'Gloria' in str(x) for x in (a.get('rows') or a.get('items') or [])))
    # Admin: persistence in new session + export + logout
    ctx,pg,e=await mk('Nae',C['Nae']);errs+=e
    await pg.evaluate(f"lp({L['web']})");await pg.wait_for_timeout(400);body=await pg.inner_text('#lpbody')
    t('new session shows confirmed website (persistence)',lead(L['web']).get('domain')==('v2webreview%d.co.uk'%B) and 'Possible official website' not in body)
    await pg.reload();await pg.wait_for_timeout(2500);await pg.evaluate(f"lp({L['plat']})");await pg.wait_for_timeout(300)
    t('after refresh partner stage persists',await pg.locator('#lpbody [data-ps]').input_value()=='Partner Discussion')
    await pg.keyboard.press('Escape');await pg.evaluate("location.hash='pipe'");await pg.wait_for_timeout(500)
    async with pg.expect_download() as dl: await pg.click('#pexp [data-px="0"]')
    f='/tmp/e2e/exp.xlsx';await (await dl.value).save_as(f)
    import openpyxl;ws_=openpyxl.load_workbook(f).active;rows=list(ws_.values);hdr=rows[0];data=rows[1:]
    ix={h:i for i,h in enumerate(hdr)}
    pr=[r for r in data if str(r[ix['merchant_id']])==str(L['plat'])];wr=[r for r in data if str(r[ix['merchant_id']])==str(L['web'])]
    nrec=await pg.evaluate("recs().length")
    t('export row count equals records',len(data)==nrec,f'{len(data)} vs {nrec}')
    t('export: platform classification + partner stage',pr and pr[0][ix['entity_type']]=='platform' and pr[0][ix['partner_stage']]=='Partner Discussion')
    t('export: website review status + source',wr and wr[0][ix['website_review_status']]=='confirmed' and 'human confirmation by Max' in (wr[0][ix['website_source']] or ''))
    t('export: E substatus + opportunity reasons + labels',any((r[ix['e_substatus']] or '').startswith('E1') for r in data) and 'evidence_labels' in ix and 'opportunity_reasons' in ix)
    t('export: estimate kept separate from monthly volume',all(not r[ix['monthly_volume']] for r in pr+wr) and '(estimate, not volume)' in (pr[0][ix['opportunity_score_estimate']] or ''))
    await pg.evaluate("location.hash='settings'");await pg.wait_for_timeout(300)
    await pg.evaluate("document.getElementById('syoff').click()");await pg.wait_for_timeout(800)
    t('logout (disconnect) clears the session',await pg.evaluate("!JSON.parse(localStorage.getItem('kx-sync')||'{}').on"))
    await pg.reload();await pg.wait_for_timeout(1500);await pg.evaluate("location.hash='pipe'");await pg.wait_for_timeout(800);t('after logout no production records shown','No production records yet' in await pg.inner_text('#pcount') or 'Not connected' in await pg.inner_text('#pstat'))
    await ctx.close()
    t('no page errors',not errs,errs[:3])
    await b.close()
  for r in R:print(*r)
asyncio.run(m())
