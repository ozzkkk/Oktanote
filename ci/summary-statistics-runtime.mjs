import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
export function runSummaryStatisticsChecks(check) {
  const ctx={window:{},Date,Number,Math,Map,Object,String,Array};
  runInNewContext(readFileSync('statistics-summary.js','utf8'),ctx);
  const calc=ctx.window.OktanoteSummary.calculate;
  const data={refuels:[
    {id:'a',date:'2026-11-01',odometer:1000,liters:40,totalCost:2000},
    {id:'b',date:'2026-11-15',odometer:1300,liters:15,totalCost:750,fullTank:false},
    {id:'c',date:'2026-12-01',odometer:1600,liters:21,totalCost:1050},
    {id:'d',date:'2026-12-15',odometer:2000,liters:28,totalCost:1400},
    {id:'bad',date:'2026-02-30',odometer:2100,liters:100,totalCost:1}
  ],expenses:[{date:'2026-12-10',amount:500}],intervals:[{endId:'c',km:600,liters:36,cost:1800},{endId:'d',km:400,liters:28,cost:1400}]};
  const out=calc(data,new Date(2026,11,20));
  check('summary totals count, volume and monthly expense',out.total.count===4&&out.total.liters===104&&out.total.fuelCost===5200&&out.total.expenses===500&&out.current.expenses===500);
  check('summary assigns cross-month odometer difference to ending month',out.previous.distance===300&&out.current.distance===700&&out.total.distance===1000);
  check('summary consumption uses weighted full-tank intervals including partial refuels',out.total.intervalKm===1000&&out.total.intervalLiters===64&&out.months['2026-12'].intervalKm===1000);
  check('summary local calendar handles prior year',calc(data,new Date(2027,0,2)).previous.count===2&&calc(data,new Date(2027,0,2)).previousYear.count===4);
  check('empty summary retains missing mileage and consumption markers',calc({refuels:[],expenses:[],intervals:[]},new Date(2026,0,1)).total.segmentCount===0&&calc({refuels:[],expenses:[],intervals:[]}).total.intervalKm===0);
  const reset=calc({refuels:[{id:'a',date:'2026-01-01',odometer:100},{id:'b',date:'2026-01-02',odometer:90},{id:'c',date:'2026-01-03',odometer:110}]},new Date(2026,0,4));
  check('summary skips nonpositive odometer differences',reset.total.distance===20&&reset.total.segmentCount===1);
}
