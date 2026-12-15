import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export function runCalculatorChecks() {
  const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const begin = source.indexOf('    function analyzeConsumption(refuels) {');
  const end = source.indexOf('\n    // ============================================================', begin);
  const calcBegin = source.indexOf('    let tripCalcSourceKey = null;');
  const calcEnd = source.indexOf('\n    // ============================================================', calcBegin);
  if ([begin, end, calcBegin, calcEnd].some(x => x < 0)) throw new Error('Calculator functions not found');
  const fields = Object.fromEntries(['calc-distance','calc-price','calc-consumption','calc-result-cost','calc-result-liters','calc-data-hint'].map(id => [id, { value:'', textContent:'' }]));
  fields['calc-distance'].value = '100';
  const context = {
    window: {}, document: { getElementById: id => fields[id] }, state:{ refuels:[] }, lastCalcCanonical:null,
    compareRefuelsDesc: (a,b) => String(b.date||'').localeCompare(String(a.date||'')) || b.odometer-a.odometer,
    writePriceInput: (id,val) => { fields[id].value = val == null ? '' : String(val); },
    priceLiterFromDisplay: x=>x, formatCurrency: v => String(v), fmtVolume: v => String(v)
  };
  runInNewContext(source.slice(begin,end)+'\n'+source.slice(calcBegin,calcEnd), context);
  const checks=[]; const check=(name,passed)=>checks.push({name,passed:!!passed});
  const v1={id:'v1'},v2={id:'v2'};
  context.seedTripCalculator(v1); context.calculateTrip();
  check('calculator missing data leaves price, consumption and results empty', fields['calc-price'].value === '' && fields['calc-consumption'].value === '' && fields['calc-result-cost'].textContent === '—');
  context.state.refuels = [
    {id:'a',vehicleId:'v1',date:'2026-01-01',odometer:100,liters:20,totalCost:800,pricePerLiter:40,fullTank:true},
    {id:'b',vehicleId:'v1',date:'2026-01-10',odometer:300,liters:10,totalCost:420,pricePerLiter:42,fullTank:false},
    {id:'c',vehicleId:'v1',date:'2026-01-20',odometer:600,liters:20,totalCost:1000,pricePerLiter:50,fullTank:true},
    {id:'d',vehicleId:'v1',date:'2026-02-01',odometer:1000,liters:36,totalCost:2160,pricePerLiter:60,fullTank:true},
    {id:'e',vehicleId:'v2',date:'2026-01-01',odometer:0,liters:20,totalCost:400,pricePerLiter:20,fullTank:true}
  ];
  context.seedTripCalculator(v1); context.calculateTrip();
  check('calculator uses selected vehicle valid full-tank intervals including partial fills', Number(fields['calc-consumption'].value) === 7.5 && Number(fields['calc-price'].value) === 60 && fields['calc-result-cost'].textContent === '450');
  fields['calc-consumption'].value='8'; context.seedTripCalculator(v1); context.calculateTrip();
  check('calculator retains manual override when source data is unchanged', Number(fields['calc-consumption'].value) === 8 && fields['calc-result-cost'].textContent === '480');
  context.seedTripCalculator(v2); context.calculateTrip();
  check('calculator clears previous vehicle average and uses selected vehicle fuel price', fields['calc-consumption'].value === '' && Number(fields['calc-price'].value) === 20 && fields['calc-result-cost'].textContent === '—');
  fields['calc-consumption'].value='6'; context.calculateTrip();
  check('calculator accepts manually entered consumption when history is insufficient', fields['calc-result-cost'].textContent === '120');
  fields['calc-price'].value=''; context.calculateTrip();
  check('calculator shows fuel amount but no cost without a fuel price', fields['calc-result-liters'].textContent === '6' && fields['calc-result-cost'].textContent === '—');
  return checks;
}
