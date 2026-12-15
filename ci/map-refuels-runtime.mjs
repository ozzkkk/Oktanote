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
  // Test the two-leg camera transition and cancellation without real tiles.
  let reduced=false;
  c.window.matchMedia=()=>({matches:reduced});
  c.window.L={latLng:(lat,lng)=>({lat,lng}),latLngBounds:()=>({pad(){return this;}})};
  const handlers=new Map(), calls=[];
  const point=(x,y)=>({x,y,add(p){return point(this.x+p.x,this.y+p.y);},divideBy(n){return point(this.x/n,this.y/n);}});
  const map={zoom:16,center:{lat:41,lng:26},
    on(type,fn){handlers.set(type,fn);},off(type,fn){if(handlers.get(type)===fn)handlers.delete(type);},once(type,fn){handlers.set(type,fn);},
    stop(){calls.push(['stop']);},getZoom(){return this.zoom;},getCenter(){return this.center;},
    distance(a,b){return Math.abs(a.lat-b.lat)+Math.abs(a.lng-b.lng)>0.00001?1000:0;},
    setView(p,z){calls.push(['set',p,z]);this.center=p;this.zoom=z;},
    project(p){return point(p.lng,p.lat);},unproject(p){return {lat:p.y,lng:p.x};},
    getPixelWorldBounds(){return {getSize:()=>({x:360})};},getBoundsZoom(){return 10;},getMinZoom(){return 0;},
    flyTo(p,z){calls.push(['fly',p,z]);this.center=p;this.zoom=z;}
  };
  const nav=c.window.OktanoteMapRefuels.createNavigator(map);
  nav.go({lat:41.5,lon:27},true);
  check('initial map placement is immediate',calls.some(x=>x[0]==='set')&&!calls.some(x=>x[0]==='fly'));
  calls.length=0;nav.go({lat:40,lon:30},false);
  const first=calls.find(x=>x[0]==='fly'), firstEnd=handlers.get('moveend');firstEnd();
  const flights=calls.filter(x=>x[0]==='fly');
  check('station travel reaches destination zoomed out before zooming in',first&&first[1].lat===40&&first[1].lng===30&&first[2]===10&&flights.length===2&&flights[1][1].lat===40&&flights[1][1].lng===30&&flights[1][2]===16);
  handlers.get('moveend')();calls.length=0;nav.go({lat:40,lon:30},false);
  check('same station does not move or change zoom',!calls.some(x=>x[0]==='fly'||x[0]==='set'));
  calls.length=0;nav.go({lat:42,lon:31},false);
  calls.length=0;nav.go(null,false);
  check('unlocated selection cancels outstanding flight',!handlers.has('moveend')&&calls.some(x=>x[0]==='stop')&&!calls.some(x=>x[0]==='fly'));
  reduced=true;calls.length=0;nav.go({lat:39,lon:32},false);
  check('reduced motion places map immediately without flying',calls.some(x=>x[0]==='set')&&!calls.some(x=>x[0]==='fly'));
  nav.dispose();check('camera cleanup removes interaction handlers',!handlers.has('dragstart')&&!handlers.has('moveend'));
  calls.length=0;
  const explicit=c.window.OktanoteMapRefuels.createNavigator(map,true);
  explicit.go({lat:38,lon:30},false);
  check('explicitly enabled map motion works even with reduced device motion',calls.some(x=>x[0]==='fly')&&handlers.has('moveend'));
  calls.length=0;explicit.setAnimation(false);
  check('disabling map animation finishes at selected destination',!handlers.has('moveend')&&calls.some(x=>x[0]==='set'&&x[1].lat===38));
  calls.length=0;explicit.go({lat:37,lon:29},false);
  check('disabled map motion remains immediate',calls.some(x=>x[0]==='set')&&!calls.some(x=>x[0]==='fly'));
  explicit.dispose();
  runInNewContext(readFileSync(new URL('../map-browse.js',import.meta.url),'utf8'),c);
  const stats=c.window.OktanoteBrowseMap.buildStats([
    {record:{station:'Edirne'},key:'a',position:{lat:1,lon:1}},
    {record:{station:'Edirne'},key:'a',position:{lat:1,lon:1}},
    {record:{station:'Ankara'},key:'b',position:{lat:2,lon:2}},
    {record:{station:'Eksik'},key:null,position:null}
  ]);
  check('location statistics count known missing and total refuels',stats.known===3&&stats.missing===1&&stats.total===4);
  check('popular saved locations group by station identity and sort by visits',stats.places.length===2&&stats.places[0].name==='Edirne'&&stats.places[0].count===2&&stats.places[1].count===1);
  const emptyStats=c.window.OktanoteBrowseMap.buildStats([]);
  check('empty location statistics do not invent cities or counts',emptyStats.total===0&&emptyStats.places.length===0);
  return checks;
}
