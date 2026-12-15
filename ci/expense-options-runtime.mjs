import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
export function runExpenseOptionsChecks(){
  const checks=[],check=(name,value)=>checks.push({name,passed:!!value});
  let seq=0;
  const c={window:{},document:{addEventListener(){}},Date,Number,String,Array,Object,Math,console};
  runInNewContext(readFileSync(new URL('../oktanote-date.js',import.meta.url),'utf8'),c);
  const date=c.window.OktanoteDate;c.window.OktanoteDate={...date,todayKey:()=> '2025-05-20'};
  c.window.YakitDataSafety={createId:(prefix)=>prefix+(++seq)};
  runInNewContext(readFileSync(new URL('../expense-tools.js',import.meta.url),'utf8'),c);
  const api=c.window.OktanoteExpenses;
  const draft={expenses:[],reminders:[]},root={id:'root',vehicleId:'v',category:'Sigorta',date:'2025-01-31',amount:100,note:'x'};
  const opts={odometer:500,photos:['idb:photo'],months:1,series:null,reminder:{dueDate:'2025-02-20',dueKm:1000,frequency:'repeat',mode:'fixed',leadDays:null,intervalKm:500}};
  api.apply(draft,root,opts);draft.expenses.push(root);
  check('expense stores odometer and photo without automatic future records',root.odometer===500&&root.photos[0]==='idb:photo'&&draft.expenses.length===1);
  check('monthly recurrence preserves original month-end anchor',root.series.nextDate==='2025-02-28'&&root.series.nextIndex===1);
  check('expense reminder is linked and carries independent date and km targets',draft.reminders.length===1&&draft.reminders[0].dueDate==='2025-02-20'&&draft.reminders[0].dueKm===1000&&draft.reminders[0].expenseId==='root');
  const e={id:'e2',vehicleId:'v',date:'2025-02-28',amount:110};
  api.apply(draft,e,{odometer:700,photos:[],months:0,series:{id:'root',date:'2025-02-28'}});draft.expenses.push(e);
  check('only confirmation advances the schedule and creates a linked actual occurrence',draft.expenses.length===2&&e.seriesParentId==='root'&&root.series.nextDate==='2025-03-31'&&e.amount===110);
  check('repeating reminder advances its calendar and distance targets',draft.reminders[0].dueDate==='2025-03-20'&&draft.reminders[0].dueKm===1500&&!draft.reminders[0].done);
  let rejected=false;try{api.apply(draft,{vehicleId:'v'},{photos:[],odometer:null,series:{id:'root',date:'2025-02-28'}});}catch{rejected=true;}
  check('stale confirmation cannot duplicate a recurrence',rejected&&draft.expenses.length===2&&root.series.nextDate==='2025-03-31');
  const yearly={id:'y',vehicleId:'v',category:'MTV',date:'2024-02-29',amount:10};api.apply(draft,yearly,{odometer:null,photos:[],months:12,series:null,reminder:null});
  check('yearly recurrence handles leap days',yearly.series.nextDate==='2025-02-28');
  return checks;
}
