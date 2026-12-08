const fs=require('fs'),crypto=require('crypto'),vm=require('vm');
function mkSheet(name){const rows=[];return{name,rows,appendRow(r){rows.push(r.slice())},setFrozenRows(){},getLastRow(){return rows.length},getLastColumn(){return Math.max(0,...rows.map(r=>r.length))},
 getDataRange(){return{getValues:()=>rows.map(r=>r.slice())}},
 getRange(r,c,nr,nc){return{setValue(x){rows[r-1]=rows[r-1]||[];rows[r-1][c-1]=x},setValues(v){v.forEach((row,i)=>{rows[r-1+i]=rows[r-1+i]||[];row.forEach((x,j)=>rows[r-1+i][c-1+j]=x)})},getValues(){return rows.slice(r-1,r-1+nr).map(x=>x.slice(c-1,c-1+nc))}}}}}
const book={sheets:{},getName:()=>'Kaskade Hub — Team data',getId:()=>'ID',getSheetByName(n){return this.sheets[n]||null},insertSheet(n){return this.sheets[n]=mkSheet(n)},deleteSheet(sh){delete this.sheets[sh.name]}};
const props={};const triggers=[];const logs=[];
const FIX=JSON.parse(fs.readFileSync('/tmp/gas/fixtures.json','utf8'));
const ctx={
 SpreadsheetApp:{openById:()=>book,getActiveSpreadsheet:()=>book},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]??null,setProperty:(k,v)=>{props[k]=String(v)},deleteProperty:k=>{delete props[k]}})},
 LockService:{getScriptLock:()=>({waitLock(){},tryLock(){return true},releaseLock(){}})},
 CacheService:{getScriptCache:()=>({get:()=>null,put(){}})},
 Utilities:{computeDigest:(a,s)=>[...crypto.createHash(a==='SHA256'?'sha256':'md5').update(s).digest()],DigestAlgorithm:{SHA_256:'SHA256',MD5:'MD5'},Charset:{UTF_8:'utf8'},
  base64EncodeWebSafe:b=>Buffer.from(typeof b==='string'?b:Uint8Array.from(b.map(x=>x&255))).toString('base64').replace(/\+/g,'-').replace(/\//g,'_'),base64Encode:s=>Buffer.from(s).toString('base64'),
  sleep(){},getUuid:()=>crypto.randomUUID(),formatDate:(d)=>d.toISOString().slice(0,10)},
 Session:{getScriptTimeZone:()=>'UTC'},Logger:{log:m=>logs.push(m)},
 ScriptApp:{getProjectTriggers:()=>triggers,deleteTrigger(t){triggers.splice(triggers.indexOf(t),1)},newTrigger:h=>({timeBased:()=>({everyMinutes:()=>({create(){triggers.push({getHandlerFunction:()=>h})}}),everyHours:()=>({create(){triggers.push({getHandlerFunction:()=>h})}}),everyDays:()=>({atHour:()=>({create(){triggers.push({getHandlerFunction:()=>h})}})})})})},
 ContentService:{createTextOutput:t=>({setMimeType(){return t}}),MimeType:{JSON:1}},
 UrlFetchApp:{fetchAll(reqs){return reqs.map(q=>{try{return this.fetch(q.url)}catch(e){throw e}})},fetch(url){const f=FIX.find(x=>url.includes(x.match));if(!f)return{getResponseCode:()=>404,getContentText:()=>'',getHeaders:()=>({})};if(f.fail)throw new Error('network down');return{getResponseCode:()=>f.code||200,getContentText:()=>typeof f.body==='string'?f.body:JSON.stringify(f.body),getHeaders:()=>({})}}},
 MailApp:{sendEmail(){}},console};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(process.argv[2],'utf8')+'\n;this.__api={doPost,setup,setupUsers,rotateAccessCodes,createUser,installDailyTrigger,dailyDiscovery,hourlyResearch,repairDuplicateIds,correctAuditAttribution,reclassifyAll,classifyOpportunities,importWorker:typeof importWorker==="function"?importWorker:null,holdBatch_:typeof holdBatch_==="function"?holdBatch_:null,sourceValidationRun_:typeof sourceValidationRun_==="function"?sourceValidationRun_:null,lifecycleMigrationPreview:typeof lifecycleMigrationPreview==="function"?lifecycleMigrationPreview:null,assessmentPreview:typeof assessmentPreview==="function"?assessmentPreview:null};',ctx);
const A=ctx.__api;const call=b=>JSON.parse(A.doPost({postData:{contents:JSON.stringify(b)}}));
module.exports={A,call,book,props,logs,triggers,FIX};
