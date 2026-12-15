import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
export function runMapRefuelChecks(){
  const c={window:{}};runInNewContext(readFileSync(new URL('../map-refuels.js',import.meta.url),'utf8'),c);
  const {build,coords,stationKey}=c.window.OktanoteMapRefuels, checks=[];
  const check=(name,passed)=>checks.push({name,passed:!!passed});
  const rs=[
    {id:'a',vehicleId:'v',date:'2026-01-01',time:'09:00',stationOsmType:'node',stationOsmId:10,stationLat:41.5,stationLon:26.5},
    {id:'b',vehicleId:'v',date:'2026-02-01',time:'10:00',stationOsmType:'node',stationOsmId:10,stationLat:null,stationLon:null},
    {id:'c',vehicleId:'v',date:'2026-02-01',time:'11:00',stationLat:41.7,stationLon:26.7},
    {id:'d',vehicleId:'v',date:'2026-03-01',station:'Shell'},
    {id:'e',vehicleId:'other',date:'2026-04-01',stationOsmType:'node',stationOsmId:10,stationLat:41.5,stationLon:26.5},
    {id:'f',vehicleId:'v',date:'2026-02-02',stationLat:41.7,stationLon:26.7}
  ];
  const items=build(rs,'v');
  check('map cards are scoped to selected vehicle and sorted newest first',items.length===5&&items.map(x=>x.record.id).join(',')==='d,f,c,b,a');
  check('matching OSM identity supplies reliable visit count and known position',items[3].count===2&&items[3].position.lat===41.5&&items[4].count===2);
  check('coordinates group only matching precise positions without relying on station name',items[1].count===2&&items[2].count===2&&stationKey(rs[2])===stationKey(rs[5]));
  check('unknown station identity does not invent a visit count or position',items[0].count===null&&items[0].position===null);
  check('coordinates reject missing invalid and out of range values',!coords({stationLat:null,stationLon:0})&&!coords({stationLat:' ',stationLon:'0'})&&!coords({stationLat:true,stationLon:0})&&!coords({stationLat:91,stationLon:0})&&coords({stationLat:0,stationLon:0}).lat===0);
  check('different OSM identifiers do not merge merely because names coincide',stationKey({station:'Shell',stationOsmType:'node',stationOsmId:1})!==stationKey({station:'Shell',stationOsmType:'node',stationOsmId:2}));
  return checks;
}
