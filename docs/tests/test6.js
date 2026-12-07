// V3 Phase 1 — SYNTHETIC FIXTURES ONLY (no real Kaskade or Max data)
const {A,call,book,triggers}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+String(i).slice(0,300)));
A.setup();A.rotateAccessCodes();const C={};book.sheets['Access codes - delete after copying'].rows.slice(1).forEach(r=>C[r[0]]=r[2]);
const S=()=>book.sheets.Store.rows;const get=k=>{const r=S().find(x=>x[0]===k);return r?JSON.parse(r[1]):null};const g=i=>get('lead:'+i);
const push=(key,v)=>call({action:'push',key,items:[{k:'lead:'+v.id,v}]});
const leadsNamed=n=>S().filter(r=>/^lead:/.test(r[0])&&JSON.parse(r[1]).name===n);
// --- pre-existing prospects (public discovery), BEFORE Max's file
const P={exactWeb:101,probMail:102,probName:103,uncSim:104,parent:105,country:106,moved:107,gmailA:108,wix:109,clean:110,phone:111,released:112};
push(C.Nae,{id:P.exactWeb,name:'Zeta Exact Synthetic',file:'Live search',domain:'https://shop.zeta-synth.co.uk/en'});
push(C.Nae,{id:P.probMail,name:'Unrelated Brand Synthetic',file:'Live search',domain:'unrelated-synth.com',email:'cfo@omega-synth.com'});
push(C.Nae,{id:P.probName,name:'Kappa Synthetic Ltd',file:'Live search',domain:'kappa-other-synth.io'});
push(C.Nae,{id:P.uncSim,name:'Lambdaa Synthetic',file:'Live search',domain:'lam-synth.net'});
push(C.Nae,{id:P.parent,name:'Sigma Synthetic Africa',file:'Live search',domain:'sigma-africa-synth.co.za'});
push(C.Nae,{id:P.country,name:'Tau Synthetic',file:'Live search',country:'Malta',domain:'tau-mt-synth.com'});
push(C.Nae,{id:P.moved,name:'Brand New Employer Synthetic',file:'Live search',domain:'newemployer-synth.com',contact:'Jordan Q Example'});
push(C.Nae,{id:P.gmailA,name:'Different Gmail User Synthetic',file:'Live search',email:'someone.else@gmail.com'});
push(C.Nae,{id:P.wix,name:'Other Wix Synthetic',file:'Live search',domain:'otherbrand.wixsite.com'});
push(C.Nae,{id:P.clean,name:'Completely Clean Synthetic',file:'Live search',domain:'clean-synth.org',stage:'Max Approval'});
push(C.Nae,{id:130,name:'Alphastar Gaming Synthetic',file:'Live search',domain:'alphastar-synth.com'});push(C.Nae,{id:P.phone,name:'Phone Match Synthetic',file:'Live search',phone:'0044 (0)20 7946 0999'});
// --- synthetic historical file (as Max would export)
const rows=[
 {company_name:'Zeta Exact Synthetic Ltd',website:'www.zeta-synth.co.uk',status:'Customer',contact_name:'Ann Zeta',email:'ann@zeta-synth.co.uk'},
 {company_name:'Omega Synthetic',website:'omega-synth.com',status:'Rejected',contact_name:'Bo Omega'},
 {company_name:'Kappa Synthetic',website:'kappa-synth.com',status:'In discussion'},
 {company_name:'Lambda Synthetic',website:'lambda-hist-synth.com',status:''},
 {company_name:'Sigma Synthetic',website:'sigma-synth.com',status:'Lost'},
 {company_name:'Tau Synthetic',country:'United Kingdom',website:'tau-uk-synth.co.uk',status:'Rejected'},
 {company_name:'Old Employer Synthetic',website:'oldemployer-synth.com',contact_name:'Jordan Q Example',email:'jordan@oldemployer-synth.com'},
 {company_name:'Gmail Person Synthetic',email:'max.contact.synth@gmail.com',contact_name:'Gee Mail'},
 {company_name:'Wix Shop Synthetic',website:'histbrand.wixsite.com'},
 {company_name:'Betaworld Gaming Synthetic',website:'betaworld-synth.com'},
 {company_name:'Phone Hist Synthetic',phone:'+44 20 7946 0999'},
 {company_name:'',website:'',email:'not-an-email'},            // invalid
 {company_name:'Zeta Exact Synthetic Ltd',website:'www.zeta-synth.co.uk',status:'Customer',contact_name:'Ann Zeta',email:'ann@zeta-synth.co.uk'}, // repeat inside file
];
const bid='SYN1';const stage=(r0,n0)=>call({action:'import_stage',key:C.Max,bid,file:'SYNTHETIC test file.csv',fileHash:'synhash1',type:'historical',source:'Synthetic fixture',synthetic:true,rows:r0.map((m,i)=>({n:n0+i,mapped:m,raw:Object.assign({'Raw note':'synthetic row '+(n0+i)},m)}))});
t('Gloria cannot import',call({action:'import_stage',key:C.Gloria,bid:'X',rows:[]}).ok===false);
let s1=stage(rows.slice(0,6),2);let s2=stage(rows.slice(4),6);   // overlapping retry of rows 6-7
t('staging is retry-safe (overlapping chunk not double-staged)',s2.ok&&s2.staged===13,JSON.stringify(s2));
const pv=call({action:'import_preview',key:C.Max,bid});
t('preview: validation summary + row-level errors',pv.ok&&pv.summary.invalid===1&&pv.summary.repeat===1&&pv.rows.find(r=>r.action==='invalid').reason.includes('Needs a company'),JSON.stringify(pv.summary));
t('preview: exact company link vs review vs new are separated',pv.summary.link>=1&&pv.summary.review>=1&&pv.summary['new']>=1,JSON.stringify(pv.summary));
t('preview writes nothing (no new companies yet)',leadsNamed('Omega Synthetic').length===0);
// interrupted commit: zero budget → nothing done, worker trigger exists
const before=S().length;
const cm=call({action:'import_commit',key:C.Max,bid}); // processes with 150s budget in harness (fast) — simulate interruption first by resetting
t('commit creates a server-side worker trigger (continues if the browser closes)',triggers.some(x=>x.getHandlerFunction()==='importWorker'));
A.importWorker();A.importWorker();
const meta=get('imp:'+bid);
t('worker finished commit AND screening without the browser',meta.status==='screened'&&meta.screen,JSON.stringify(meta.status));
t('worker trigger removed when done',!triggers.some(x=>x.getHandlerFunction()==='importWorker'));
t('no duplicate companies from repeat row',leadsNamed('Zeta Exact Synthetic Ltd').length===0||leadsNamed('Zeta Exact Synthetic Ltd').length===1);
t('exact website match (www/subdomain/path normalised) linked to existing, not duplicated',g(P.exactWeb).sources.some(x=>x.batch===bid)&&leadsNamed('Zeta Exact Synthetic Ltd').length===0);
const omega=leadsNamed('Omega Synthetic')[0];t('original row and notes preserved on created company',omega&&JSON.parse(omega[1]).original.values.status==='Rejected');
const irows=book.sheets['Import rows'].rows.filter(r=>r[0]===bid);t('import rows tab keeps raw row + status per row',irows.length===13&&irows.every(r=>r[3]&&r[5]));
// suppression outcomes
const sp=i=>g(i).suppression||{};
t('EXACT: website match → suppressed exact (company scope)',sp(P.exactWeb).suppressed&&(sp(P.exactWeb).level==='source'||sp(P.exactWeb).level==='exact'),JSON.stringify(sp(P.exactWeb)));
t('EXACT: phone match with different formatting → suppressed exact',sp(P.phone).suppressed&&sp(P.phone).level==='exact'&&/phone/.test(sp(P.phone).reason),JSON.stringify(sp(P.phone)));
t('PROBABLE: corporate email domain = historical website → suppressed, review flag, confidence',sp(P.probMail).suppressed&&sp(P.probMail).level==='probable'&&sp(P.probMail).review&&sp(P.probMail).confidence>=75,JSON.stringify(sp(P.probMail)));
t('PROBABLE: identical normalised name (Ltd ignored) → probable',sp(P.probName).level==='probable'&&/Identical company name/.test(sp(P.probName).reason),JSON.stringify(sp(P.probName)));
t('UNCERTAIN: similar name → suppressed pending manual review, not confirmed duplicate',sp(P.uncSim).level==='uncertain'&&sp(P.uncSim).review&&sp(P.uncSim).status==='STATUS UNKNOWN',JSON.stringify(sp(P.uncSim)));
t('UNCERTAIN: parent/subsidiary name → manual review',sp(P.parent).level==='uncertain'&&/parent or subsidiary/.test(sp(P.parent).reason),JSON.stringify(sp(P.parent)));
t('UNCERTAIN: same name different country → review, not exact',sp(P.country).level==='uncertain'&&/different country/.test(sp(P.country).reason),JSON.stringify(sp(P.country)));
t('UNCERTAIN: person changed employer → contact-level review, not company duplicate',sp(P.moved).level==='uncertain'&&sp(P.moved).scope==='contact'&&/changed employer/.test(sp(P.moved).reason),JSON.stringify(sp(P.moved)));
t('FALSE POSITIVE: different gmail user is NOT matched (free domain excluded)',!g(P.gmailA).suppression,JSON.stringify(g(P.gmailA).suppression));
t('FALSE POSITIVE: different site on shared host (wixsite) is NOT matched',!g(P.wix).suppression,JSON.stringify(g(P.wix).suppression));
t('FALSE POSITIVE: shared generic words (Gaming) do not create a match',!g(130).suppression,JSON.stringify(g(130).suppression));t('FALSE POSITIVE: unrelated company is NOT suppressed',!g(P.clean).suppression);
// contacts
const cons=S().filter(r=>/^contact:/.test(r[0])).map(r=>JSON.parse(r[1]));
t('contact records created separately and suppressed at contact level',cons.length>=4&&cons.every(c=>c.suppression&&c.suppression.suppressed&&c.suppression.scope==='contact'));
// idempotency: same file again
const again=call({action:'import_stage',key:C.Max,bid:'SYN2',file:'SYNTHETIC test file.csv',fileHash:'synhash1',type:'historical',synthetic:true,rows:[]});
t('repeated file blocked by default',again.ok===false&&again.duplicateFile);
const nBefore=S().filter(r=>/^lead:/.test(r[0])).length;
call({action:'import_stage',key:C.Max,bid:'SYN2',file:'SYNTHETIC test file.csv',fileHash:'synhash1',allowRepeat:true,type:'historical',synthetic:true,rows:rows.map((m,i)=>({n:i+2,mapped:m}))});
const pv2=call({action:'import_preview',key:C.Max,bid:'SYN2'});call({action:'import_commit',key:C.Max,bid:'SYN2'});A.importWorker();
const nAfter=S().filter(r=>/^lead:/.test(r[0])).length;
t('re-importing the same rows creates no companies (idempotent)',nAfter===nBefore&&pv2.summary.repeat===12,JSON.stringify([nBefore,nAfter,pv2.summary]));
// deterministic ids: re-running commit worker on a finished batch changes nothing
const snap=S().length;A.importWorker();call({action:'import_commit',key:C.Max,bid});t('re-running commit/worker after completion is a no-op',S().length===snap);
// outreach re-check
const late={id:120,name:'Late Prospect Synthetic',file:'Live search',domain:'late-synth.com',stage:'Max Approval'};push(C.Nae,late);
call({action:'import_stage',key:C.Max,bid:'SYN3',file:'late.csv',fileHash:'h3',type:'historical',synthetic:true,rows:[{n:2,mapped:{company_name:'Late Hist Synthetic',website:'late-synth.com',status:'Rejected'}}]});
call({action:'import_preview',key:C.Max,bid:'SYN3'});
// do NOT run commit's screening: simulate the race where the prospect is not screened yet
book.sheets['Store'].rows.forEach(r=>{if(r[0]==='lead:120'){const v=JSON.parse(r[1]);delete v.suppression;r[1]=JSON.stringify(v);}});
call({action:'import_commit',key:C.Max,bid:'SYN3'});
book.sheets['Store'].rows.forEach(r=>{if(r[0]==='lead:120'){const v=JSON.parse(r[1]);delete v.suppression;r[1]=JSON.stringify(v);}});   // pretend screening has not reached it
const ap=push(C.Max,Object.assign(g(120),{stage:'Outreach Approved'}));
t('outreach approval re-checks suppression at that moment and blocks',ap.saved===0&&g(120).suppression&&g(120).suppression.suppressed,JSON.stringify(ap));
// outreach log
const cl=g(P.clean);const ok1=push(C.Max,Object.assign(cl,{stage:'Outreach Approved'}));
const lg=call({action:'outreach_log',key:C.Gloria,id:P.clean,channel:'phone',summary:'Called finance team'});
t('outreach action can be recorded for an approved, unsuppressed company (nothing sent)',ok1.saved===1&&lg.ok&&g(P.clean).outreach.length===1,JSON.stringify([ok1,lg]));
const lg2=call({action:'outreach_log',key:C.Max,id:P.probMail,channel:'email',summary:'x'});t('recording outreach on a suppressed company is blocked',lg2.ok===false&&lg2.suppressed!==undefined||lg2.ok===false);
// signoff
const so=call({action:'screening_signoff',key:C.Max,reason:'testing with synthetic'});t('screening cannot be signed off with only synthetic files',so.ok===false&&/No real historical file/.test(so.error));
t('cfg:screening shows not imported (synthetic excluded)',get('cfg:screening').imported===false&&get('cfg:screening').syntheticRecords>0,JSON.stringify(get('cfg:screening')));
// contact migration
const mp=call({action:'contact_migration_preview',key:C.Nae});const leadBefore=JSON.stringify(g(P.moved));
t('contact migration preview lists single-contact fields',mp.ok&&mp.plan.some(p=>p.from==='lead:'+P.moved));
call({action:'contact_migration_apply',key:C.Nae});t('migration keeps company single-contact fields unchanged',JSON.stringify(g(P.moved))===leadBefore);
const mp2=call({action:'contact_migration_preview',key:C.Nae});t('migration is idempotent (second preview empty)',mp2.count===0);
t('Max cannot run contact migration (admin only)',call({action:'contact_migration_apply',key:C.Max}).ok===false);
const au=book.sheets.Activity.rows.map(r=>r.join('|'));t('audit: import commit labelled synthetic, worker screening attributed to SYSTEM',au.some(x=>/import commit/.test(x)&&/SYNTHETIC/.test(x))&&au.some(x=>/SYSTEM \(import worker\)/.test(x)));

