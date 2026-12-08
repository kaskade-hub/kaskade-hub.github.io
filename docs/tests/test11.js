// cap + bypass checks for the narrowed CH gaming search (approved commit 6b73905)
const {A,call,book,FIX,props}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+String(i).slice(0,300)));
props.CH_KEY='k';const items=[];for(let n=10;n<45;n++){items.push({company_name:'Cap Test '+n+' Ltd',company_number:'800000'+n,company_status:'active',date_of_creation:'2018-01-01',sic_codes:['58210'],registered_office_address:{}});FIX.unshift({match:'company/800000'+n,body:JSON.stringify({company_status:'active',type:'ltd',date_of_creation:'2018-01-01',sic_codes:['58210'],accounts:{last_accounts:{type:'micro-entity'}}})});}
FIX.unshift({match:'advanced-search/companies?company_status=active&size=100&sic_codes=58210',body:JSON.stringify({items})});
A.setup();A.rotateAccessCodes();const C={};book.sheets['Access codes - delete after copying'].rows.slice(1).forEach(r=>C[r[0]]=r[2]);
A.dailyDiscovery({triggerUid:'x'});
const S=book.sheets.Store.rows;const L=()=>S.filter(r=>/^lead:/.test(r[0])).map(r=>JSON.parse(r[1])).filter(v=>/Cap Test/.test(v.name));
t('daily cap: 35 eligible → exactly 25 added',L().length===25,L().length);
const run=book.sheets.Runs.rows.find(r=>r[2]==='UK Companies House'&&r[3]==='gaming');t('cap counted as excluded with reason',run[7]===10&&/over daily cap 10/.test(run[9]),JSON.stringify(run));
t('all 25 held server-side',L().every(v=>v.hold&&v.hold.queue==='Source Validation'));
const v=L()[0];const g1=call({action:'push',key:C.Gloria,items:[{k:'lead:'+v.id,v:Object.assign({},v,{stage:'Gloria Review'})}]});
t('Gloria cannot move a held record to Gloria Review',g1.saved===0,JSON.stringify(g1));
const old=Object.assign({},v);delete old.hold;delete old.validation;old.notes='edited in an old frontend';
const g2=call({action:'push',key:C.Nae,items:[{k:'lead:'+v.id,v:old}]});const after=L().find(x=>x.id===v.id);
t('outdated frontend push without hold: saved but the hold is kept server-side',g2.saved===1&&after.hold&&after.notes==='edited in an old frontend',JSON.stringify(g2));
const g3=call({action:'push',key:C.Nae,items:[{k:'lead:'+v.id,v:Object.assign({},old,{stage:'Gloria Review'})}]});t('outdated frontend cannot move it to Gloria either',g3.saved===0);
const others=book.sheets.Runs.rows.filter(r=>/Daily schedule/.test(r[1])&&!(r[2]==='UK Companies House'&&r[3]==='gaming')&&/Wikidata|Companies House/.test(r[2])).map(r=>r[2]+'/'+r[3]);
t('other five searches ran unchanged',['Wikidata/igaming','UK Companies House/igaming','Wikidata/forex','UK Companies House/forex','Wikidata/gaming'].every(x=>others.includes(x)),others.join());
console.log(R.join('\n'));
