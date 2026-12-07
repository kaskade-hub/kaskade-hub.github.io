const {A,call,book,FIX}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+i));
A.setup();A.rotateAccessCodes();const C={};book.sheets['Access codes - delete after copying'].rows.slice(1).forEach(r=>C[r[0]]=r[2]);
const S=book.sheets.Store.rows;const g=i=>JSON.parse(S.find(r=>r[0]==='lead:'+i)[1]);
const push=(key,v)=>call({action:'push',key,items:[{k:'lead:'+v.id,v}]});
// Max's historical files (imported by admin)
push(C.Nae,{id:1,name:'Rejecto Gaming Ltd',domain:'rejecto.com',listType:'historical',historical:true,importStatus:'Rejected Kaskade',source:'Max CRM',original:{Email:'cfo@rejecto.com',Phone:'+44 20 7946 0001'}});
push(C.Nae,{id:2,name:'Talking Casino BV',domain:'talkingcasino.io',listType:'active',source:'Max pipeline',contact:'Anna Berg'});
push(C.Nae,{id:3,name:'Mystery Partners',listType:'historical',historical:true,source:'Max CRM'});
t('historical rejected contact is suppressed as REJECTED',g(1).suppression.suppressed&&g(1).suppression.status==='REJECTED',JSON.stringify(g(1).suppression));
t('active discussion is suppressed as ACTIVE DISCUSSION',g(2).suppression.suppressed&&g(2).suppression.status==='ACTIVE DISCUSSION');
t('no status in file → STATUS UNKNOWN, not guessed',g(3).suppression.status==='STATUS UNKNOWN');
t('original record and notes preserved',g(1).original.Email==='cfo@rejecto.com'&&g(1).importStatus==='Rejected Kaskade');
// new prospects
push(C.Nae,{id:10,name:'RJ Holdings',file:'Live search',domain:'rjh.example',email:'ops@rejecto.com'});
t('new contact matching through another email (company email domain) is suppressed',g(10).suppression&&g(10).suppression.suppressed&&g(10).suppression.matchedTo===1,JSON.stringify(g(10).suppression));
push(C.Nae,{id:11,name:'Other Name Ltd',file:'Live search',phone:'020 7946 0001'});
t('new contact matching by phone (other channel) is suppressed',g(11).suppression&&g(11).suppression.match==='exact');
push(C.Nae,{id:12,name:'Talking Casinos Group',file:'Live search',domain:'tc-new.example'});
t('uncertain name match → suppressed for manual review',g(12).suppression&&g(12).suppression.review===true&&g(12).suppression.match==='uncertain',JSON.stringify(g(12).suppression));
push(C.Nae,{id:13,name:'Brand New Fintech',file:'Live search',domain:'brandnew.example'});
t('unrelated prospect is not suppressed',!g(13).suppression);
// cannot bypass
const p1=push(C.Max,Object.assign(g(10),{suppression:{suppressed:false}}));t('client cannot clear suppression through push',g(10).suppression.suppressed===true);
const p2=push(C.Nae,Object.assign(g(2),{stage:'Outreach Approved'}));t('suppressed record cannot move to Outreach Approved (even admin)',p2.saved===0&&/suppressed/.test(JSON.stringify(p2)),JSON.stringify(p2));
const p3=push(C.Max,Object.assign(g(10),{stage:'Contacted'}));t('suppressed match cannot be marked Contacted via another channel',p3.saved===0);
// release
const r1=call({action:'release',key:C.Gloria,id:10,reason:'looks new'});t('Gloria cannot release a suppressed contact',r1.ok===false&&g(10).suppression.suppressed);
const r2=call({action:'release',key:C.Max,id:10});t('release without a reason is refused',r2.ok===false);
const r3=call({action:'release',key:C.Max,id:10,reason:'Different company; same email domain is a shared host'});
t('Max release with reason → released, reviewer + history kept',r3.ok&&!g(10).suppression.suppressed&&g(10).suppression.reviewer==='Max'&&g(10).suppression.history.length===1);
const act=book.sheets.Activity.rows.map(r=>r.join('|')).filter(x=>/release suppression/.test(x));t('release audited with actor and reason',act.length===1&&/Max \(max\)/.test(act[0])&&/shared host/.test(act[0]));
const s1=call({action:'screen',key:C.Gloria});t('Gloria cannot run screening',s1.ok===false);
const s2=call({action:'screen',key:C.Nae});t('screening records cfg:screening imported=true',s2.ok&&s2.cfg.imported===true&&s2.historical===3);
// integration classification
FIX.unshift({match:'apidocs.test/docs',body:'API reference. Authentication. Webhook endpoint.'},{match:'apidocs.test',body:'<title>ApiDocs Payments Platform</title>Our platform offers a REST API for our own checkout.'},
 {match:'multi.test',body:'<title>Multi</title>Turnkey platform trusted by 200 operators. B2B platform provider.'},{match:'shop.test',body:'<title>Shop casino</title>Play slots. Deposit with card.'});
[[20,'apidocs.test','software vendor'],[21,'multi.test','software vendor'],[22,'shop.test','Gambling operator']].forEach(([id,d,c])=>push(C.Nae,Object.assign({id,name:d,domain:d,file:'Live search',category:c},c==='Gambling operator'?{industry:'gambling',preset:'igaming'}:{industry:'software'})));
call({action:'research_next',key:C.Nae,n:30});
t('public API docs alone → PLATFORM INTEGRATION CANDIDATE, not formal partner',g(20).integration==='PLATFORM INTEGRATION CANDIDATE'&&g(20).entityType!=='platform'&&g(20).opp.cls!=='C',JSON.stringify([g(20).integration,g(20).entityType,g(20).opp&&g(20).opp.cls]));
t('serving many merchants → FORMAL PLATFORM PARTNER',g(21).integration==='FORMAL PLATFORM PARTNER'&&g(21).entityType==='platform');
t('ordinary merchant → DIRECT MERCHANT INTEGRATION (no approval needed)',g(22).integration==='DIRECT MERCHANT INTEGRATION'&&/without approval/.test(g(22).integrationNote));
const pa=push(C.Nae,Object.assign(g(21),{stage:'Activated'}));t('platform prospect is never an activated merchant (server)',g(21).entityType==='platform'&&g(21).integration==='FORMAL PLATFORM PARTNER');
console.log(R.join('\n'));
