const {A,call,book,FIX}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+i));
FIX.unshift({match:'apiwords.test',body:'<title>ApiWords Casino</title>Our casino has a modern API and white-label platform look. Play slots.'},
 {match:'realplat.test/docs',body:'API reference. Authentication with keys. Webhook endpoint list.'},
 {match:'realplat.test',body:'<title>RealPlat</title>Turnkey platform trusted by 120 operators. B2B platform provider for casinos.'},
 {match:'acmewidgets.co.uk',body:'<title>Acme Widgets Ltd</title>Acme Widgets Limited, registered in England no. 01234567.'},
 {match:'betaalpha.co.uk',body:'<title>Beta Alpha</title>Welcome to Beta Alpha, games.'});
A.setup();A.rotateAccessCodes();const C={};book.sheets['Access codes - delete after copying'].rows.slice(1).forEach(r=>C[r[0]]=r[2]);
const S=book.sheets.Store.rows;let id=500;const add=(o)=>{id++;S.push(['lead:'+id,JSON.stringify(Object.assign({id,file:'Live search',evidence:[]},o)),'t',Date.now()]);return id;};
const aw=add({name:'ApiWords',domain:'apiwords.test',preset:'igaming',industry:'gambling'});
const rp=add({name:'RealPlat',domain:'realplat.test',preset:'igaming',industry:'software',category:'software vendor'});
const ac=add({name:'Acme Widgets Ltd',country:'United Kingdom',countrySource:'registry',preset:'gaming',evidence:[{claim:'Active UK company 01234567'}]});
const ba=add({name:'Beta Alpha Ltd',industry:'gambling',country:'United Kingdom',countrySource:'registry',preset:'gaming',evidence:[{claim:'Active UK company 07654321'}]});
call({action:'research_next',key:C.Nae,n:30});
const g=i=>JSON.parse(S.find(r=>r[0]==='lead:'+i)[1]);
t('platform words alone → not C, stays merchant',g(aw).opp.cls!=='C'&&g(aw).entityType==='merchant',JSON.stringify(g(aw).opp));
t('docs + operator network → C platform partner',g(rp).opp.cls==='C'&&g(rp).entityType==='platform'&&/docs/.test(g(rp).platform.docs),JSON.stringify([g(rp).opp,g(rp).platform]));
const r=call({action:'recover',key:C.Nae,n:10});
t('recovery assigns only when registry number shown',g(ac).domain==='acmewidgets.co.uk'&&g(ac).domainSource.confidence==='High',JSON.stringify(g(ac).websiteCandidates));
t('name-only match → review, not assigned',!g(ba).domain&&g(ba).recovery.status==='review'&&g(ba).websiteCandidates[0].confidence==='Medium',JSON.stringify(g(ba)));
t('unresolved website → E3 manual investigation',g(ba).opp.sub==='E3');
t('Gloria cannot run recovery',call({action:'recover',key:C.Gloria,n:1}).ok===false);
S.push(['lead:900',JSON.stringify({id:900,name:'P',entityType:'platform',partnerStage:'Technical Research'}),'t',1]);
const p=call({action:'push',key:C.Gloria,items:[{k:'lead:900',v:{id:900,name:'P',entityType:'platform',partnerStage:'Agreement'}}]});
t('only Max/admin can move a partner to Agreement',p.saved===0&&JSON.stringify(p).indexOf('only Max')>=0,JSON.stringify(p));
console.log(R.join('\n'));
