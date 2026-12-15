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
    if(type==='price'&&s&&s.displayToLiters)return value*s.displayToLiters(1);
    if(type==='distance'&&s&&s.kmToDisplay)return s.kmToDisplay(value);
    if(type==='cost-km'&&s&&s.displayToKm)return value*s.displayToKm(1);
    return value;
  }
  function lineMarkup(points,type,style,zoom,viewport,screenHeight,availableHeight,minHeight){
    style=style||'points'; zoom=zoom||1;
    var vals=points.map(function(p){return displayValue(p.value,type);});
    var min=Math.min.apply(null,vals),max=Math.max.apply(null,vals),spread=max-min;
    var padValue=spread?spread*.15:Math.max(Math.abs(max)*.05,.1);
    var lower=Math.max(0,min-padValue),upper=max+padValue,span=upper-lower;
    // Use the available screen height while retaining scrolling on small displays.
    var plotHeight=Number(availableHeight)>0 ? Math.max(Number(minHeight)||110,Math.min(420,Math.round(Number(availableHeight)-292))) : Math.max(220,Math.min(340,Math.round((Number(screenHeight)||735)*0.34)));
    var top=16,bottom=top+plotHeight,svgHeight=bottom+14;
    function numericLabel(v,digits){return window.YakitSettings&&window.YakitSettings.num?window.YakitSettings.num(v,digits):v.toFixed(digits);}
    var ticks=[upper,upper-span/3,upper-span*2/3,lower],digits=2,labels;
    do {labels=ticks.map(function(v){return numericLabel(v,digits);});digits++;} while(new Set(labels).size<labels.length && digits<=7);
    // Leave room for readable axis labels and endpoint dates, then fill the remaining width.
    var left=Math.max(44,Math.max.apply(null,labels.map(function(v){return v.length;}))*5.5+9),right=8;
    var visible=Number(viewport)>0?Number(viewport):280;
    var baseWidth=Math.max(visible,left+right+Math.max(1,points.length-1)*84);
    var width=Math.max(visible,Math.round(baseWidth*zoom));
    var plotEnd=width-right,step=points.length>1?(plotEnd-left)/(points.length-1):0;
    var coords=vals.map(function(v,i){return {x:points.length>1?left+i*step:(left+plotEnd)/2,y:top+(upper-v)/span*plotHeight};});
    var lines=coords.map(function(p){return p.x.toFixed(2)+','+p.y.toFixed(2);}).join(' ');
    var yGrid='';for(var i=0;i<4;i++){var y=top+i*plotHeight/3;yGrid+='<line x1="'+left+'" y1="'+y.toFixed(2)+'" x2="'+plotEnd+'" y2="'+y.toFixed(2)+'" class="stats-grid"/><text x="'+(left-6)+'" y="'+(y+3).toFixed(2)+'" text-anchor="end" class="stats-axis-label">'+esc(labels[i])+'</text>';}
    var xGrid=coords.map(function(p){return '<line x1="'+p.x+'" y1="'+top+'" x2="'+p.x+'" y2="'+bottom+'" class="stats-grid"/>';}).join('');
    var mean=vals.reduce(function(a,b){return a+b;},0)/vals.length, meanY=top+(upper-mean)/span*plotHeight;
    var avg=points.length>1?'<line x1="'+left+'" y1="'+meanY.toFixed(2)+'" x2="'+plotEnd+'" y2="'+meanY.toFixed(2)+'" class="stats-mean"><title>Ortalama: '+esc(numericLabel(mean,2))+'</title></line>':'';
    var path='M '+coords[0].x+' '+coords[0].y.toFixed(2);
    for(var j=1;j<coords.length;j++){var p=coords[j-1],q=coords[j],mid=(p.x+q.x)/2;path+=' C '+mid.toFixed(2)+' '+p.y.toFixed(2)+' '+mid.toFixed(2)+' '+q.y.toFixed(2)+' '+q.x.toFixed(2)+' '+q.y.toFixed(2);}
    var area=style==='area'&&points.length>1?'<polygon class="stats-line-area" points="'+lines+' '+coords[coords.length-1].x+','+bottom+' '+coords[0].x+','+bottom+'"/>':'';
    var stroke=points.length>1?(style==='smooth'?'<path class="stats-line-path" d="'+path+'"/>':'<polyline class="stats-line-path" points="'+lines+'"/>'):'';
    var dots=style==='points'||points.length===1?coords.map(function(p){return '<circle class="stats-line-dot" cx="'+p.x+'" cy="'+p.y.toFixed(2)+'" r="4"/>';}).join(''):'';
    var svg='<svg class="stats-line-svg" width="'+width+'" height="'+svgHeight+'" viewBox="0 0 '+width+' '+svgHeight+'" aria-hidden="true">'+yGrid+xGrid+area+avg+stroke+dots+'</svg>';
    var labels=points.map(function(p,i){var label=window.YakitSettings?window.YakitSettings.formatDate(p.date):p.date;var value=format(p.value,type);return '<div class="stats-line-item'+(i===points.length-1 && points.length>1?' stats-line-item-end':'')+'" style="left:'+coords[i].x+'px" tabindex="0" aria-label="'+esc(label+': '+value)+'"><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></div>';}).join('');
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
    var main=document.querySelector('#app > main'), available=main ? main.clientHeight : 0;
    if (available && !dates.hidden) available-=dates.offsetHeight+10;
    var minHeight=dates.hidden?110:60;
    if(!isBar(type)){graph.innerHTML=lineMarkup(points,type,card.dataset.style,Number(card.dataset.zoom),graph.clientWidth,window.innerHeight,available,minHeight);return;}
    graph.style.setProperty('--stats-zoom',card.dataset.zoom||'1');
    graph.style.setProperty('--stats-height',(available>0 ? Math.max(minHeight,Math.min(420,available-292)) : 220)+'px');
    var max=Math.max.apply(null,points.map(function(p){return p.value;}))||1;
    graph.innerHTML=points.map(function(p){var label=p.date.length===7?p.date:(window.YakitSettings?window.YakitSettings.formatDate(p.date):p.date);var value=format(p.value,type);return '<div class="stats-bar-item" tabindex="0" aria-label="'+esc(label+': '+value)+'"><span class="stats-bar-value">'+esc(value)+'</span><div class="stats-bar-track"><span class="stats-bar-fill" style="height:'+Math.max(2,p.value/max*100).toFixed(2)+'%"></span></div><span class="stats-bar-label">'+esc(label)+'</span></div>';}).join('');
  }
  function goTo(i){var carousel=document.getElementById('stats-carousel');if(!carousel)return;index=Math.max(0,Math.min(definitions.length-1,i));var c=carousel.children[index];if(c)carousel.scrollTo({left:c.offsetLeft-carousel.offsetLeft,behavior:'smooth'});updatePosition();}
  function updatePosition(){
    var tabs=document.getElementById('stats-tabs');if(!tabs)return;
    Array.from(tabs.children).forEach(function(tab,i){tab.setAttribute('aria-selected',String(i===index));tab.tabIndex=i===index?0:-1;});
    var active=tabs.children[index];if(active){var left=active.offsetLeft-tabs.offsetLeft; if(left<tabs.scrollLeft)tabs.scrollLeft=left;else if(left+active.offsetWidth>tabs.scrollLeft+tabs.clientWidth)tabs.scrollLeft=left+active.offsetWidth-tabs.clientWidth;}
  }
  function toolbar(d){
    var modes=isBar(d.id)?'':'<div class="stats-style-controls" role="group" aria-label="Çizgi görünümü"><button type="button" data-style="points" aria-label="Noktalı çizgi" title="Noktalı çizgi" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17 L11 8 L21 13"/><circle cx="3" cy="17" r="2"/><circle cx="11" cy="8" r="2"/><circle cx="21" cy="13" r="2"/></svg></button><button type="button" data-style="area" aria-label="Alan dolgulu çizgi" title="Alan dolgulu çizgi" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18 L9 10 L14 13 L19 6 L22 9 M3 18 L3 21 L22 21 L22 9"/></svg></button><button type="button" data-style="smooth" aria-label="Yumuşak çizgi" title="Yumuşak çizgi" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18 C8 18 8 10 13 11 S18 5 22 6"/></svg></button></div>';
    return '<div class="stats-toolbar">'+modes+'<div class="stats-zoom-controls" role="group" aria-label="Grafik yakınlaştırma"><button type="button" data-zoom="out" aria-label="Uzaklaştır" title="Uzaklaştır">−</button><button type="button" data-zoom="in" aria-label="Yakınlaştır" title="Yakınlaştır">+</button><button type="button" data-zoom="reset" aria-label="Yakınlaştırmayı sıfırla" title="Yakınlaştırmayı sıfırla">1:1</button></div></div>';
  }
  function mount(){
    var carousel=document.getElementById('stats-carousel'),tabs=document.getElementById('stats-tabs');if(!carousel||!tabs||mounted)return;
    tabs.innerHTML=definitions.map(function(d,i){return '<button type="button" id="stats-tab-'+d.id+'" role="tab" aria-controls="stats-panel-'+d.id+'" aria-selected="'+(i===0)+'" tabindex="'+(i===0?0:-1)+'" data-index="'+i+'">'+esc(d.title)+'</button>';}).join('');
    carousel.innerHTML=definitions.map(function(d){return '<article id="stats-panel-'+d.id+'" role="tabpanel" aria-labelledby="stats-tab-'+d.id+'" class="stats-card" data-chart="'+d.id+'" data-style="points" data-zoom="1"><h3>'+esc(d.title)+'</h3><label class="stats-filter-label">Dönem <select aria-label="'+esc(d.title)+' dönemi">'+opts.map(function(o){return '<option value="'+o[0]+'">'+o[1]+'</option>';}).join('')+'</select></label><div class="stats-dates" hidden><label>Başlangıç<input class="stats-start" type="date"></label><label>Bitiş<input class="stats-end" type="date"></label></div><p class="stats-status" aria-live="polite"></p><div class="stats-plot" tabindex="0" aria-label="'+esc(d.title)+' grafiği"></div><details class="stats-details"><summary>Grafik bilgisi</summary><p class="stats-note">'+esc(d.note)+'</p>'+(isBar(d.id)?'':'<p class="stats-note">Noktalar kayıt sırasına göre eşit aralıklarla gösterilir. Kesik çizgi verilerin aritmetik ortalamasıdır.</p>')+'</details>'+toolbar(d)+'</article>';}).join('');
    tabs.addEventListener('click',function(e){var t=e.target.closest('[role="tab"]');if(t)goTo(Number(t.dataset.index));});
    tabs.addEventListener('keydown',function(e){if(!e.target.matches('[role="tab"]'))return;var n=Number(e.target.dataset.index);if(e.key==='ArrowRight')n=Math.min(n+1,definitions.length-1);else if(e.key==='ArrowLeft')n=Math.max(n-1,0);else if(e.key==='Home')n=0;else if(e.key==='End')n=definitions.length-1;else return;e.preventDefault();goTo(n);tabs.children[n].focus();});
    carousel.addEventListener('change',function(e){var card=e.target.closest('.stats-card');if(card)draw(card);});
    carousel.addEventListener('click',function(e){var button=e.target.closest('button'),card=e.target.closest('.stats-card');if(!button||!card)return;
      if(button.dataset.style){card.dataset.style=button.dataset.style;card.querySelectorAll('[data-style]').forEach(function(b){b.setAttribute('aria-pressed',String(b===button));});draw(card);}
      if(button.dataset.zoom){var z=Number(card.dataset.zoom)||1;z=button.dataset.zoom==='reset'?1:button.dataset.zoom==='in'?Math.min(2,z+.25):Math.max(.75,z-.25);card.dataset.zoom=String(z);draw(card);}
    });
    carousel.addEventListener('scroll',function(){var cards=Array.from(carousel.children),left=carousel.getBoundingClientRect().left;var best=0,dist=Infinity;cards.forEach(function(c,i){var n=Math.abs(c.getBoundingClientRect().left-left);if(n<dist){dist=n;best=i;}});if(index!==best){index=best;updatePosition();}},{passive:true});
    window.addEventListener('resize',function(){if(data)Array.from(carousel.children).forEach(draw);});
    mounted=true;updatePosition();
  }
  function render(input){data=input;mount();var c=document.getElementById('stats-carousel');if(c)Array.from(c.children).forEach(draw);}
  window.OktanoteStatsCharts={render:render,goTo:goTo,range:range,build:build,isBar:isBar,lineMarkup:lineMarkup};
})();
