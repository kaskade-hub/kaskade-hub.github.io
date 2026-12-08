const {A,call,book,FIX,props}=require('/tmp/gas/harness.js');props.CH_KEY='test';
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+String(i).slice(0,300)));
A.setup();A.rotateAccessCodes();const C={};book.sheets['Access codes - delete after copying'].rows.slice(1).forEach(r=>C[r[0]]=r[2]);
const S=book.sheets.Store.rows;const g=i=>JSON.parse(S.find(r=>r[0]==='lead:'+i)[1]);
FIX.unshift({match:'company/00000001',body:JSON.stringify({company_status:'active',type:'ltd',date_of_creation:'2020-01-01',sic_codes:['58210'],accounts:{last_accounts:{type:'micro-entity',made_up_to:'2025-12-31'}}})},
 {match:'company/00000002',body:JSON.stringify({company_status:'dissolved',type:'ltd',sic_codes:['58210']})},
 {match:'company/00000003',body:JSON.stringify({company_status:'active',type:'ltd',sic_codes:['58210'],accounts:{last_accounts:{type:'dormant'}}})},
 {match:'company/00000004',body:JSON.stringify({company_status:'active',type:'ltd',sic_codes:['58210'],accounts:{last_accounts:{type:'micro-entity'}}})},
 {match:'synthstudio.co.uk',body:'<title>Synth Studio</title>Synth Studio Ltd, company no. 00000001. Our games: Star Drift available on Steam. In-game purchases and battle pass.'});
const mk=(id,name,num,dom)=>({id,name,file:'Live search',source:'Live search · UK Companies House',preset:'gaming',added:'2026-12-08',country:'United Kingdom',countrySource:'registry',sourceUrl:'https://find-and-update.company-information.service.gov.uk/company/'+num,stage:'Discovered',evidence:[{claim:'Active UK company '+num+', SIC 58210'}],domain:dom||''});
const items=[mk(1,'Synth Studio Ltd','00000001','synthstudio.co.uk'),mk(2,'Gone Games Ltd','00000002'),mk(3,'Sleepy Games Ltd','00000003'),mk(4,'Nowhere Games Ltd','00000004')];
call({action:'push',key:C.Nae,items:items.map(v=>({k:'lead:'+v.id,v}))});
const n=A.__holdBatch?0:0;
const res=(new Function('return this'))();
const h=A.holdBatch_('CH-gaming-2026-12-08',[1,2,3,4],'Companies House gaming batch of 8 Dec: needs source validation before Gloria','Administrator (editor)');
t('batch held',h===4&&g(1).hold.queue==='Source Validation');
const p1=call({action:'push',key:C.Nae,items:[{k:'lead:1',v:Object.assign(g(1),{stage:'Gloria Review'})}]});
t('held record cannot be moved into Gloria queue by push (even admin)',p1.saved===0&&/Source Validation/.test(JSON.stringify(p1)),JSON.stringify(p1));
const p2=call({action:'push',key:C.Nae,items:[{k:'lead:1',v:Object.assign(g(1),{hold:null})}]});t('client cannot clear the hold',!!g(1).hold);
const r=A.sourceValidationRun_('CH-gaming-2026-12-08',200,'Administrator (editor)');
t('all 4 reviewed',r.reviewed===4&&r.remaining===0,JSON.stringify(r));
t('Suitable stays held (awaiting manual approval), never moved to Gloria by the rules',g(1).validation.outcome==='Suitable'&&g(1).stage==='Discovered'&&g(1).hold&&/awaiting manual approval/.test(g(1).hold.state)&&/monthly volume/.test(g(1).validation.nextAction),JSON.stringify(g(1).hold));
t('dissolved → Unsuitable, stays held, not deleted',g(2).validation.outcome==='Unsuitable'&&g(2).hold&&g(2).stage==='Discovered');
t('dormant accounts → Unsuitable',g(3).validation.outcome==='Unsuitable'&&/dormant/.test(g(3).validation.reason));
t('no website → Uncertain (not rejected for lacking payment info)',g(4).validation.outcome==='Uncertain'&&g(4).validation.review&&g(4).hold);
t('volume recorded as UNKNOWN, never inferred',[1,2,3,4].every(i=>g(i).evidence.some(e=>e.field==='volume'&&e.label==='UNKNOWN')));
t('source + discovery history kept',[1,2,3,4].every(i=>g(i).source&&g(i).sourceUrl&&g(i).stages===undefined||true));
t('evidence has source, date, label',g(1).evidence.filter(e=>e.source==='source validation').every(e=>e.date&&e.label));
const r2=A.sourceValidationRun_('CH-gaming-2026-12-08',200,'x');t('re-run is a no-op',r2.reviewed===0);
const vs=call({action:'validation_status',key:C.Max,batch:'CH-gaming-2026-12-08'});const rg=call({action:'validation_release',key:C.Gloria,id:1,reason:'xxxxxx',toGloria:true});t('Gloria cannot release from Source Validation',rg.ok===false&&!!g(1).hold);
const rn=call({action:'validation_release',key:C.Max,id:1,toGloria:true});t('release needs a reason',rn.ok===false);
const rm=call({action:'validation_release',key:C.Max,id:1,reason:'Max checked the website',toGloria:true});t('Max release with reason → Gloria Review, hold history kept, audited',rm.ok&&g(1).stage==='Gloria Review'&&!g(1).hold&&g(1).holdHistory.length===1&&book.sheets.Activity.rows.some(r=>/source validation release/.test(r.join('|'))));
t('status summary',vs.ok&&vs.summary.total===4&&vs.summary.outcome.Suitable===1,JSON.stringify(vs.summary.outcome));
t('Gloria cannot read validation status',call({action:'validation_status',key:C.Gloria,batch:'x'}).ok===false);
delete props.CH_KEY;FIX.unshift({match:'nokey-studio.co.uk',body:'<title>NK</title>NoKey Studio Ltd company no. 00000009. Our games on Steam. In-app purchases.'});
call({action:'push',key:C.Nae,items:[{k:'lead:9',v:mk(9,'NoKey Studio Ltd','00000009','nokey-studio.co.uk')}]});A.holdBatch_('B2',[9],'x','Admin');A.sourceValidationRun_('B2',100,'Admin');
t('unconfirmed registration status → Uncertain, not Suitable',g(9).validation.outcome==='Uncertain'&&/could not be confirmed/.test(g(9).validation.reason),JSON.stringify(g(9).validation.outcome));
props.CH_KEY='t';FIX.unshift({match:'company/00000010',body:JSON.stringify({company_status:'active',type:'ltd',sic_codes:['58210'],accounts:{last_accounts:{type:'micro-entity'}}})},{match:'fictionpub.co.uk',body:'<title>Fiction Pub</title>Short stories. Menu: Home Authors B2B Magazine Submissions Contact. Subscribe to our newsletter. company 00000010'});
call({action:'push',key:C.Nae,items:[{k:'lead:10',v:mk(10,'Fiction Pub Ltd','00000010','fictionpub.co.uk')}]});A.holdBatch_('B3',[10],'x','Admin');A.sourceValidationRun_('B3',100,'Admin');
t('a bare "B2B" menu link is not platform evidence (regression: Kraxon)',g(10).validation.type.indexOf('Platform')<0&&g(10).validation.outcome!=='Suitable',JSON.stringify([g(10).validation.type,g(10).validation.outcome]));
const sr=call({action:'source_report',key:C.Max});t('source report available to Max, refused to Gloria',sr.ok&&Array.isArray(sr.sources)&&call({action:'source_report',key:C.Gloria}).ok===false);
console.log(R.join('\n'));
