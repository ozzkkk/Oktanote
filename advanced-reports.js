/* Oktanote v12.9.39 — Gelişmiş raporlar */
(function () {
  'use strict';
  var latest = null;
  function pad(n){return String(n).padStart(2,'0');}
  function localKey(d){return window.OktanoteDate.toDateKey(d);}
  function today(){return window.OktanoteDate.todayKey();}
  function monthKey(d){return d.getFullYear()+'-'+pad(d.getMonth()+1);}
  function addDays(key,days){var d=window.OktanoteDate.parseDateKey(key);d.setDate(d.getDate()+days);return window.OktanoteDate.toDateKey(d);}
  function rangeFor(mode){
    var now=new Date(),start='',end='';
    if(mode==='year'){var y=Number(document.getElementById('report-year').value)||now.getFullYear();start=y+'-01-01';end=y+'-12-31';}
    else if(mode==='custom'){start=document.getElementById('report-start').value;end=document.getElementById('report-end').value;}
    else {var m=document.getElementById('report-month').value||monthKey(now),p=m.split('-'),d=new Date(Number(p[0]),Number(p[1]),0);start=m+'-01';end=m+'-'+pad(d.getDate());}
    if(start&&end&&start>end){var t=start;start=end;end=t;}
    return {start:start,end:end};
  }
  function previousRange(r,mode){
    if(!r.start||!r.end)return {start:'',end:''};
    if(mode==='month'){var d=window.OktanoteDate.parseDateKey(window.OktanoteDate.addMonths(r.start,-1));var y=d.getFullYear(),m=d.getMonth()+1,last=new Date(y,m,0).getDate();return {start:y+'-'+pad(m)+'-01',end:y+'-'+pad(m)+'-'+pad(last)};}
    if(mode==='year'){var y=Number(r.start.slice(0,4))-1;return {start:y+'-01-01',end:y+'-12-31'};}
    var days=window.OktanoteDate.daysBetween(r.start,r.end)+1;
    var end=addDays(r.start,-1);return {start:addDays(end,-days+1),end:end};
  }
  function sum(a,fn){return a.reduce(function(s,x){return s+(Number(fn(x))||0);},0);}
  function displayDate(v){return window.YakitSettings ? window.YakitSettings.formatDate(v) : String(v || '');}
  function money(v){var s=window.YakitSettings;return s&&s.money?s.money(v):new Intl.NumberFormat('tr-TR',{style:'currency',currency:(s&&s.get?s.get().currency:'TRY')}).format(v);}
  function setMode(mode){
    var m=document.getElementById('report-period-mode');if(m)m.value=mode;
    document.getElementById('report-month-wrap').classList.toggle('hidden',mode!=='month');
    document.getElementById('report-year-wrap').classList.toggle('hidden',mode!=='year');
    document.getElementById('report-custom-wrap').classList.toggle('hidden',mode!=='custom');
    render();
  }
  function render(input){
    if(input)latest=input;if(!latest)return;
    var mode=document.getElementById('report-period-mode');if(!mode)return;
    if(!document.getElementById('report-month').value)document.getElementById('report-month').value=monthKey(new Date());
    if(!document.getElementById('report-year').value)document.getElementById('report-year').value=new Date().getFullYear();
    if(!document.getElementById('report-start').value)document.getElementById('report-start').value=localKey(new Date(new Date().getFullYear(),new Date().getMonth(),1));
    if(!document.getElementById('report-end').value)document.getElementById('report-end').value=today();
    var r=rangeFor(mode.value);
    if(!r.start||!r.end){document.getElementById('report-period-label').textContent='Lütfen başlangıç ve bitiş tarihlerini seçin.';document.getElementById('report-period-summary').innerHTML='';document.getElementById('report-period-comparison').textContent='Karşılaştırma için geçerli bir tarih aralığı seçin.';return;}
    var prev=previousRange(r,mode.value);
    function pick(a,rg){return a.filter(function(x){var d=String(x.date||'');return d>=rg.start&&d<=rg.end;});}
    var fuel=pick(latest.refuels||[],r),other=pick(latest.expenses||[],r),pf=pick(latest.refuels||[],prev),po=pick(latest.expenses||[],prev);
    var fuelTotal=sum(fuel,function(x){return x.totalCost;}),otherTotal=sum(other,function(x){return x.amount;}),total=fuelTotal+otherTotal;
    var prevTotal=sum(pf,function(x){return x.totalCost;})+sum(po,function(x){return x.amount;});
    var liters=sum(fuel,function(x){return x.liters;}),diff=total-prevTotal,pct=prevTotal>0?diff/prevTotal*100:null;
    document.getElementById('report-period-label').textContent=displayDate(r.start)+' – '+displayDate(r.end)+' · '+((latest.vehicle&&latest.vehicle.name)||'Seçili araç');
    var printPeriod=document.getElementById('report-print-period');if(printPeriod)printPeriod.textContent=((latest.vehicle&&latest.vehicle.name)||'Seçili araç')+' · '+displayDate(r.start)+' – '+displayDate(r.end);
    function tile(title,value,sub){return '<div class="rounded-xl border border-slate-100 bg-white p-3"><div class="text-[10px] font-semibold text-slate-400">'+title+'</div><div class="mt-1 text-base font-bold text-slate-800">'+value+'</div><div class="mt-0.5 text-[10px] text-slate-500">'+sub+'</div></div>';}
    var volume=liters.toFixed(2).replace('.',',')+' L';
    document.getElementById('report-period-summary').innerHTML=tile('Yakıt gideri',money(fuelTotal),fuel.length+' dolum · '+volume)+tile('Diğer giderler',money(otherTotal),other.length+' kayıt')+tile('Toplam harcama',money(total),'Seçili dönem')+tile('Önceki dönem',money(prevTotal),displayDate(prev.start)+' – '+displayDate(prev.end));
    var trend=prevTotal>0?(diff>0?'artış':diff<0?'azalış':'değişim yok'):(total>0?'önceki dönemde kayıt yok':'harcama yok');
    document.getElementById('report-period-comparison').innerHTML='<div class="font-semibold text-slate-700">Önceki eşdeğer dönem karşılaştırması</div><div class="flex items-center justify-between gap-2"><span>Harcama farkı</span><strong>'+money(Math.abs(diff))+' '+(diff>0?'artış':diff<0?'azalış':'')+'</strong></div><div class="flex items-center justify-between gap-2"><span>Değişim</span><strong>'+(pct===null?trend:((pct>0?'+':'')+pct.toFixed(1).replace('.',',')+'% · '+trend))+'</strong></div><div class="text-[10px] text-slate-400">Karşılaştırma aralığı: '+displayDate(prev.start)+' – '+displayDate(prev.end)+'</div>';
    latest.filtered={refuels:fuel,expenses:other,range:r,previous:prev,totals:{fuel:fuelTotal,other:otherTotal,total:total,previous:prevTotal}};
    renderWidgets(r);
    renderCharts(fuel,other,r,mode.value);
  }
  function widgetMetrics(data, range, currency) {
    var refuels=Array.isArray(data.refuels)?data.refuels:[], expenses=Array.isArray(data.expenses)?data.expenses:[];
    var reminders=Array.isArray(data.reminders)?data.reminders:[];
    function inRange(date,rg){return typeof date==='string' && date>=rg.start && date<=rg.end;}
    // 2026 tahminleri: görseldeki 95 oktan ÖTV ve kullanıcının seçtiği
    // Vergiler.tr motorin değeri. Bunlar canlı olarak güncellenmez.
    var rates={'Kurşunsuz 95':14.8277,'Motorin (Dizel)':12};
    var fuel2026=refuels.filter(function(x){return inRange(x.date,range) && String(x.date).slice(0,4)==='2026';});
    var supported=fuel2026.filter(function(x){return Object.prototype.hasOwnProperty.call(rates,x.fuelType);});
    var otherFuelCount=fuel2026.length-supported.length;
    var taxRecords=supported.filter(function(x){
      var liters=Number(x.liters),total=Number(x.totalCost);
      return Number.isFinite(liters) && liters>0 && Number.isFinite(total) && total>0 && total/liters>=rates[x.fuelType]*1.20;
    });
    var missingTaxCount=supported.length-taxRecords.length;
    var taxTotal=taxRecords.reduce(function(total,r){return total+Number(r.liters)*rates[r.fuelType]+Number(r.totalCost)/6;},0);
    var selected=supported.filter(function(x){return x.odometer!==null && x.odometer!=='' && x.odometer!==undefined && Number.isFinite(Number(x.odometer)) && Number(x.odometer)>=0;})
      .slice().sort(function(a,b){return String(a.date).localeCompare(String(b.date)) || Number(a.odometer)-Number(b.odometer);});
    var distance=null;
    if(!otherFuelCount && !missingTaxCount && selected.length===supported.length && selected.length>=2 && selected.every(function(r,i){return i===0 || Number(r.odometer)>=Number(selected[i-1].odometer);})) {
      var delta=Number(selected[selected.length-1].odometer)-Number(selected[0].odometer);
      if(delta>0) distance=delta;
    }
    var taxCurrencyOk=!currency || currency==='TRY';
    var year=String(range.end||'').slice(0,4), yearRange={start:year+'-01-01',end:year+'-12-31'};
    var annualFuel=refuels.filter(function(x){return inRange(x.date,yearRange);});
    var annualOther=expenses.filter(function(x){return inRange(x.date,yearRange);});
    // Her aralığın başlangıç dolumu da dönemin içinde olmalı; kısmi dolumlar
    // mevcut tam depo analizinde bir sonraki tam doluma dahildir.
    var ordered=refuels.slice().sort(function(a,b){return Number(a.odometer)-Number(b.odometer) || String(a.date||'').localeCompare(String(b.date||''));});
    var starts=new Map(), base=null;
    ordered.forEach(function(r){if(r.fullTank!==false){if(base) starts.set(r.id,base);base=r;}});
    var ends=new Map(refuels.map(function(r){return [r.id,r];}));
    var valid=(data.intervals||[]).filter(function(iv){var start=starts.get(iv.endId),end=ends.get(iv.endId);return start && end && inRange(start.date,range) && inRange(end.date,range) && start.date <= end.date && Number.isFinite(iv.km) && iv.km>0 && Number.isFinite(iv.liters) && iv.liters>0;});
    var totalKm=sum(valid,function(x){return x.km;}), totalLiters=sum(valid,function(x){return x.liters;});
    var maintenanceExpenses=expenses.filter(function(x){return x.category==='Bakım / Servis' && inRange(x.date,range);}).slice().sort(function(a,b){return String(b.date).localeCompare(String(a.date));});
    var completed=reminders.filter(function(x){return ['oil','service','maintenance'].indexOf(x.type)!==-1 && inRange(x.lastDoneDate,range);}).slice().sort(function(a,b){return String(b.lastDoneDate).localeCompare(String(a.lastDoneDate));});
    return {distance:distance,taxTotal:taxTotal,taxCount:taxRecords.length,taxLiters:sum(taxRecords,function(x){return x.liters;}),taxCurrencyOk:taxCurrencyOk,otherFuelCount:otherFuelCount,missingTaxCount:missingTaxCount,year:year,annualFuel:annualFuel,annualOther:annualOther,
      annualFuelCost:sum(annualFuel,function(x){return x.totalCost;}),annualOtherCost:sum(annualOther,function(x){return x.amount;}),
      annualLiters:sum(annualFuel,function(x){return x.liters;}),intervalCount:valid.length,efficiency:totalKm>0 ? totalLiters/totalKm*100 : null,
      efficiencyKm:totalKm,maintenanceExpenses:maintenanceExpenses,completed:completed};
  }
  function renderWidgets(range) {
    var host=document.getElementById('report-widgets'); if(!host || !latest)return;
    var S=window.YakitSettings,esc=window.OktanoteEscape;
    var m=widgetMetrics(latest,range,S && S.get ? S.get().currency : 'TRY');
    function distance(v){return S ? S.distance(v,0) : Math.round(v)+' km';}
    function volume(v){return S ? S.volume(v,2) : Number(v).toFixed(2)+' L';}
    function line(label,value){return '<div class="report-widget-line"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';}
    function box(title,content){return '<article class="report-widget"><h3>'+esc(title)+'</h3>'+content+'</article>';}
    var taxValue=m.taxCurrencyOk && m.taxCount && m.distance ? money(m.taxTotal/(S ? S.kmToDisplay(m.distance) : m.distance))+' / '+(S ? S.distanceLabel() : 'km') : '—';
    var taxNote=!m.taxCurrencyOk ? 'Hesaplama için para birimi TL olmalıdır.' : !m.taxCount ? 'Seçili dönemde hesaplanabilir 2026 benzin 95 veya motorin dolumu yok.' : m.missingTaxCount || m.otherFuelCount ? 'Eksik veya geçersiz litre/tutar, desteklenmeyen veya bilinmeyen yakıt türü var; sonuç hesaplanmadı.' : !m.distance ? 'En az iki dolum ve artan, geçerli sayaç değerleri gerekir.' : 'Mesafe, seçili dönemdeki 2026 dolumlarının ilk ve son sayaç farkıdır; ilk dolumun vergisi dahildir.';
    var tax=box('Yakıt vergisi / '+(S ? S.distanceLabel() : 'km'),line('Tahmini vergi / mesafe',taxValue)+'<p>'+esc(taxNote)+'</p><p>2026 tahmini: Kurşunsuz 95 için 14,8277 TL/L, motorin için 12 TL/L ÖTV ve pompa fiyatına dahil %20 KDV. Bu sabit değerler tüm 2026 için kullanılır, otomatik güncellenmez; gerçek tutarlar değişmiş olabilir. MTV dahil değildir.</p><p>Motorin kaynağı: <a href="https://vergiler.tr/akaryakit-vergi-payi" target="_blank" rel="noopener noreferrer">Vergiler.tr</a> (12 TL/L, 12.12.2026 tarihinde kontrol edildi).</p>');
    var annual=box('Yıllık özet', '<p>'+esc(m.year)+' · seçili dönemin bitiş yılı</p>'+line('Yakıt',money(m.annualFuelCost))+line('Diğer giderler',money(m.annualOtherCost))+line('Toplam',money(m.annualFuelCost+m.annualOtherCost))+line('Alınan yakıt',volume(m.annualLiters))+'<p>'+m.annualFuel.length+' dolum · '+m.annualOther.length+' diğer gider kaydı</p>');
    var efficiency=box('Yakıt verimliliği',line('Ortalama tüketim',m.efficiency===null ? '—' : (S ? S.consumption(m.efficiency,1) : m.efficiency.toFixed(1)+' L/100km'))+'<p>'+(m.intervalCount ? esc(String(m.intervalCount)+' tam depo aralığı · '+distance(m.efficiencyKm)) : 'Seçili dönemin tamamında geçerli tam depo aralığı yok.')+'</p><p>Mesafeye göre ağırlıklı; başlangıcı ve bitişi dönem içinde olan tam depo aralıkları kullanılır.</p>');
    var details=m.maintenanceExpenses.slice(0,5).map(function(x){return line(displayDate(x.date),money(Number(x.amount)||0));}).join('');
    var done=m.completed.slice(0,5).map(function(x){return line(displayDate(x.lastDoneDate),String(x.title||'Bakım'));}).join('');
    var maintenance=box('Bakım geçmişi', '<p>Seçili dönemdeki bakım / servis giderleri</p>'+(details || '<p>Bakım gideri kaydı yok.</p>')+ (m.maintenanceExpenses.length>5 ? '<p>Son 5 kayıt gösteriliyor.</p>' : '') + '<p>Tamamlanan bakım hatırlatıcıları (son tamamlanma)</p>'+(done||'<p>Tamamlanan bakım hatırlatıcısı yok.</p>')+(m.completed.length>5 ? '<p>Son 5 kayıt gösteriliyor.</p>' : ''));
    host.innerHTML=tax+annual+efficiency+maintenance;
  }
  function renderCharts(fuel,other,range,mode){
    var charts=window.YakitCharts;
    if(!charts)return;
    var refuelById=new Map((latest.refuels||[]).map(function(r){return [r.id,r];}));
    var intervals=(latest.intervals||[]).filter(function(iv){
      var r=refuelById.get(iv.endId);
      return r&&r.date>=range.start&&r.date<=range.end&&isFinite(iv.l100);
    }).map(function(iv){
      var r=refuelById.get(iv.endId),s=window.YakitSettings;
      return {date:r.date,value:s&&s.consumptionFromL100?s.consumptionFromL100(iv.l100):iv.l100};
    }).sort(function(a,b){return a.date.localeCompare(b.date);});
    var price=fuel.filter(function(r){return Number(r.pricePerLiter)>0;}).map(function(r){
      var s=window.YakitSettings;
      return {date:r.date,value:s&&s.litersToDisplay?Number(r.pricePerLiter)/(s.litersToDisplay(1)||1):Number(r.pricePerLiter)};
    }).sort(function(a,b){return a.date.localeCompare(b.date);});
    var consEl=document.getElementById('report-chart-consumption');
    var priceEl=document.getElementById('report-chart-price');
    var costsEl=document.getElementById('report-chart-costs');
    if(consEl)consEl.innerHTML=charts.lineChart({id:'report-svg-consumption',points:intervals,color:'#059669',unit:window.YakitSettings&&window.YakitSettings.consumptionLabel?window.YakitSettings.consumptionLabel():'L/100km',title:'Yakıt tüketimi',fmt:charts.consFmt,emptyText:'Bu dönemde tüketim grafiği için yeterli tam depo aralığı yok.'});
    if(priceEl)priceEl.innerHTML=charts.lineChart({id:'report-svg-price',points:price,color:'#2563eb',unit:(window.YakitSettings&&window.YakitSettings.currencySymbol?window.YakitSettings.currencySymbol():'₺')+'/'+(window.YakitSettings&&window.YakitSettings.volumeLabel?window.YakitSettings.volumeLabel():'L'),title:'Yakıt fiyatı',fmt:charts.priceFmt,emptyText:'Bu dönemde fiyat grafiği için en az iki dolum gerekir.'});
    if(costsEl){
      var dayCount=window.OktanoteDate.daysBetween(range.start,range.end)+1,daily=mode==='month'||(mode==='custom'&&dayCount<=62),buckets=new Map();
      function bucketKey(date){return daily?date:String(date||'').slice(0,7);}
      function ensure(key){
        if(!buckets.has(key)){var label=daily?key.slice(8,10)+'/'+key.slice(5,7):key.slice(5,7);buckets.set(key,{key:key,label:label,fuel:0,other:0});}
        return buckets.get(key);
      }
      fuel.forEach(function(r){var b=ensure(bucketKey(r.date));b.fuel+=Number(r.totalCost)||0;});
      other.forEach(function(r){var b=ensure(bucketKey(r.date));b.other+=Number(r.amount)||0;});
      var bars=Array.from(buckets.values()).sort(function(a,b){return a.key.localeCompare(b.key);});
      costsEl.innerHTML=charts.barChart({id:'report-svg-costs',bars:bars,title:'Dönemsel giderler',emptyText:'Seçilen dönemde gider kaydı bulunmuyor.'});
      if(bars.length)costsEl.insertAdjacentHTML('beforeend','<div class="flex flex-wrap gap-3 text-[10px] text-slate-500"><span><b class="inline-block w-2 h-2 rounded-sm bg-slate-900 mr-1"></b>Yakıt</span><span><b class="inline-block w-2 h-2 rounded-sm bg-amber-500 mr-1"></b>Diğer giderler</span></div>');
    }
  }
  function getFiltered(){return latest&&latest.filtered?latest.filtered:null;}
  window.YakitAdvancedReports={widgetMetrics:widgetMetrics,render:render,refresh:function(){render();},changeMode:setMode,getFiltered:getFiltered};
  document.addEventListener('DOMContentLoaded',function(){var mode=document.getElementById('report-period-mode');if(mode)setMode(mode.value||'month');});
})();