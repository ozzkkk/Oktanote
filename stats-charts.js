/* Araç başına, çevrimdışı grafikler. Tarihler yerel takvim günleridir. */
(function () {
  'use strict';
  var definitions=[
    {id:'consumption',title:'Yakıt tüketimi',note:'Tam depo aralıkları: başlangıç ve bitiş dolumu seçili dönemdedir.'},
    {id:'monthly-cost',title:'Aylık maliyetler',note:'Yakıt dolumları ve diğer araç giderleri, kayıt tarihlerine göre.'},
    {id:'price',title:'Yakıt fiyatı',note:'Her dolumun litre başına fiyatı.'},
    {id:'refuel-cost',title:'Dolum maliyetleri',note:'Her dolumun toplam tutarı; diğer giderler dahil değildir.'},
    {id:'distance',title:'Toplam mesafe',note:'Seçili dönemdeki dolumlar arasındaki sayaç farklarının birikimli toplamı; gezi kayıtları eklenmez.'},
    {id:'cost-km',title:'Km başına maliyet',note:'Tam depo aralığındaki yakıt maliyeti / mesafe; diğer giderler dahil değildir. Başlangıç ve bitiş dönemde olmalıdır.'},
    {id:'monthly-distance',title:'Aylık mesafe',note:'Dönemdeki ardışık dolumlar arasındaki mesafe, sonraki dolumun ayına yazılır; aylar arasında paylaştırılmaz.'}
  ];
  var opts=[['all','Her zaman'],['year','Bu yıl'],['last-year','Geçen yıl'],['month','Bu ay'],['last-month','Geçen ay'],['days30','Son 30 gün'],['months3','Son 3 ay'],['months6','Son 6 ay'],['months12','Son 12 ay'],['custom','Tarih aralığı']];
  var data=null, mounted=false, index=0;
  function pad(n){return String(n).padStart(2,'0');}
  function key(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
  function backMonths(date,months){var y=date.getFullYear(),m=date.getMonth()-months;var last=new Date(y,m+1,0).getDate();return new Date(y,m,Math.min(date.getDate(),last));}
  function range(mode, now, start, end){
    var y=now.getFullYear(),m=now.getMonth(),today=key(now);
    if(mode==='all')return {start:'0000-01-01',end:'9999-12-31'};
    if(mode==='year')return {start:y+'-01-01',end:today};
    if(mode==='last-year')return {start:(y-1)+'-01-01',end:(y-1)+'-12-31'};
    if(mode==='month')return {start:key(new Date(y,m,1)),end:today};
    if(mode==='last-month')return {start:key(new Date(y,m-1,1)),end:key(new Date(y,m,0))};
    if(mode==='days30')return {start:key(new Date(y,m,now.getDate()-29)),end:today};
    if(/^months(3|6|12)$/.test(mode))return {start:key(backMonths(now,Number(mode.slice(6)))),end:today};
    if(mode==='custom'&&start&&end&&start<=end)return {start:start,end:end};
    return null;
  }
  function validDate(s){return /^\d{4}-\d{2}-\d{2}$/.test(s||'');}
  function validNum(n){return n!==null && n!==undefined && n!=='' && Number.isFinite(Number(n));}
  function build(input,rg,type){
    if(!rg)return [];
    var inRange=function(date){return validDate(date)&&date>=rg.start&&date<=rg.end;};
    var rs=(input.refuels||[]).filter(function(r){return validDate(r.date);}).slice().sort(function(a,b){return a.date.localeCompare(b.date)||Number(a.odometer)-Number(b.odometer);});
    var within=rs.filter(function(r){return inRange(r.date);});
    var points=[], grouped={};
    function add(date,value){if(Number.isFinite(value)&&value>=0)points.push({date:date,value:value});}
    function group(date,value){if(Number.isFinite(value)&&value>=0){var k=date.slice(0,7);grouped[k]=(grouped[k]||0)+value;}}
    if(type==='price'||type==='refuel-cost') within.forEach(function(r){var v=type==='price'?r.pricePerLiter:r.totalCost;if(validNum(v)&&Number(v)>0)add(r.date,Number(v));});
    if(type==='monthly-cost'){
      within.forEach(function(r){if(validNum(r.totalCost)&&Number(r.totalCost)>0)group(r.date,Number(r.totalCost));});
      (input.expenses||[]).forEach(function(e){if(inRange(e.date)&&validNum(e.amount)&&Number(e.amount)>0)group(e.date,Number(e.amount));});
    }
    if(type==='distance'||type==='monthly-distance'){
      var cumulative=0;
      for(var i=1;i<within.length;i++){
        var prev=within[i-1],cur=within[i];
        if(!validNum(prev.odometer)||!validNum(cur.odometer)||Number(prev.odometer)<0)continue;
        var delta=Number(cur.odometer)-Number(prev.odometer);
        if(delta<=0)continue;
        cumulative+=delta;
        if(type==='distance')add(cur.date,cumulative); else group(cur.date,delta);
      }
    }
    if(type==='consumption'||type==='cost-km'){
      var ordered=rs.slice().sort(function(a,b){return Number(a.odometer)-Number(b.odometer)||a.date.localeCompare(b.date);}),starts=new Map(),base=null,ends=new Map();
      ordered.forEach(function(r){ends.set(r.id,r);if(r.fullTank!==false){if(base)starts.set(r.id,base);base=r;}});
      (input.intervals||[]).forEach(function(iv){var begin=starts.get(iv.endId),end=ends.get(iv.endId),v=type==='consumption'?iv.l100:iv.costPerKm;if(begin&&end&&begin.date<=end.date&&inRange(begin.date)&&inRange(end.date)&&validNum(v)&&Number(v)>0)add(end.date,Number(v));});
    }
    Object.keys(grouped).sort().forEach(function(k){add(k,grouped[k]);});
    return points.sort(function(a,b){return a.date.localeCompare(b.date);});
  }
  function esc(v){return window.OktanoteEscape(v);}
  function format(value,type){
    var s=window.YakitSettings;
    if(type==='consumption')return s?s.consumption(value,1):value.toFixed(1)+' L/100km';
    if(type==='price')return s?s.pricePerVolume(value)+'/'+s.volumeLabel():value.toFixed(2)+' TL/L';
    if(type==='distance'||type==='monthly-distance')return s?s.distance(value,0):value.toFixed(0)+' km';
    if(type==='cost-km')return (s?s.money(value*s.displayToKm(1)):value.toFixed(2)+' TL')+' / '+(s?s.distanceLabel():'km');
    return s?s.money(value):value.toFixed(2)+' TL';
  }
  // Sadece aylık toplamlar sütun; diğer tüm seriler çizgidir.
  function isBar(type){return type==='monthly-cost'||type==='monthly-distance';}
  function displayValue(value,type){
    var s=window.YakitSettings;
    if(type==='consumption'&&s&&s.consumptionFromL100)return s.consumptionFromL100(value);
    if(type==='distance'&&s&&s.kmToDisplay)return s.kmToDisplay(value);
    if(type==='cost-km'&&s&&s.displayToKm)return value*s.displayToKm(1);
    return value;
  }
  function lineMarkup(points,type){
    var vals=points.map(function(p){return displayValue(p.value,type);});
    var min=Math.min.apply(null,vals),max=Math.max.apply(null,vals),span=max-min;
    // Eşit değerlerde (tek nokta dahil) nokta dikey olarak ortalanır.
    var width=Math.max(260,points.length*92), coords=vals.map(function(v,i){return {x:46+i*92,y:span?12+(max-v)/span*100:62};});
    var lines=coords.map(function(p){return p.x+','+p.y.toFixed(2);}).join(' ');
    var svg='<svg class="stats-line-svg" width="'+width+'" height="125" viewBox="0 0 '+width+' 125" aria-hidden="true"><line x1="0" y1="112" x2="'+width+'" y2="112" class="stats-line-axis"/>'+(points.length>1?'<polyline class="stats-line-path" points="'+lines+'"/>':'')+coords.map(function(p){return '<circle class="stats-line-dot" cx="'+p.x+'" cy="'+p.y.toFixed(2)+'" r="4"/>';}).join('')+'</svg>';
    var labels=points.map(function(p){var label=window.YakitSettings?window.YakitSettings.formatDate(p.date):p.date;var value=format(p.value,type);return '<div class="stats-line-item" tabindex="0" aria-label="'+esc(label+': '+value)+'"><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></div>';}).join('');
    return '<div class="stats-line-chart" style="width:'+width+'px">'+svg+'<div class="stats-line-labels">'+labels+'</div></div>';
  }
  function draw(card){
    if(!data)return;
    var type=card.dataset.chart, mode=card.querySelector('select').value, dates=card.querySelector('.stats-dates');
    dates.hidden=mode!=='custom';
    var start=card.querySelector('.stats-start').value,end=card.querySelector('.stats-end').value;
    var rg=range(mode,new Date(),start,end), graph=card.querySelector('.stats-plot'),status=card.querySelector('.stats-status');
    if(!rg){graph.innerHTML='';status.textContent='Geçerli başlangıç ve bitiş tarihlerini seçin.';return;}
    var points=build(data,rg,type);status.textContent=points.length?points.length+' veri noktası':'Seçili dönemde grafik için yeterli veri yok.';
    if(!points.length){graph.innerHTML='';return;}
    if(!isBar(type)){graph.innerHTML=lineMarkup(points,type);return;}
    var max=Math.max.apply(null,points.map(function(p){return p.value;}))||1;
    graph.innerHTML=points.map(function(p){var label=p.date.length===7?p.date:(window.YakitSettings?window.YakitSettings.formatDate(p.date):p.date);var value=format(p.value,type);return '<div class="stats-bar-item" tabindex="0" aria-label="'+esc(label+': '+value)+'"><span class="stats-bar-value">'+esc(value)+'</span><div class="stats-bar-track"><span class="stats-bar-fill" style="height:'+Math.max(2,p.value/max*100).toFixed(2)+'%"></span></div><span class="stats-bar-label">'+esc(label)+'</span></div>';}).join('');
  }
  function goTo(i){var carousel=document.getElementById('stats-carousel');if(!carousel)return;index=Math.max(0,Math.min(definitions.length-1,i));var c=carousel.children[index];if(c)carousel.scrollTo({left:c.offsetLeft-carousel.offsetLeft,behavior:'smooth'});updatePosition();}
  function updatePosition(){var pos=document.getElementById('stats-position');if(pos)pos.textContent=(index+1)+' / '+definitions.length+' · '+definitions[index].title;var prev=document.getElementById('stats-prev'),next=document.getElementById('stats-next');if(prev)prev.disabled=index===0;if(next)next.disabled=index===definitions.length-1;}
  function mount(){
    var carousel=document.getElementById('stats-carousel');if(!carousel||mounted)return;
    carousel.innerHTML=definitions.map(function(d){return '<article class="stats-card" data-chart="'+d.id+'" aria-label="'+esc(d.title)+'"><h3>'+esc(d.title)+'</h3><label class="stats-filter-label">Dönem <select aria-label="'+esc(d.title)+' dönemi">'+opts.map(function(o){return '<option value="'+o[0]+'">'+o[1]+'</option>';}).join('')+'</select></label><div class="stats-dates" hidden><label>Başlangıç<input class="stats-start" type="date"></label><label>Bitiş<input class="stats-end" type="date"></label></div><p class="stats-status" aria-live="polite"></p><div class="stats-plot" tabindex="0" aria-label="'+esc(d.title)+' grafiği"></div><p class="stats-note">'+esc(d.note)+'</p></article>';}).join('');
    carousel.addEventListener('change',function(e){var card=e.target.closest('.stats-card');if(card)draw(card);});
    carousel.addEventListener('scroll',function(){var cards=Array.from(carousel.children),left=carousel.getBoundingClientRect().left;var best=0,dist=Infinity;cards.forEach(function(c,i){var n=Math.abs(c.getBoundingClientRect().left-left);if(n<dist){dist=n;best=i;}});if(index!==best){index=best;updatePosition();}},{passive:true});
    document.getElementById('stats-prev').addEventListener('click',function(){goTo(index-1);});document.getElementById('stats-next').addEventListener('click',function(){goTo(index+1);});mounted=true;updatePosition();
  }
  function render(input){data=input;mount();var c=document.getElementById('stats-carousel');if(c)Array.from(c.children).forEach(draw);}
  window.OktanoteStatsCharts={render:render,goTo:goTo,range:range,build:build,isBar:isBar,lineMarkup:lineMarkup};
})();
