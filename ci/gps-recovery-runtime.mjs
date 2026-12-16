import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../gps.js', import.meta.url), 'utf8');
const store = new Map();
const storage = {getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const state = {activeVehicleId:'v1',vehicles:[{id:'v1',odometer:100},{id:'v2',odometer:900}],trips:[]};
function launch() {
  let onPosition, ready;
  const elements = {'gps-panel':{innerHTML:''}};
  for (const id of ['gps-stop','gps-cancel','gps-resume']) elements[id]={addEventListener(){}};
  const window={YakitSettings:{get:()=>({distanceUnit:'km'}),num:n=>String(n)},
    OktanoteDate:{toDateKey:()=> '2026-12-12'},YakitDataSafety:{createId:()=> 'trip-1'},
    YakitApp:{getState:()=>state,commitState:(fn,opts)=>{try {fn(state);opts.afterCommit();return {ok:true}}catch(error){return {ok:false,error}}}}};
  const document={getElementById:id=>elements[id],addEventListener:(_,fn)=>{ready=fn}};
  const context={window,document,localStorage:storage,navigator:{geolocation:{watchPosition:fn=>{onPosition=fn;return 1},clearWatch(){}}},
    setInterval:()=>1,clearInterval(){},console,Math,Date,Number};
  context.YakitApp=window.YakitApp;
  runInNewContext(source,context); ready();
  return {api:window.YakitGPS,position:(lat,lon,time,acc=5)=>onPosition({coords:{latitude:lat,longitude:lon,accuracy:acc},timestamp:time}),panel:()=>elements['gps-panel'].innerHTML};
}
let first=launch(); first.api.start();
first.position(41,26,1000);first.position(41.00002,26,2000); // less than threshold, retains anchor
first.position(41.0001,26,4000); // cumulative movement counted
let before=first.api.state().distance;
assert.ok(before>0.01 && before<0.012);
first.position(42,26,5000); // impossible speed rejected
assert.equal(first.api.state().distance,before);
assert.equal(first.api.state().points,2);
state.activeVehicleId='v2'; state.vehicles[0].odometer=150;
let recovered=launch();
assert.match(recovered.panel(),/kurtarıldı/);
assert.equal(recovered.api.state().distance,before);
recovered.api.stop();
assert.equal(state.trips.length,1);
assert.equal(state.trips[0].vehicleId,'v1');
assert.equal(state.trips[0].startOdo,100);
assert.equal(store.size,0);
// Failed save leaves the recoverable draft untouched.
state.trips=[]; state.activeVehicleId='v1'; first=launch();first.api.start();first.position(41,26,1000);state.vehicles.shift();first.api.stop();
assert.equal(state.trips.length,0);assert.ok(store.size);
console.log('PASS GPS recovery: bounded filtering, rejected jumps, original vehicle and odometer, failed save retains draft');
