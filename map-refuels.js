/* Harita için seçili araca ait dolumlar; konum ve ziyaret bilgisi yalnız yerel kayıtlardan. */
(function(){
  'use strict';
  function coords(r){
    if((typeof r.stationLat!=='number' && typeof r.stationLat!=='string')||(typeof r.stationLon!=='number' && typeof r.stationLon!=='string')||String(r.stationLat).trim()===''||String(r.stationLon).trim()==='')return null;
    var lat=Number(r.stationLat),lon=Number(r.stationLon);
    return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180 ? {lat:lat,lon:lon} : null;
  }
  function stationKey(r){
    if(r.stationOsmType && r.stationOsmId!==null && r.stationOsmId!==undefined && String(r.stationOsmId).trim()!=='')return 'osm:'+String(r.stationOsmType)+':'+String(r.stationOsmId);
    var p=coords(r);return p?'coord:'+p.lat.toFixed(5)+','+p.lon.toFixed(5):null;
  }
  function build(refuels,vehicleId){
    var records=(Array.isArray(refuels)?refuels:[]).filter(function(r){return r && r.vehicleId===vehicleId;}).slice().sort(function(a,b){
      return String(b.date||'').localeCompare(String(a.date||'')) || String(b.time||'').localeCompare(String(a.time||'')) || String(b.id||'').localeCompare(String(a.id||''));
    });
    var groups=new Map();
    records.forEach(function(r){var k=stationKey(r);if(!k)return;var g=groups.get(k);if(!g){g={count:0,position:null};groups.set(k,g);}g.count++;if(!g.position)g.position=coords(r);});
    return records.map(function(r){var k=stationKey(r),g=k&&groups.get(k);return {record:r,key:k,count:g?g.count:null,position:coords(r)||(g&&g.position)||null};});
  }
  function esc(x){return window.OktanoteEscape(x==null?'':x);}
  function hasNum(v){return v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));}
  function cardHtml(item,index,total){
    var r=item.record,S=window.YakitSettings, fmtDate=S&&S.formatDate?S.formatDate(r.date):String(r.date||'—');
    var distance=hasNum(r.odometer)&&Number(r.odometer)>=0?(S?S.distance(Number(r.odometer),0):Number(r.odometer)+' km'):'—';
    var cost=hasNum(r.totalCost)&&Number(r.totalCost)>0?(S?S.money(Number(r.totalCost)):Number(r.totalCost).toFixed(2)+' TL'):'—';
    var volume=hasNum(r.liters)&&Number(r.liters)>0?(S?S.volume(Number(r.liters),2):Number(r.liters).toFixed(2)+' L'):'—';
    var price=hasNum(r.pricePerLiter)&&Number(r.pricePerLiter)>0?(S?S.pricePerVolume(Number(r.pricePerLiter))+'/'+S.volumeLabel():Number(r.pricePerLiter).toFixed(2)+' TL/L'):'—';
    var station=String(r.station||'').trim()||'İstasyon adı yok', address=String(r.stationAddress||'').trim();
    var visits=item.count===null?'Ziyaret sayısı bilinmiyor':('Ziyaretleriniz: '+item.count);
    var position=item.position?'':'<p class="map-refuel-missing">Konum kaydedilmemiş; haritada gösterilemiyor.</p>';
    return '<article class="map-refuel-card" role="group" aria-label="Dolum '+(index+1)+' / '+total+'" data-refuel-index="'+index+'" tabindex="0">'+
      '<div class="map-refuel-head"><span class="map-refuel-icon" aria-hidden="true"><i class="fa-solid fa-gas-pump"></i></span><div class="map-refuel-date"><strong>'+esc(fmtDate||'—')+'</strong><span>'+esc(visits)+'</span></div><div class="map-refuel-cost"><strong>'+esc(distance)+'</strong><span>'+esc(cost)+'</span></div></div>'+
      '<div class="map-refuel-body"><div><i class="fa-solid fa-location-dot" aria-hidden="true"></i><span>'+esc(station)+(address?' · '+esc(address):'')+'</span></div><div><i class="fa-solid fa-droplet" aria-hidden="true"></i><span>'+esc(volume)+' → '+esc(price)+(r.fuelType?' ('+esc(r.fuelType)+')':'')+'</span></div><div><i class="fa-solid fa-calendar" aria-hidden="true"></i><span>'+esc(r.note||'—')+'</span></div>'+position+'</div></article>';
  }
  // İki aşamalı uçuş yakın istasyonlarda bile uzaklaşma ve yeniden yakınlaşmayı görünür kılar.
  function createNavigator(map,animationEnabled){
    var nextLeg=null, targetZoom=null, targetPosition=null;
    function cancel(){
      if(nextLeg){map.off('moveend',nextLeg);nextLeg=null;}
      map.stop();
    }
    // Leaflet, 3B dönüşüm algılamayan tarayıcılarda flyTo'yu anında setView'a
    // düşürür. Aynı kare kare geçişi bu cihazlarda da uygula.
    function fly(destination,zoom){
      if(!window.L.Browser || window.L.Browser.any3d){map.flyTo(destination,zoom,{duration:1.15});return;}
      var from=map.project(map.getCenter(),0),to=map.project(destination,0),startZoom=map.getZoom();
      var start=Date.now(), duration=1150;
      map._moveStart(true);
      function frame(){
        var t=Math.min(1,(Date.now()-start)/duration),eased=t*t*(3-2*t);
        var point=from.add(to.subtract(from).multiplyBy(eased));
        map._move(map.unproject(point,0),startZoom+(zoom-startZoom)*eased,{flyTo:true});
        if(t<1)map._flyToFrame=window.L.Util.requestAnimFrame(frame);
        else {map._flyToFrame=null;map._move(destination,zoom)._moveEnd(true);}
      }
      frame();
    }
    function go(position,initial){
      var previousTarget=targetZoom, zoom=Math.max(13,previousTarget===null?map.getZoom():previousTarget);
      cancel();
      if(!position){targetZoom=null;targetPosition=null;return;}
      var destination=window.L.latLng(position.lat,position.lon);
      var reduced=animationEnabled===false || (animationEnabled!==true && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if(initial || reduced){
        targetZoom=null;targetPosition=null;map.setView(destination,zoom,{animate:false});return;
      }
      if(map.distance(map.getCenter(),destination)<2){targetZoom=null;targetPosition=null;return;}
      targetZoom=zoom;targetPosition=destination;
      var bounds=window.L.latLngBounds(map.getCenter(),destination);
      var fit=map.getBoundsZoom(bounds.pad(0.25));
      var cruise=Math.max(map.getMinZoom(),Math.min(zoom-2,Number.isFinite(fit)?fit:zoom-2));
      nextLeg=function(){
        nextLeg=null;
        nextLeg=function(){nextLeg=null;targetZoom=null;targetPosition=null;};
        map.once('moveend',nextLeg);
        fly(destination,zoom);
      };
      map.once('moveend',nextLeg);
      // Önce uzaklaşarak doğrudan istasyona var, ardından orada yakınlaş.
      fly(destination,cruise);
    }
    function interrupt(){if(nextLeg){cancel();targetZoom=null;targetPosition=null;}}
    map.on('dragstart',interrupt);
    return {go:go,setAnimation:function(enabled){
      animationEnabled=enabled;
      if(enabled===false && nextLeg){var destination=targetPosition,zoom=targetZoom;cancel();targetZoom=null;targetPosition=null;if(destination)map.setView(destination,zoom,{animate:false});}
    },dispose:function(){cancel();targetZoom=null;targetPosition=null;map.off('dragstart',interrupt);}};
  }
  var active=null;
  function destroy(){
    if(!active)return;
    active.container.removeEventListener('scroll',active.onScroll);
    active.container.removeEventListener('keydown',active.onKey);
    active.container.removeEventListener('touchstart',active.cancelScroll);
    active.container.removeEventListener('wheel',active.cancelScroll);
    active.container.removeEventListener('pointerdown',active.cancelScroll);
    active.cancelScroll();
    active.navigator.dispose();
    if(active.map && active.onMove)active.map.off('moveend',active.onMove);
    if(active.map && active.layer)active.map.removeLayer(active.layer);
    active=null;
  }
  function mount(opts){
    destroy();
    var host=opts.container,map=opts.map,items=build(opts.refuels,opts.vehicleId),layer=window.L.layerGroup().addTo(map),markers=new Map(),index=-1,navigator=createNavigator(map,opts.animationEnabled),scrollTarget=null,scrollTimer=null;
    host.innerHTML=items.map(function(item,i){return cardHtml(item,i,items.length);}).join('');
    opts.empty.textContent=items.length?'':'Seçili araç için dolum kaydı yok.';
    opts.empty.hidden=!!items.length;
    opts.count.textContent=items.length?'1 / '+items.length:'';
    items.forEach(function(item,i){
      if(!item.key||!item.position||markers.has(item.key))return;
      var marker=window.L.marker([item.position.lat,item.position.lon],{icon:opts.icon('visited'),keyboard:true,title:String(item.record.station||'Dolum istasyonu')});
      marker.on('click',function(){select(i,true);});layer.addLayer(marker);markers.set(item.key,marker);
    });
    var grouping=false;
    function drawMarkers(){
      layer.clearLayers();
      if(!grouping){markers.forEach(function(marker){layer.addLayer(marker);});return;}
      var cells=new Map();
      markers.forEach(function(marker,key){
        var p=map.project(marker.getLatLng(),map.getZoom()),cell=Math.floor(p.x/70)+':'+Math.floor(p.y/70);
        if(!cells.has(cell))cells.set(cell,[]);cells.get(cell).push({marker:marker,key:key});
      });
      cells.forEach(function(group){
        if(group.length===1){layer.addLayer(group[0].marker);return;}
        var points=group.map(function(entry){return entry.marker.getLatLng();});
        var bounds=window.L.latLngBounds(points),center=bounds.getCenter();
        var cluster=window.L.marker(center,{icon:window.L.divIcon({className:'map-cluster',html:String(group.length),iconSize:[38,38]}),title:group.length+' istasyon',keyboard:true});
        cluster.on('click',function(){if(map.getZoom()>=18){select(items.findIndex(function(item){return item.key===group[0].key;}),true);}else{map.fitBounds(bounds.pad(0.3),{maxZoom:18});}});
        layer.addLayer(cluster);
      });
    }
    function select(i,scroll){
      i=Math.max(0,Math.min(items.length-1,i));if(!items.length)return;
      var previous=index>=0?items[index]:null;
      var indexWasEmpty=index<0,changed=index!==i;index=i;
      Array.from(host.children).forEach(function(el,n){el.setAttribute('aria-current',n===i?'true':'false');});
      opts.count.textContent=(i+1)+' / '+items.length;
      markers.forEach(function(marker,k){marker.setIcon(opts.icon(items[i].key===k?'selected':'visited'));});
      var sameStation=previous && previous.key && previous.key===items[i].key && previous.position && items[i].position;
      if(changed && !sameStation && !(indexWasEmpty && opts.suppressInitialPan)) navigator.go(items[i].position,indexWasEmpty);
      if(scroll){
        var child=host.children[i];
        if(child){
          scrollTarget=i;clearTimeout(scrollTimer);
          host.scrollTo({left:child.offsetLeft-host.offsetLeft,behavior:window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
          scrollTimer=setTimeout(function(){scrollTarget=null;onScroll();},1400);
        }
      }
    }
    function onScroll(){var left=host.getBoundingClientRect().left,best=0,dist=Infinity;Array.from(host.children).forEach(function(c,i){var v=Math.abs(c.getBoundingClientRect().left-left);if(v<dist){dist=v;best=i;}});if(scrollTarget!==null){if(best===scrollTarget){scrollTarget=null;clearTimeout(scrollTimer);}else return;}if(best!==index)select(best,false);}
    function onKey(e){if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();select(index+(e.key==='ArrowRight'?1:-1),true);var el=host.children[index];if(el)el.focus({preventScroll:true});}}
    function cancelScroll(){scrollTarget=null;clearTimeout(scrollTimer);}
    host.addEventListener('scroll',onScroll,{passive:true});host.addEventListener('keydown',onKey);host.addEventListener('touchstart',cancelScroll,{passive:true});host.addEventListener('wheel',cancelScroll,{passive:true});host.addEventListener('pointerdown',cancelScroll,{passive:true});
    map.on('moveend',drawMarkers);
    active={container:host,map:map,layer:layer,onScroll:onScroll,onKey:onKey,onMove:drawMarkers,navigator:navigator,cancelScroll:cancelScroll};
    drawMarkers();select(0,false);
    return {items:items,select:select,setVisible:function(value){if(value){if(!map.hasLayer(layer))map.addLayer(layer);}else if(map.hasLayer(layer))map.removeLayer(layer);},setGrouping:function(value){grouping=!!value;drawMarkers();},setAnimation:function(value){navigator.setAnimation(value);}};
  }
  window.OktanoteMapRefuels={build:build,coords:coords,stationKey:stationKey,mount:mount,destroy:destroy,createNavigator:createNavigator};
})();
