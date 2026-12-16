import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
export async function runQuietStartChecks(check) {
  const source=readFileSync('sync.js','utf8'),start=source.indexOf('  async function autoSync(reason)'),end=source.indexOf('  async function syncBeforeExit()',start);
  let calls=0,toasts=[],shouldFail=false,isEnabled=true;
  const ctx={window:{showToast:s=>toasts.push(s)},enabled:()=>isEnabled,busy:false,getClientAndUser:async()=>({}),runSync:async()=>{calls++;if(shouldFail)throw Error('örnek hata');return {ok:true};}};
  runInNewContext(source.slice(start,end)+'\nthis.autoSync=autoSync;',ctx);
  let result=await ctx.autoSync('startup');
  check('startup sync still executes without a success toast',calls===1&&result.ok===true&&toasts.length===0);
  shouldFail=true;try{await ctx.autoSync('startup');}catch(_){}
  check('startup sync failures remain visible',calls===2&&toasts.length===1&&toasts[0].includes('tamamlanamadı'));
  isEnabled=false;result=await ctx.autoSync('startup');check('disabled automatic sync remains skipped',calls===2&&result.skipped===true);
}
