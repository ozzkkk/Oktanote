/* İstasyon keşfi ve isteğe bağlı rota; kayıtları değiştirmez. */
(function(){
  'use strict';
  var map, mode='', stationLayer, routeLayer, pointLayer, points=[null,null], selectedPoint=0, controller=null, requestId=0, onDiscovery=null;
  var $=function(id){return document.getElementById(id);};
  var overpass=['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter'], osrm='https://router.project-osrm.org/route/v1/driving/';
  function valid(lat,lon){return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;}
  function stop(){requestId++;if(controller)controller.abort();controller=null;}
  function clearLayers(){stationLayer.clearLayers();routeLayer.clearLayers();pointLayer.clearLayers();points=[null,null];selectedPoint=0;}
  function message(text){$('map-stations-status').textContent=text;}
  function controls(){var ready=!!(points[0]&&points[1]), route=mode==='route';$('map-stations-route-search').disabled=!ready;$('map-stations-center').disabled=selectedPoint<0;['route-search','reset','center','start','end'].forEach(function(id){$('map-stations-'+id).classList.toggle('hidden',!route);});$('map-stations-area-search').classList.toggle('hidden',mode!=='area');$('map-stations-start').setAttribute('aria-pressed',String(route&&selectedPoint===0));$('map-stations-end').setAttribute('aria-pressed',String(route&&selectedPoint===1));}
  function close(){stop();if(map){if(map.closePopup)map.closePopup();clearLayers();}mode='';if(onDiscovery)onDiscovery(false);$('map-stations-panel').classList.add('hidden');$('browse-refuel-overlay').classList.remove('map-discovery-hidden');}
  function open(which){stop();if(map.closePopup)map.closePopup();clearLayers();mode=which;if(onDiscovery)onDiscovery(true);$('map-options').classList.add('hidden');$('map-menu-toggle').setAttribute('aria-expanded','false');$('browse-refuel-overlay').classList.add('map-discovery-hidden');$('map-stations-panel').classList.remove('hidden');$('map-stations-favorites').classList.add('hidden');$('map-stations-title').textContent=which==='route'?'Rota üzeri istasyonlar':which==='favorites'?'Favori istasyonlar':'Benzin istasyonları';$('map-stations-privacy').textContent=which==='route'?'Başlangıç ve varışı haritadan seçin. Noktalar OSRM’ye, rota Overpass/OpenStreetMap’e gönderilir. Gerekirse örnek noktalar Photon’a gönderilir. İstasyonlar rotanın kuş uçuşu 1,5 km yakınında aranır.':which==='area'?'Görünen alan Overpass/OpenStreetMap’e, gerekirse alan merkezi Photon’a gönderilir.':'Favoriler bu cihazda ve uygulama yedeklerinde saklanır.';message(which==='route'?'Haritada başlangıç noktasını seçin.':which==='area'?'Görünen alandaki istasyonlar aranıyor…':'');controls();}
  function mapClick(e){if(mode!=='route'||controller||selectedPoint<0)return;var p=e.latlng;if(!valid(p.lat,p.lng))return;points[selectedPoint]={lat:p.lat,lng:p.lng};pointLayer.clearLayers();points.forEach(function(point,i){if(point)L.marker(point,{title:i===0?'Başlangıç':'Varış',bubblingMouseEvents:false}).addTo(pointLayer);});routeLayer.clearLayers();stationLayer.clearLayers();selectedPoint=!points[0]?0:!points[1]?1:-1;message(selectedPoint===0?'Başlangıç noktasını seçin.':selectedPoint===1?'Şimdi varış noktasını seçin.':'Noktalar seçildi. Rota ve istasyonları ara düğmesine basın.');controls();}
  function boundsQuery(bounds){var s=bounds.getSouth(),w=bounds.getWest(),n=bounds.getNorth(),e=bounds.getEast();if(!valid(s,w)||!valid(n,e)||n<=s||e<=w||n-s>1||e-w>1)throw Error('Arama alanı çok geniş. Daha fazla yakınlaştırın.');return [s,w,n,e].map(function(x){return x.toFixed(5);}).join(',');}
  function queryArea(bounds){return '[out:json][timeout:20];nwr["amenity"="fuel"]('+boundsQuery(bounds)+');out center 1000;';}
  // Equirectangular projection + RDP: rota kıvrımları basitleştirilir; tolerans 100 m.
  function simplify(coords){
    if(!Array.isArray(coords)||coords.length<2||coords.length>50000)throw Error('Rota geometrisi işlenemedi. Daha kısa bir rota deneyin.');
    var ref=Number(coords[0][1]),cos=Math.cos(ref*Math.PI/180), previousLon=null, pts=coords.map(function(c){var lon=Number(c[0]),lat=Number(c[1]);if(!valid(lat,lon)||(previousLon!==null&&Math.abs(lon-previousLon)>180))throw Error('Geçersiz veya desteklenmeyen rota verisi.');previousLon=lon;return {lat:lat,lon:lon,x:lon*111320*cos,y:lat*111320};});
    var operations=0,keep=new Uint8Array(pts.length),stack=[[0,pts.length-1]];keep[0]=1;keep[pts.length-1]=1;
    while(stack.length){var range=stack.pop(),a=pts[range[0]],b=pts[range[1]],dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy,best=10000,index=-1;for(var i=range[0]+1;i<range[1];i++){if(++operations>2000000)throw Error('Rota çok karmaşık. Daha kısa bir rota seçin.');var p=pts[i],t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/den)):0,ex=p.x-(a.x+t*dx),ey=p.y-(a.y+t*dy),d=ex*ex+ey*ey;if(d>best){best=d;index=i;}}if(index>=0){keep[index]=1;stack.push([range[0],index],[index,range[1]]);}}
    var result=pts.filter(function(_,i){return keep[i];});if(result.length>500)throw Error('Rota çok karmaşık. Daha kısa bir rota seçin.');return result;
  }
  function queryRoute(coords){var points=simplify(coords),pairs=points.map(function(p){return p.lat.toFixed(5)+','+p.lon.toFixed(5);}).join(',');return '[out:json][timeout:20];nwr["amenity"="fuel"](around:1500,'+pairs+');out center 1000;';}
  async function json(url,opts){
    var response;
    try{response=await fetch(url,opts);}catch(e){if(e.name==='AbortError')throw e;throw Error('Servise ulaşılamadı. İnternet bağlantınızı kontrol edin.');}
    if(!response.ok){var error=Error(response.status===429?'Servis yoğun. Biraz sonra tekrar deneyin.':'Servis yanıt vermedi (HTTP '+response.status+').');error.status=response.status;throw error;}
    try{return await response.json();}catch(e){if(e.name==='AbortError')throw e;throw Error('Servis geçerli bir yanıt göndermedi.');}
  }
  function cancelled(){var error=Error('İstek iptal edildi.');error.name='AbortError';return error;}
  async function requestRoute(url,signal){
    if(signal.aborted)throw cancelled();
    var attempt=new AbortController(),timedOut=false,onCancel=function(){attempt.abort();};
    signal.addEventListener('abort',onCancel,{once:true});
    var timer=setTimeout(function(){timedOut=true;attempt.abort();},18000);
    try{return await json(url,{signal:attempt.signal,credentials:'omit',referrerPolicy:'no-referrer'});}
    catch(error){if(signal.aborted)throw cancelled();if(timedOut)throw Error('Rota servisi zamanında yanıt vermedi. Lütfen tekrar deneyin.');throw error;}
    finally{clearTimeout(timer);signal.removeEventListener('abort',onCancel);}
  }
  async function requestOverpass(query,signal,timeoutMs,onRetry){
    var lastError;
    for(var i=0;i<overpass.length;i++){
      if(signal&&signal.aborted)throw cancelled();
      if(i && onRetry)onRetry();
      var attempt=new AbortController(),timedOut=false;
      var onCancel=function(){attempt.abort();};
      if(signal)signal.addEventListener('abort',onCancel,{once:true});
      var timer=setTimeout(function(){timedOut=true;attempt.abort();},timeoutMs||18000);
      try{
        var result=await json(overpass[i],{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},credentials:'omit',referrerPolicy:'origin',body:'data='+encodeURIComponent(query),signal:attempt.signal});
        if(!result||!Array.isArray(result.elements)||result.remark)throw Error('İstasyon servisi eksik yanıt verdi.');
        return result.elements;
      }catch(e){
        if(signal&&signal.aborted)throw cancelled();
        if(e.name==='AbortError'&&!timedOut)throw e;
        if(e.status===400)throw e;
        lastError=timedOut?Error('İstasyon servisi zamanında yanıt vermedi.'):e;
      }finally{clearTimeout(timer);if(signal)signal.removeEventListener('abort',onCancel);}
    }
    throw Error('İstasyon servislerine ulaşılamadı veya yanıt alınamadı. Biraz sonra tekrar deneyin.'+(lastError&&lastError.status===429?' Servisler yoğun.':''));
  }
  // Photon reverse search is a limited fallback, not a complete station inventory.
  function photonSamples(coords){
    var pts=simplify(coords),distance=[0];
    for(var i=1;i<pts.length;i++)distance.push(distance[i-1]+Math.hypot(pts[i].x-pts[i-1].x,pts[i].y-pts[i-1].y));
    var count=Math.min(5,Math.max(1,Math.ceil(distance[distance.length-1]/20000)+1)),result=[];
    for(var n=0;n<count;n++){var target=count===1?0:distance[distance.length-1]*n/(count-1),j=1;while(j<distance.length-1&&distance[j]<target)j++;var span=distance[j]-distance[j-1],t=span?(target-distance[j-1])/span:0;result.push({lat:pts[j-1].lat+(pts[j].lat-pts[j-1].lat)*t,lon:pts[j-1].lon+(pts[j].lon-pts[j-1].lon)*t});}
    return result;
  }
  function nearSimplified(lat,lon,pts){
    var cos=Math.cos(lat*Math.PI/180),x=lon*111320*cos,y=lat*111320;
    for(var i=1;i<pts.length;i++){var ax=pts[i-1].lon*111320*cos,ay=pts[i-1].lat*111320,bx=pts[i].lon*111320*cos,by=pts[i].lat*111320,dx=bx-ax,dy=by-ay,d=dx*dx+dy*dy,t=d?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/d)):0;if(Math.hypot(x-ax-t*dx,y-ay-t*dy)<=1500)return true;}
    return false;
  }
  function nearRoute(lat,lon,coords){return nearSimplified(lat,lon,simplify(coords));}
  function waitBetween(signal){return new Promise(function(resolve,reject){if(signal.aborted){reject(cancelled());return;}var timer=setTimeout(function(){signal.removeEventListener('abort',onCancel);resolve();},1100);function onCancel(){clearTimeout(timer);signal.removeEventListener('abort',onCancel);reject(cancelled());}signal.addEventListener('abort',onCancel,{once:true});});}
  async function requestPhoton(samples,signal,accept){
    var base='https://photon.komoot.io';try{var configured=localStorage.getItem('yakit_takip_photon_base');if(configured&&/^https:\/\//i.test(configured))base=configured.replace(/\/+$/,'');}catch(_){}
    var entries=[],seen=new Set(),successful=0;
    for(var i=0;i<samples.length;i++){
      if(signal.aborted)throw cancelled();if(i)await waitBetween(signal);
      var child=new AbortController(),timedOut=false,onCancel=function(){child.abort();};signal.addEventListener('abort',onCancel,{once:true});var timer=setTimeout(function(){timedOut=true;child.abort();},8000);
      try{
        var params=new URLSearchParams({lat:String(samples[i].lat),lon:String(samples[i].lon),osm_tag:'amenity:fuel',limit:'50'});
        var data=await json(base+'/reverse?'+params.toString(),{signal:child.signal,credentials:'omit',referrerPolicy:'no-referrer'});
        if(!data||!Array.isArray(data.features))throw Error('Photon yanıtı geçersiz.');successful++;
        data.features.forEach(function(feature){var p=feature&&feature.properties||{},coords=feature&&feature.geometry&&feature.geometry.coordinates,types={N:'node',W:'way',R:'relation',node:'node',way:'way',relation:'relation'},type=types[p.osm_type],id=String(p.osm_id==null?'':p.osm_id);if(!type||!/^\d+$/.test(id)||p.osm_key!=='amenity'||p.osm_value!=='fuel'||!Array.isArray(coords)||!valid(coords[1],coords[0])||!accept(coords[1],coords[0]))return;var key=type+':'+id;if(seen.has(key))return;seen.add(key);entries.push({type:type,id:id,lat:coords[1],lon:coords[0],tags:{amenity:'fuel',name:p.name,brand:p.extra&&p.extra.brand,operator:p.extra&&p.extra.operator,'addr:street':p.street,'addr:housenumber':p.housenumber,'addr:district':p.district,'addr:city':p.city,opening_hours:p.extra&&p.extra.opening_hours}});});
      }catch(error){if(signal.aborted)throw cancelled();if(error.name==='AbortError'&&!timedOut)throw error;}
      finally{clearTimeout(timer);signal.removeEventListener('abort',onCancel);}
    }
    if(!successful)throw Error('İstasyon servislerine ulaşılamadı. İnternet bağlantısını kontrol edip tekrar deneyin.');
    return entries;
  }
  function favorites(){return window.YakitSettings && Array.isArray(window.YakitSettings.get().favoriteStations)?window.YakitSettings.get().favoriteStations:[];}
  function stationData(item){var pos=item.center||item,tags=item.tags||{};if(pos.lat==null||pos.lon==null||pos.lat===''||pos.lon==='')return null;var lat=Number(pos.lat),lon=Number(pos.lon),id=String(item.type)+':'+String(item.id);if(!/^(node|way|relation):[0-9]+$/.test(id)||!valid(lat,lon))return null;return {id:id,lat:lat,lon:lon,name:String(tags.name||tags.brand||tags.operator||'İsimsiz istasyon').slice(0,160),brand:String(tags.brand||tags.operator||'').slice(0,160),address:[tags['addr:street'],tags['addr:housenumber'],tags['addr:district'],tags['addr:city']].filter(Boolean).join(', ').slice(0,300),hours:String(tags.opening_hours||'').slice(0,160)};}
  function popup(station){var node=document.createElement('div');node.className='map-station-popup';var title=document.createElement('strong');title.textContent=station.name;node.appendChild(title);[station.brand,station.address,station.hours?'Saat: '+station.hours:''].filter(Boolean).forEach(function(text){var row=document.createElement('p');row.textContent=text;node.appendChild(row);});var note=document.createElement('p');note.textContent='OpenStreetMap · Bilgiler eksik veya eski olabilir.';node.appendChild(note);var button=document.createElement('button');button.type='button';button.className='map-station-favorite';function update(){var active=favorites().some(function(s){return s.id===station.id;});button.textContent=active?'★ Favorilerden çıkar':'☆ Favorilere ekle';button.setAttribute('aria-pressed',String(active));}button.addEventListener('click',function(){var current=favorites(),exists=current.some(function(s){return s.id===station.id;});if(!exists&&current.length>=200){message('En fazla 200 favori istasyon kaydedilebilir.');return;}var next=exists?current.filter(function(s){return s.id!==station.id;}):current.concat([station]);if(!window.YakitSettings||!window.YakitSettings.set('favoriteStations',next)){message('Favori kaydedilemedi; cihaz depolamasını kontrol edin.');return;}update();});update();node.appendChild(button);return node;}
  function addStation(station){return L.circleMarker([station.lat,station.lon],{radius:7,color:'#fff',weight:2,fillColor:'#2563eb',fillOpacity:1,bubblingMouseEvents:false}).bindPopup(popup(station)).addTo(stationLayer);}
  function showStations(elements){stationLayer.clearLayers();var seen=new Set(),count=0;elements.forEach(function(item){if(!item||!item.tags||item.tags.amenity!=='fuel')return;var station=stationData(item);if(!station||seen.has(station.id))return;seen.add(station.id);addStation(station);count++;});return count;}
  function showFavorites(){open('favorites');var box=$('map-stations-favorites'),list=favorites();box.textContent='';box.classList.remove('hidden');if(!list.length){message('Henüz favori istasyon yok. Bir istasyon işaretçisine dokunup yıldızı kullanın.');return;}message(list.length+' favori istasyon');list.forEach(function(station){var button=document.createElement('button');button.type='button';button.textContent='★ '+station.name+(station.address?' · '+station.address:'');button.addEventListener('click',function(){stationLayer.clearLayers();var marker=addStation(station);map.setView([station.lat,station.lon],15);marker.openPopup();});box.appendChild(button);});}
  async function searchArea(){
    if(controller)return;var query,bounds;
    try{if(map.getZoom()<12)throw Error('İstasyon aramak için haritayı yakınlaştırın (en az 12).');bounds=map.getBounds();query=queryArea(bounds);}catch(e){message(e.message);return;}
    stop();var id=requestId;controller=new AbortController();var timer=setTimeout(function(){if(id===requestId&&controller)controller.abort();},52000);stationLayer.clearLayers();message('Görünen alandaki istasyonlar aranıyor…');
    try{
      var elements,partial=false;
      try{elements=await requestOverpass(query,controller.signal,null,function(){if(id===requestId)message('İlk servis yanıt vermedi; alternatif servis deneniyor…');});}
      catch(error){if(error.name==='AbortError')throw error;if(id===requestId)message('İstasyon servisi yanıt vermedi; yaklaşık sonuçlar deneniyor…');partial=true;var center=bounds.getCenter();elements=await requestPhoton([{lat:center.lat,lon:center.lng}],controller.signal,function(lat,lon){return lat>=bounds.getSouth()&&lat<=bounds.getNorth()&&lon>=bounds.getWest()&&lon<=bounds.getEast();});}
      if(id!==requestId)return;var count=showStations(elements);message(partial?count+' istasyon · Photon yakın sonuçları; liste eksik olabilir.':count+' istasyon gösteriliyor'+(elements.length>=1000?' (sonuçlar 1000 ile sınırlı)':'')+'. Mavi noktalar: OpenStreetMap.');
    }catch(e){if(id===requestId)message(e.name==='AbortError'?'İstek zaman aşımına uğradı. Tekrar deneyin.':e.message||'İstasyonlar alınamadı.');}finally{clearTimeout(timer);if(id===requestId)controller=null;}
  }
  async function searchRoute(){
    if(controller||!points[0]||!points[1])return;stop();var id=requestId;controller=new AbortController();var timer=setTimeout(function(){if(id===requestId&&controller)controller.abort();},110000);stationLayer.clearLayers();routeLayer.clearLayers();message('Yol rotası hesaplanıyor…');
    try{
      var path=points.map(function(p){return p.lng.toFixed(6)+','+p.lat.toFixed(6);}).join(';');var route=await requestRoute(osrm+path+'?overview=full&geometries=geojson&steps=false',controller.signal);if(id!==requestId)return;if(!route||route.code!=='Ok'||!route.routes||!route.routes[0])throw Error('Bu noktalar arasında rota bulunamadı.');var r=route.routes[0];if(!Number.isFinite(r.distance)||r.distance>700000)throw Error('Rota 700 km sınırını aşıyor. Daha kısa bir rota seçin.');var coords=r.geometry&&r.geometry.coordinates,query=queryRoute(coords);L.geoJSON(r.geometry,{style:{color:'#2563eb',weight:5,opacity:0.85},interactive:false}).addTo(routeLayer);map.fitBounds(routeLayer.getBounds(),{padding:[35,35],maxZoom:14});message('Rota yakınındaki istasyonlar aranıyor…');
      var elements,partial=false;
      try{elements=await requestOverpass(query,controller.signal,null,function(){if(id===requestId)message('İlk servis yanıt vermedi; alternatif servis deneniyor…');});}
      catch(error){if(error.name==='AbortError')throw error;if(id===requestId)message('İstasyon servisi yanıt vermedi; rota örnekleriyle yaklaşık arama yapılıyor…');partial=true;var routePoints=simplify(coords);elements=await requestPhoton(photonSamples(coords),controller.signal,function(lat,lon){return nearSimplified(lat,lon,routePoints);});}
      if(id!==requestId)return;var count=showStations(elements),prefix=(r.distance/1000).toLocaleString('tr-TR',{maximumFractionDigits:1})+' km rota · '+count+' istasyon';message(partial?prefix+' · Photon örnek sonuçları; liste eksik olabilir.':prefix+(elements.length>=1000?' (sonuçlar 1000 ile sınırlı)':'')+'. Mavi noktalar: OSM.');
    }catch(e){if(id===requestId)message(e.name==='AbortError'?'İstek zaman aşımına uğradı. Tekrar deneyin.':e.message||'Rota veya istasyon bilgisi alınamadı. İnterneti kontrol edin.');}finally{clearTimeout(timer);if(id===requestId)controller=null;}
  }
  function init(m,onMode){if(map)return;map=m;onDiscovery=onMode;stationLayer=L.layerGroup().addTo(map);routeLayer=L.featureGroup().addTo(map);pointLayer=L.layerGroup().addTo(map);map.on('click',mapClick);map.on('popupopen',function(){$('view-map').classList.add('map-popup-open');});map.on('popupclose',function(){$('view-map').classList.remove('map-popup-open');});$('map-stations-area').addEventListener('click',function(){open('area');searchArea();});$('map-stations-route').addEventListener('click',function(){open('route');});$('map-stations-favorites-open').addEventListener('click',showFavorites);$('map-stations-close').addEventListener('click',close);$('map-stations-area-search').addEventListener('click',searchArea);$('map-stations-start').addEventListener('click',function(){selectedPoint=0;controls();message('Haritada başlangıç noktasını seçin.');});$('map-stations-end').addEventListener('click',function(){selectedPoint=1;controls();message('Haritada varış noktasını seçin.');});$('map-stations-center').addEventListener('click',function(){mapClick({latlng:map.getCenter()});});$('map-stations-route-search').addEventListener('click',searchRoute);$('map-stations-reset').addEventListener('click',function(){stop();clearLayers();controls();message('Haritada başlangıç noktasını seçin.');});}
  window.OktanoteMapStations={init:init,close:close,queryArea:queryArea,queryRoute:queryRoute,simplify:simplify,stationData:stationData,requestOverpass:requestOverpass,photonSamples:photonSamples,nearRoute:nearRoute,requestPhoton:requestPhoton};
})();
