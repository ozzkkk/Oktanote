import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
export function runReportWidgetChecks() {
  const context={window:{},document:{addEventListener(){}}};
  runInNewContext(readFileSync(new URL('../advanced-reports.js',import.meta.url),'utf8'),context);
  const metric=context.window.YakitAdvancedReports.widgetMetrics, checks=[];
  const check=(name,passed)=>checks.push({name,passed:!!passed});
  const data={
    refuels:[{id:'a',date:'2026-01-01',odometer:100,liters:20,totalCost:800,fullTank:true},{id:'b',date:'2026-01-10',odometer:300,liters:10,totalCost:420,fullTank:false},{id:'c',date:'2026-01-20',odometer:600,liters:20,totalCost:1000,fullTank:true},{id:'d',date:'2026-02-01',odometer:1000,liters:36,totalCost:2160,fullTank:true},{id:'e',date:'2025-12-01',odometer:0,liters:15,totalCost:500,fullTank:true}],
    expenses:[{category:'Vergi / MTV',date:'2026-01-05',amount:1000},{category:'Otopark / HGS',date:'2026-01-06',amount:200},{category:'Bakım / Servis',date:'2026-01-15',amount:500},{category:'MTV',date:'2025-12-20',amount:2000}],
    reminders:[{type:'maintenance',title:'Yağ',lastDoneDate:'2026-01-17'},{type:'mtv',title:'Vergi',lastDoneDate:'2026-01-20'}],
    intervals:[{endId:'a',km:100,liters:20,l100:20},{endId:'c',km:500,liters:30,l100:6},{endId:'d',km:400,liters:36,l100:9}]
  };
  const jan=metric(data,{start:'2026-01-01',end:'2026-01-31'});
  check('report tax uses explicit expense categories and within-period odometer delta',jan.taxCount===1&&jan.taxTotal===1000&&jan.distance===500);
  check('report annual summary includes the end year but excludes other years',jan.year==='2026'&&jan.annualFuelCost===4380&&jan.annualOtherCost===1700&&jan.annualLiters===86);
  check('efficiency includes partial-fill liters but excludes intervals crossing the period boundary',jan.intervalCount===1&&jan.efficiency===6&&jan.efficiencyKm===500);
  check('maintenance history distinguishes expense records from latest maintenance reminder completions',jan.maintenanceExpenses.length===1&&jan.completed.length===1&&jan.completed[0].title==='Yağ');
  const year=metric(data,{start:'2026-01-01',end:'2026-12-31'});
  check('report fuel efficiency uses distance-weighted full-tank intervals',year.intervalCount===2&&Math.abs(year.efficiency-66/900*100)<1e-10);
  const empty=metric({refuels:[],expenses:[],reminders:[],intervals:[]},{start:'2026-01-01',end:'2026-01-31'});
  check('empty report does not invent tax distance or consumption',empty.distance===null&&empty.taxCount===0&&empty.efficiency===null);
  const reversed=metric({...data,refuels:[{id:'a',date:'2026-01-01',odometer:600},{id:'b',date:'2026-01-02',odometer:500}]},{start:'2026-01-01',end:'2026-01-31'});
  check('decreasing odometer values do not produce a tax per distance',reversed.distance===null);
  return checks;
}
