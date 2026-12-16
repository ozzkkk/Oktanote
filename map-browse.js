/* Ayrı harita ekranı: istasyon seçicisinden bağımsızdır. */
(function(){
  'use strict';
  var map=null, cards=null, layers=[], grouping=false, style='normal', pending=null, current=null, locationMarker=null, discoveryActive=false;
  var el=function(id){return document.getElementById(id);};
  // Harita için açıkça istenen geçiş varsayılan olarak açıktır; isteyen kapatabilir.
  var animationEnabled=true;
  try { animationEnabled=localStorage.getItem('oktanoteMapMotion')!=='off'; } catch(e) {}
  function icon(kind){
    var color=kind==='selected'?'#0f172a':'#059669';
    return L.divIcon({className:'station-pin-wrap',html:'<div style="width:30px;height:38px;filter:drop-shadow(0 2px 3px #0006)"><svg viewBox="0 0 30 38" width="30" height="38" xmlns="http://www.w3.org/2000/svg"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.9 15 38 15 38s15-12.1 15-23.2C30 6.6 23.3 0 15 0z" fill="'+color+'"/><circle cx="15" cy="14" r="8" fill="white"/><path d="M11 9h7v10h-7zM18 12h2v4a1.5 1.5 0 0 0 3 0v-6l-2-2" stroke="'+color+'" stroke-width="1.6" fill="none"/></svg></div>',iconSize:[30,38],iconAnchor:[15,38]});
  }
  function setStyle(name){
    style=name;layers.forEach(function(x){map.removeLayer(x);});layers=[];
    var esri='https://server.arcgisonline.com/ArcGIS/rest/services/', attr='Tiles © Esri — Esri, Maxar, Earthstar Geographics, and the GIS User Community';
    var url=name==='normal'?'https://tile.openstreetmap.org/{z}/{x}/{y}.png':esri+(name==='terrain'?'World_Topo_Map':'World_Imagery')+'/MapServer/tile/{z}/{y}/{x}';
    var base=L.tileLayer(url,{maxZoom:19,attribution:name==='normal'?'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıda bulunanlar':attr});
    base.on('tileerror',function(){el('browse-map-status').textContent='Harita karoları yüklenemedi. İnternet bağlantısını kontrol edin.';});
    el('browse-map-status').textContent='';base.addTo(map);layers.push(base);
    if(name==='hybrid'){var labels=L.tileLayer(esri+'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Labels © Esri'}).addTo(map);layers.push(labels);}
    document.querySelectorAll('[data-map-layer]').forEach(function(b){b.setAttribute('aria-checked',String(b.dataset.mapLayer===name));});
  }
  function buildStats(items){
    var groups=new Map(), known=0;
    items.forEach(function(item){
      if(!item.position)return;
      known++;
      var r=item.record, name=String(r.station||r.stationAddress||'İsimsiz konum').trim()||'İsimsiz konum';
      var key=item.key;
      if(!key)return;
      if(!groups.has(key))groups.set(key,{name:name,count:0});
      groups.get(key).count++;
    });
    return {known:known,missing:items.length-known,total:items.length,places:Array.from(groups.values()).sort(function(a,b){return b.count-a.count || a.name.localeCompare(b.name,'tr');})};
  }
  function statisticsHtml(items){
    var stats=buildStats(items),escape=window.OktanoteEscape;
    function row(name,value){return '<div class="map-stat-row"><span>'+escape(name)+'</span><strong>'+value+'</strong></div>';}
    var places=stats.places.map(function(place){return row(place.name,place.count);}).join('');
    return '<h3>Genel</h3><div class="map-stat-box">'+row('Konum ile dolum',stats.known)+row('Konum olmadan dolum',stats.missing)+row('Toplam dolum',stats.total)+'</div>'+
      '<h3>Popüler şehirler</h3><div class="map-stat-box">'+(places||'<p class="map-stat-empty">Konum adı bulunan dolum yok.</p>')+'</div>'+
      '<p class="map-stat-note">Kayıtlı konum adlarına göre gruplanır; şehir bilgisi ayrıca saklanmıyor.</p>';
  }
  function showInfo(title,html,kind){el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');el('browse-map-info-title').textContent=title;el('browse-map-info-content').innerHTML=html;el('browse-map-info').dataset.kind=kind||'';el('browse-map-info').classList.remove('hidden');el('browse-map-info-close').focus();}
  var placeController=null, placeSeq=0;
  async function searchPlace(event){
    event.preventDefault();var query=el('map-place-query').value.trim(),box=el('map-place-results');
    if(placeController)placeController.abort();var seq=++placeSeq;
    box.textContent='';box.classList.remove('hidden');
    if(query.length<2){box.textContent='En az iki karakter yazın.';return;}
    box.textContent='Yer aranıyor…';placeController=new AbortController();var timer=setTimeout(function(){if(placeController&&seq===placeSeq)placeController.abort();},15000);
    try{
      var center=map.getCenter(),params=new URLSearchParams({q:query,limit:'6',lang:'tr',lat:String(center.lat),lon:String(center.lng)});
      var base='https://photon.komoot.io';try{var configured=localStorage.getItem('yakit_takip_photon_base');if(configured&&/^https:\/\//i.test(configured))base=configured.replace(/\/+$/,'');}catch(_){}
      var response=await fetch(base+'/api?'+params.toString(),{signal:placeController.signal,credentials:'omit',referrerPolicy:'no-referrer'});if(!response.ok)throw Error('Yer arama servisi yanıt vermedi (HTTP '+response.status+').');
      var data=await response.json();if(seq!==placeSeq)return;if(!data||!Array.isArray(data.features))throw Error('Yer arama yanıtı geçersiz.');
      box.textContent='';var count=0;data.features.slice(0,6).forEach(function(feature){var coord=feature&&feature.geometry&&feature.geometry.coordinates,p=feature&&feature.properties||{};if(!Array.isArray(coord)||!Number.isFinite(coord[0])||!Number.isFinite(coord[1])||Math.abs(coord[0])>180||Math.abs(coord[1])>90)return;var button=document.createElement('button');button.type='button';button.textContent=[p.name||p.street||p.city||'İsimsiz konum',p.city||p.county,p.country].filter(Boolean).join(' · ');button.addEventListener('click',function(){map.setView([coord[1],coord[0]],15);box.classList.add('hidden');el('map-place-query').value=String(p.name||p.street||p.city||'');});box.appendChild(button);count++;});
      if(!count)box.textContent='Sonuç bulunamadı.';
    }catch(error){if(seq===placeSeq)box.textContent=error.name==='AbortError'?'Yer araması zaman aşımına uğradı.':error.message||'Yer araması yapılamadı.';}
    finally{clearTimeout(timer);if(seq===placeSeq)placeController=null;}
  }
  function init(){
    map=L.map('browse-map',{zoomControl:true,attributionControl:true,worldCopyJump:true}).setView([39,35],6);setStyle(style);
    if(window.OktanoteMapStations) window.OktanoteMapStations.init(map,function(active){discoveryActive=active;if(cards)cards.setVisible(!active);});
    el('map-place-form').addEventListener('submit',searchPlace);
    map.on('click',function(){el('map-place-results').classList.add('hidden');});
    el('map-menu-toggle').addEventListener('click',function(){var menu=el('map-options');menu.classList.toggle('hidden');this.setAttribute('aria-expanded',String(!menu.classList.contains('hidden')));});
    el('map-motion').setAttribute('aria-checked',String(animationEnabled));
    el('map-motion').addEventListener('click',function(){animationEnabled=!animationEnabled;this.setAttribute('aria-checked',String(animationEnabled));try{localStorage.setItem('oktanoteMapMotion',animationEnabled?'on':'off');}catch(e){}if(cards)cards.setAnimation(animationEnabled);el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');});
    el('map-grouping').addEventListener('click',function(){grouping=!grouping;this.setAttribute('aria-checked',String(grouping));if(cards)cards.setGrouping(grouping);el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');});
    document.querySelectorAll('[data-map-layer]').forEach(function(b){b.addEventListener('click',function(){setStyle(this.dataset.mapLayer);el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');});});
    el('map-statistics').addEventListener('click',function(){showInfo('Konum istatistikleri',statisticsHtml(cards?cards.items:[]),'statistics');});
    el('map-privacy').addEventListener('click',function(){showInfo('Harita ve gizlilik bilgisi','<p>Normal harita: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap katkıda bulunanlar</a>. Uydu, arazi ve hibrit haritalar: Esri ve veri sağlayıcıları.</p><p>Harita görüntülenirken görünen alanın koordinatları seçilen harita sağlayıcısına iletilir. Yer araması metni ve harita merkezi Photon’a gönderilir. Konumunuz yalnızca konum düğmesine basıp izin verdiğinizde cihazınızdan alınır. İstasyon aramasında harita alanı Overpass/OpenStreetMap’e; rota aramasında seçilen noktalar OSRM’ye, rota geometrisi Overpass’e gönderilir. İstasyon servisleri yanıt vermezse alan merkezi veya rota üzerindeki örnek noktalar Photon’a gönderilerek eksik olabilecek sonuçlar aranır.</p>');});
    el('browse-map-info-close').addEventListener('click',function(){el('browse-map-info').classList.add('hidden');el('map-menu-toggle').focus();});
    document.addEventListener('keydown',function(e){if(e.key==='Escape' && !el('view-map').classList.contains('hidden')){if(!el('browse-map-info').classList.contains('hidden'))el('browse-map-info-close').click();else if(!el('map-options').classList.contains('hidden')){el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');el('map-menu-toggle').focus();}}});
    map.on('click',function(){el('map-options').classList.add('hidden');el('map-menu-toggle').setAttribute('aria-expanded','false');});
    el('browse-map-locate').addEventListener('click',function(){if(!navigator.geolocation){el('browse-map-status').textContent='Konum desteklenmiyor.';return;}el('browse-map-status').textContent='Konum alınıyor…';navigator.geolocation.getCurrentPosition(function(p){if(locationMarker)map.removeLayer(locationMarker);locationMarker=L.circleMarker([p.coords.latitude,p.coords.longitude],{radius:7,color:'#2563eb',fillOpacity:0.8}).addTo(map);map.setView(locationMarker.getLatLng(),15);el('browse-map-status').textContent='';},function(){el('browse-map-status').textContent='Konum alınamadı. Konum iznini kontrol edin.';});});
  }
  function render(data){
    current=data;
    if(!pending)pending=window.YakitMapLoader.load().then(function(){init();}).catch(function(){pending=null;el('browse-map-status').textContent='Harita yüklenemedi.';});
    pending.then(function(){if(!map||document.getElementById('view-map').classList.contains('hidden'))return;var d=current;cards=window.OktanoteMapRefuels.mount({map:map,container:el('browse-refuel-carousel'),empty:el('browse-refuel-empty'),count:el('browse-refuel-count'),refuels:d.refuels,vehicleId:d.vehicleId,icon:icon,animationEnabled:animationEnabled,suppressInitialPan:discoveryActive});cards.setGrouping(grouping);cards.setVisible(!discoveryActive);setTimeout(function(){map.invalidateSize();},80);});
  }
  window.OktanoteBrowseMap={render:render,buildStats:buildStats};
})();
