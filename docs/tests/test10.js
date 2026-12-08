// CH gaming narrowing + auto-hold at discovery
const {A,call,book,FIX,props}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+String(i).slice(0,300)));
props.CH_KEY='k';const items=[];const mk=(n,st,acc,created,overdue)=>{items.push({company_name:'Narrow Test '+n+' Ltd',company_number:'9000000'+n,company_status:'active',date_of_creation:created,sic_codes:['58210'],registered_office_address:{locality:'London'}});FIX.unshift({match:'company/9000000'+n,body:JSON.stringify({company_status:st,type:'ltd',date_of_creation:created,sic_codes:['58210'],accounts:{overdue:!!overdue,last_accounts:{type:acc,made_up_to:'2025-12-31'}}})});};
mk(1,'active','micro-entity','2019-01-01');mk(2,'active','dormant','2019-01-01');mk(3,'active','micro-entity','2026-10-01');mk(4,'active','micro-entity','2018-01-01',true);mk(5,'active','full','2015-01-01');
FIX.unshift({match:'advanced-search/companies?company_status=active&size=100&sic_codes=58210',body:JSON.stringify({items})});
A.setup();A.rotateAccessCodes();A.dailyDiscovery({triggerUid:'x'});
const S=book.sheets.Store.rows;const L=S.filter(r=>/^lead:/.test(r[0])).map(r=>JSON.parse(r[1])).filter(v=>/Narrow Test/.test(v.name));
t('narrowed: only active, established, non-dormant, accounts up to date companies are added',L.map(v=>v.name).sort().join()==='Narrow Test 1 Ltd,Narrow Test 5 Ltd',L.map(v=>v.name).join());
t('every new CH gaming lead is held in Source Validation',L.length&&L.every(v=>v.hold&&v.hold.queue==='Source Validation'&&/CH-gaming-/.test(v.hold.batch)));
const run=book.sheets.Runs.rows.find(r=>r[2]==='UK Companies House'&&r[3]==='gaming');t('run row records why companies were narrowed out',run&&/dormant 1/.test(run[9])&&/overdue 1/.test(run[9])&&/under 1 year old 1/.test(run[9])&&run[7]>=3,JSON.stringify(run));
A.hourlyResearch({triggerUid:'y'});const L2=book.sheets.Store.rows.filter(r=>/^lead:/.test(r[0])).map(r=>JSON.parse(r[1])).filter(v=>/Narrow Test/.test(v.name));
t('hourly job reviews the held batch but never moves it to Gloria',L2.every(v=>v.validation&&v.validation.done&&v.stage!=='Gloria Review'&&v.hold));
t('other searches still run',book.sheets.Runs.rows.filter(r=>/Daily schedule/.test(r[1])).length>=6);
console.log(R.join('\n'));
