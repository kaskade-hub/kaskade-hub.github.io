// staging guard
const {A,call,book,props}=require('/tmp/gas/harness.js');
const R=[];const t=(n,c,i='')=>R.push((c?'PASS ':'FAIL ')+n+(c?'':' — '+i));
A.setup();
props.ENV='staging';props.PROD_SHEET_ID='PRODID';props.SHEET_ID='PRODID';
let threw='';try{call({action:'ping',key:'x'});}catch(e){threw=e.message}
const r=(()=>{try{return call({action:'qstatus'})}catch(e){return {err:e.message}}})();
t('staging refuses to open the production sheet',/production sheet/.test(threw)||/production sheet/.test(JSON.stringify(r)),threw+JSON.stringify(r));
props.SHEET_ID='STAGINGID';
t('every response reports env=staging',call({action:'qstatus'}).env==='staging');
console.log(R.join('\n'));
