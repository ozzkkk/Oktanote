import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
export function runStatsChartsChecks(){
  const ctx={window:{}};
  runInNewContext(readFileSync(new URL('../stats-charts.js',import.meta.url),'utf8'),ctx);
  const {range,build}=ctx.window.OktanoteStatsCharts, checks=[];
  const check=(name,passed)=>checks.push({name,passed:!!passed});
  const now=new Date(2026,2,31);
  check('stats calendar presets use local dates and handle month end',range('last-month',now).start==='2026-02-01'&&range('last-month',now).end==='2026-02-28'&&range('months3',now).start==='2025-12-31'&&range('months12',now).start==='2025-03-31');
  check('30 days includes today and 29 preceding days',range('days30',now).start==='2026-03-02'&&range('days30',now).end==='2026-03-31');
  check('all presets and custom range respect expected boundaries',range('year',now).start==='2026-01-01'&&range('last-year',now).end==='2025-12-31'&&range('month',now).start==='2026-03-01'&&range('months6',now).start==='2025-09-30'&&range('all',now).start==='0000-01-01'&&range('custom',now,'2026-03-02','2026-03-01')===null);
  const data={refuels:[{id:'a',date:'2026-01-01',odometer:100,fullTank:true,pricePerLiter:40,totalCost:800},{id:'b',date:'2026-01-10',odometer:300,fullTank:false,pricePerLiter:42,totalCost:420},{id:'c',date:'2026-01-20',odometer:600,fullTank:true,pricePerLiter:50,totalCost:1000},{id:'d',date:'2026-02-01',odometer:1000,fullTank:true,pricePerLiter:60,totalCost:2160}],expenses:[{date:'2026-01-15',amount:500}],intervals:[{endId:'c',l100:6,costPerKm:2.84},{endId:'d',l100:9,costPerKm:5.4}]};
  const jan={start:'2026-01-01',end:'2026-01-31'},feb={start:'2026-02-01',end:'2026-02-28'},all={start:'2026-01-01',end:'2026-12-31'};
  check('monthly cost combines fuel and other expenses within selected dates',build(data,jan,'monthly-cost')[0].value===2720&&build(data,feb,'monthly-cost')[0].value===2160);
  check('refuel cost and price chart use individual records',build(data,jan,'refuel-cost').map(p=>p.value).join(',')==='800,420,1000'&&build(data,jan,'price').map(p=>p.value).join(',')==='40,42,50');
  check('consumption and fuel per distance require entire full-tank interval in period',build(data,jan,'consumption').length===1&&build(data,feb,'cost-km').length===0&&build(data,all,'cost-km').length===2);
  check('distance is cumulative from in-period fill-ups without trip duplication',build(data,all,'distance').map(p=>p.value).join(',')==='200,500,900'&&build(data,feb,'distance').length===0);
  check('monthly distance assigns each delta to ending fill-up month',build(data,all,'monthly-distance').map(p=>p.value).join(',')==='500,400');
  check('missing or negative odometer never creates a distance',build({refuels:[{date:'2026-01-01',odometer:null},{date:'2026-01-02',odometer:100},{date:'2026-01-03',odometer:90}]},jan,'distance').length===0);
  check('empty and invalid ranges do not invent values',build({refuels:[]},jan,'price').length===0&&build(data,null,'monthly-cost').length===0);
  return checks;
}
