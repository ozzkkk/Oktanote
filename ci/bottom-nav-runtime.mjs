import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
export function runBottomNavChecks(check){
  let raw=JSON.stringify({navItems:['timeline','calculator','stats','trips']}),fail=false;
  let ctx={window:{},localStorage:{getItem:()=>raw,setItem:(_,v)=>{if(fail)throw Error('quota');raw=v;}},console:{warn(){},error(){}},JSON,Number,Object,Array,String,Date,Math,Set,Map};
  runInNewContext(readFileSync('settings.js','utf8'),ctx);let S=ctx.window.YakitSettings;
  check('legacy bottom navigation retains home and original four shortcuts',S.get().navHomeVisible===true&&S.get().navItems.join(',')==='timeline,calculator,stats,trips');
  check('bottom navigation permits five non-home shortcuts',S.setMany({navHomeVisible:false,navItems:['timeline','calculator','stats','trips','reports']})&&S.get().navItems.length===5&&S.get().navHomeVisible===false);
  let saved=raw;fail=true;let ok=S.setMany({navHomeVisible:true,navItems:[]});check('failed shortcut save rolls back both home and item preferences',!ok&&raw===saved&&S.get().navHomeVisible===false&&S.get().navItems.length===5);
  fail=false;check('home can be the sole selected shortcut',S.setMany({navHomeVisible:true,navItems:[]})&&S.get().navHomeVisible===true&&S.get().navItems.length===0);
  S.setMany({navHomeVisible:false,navItems:[]});check('validation never leaves zero bottom navigation shortcuts',S.get().navHomeVisible===true);
}