// release then approve: own historical source must not re-suppress; a NEW historical match must
const rl=call({action:'release',key:C.Max,id:P.probName,reason:'Max checked: different Kappa'});
const ap2=push(C.Max,Object.assign(g(P.probName),{stage:'Outreach Approved'}));
t('after a human release, approval is not blocked by the same old match',rl.ok&&ap2.saved===1,JSON.stringify(ap2));
call({action:'import_stage',key:C.Max,bid:'SYN4',file:'n.csv',fileHash:'h4',type:'historical',synthetic:true,rows:[{n:2,mapped:{company_name:'Kappa New Hist',email:'x@kappa-other-synth.io'}}]});
call({action:'import_preview',key:C.Max,bid:'SYN4'});call({action:'import_commit',key:C.Max,bid:'SYN4'});
const lg3=call({action:'outreach_log',key:C.Max,id:P.probName,channel:'email',summary:'intro'});
t('a NEW match after release re-suppresses at the next outreach step',lg3.ok===false&&g(P.probName).suppression.suppressed&&g(P.probName).suppression.history.some(h=>h.action==='re-suppressed'||h.action==='release'),JSON.stringify(lg3));
// environment guard


const wds=['Aurora','Basalt','Cobalt','Dune','Ember','Fjord','Garnet','Harbor'];
call({action:'import_stage',key:C.Max,bid:'SYN5',file:'suffix.csv',fileHash:'h5',type:'historical',synthetic:true,rows:wds.map((w,i)=>({n:i+2,mapped:{company_name:w+' Brandword',website:w.toLowerCase()+'-bw.example'}}))});
const pv5=call({action:'import_preview',key:C.Max,bid:'SYN5'});
t('FALSE POSITIVE: names sharing only a common suffix are not flagged against each other',pv5.summary['new']===8,JSON.stringify(pv5.summary));
call({action:'import_commit',key:C.Max,bid:'SYN5'});
push(C.Nae,{id:140,name:'Zulu Brandword',file:'Live search',domain:'zulu-bw.example'});
t('FALSE POSITIVE: new prospect sharing only that suffix is not suppressed',!g(140).suppression,JSON.stringify(g(140).suppression));
console.log(R.join('\n'));
