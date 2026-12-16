import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
export function runMapStationChecks(check){
 const ctx={window:{},document:{},Number,Math,Array,Uint8Array,Set,Error};runInNewContext(readFileSync('map-stations.js','utf8'),ctx);
 const api=ctx.window.OktanoteMapStations;
 const bounds={getSouth:()=>41.6,getWest:()=>26.5,getNorth:()=>41.7,getEast:()=>26.6};
 check('station area query is bounded and filters OSM fuel',api.queryArea(bounds).includes('nwr["amenity"="fuel"](41.60000,26.50000,41.70000,26.60000)'));
 let wide=false;try{api.queryArea({...bounds,getEast:()=>30});}catch(e){wide=true;}check('station area rejects overly broad query',wide);
 let q=api.queryRoute([[26.5,41.6],[26.6,41.7],[26.7,41.8]]);
 check('route station query uses route polyline with 1.5 km corridor',q.includes('(around:1500,41.60000,26.50000')&&q.includes('41.80000,26.70000'));
 let bad=false;try{api.queryRoute([[26,41],[999,90]]);}catch(e){bad=true;}check('invalid route coordinates cannot enter query',bad);
 let invalid=api.stationData({type:'node',id:1,lat:null,lon:null,tags:{}});check('station results reject missing coordinates',invalid===null);
 let safe=api.stationData({type:'node',id:2,lat:41.6,lon:26.5,tags:{name:'Test',brand:'Brand','addr:city':'Edirne'}});check('station details retain ID, name, location and address',safe && safe.id==='node:2' && safe.address==='Edirne' && safe.name==='Test');
 let curve=api.simplify([[26,41],[26.001,41.0001],[26.002,41.005],[26.003,41.003]]);check('route simplification retains material bends',curve.length>=3&&curve[1].lat===41.005);
}
