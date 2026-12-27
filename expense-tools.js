/* Maliyet kaydı: onay gerektiren tekrarlar, fotoğraflar ve bağlı hatırlatıcılar. */
(function(){
  'use strict';
  var staged=[], selectedSeries=null, session=0, photoRender=0, busy=false;
  function el(id){return document.getElementById(id);}
  function checked(name){var n=document.querySelector('input[name="'+name+'"]:checked');return n?n.value:'';}
  function daysBefore(key,days){var d=window.OktanoteDate.parseDateKey(key);if(!Number.isFinite(d.getTime()))return '';d.setDate(d.getDate()-days);return window.OktanoteDate.toDateKey(d);}
  function optionalNumber(id){var x=el(id).value.trim();return x===''?null:Number(x);}
  function displayKm(n){return window.YakitSettings?window.YakitSettings.kmToDisplay(n):n;}
  function fromKm(n){return window.YakitSettings?window.YakitSettings.displayToKm(n):n;}
  function text(x){return window.OktanoteEscape(x==null?'':String(x));}
  function reset(){cancel();selectedSeries=null;var unit=distLabel();el('expense-odometer-label').textContent='Sayaç ('+unit+')';el('expense-reminder-km-label').textContent='Hedef sayaç ('+unit+')';el('expense-reminder-before-km-label').textContent='Kayıtlı sayaçtan kaç '+unit+' önce?';el('expense-repeat-km-label').textContent='Tekrarlayan '+unit+' aralığı';el('expense-repeat').disabled=false;el('expense-photo-files').value='';el('expense-odometer').value='';el('expense-repeat').value='once';el('expense-reminder-enabled').checked=false;el('expense-reminder-date').value='';el('expense-reminder-km').value='';el('expense-reminder-days').value='';el('expense-reminder-before-km').value='';el('expense-repeat-km').value='';document.querySelector('input[name="expense-reminder-frequency"][value="once"]').checked=true;document.querySelector('input[name="expense-reminder-mode"][value="fixed"]').checked=true;update();renderPhotos();}
  function cancel(){session++;photoRender++;var ids=staged.map(refToId);staged=[];ids.forEach(function(id){sessionAddedPhotoIds.delete(id);revokePhotoUrl(id);});if(ids.length)idbDeletePhotos(ids).catch(function(e){console.warn('Fotoğraf temizlenemedi',e);});busy=false;var btn=el('expense-save');if(btn)btn.disabled=false;}
  function saved(){staged.forEach(function(ref){sessionAddedPhotoIds.delete(refToId(ref));});staged=[];selectedSeries=null;session++;}
  function update(){
    var enabled=el('expense-reminder-enabled').checked, mode=checked('expense-reminder-mode'), repeat=checked('expense-reminder-frequency')==='repeat';
    el('expense-reminder-fields').classList.toggle('hidden',!enabled);
    el('expense-reminder-fixed').classList.toggle('hidden',mode!=='fixed');
    el('expense-reminder-before').classList.toggle('hidden',mode!=='before');
    var kmValue=mode==='fixed'?el('expense-reminder-km').value:el('expense-reminder-before-km').value;
    el('expense-repeat-km-box').classList.toggle('hidden',!enabled||!repeat||kmValue.trim()==='');
    var repeatRadio=document.querySelector('input[name="expense-reminder-frequency"][value="repeat"]');
    repeatRadio.disabled=el('expense-repeat').value==='once';
    if(repeatRadio.disabled && repeat){document.querySelector('input[name="expense-reminder-frequency"][value="once"]').checked=true;el('expense-repeat-km-box').classList.add('hidden');}
  }
  async function validatePhoto(blob){
    if(typeof createImageBitmap==='function'){
      var bmp=await createImageBitmap(blob);try{if(!bmp.width||!bmp.height)throw new Error('Resim geçersiz');}finally{if(bmp.close)bmp.close();}return;
    }
    var url=URL.createObjectURL(blob);
    try{await new Promise(function(resolve,reject){var image=new Image();var timer=setTimeout(function(){reject(new Error('Resim doğrulanamadı'));},10000);image.onload=function(){clearTimeout(timer);if(image.naturalWidth&&image.naturalHeight)resolve();else reject(new Error('Resim geçersiz'));};image.onerror=function(){clearTimeout(timer);reject(new Error('Resim geçersiz'));};image.src=url;});}finally{URL.revokeObjectURL(url);}
  }
  async function photos(event){
    var files=Array.from(event.target.files||[]),token=session;event.target.value='';if(!files.length||busy)return;
    busy=true;el('expense-save').disabled=true;showToast('Resimler işleniyor...');
    try{await YakitApp.waitForPhotoInit();for(var file of files){
      if(!['image/jpeg','image/png','image/webp','image/avif'].includes(file.type)){showToast('Desteklenmeyen resim türü');continue;}
      try{var image=await compressImage(file);if(!image.blob || !image.blob.size || image.blob.size>15*1024*1024)throw new Error('Resim 15 MB sınırını aşıyor');
        await validatePhoto(image.blob);
        var id=window.crypto&&window.crypto.randomUUID?'p'+window.crypto.randomUUID():newPhotoId();await idbPutPhoto(id,image.blob,{width:image.width,height:image.height,originalName:file.name||''});
        if(token!==session){await idbDeletePhotos([id]);continue;}
        staged.push(IDB_PREFIX+id);sessionAddedPhotoIds.add(id);await renderPhotos();
      }catch(e){console.warn('Maliyet resmi eklenemedi',e);showToast('Resim eklenemedi: '+(e.message||'saklama hatası'));}
    }}finally{if(token===session){busy=false;el('expense-save').disabled=false;}}
  }
  async function renderPhotos(){var box=el('expense-photo-preview');box.replaceChildren();var token=session,version=++photoRender;for(var ref of staged.slice()){var url=await resolvePhotoUrl(ref);if(token!==session||version!==photoRender)return;var b=document.createElement('button');b.type='button';b.className='expense-photo-thumb';b.setAttribute('aria-label','Resmi kaldır');var img=document.createElement('img');img.src=url;img.alt='Eklenen resim';b.appendChild(img);var x=document.createElement('span');x.textContent='×';b.appendChild(x);b.addEventListener('click',function(reference){return function(){var i=staged.indexOf(reference);if(i<0)return;staged.splice(i,1);var id=refToId(reference);sessionAddedPhotoIds.delete(id);revokePhotoUrl(id);idbDeletePhotos([id]).catch(console.warn);renderPhotos();};}(ref));box.appendChild(b);}}
  function read(){
    if(busy)return {error:'Resimlerin işlenmesini bekleyin.'};
    var date=el('expense-date').value;if(!window.OktanoteDate.toDateKey(date))return {error:'Geçerli maliyet tarihi girin.'};
    var odometer=optionalNumber('expense-odometer');if(odometer!==null&&(!Number.isFinite(odometer)||odometer<0))return {error:'Geçerli sayaç değeri girin.'};
    var repeat=el('expense-repeat').value, months=repeat==='monthly'?1:repeat==='yearly'?12:0;
    var out={odometer:odometer===null?null:fromKm(odometer),photos:staged.slice(),months:months,series:selectedSeries,reminder:null};
    if(!el('expense-reminder-enabled').checked)return out;
    var mode=checked('expense-reminder-mode'),frequency=checked('expense-reminder-frequency');
    if(frequency==='repeat'&&!months)return {error:'Her tekrar için aylık veya yıllık yinelenme seçin.'};
    var dueDate='',dueKm=null,leadDays=null,leadKm=null;
    if(mode==='fixed'){
      dueDate=el('expense-reminder-date').value;
      var v=optionalNumber('expense-reminder-km');
      if(v!==null){if(!Number.isFinite(v)||v<=0)return {error:'Hatırlatma sayacı pozitif olmalı.'};dueKm=fromKm(v);}
    }else{
      leadDays=optionalNumber('expense-reminder-days');leadKm=optionalNumber('expense-reminder-before-km');
      if(leadDays!==null&&(!Number.isInteger(leadDays)||leadDays<0))return {error:'Önceden hatırlatma günü geçersiz.'};
      if(leadKm!==null&&(!Number.isFinite(leadKm)||leadKm<0))return {error:'Önceden hatırlatma mesafesi geçersiz.'};
      if(leadDays!==null)dueDate=daysBefore(date,leadDays);
      if(leadKm!==null){if(out.odometer===null)return {error:'Km öncesi uyarı için maliyet sayacını girin.'};leadKm=fromKm(leadKm);dueKm=out.odometer-leadKm;if(dueKm<=0&&frequency!=='repeat')return {error:'Hatırlatma sayacı sıfırdan büyük olmalı.'};}
    }
    if(dueDate&&!window.OktanoteDate.toDateKey(dueDate))return {error:'Hatırlatma tarihi geçersiz.'};
    if(!dueDate&&dueKm===null)return {error:'Hatırlatma için tarih veya sayaç hedefi girin.'};
    var interval=optionalNumber('expense-repeat-km');
    if(frequency==='repeat'&&dueKm!==null&&(!Number.isFinite(interval)||interval<=0))return {error:'Tekrarlayan hatırlatıcı için km aralığını girin.'};
    var intervalKm=interval?fromKm(interval):null;
    // Kaydedilen maliyet zaten gerçekleşti; her tekrardaki ilk ön uyarı bir sonraki döneme aittir.
    if(frequency==='repeat'&&mode==='before'){
      if(leadDays!==null)dueDate=daysBefore(window.OktanoteDate.addMonths(date,months),leadDays);
      if(leadKm!==null){dueKm=out.odometer+intervalKm-leadKm;if(dueKm<=0)return {error:'Hatırlatma sayacı sıfırdan büyük olmalı.'};}
    }
    out.reminder={mode:mode,frequency:frequency,dueDate:dueDate,dueKm:dueKm,leadDays:leadDays,leadKm:leadKm,intervalKm:intervalKm};
    return out;
  }
  function apply(draft,expense,extra){
    expense.odometer=extra.odometer;expense.photos=extra.photos;
    if(extra.series){
      var root=draft.expenses.find(function(x){return x.id===extra.series.id&&x.vehicleId===expense.vehicleId;});
      if(!root||!root.series||!root.series.active||root.series.nextDate!==extra.series.date)throw new Error('Tekrar kaydı değişti; listeyi yenileyin.');
      if(root.series.nextDate>window.OktanoteDate.todayKey())throw new Error('Tekrar zamanı henüz gelmedi.');
      expense.seriesParentId=root.id;expense.seriesOccurrenceDate=root.series.nextDate;
      var rule=root.series;rule.nextIndex++;rule.nextDate=window.OktanoteDate.addMonths(rule.anchorDate,rule.nextIndex*rule.intervalMonths);
      if(rule.reminderId){var r=draft.reminders.find(function(x){return x.id===rule.reminderId;});
        if(r&&rule.reminderFrequency==='repeat'){
          r.dueDate=rule.reminderMode==='before'&&rule.leadDays!==null?daysBefore(rule.nextDate,rule.leadDays):(rule.reminderDate?window.OktanoteDate.addMonths(rule.reminderDate,(rule.nextIndex-1)*rule.intervalMonths):'');
          if(r.dueKm!=null&&rule.kmInterval)r.dueKm+=rule.kmInterval;
          r.done=false;delete r.completedAt;
        }
      }
      return;
    }
    if(extra.months){expense.series={active:true,anchorDate:expense.date,intervalMonths:extra.months,nextIndex:1,nextDate:window.OktanoteDate.addMonths(expense.date,extra.months)};}
    if(extra.reminder){
      var info=extra.reminder;
      if(!Array.isArray(draft.reminders))draft.reminders=[];
      var reminder={id:window.YakitDataSafety.createId('m',draft.reminders),vehicleId:expense.vehicleId,type:'custom',title:'Maliyet: '+expense.category,dueDate:info.dueDate,dueKm:info.dueKm,intervalKm:null,intervalMonths:null,note:expense.note||'',done:false,createdAt:new Date().toISOString(),expenseId:expense.id};
      draft.reminders.push(reminder);expense.reminderId=reminder.id;
      if(expense.series){Object.assign(expense.series,{reminderId:reminder.id,reminderFrequency:info.frequency,reminderMode:info.mode,reminderDate:info.dueDate,leadDays:info.leadDays,kmInterval:info.intervalKm});}
    }
  }
  function dueItems(){var state=YakitApp.getState(),today=window.OktanoteDate.todayKey();return state.expenses.filter(function(e){return e.vehicleId===state.activeVehicleId&&e.series&&e.series.active&&e.series.nextDate&&e.series.nextDate<=today;}).sort(function(a,b){return a.series.nextDate.localeCompare(b.series.nextDate);});}
  function renderDue(id){var box=el(id);if(!box)return;var due=dueItems();if(!due.length){box.innerHTML='';return;}box.innerHTML='<div class="expense-due-panel"><strong>Onay bekleyen maliyetler</strong><p>Onaylanmadıkça toplamlarınıza eklenmez.</p>'+due.map(function(e){return '<div><span>'+text(e.category)+' · '+text(fmtDate(e.series.nextDate))+' · '+text(formatCurrency(e.amount))+'</span><button type="button" data-expense-confirm="'+text(e.id)+'">Maliyeti onayla</button></div>';}).join('')+'</div>';}
  function renderList(){var box=el('expenses-list-body'),st=YakitApp.getState();if(!box)return;renderDue('expense-due-list');var legacy=el('expense-legacy-recurring'),rules=(st.recurring||[]).filter(function(r){return r.vehicleId===st.activeVehicleId;});if(legacy)legacy.innerHTML=rules.length?'<div class="expense-due-panel">Eski otomatik tekrarlarınız mevcut. <button type="button" data-legacy-recurring>Otomatik tekrarları yönet</button></div>':'';var items=st.expenses.filter(function(e){return e.vehicleId===st.activeVehicleId;}).slice().sort(function(a,b){return String(b.date||'').localeCompare(String(a.date||''));});if(!items.length){box.innerHTML='<div class="rounded-2xl bg-white border border-slate-100 p-5 text-center text-sm text-slate-500">Henüz maliyet kaydı yok.</div>';return;}
    box.innerHTML=items.map(function(e){
      var id=text(e.id);
      var imgs=(Array.isArray(e.photos)?e.photos:[]).map(function(ref,i){return '<button type="button" class="expense-stored-photo" data-expense-photo="'+id+'" data-photo-index="'+i+'"><img alt="Maliyet resmi" data-expense-image="'+id+'" data-photo-index="'+i+'"><span>Resim</span></button>';}).join('');
      var series=e.series&&e.series.active?'<div class="text-[11px] text-slate-500">'+(e.series.intervalMonths===1?'Aylık':'Yıllık')+' · sonraki: '+text(fmtDate(e.series.nextDate))+' <button type="button" class="text-rose-600 underline" data-expense-stop="'+id+'">Tekrarı durdur</button></div>':'';
      var menu='<div class="refuel-menu-wrap expense-menu"><button type="button" class="refuel-menu-trigger" data-expense-menu-trigger aria-label="Maliyet işlemleri" aria-expanded="false" aria-haspopup="true"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>'+
        '<div class="refuel-menu-options" data-expense-menu-options hidden><button type="button" data-expense-detail="'+id+'">Ayrıntılar</button><button type="button" data-expense-edit="'+id+'">Düzenle</button><button type="button" data-expense-delete="'+id+'">Sil</button></div></div>';
      return '<article class="expense-card rounded-2xl bg-white border border-slate-100 shadow-sm p-4 space-y-1"><div class="flex items-center justify-between gap-3"><div class="font-semibold text-sm text-slate-800">'+text(e.category||'Maliyet')+'</div><div class="expense-card-actions"><div class="font-bold text-sm text-slate-800">'+text(formatCurrency(e.amount))+'</div>'+menu+'</div></div><div class="text-[11px] text-slate-400">'+text(fmtDate(e.date||''))+(e.odometer!=null?' · '+text(fmtDistance(e.odometer,0)):'')+'</div>'+(e.note?'<div class="text-xs text-slate-600">'+text(e.note)+'</div>':'')+series+(imgs?'<div class="flex gap-2 overflow-x-auto">'+imgs+'</div>':'')+'</article>';
    }).join('');
    box.querySelectorAll('[data-expense-image]').forEach(async function(img){var e=YakitApp.getState().expenses.find(function(x){return x.id===img.dataset.expenseImage;}),ref=e&&e.photos&&e.photos[Number(img.dataset.photoIndex)];if(!ref)return;try{var url=await resolvePhotoUrl(ref);if(img.isConnected&&/^(blob:|data:image\/)/i.test(url)){img.src=url;img.parentElement.classList.add('loaded');}}catch(e){console.warn('Maliyet resmi okunamadı',e);}});
  }
  function closeExpenseMenus(focus) {
    document.querySelectorAll('.expense-menu').forEach(function(menu){
      var trigger=menu.querySelector('[data-expense-menu-trigger]'), options=menu.querySelector('[data-expense-menu-options]');
      if(!options.hidden && focus) trigger.focus();
      options.hidden=true; trigger.setAttribute('aria-expanded','false');
      menu.closest('.expense-card').classList.remove('expense-menu-open');
    });
  }
  var recordFocus = null;
  function findRecord(id) { var s=YakitApp.getState(); return s.expenses.find(function(e){return e.id===id&&e.vehicleId===s.activeVehicleId;}); }
  function closeRecord() { el('expense-record-modal').classList.add('hidden'); if(recordFocus && recordFocus.isConnected) recordFocus.focus(); recordFocus=null; }
  function showRecord(id, editing) {
    var e=findRecord(id); if(!e){showToast('Maliyet kaydı bulunamadı.');return;}
    var modal=el('expense-record-modal'), box=el('expense-record-content');
    if(modal.classList.contains('hidden')) recordFocus=document.activeElement;
    el('expense-record-title').textContent=editing?'Maliyeti düzenle':'Maliyet detayı';
    if(editing){
      var options=Array.from(el('expense-category').options).map(function(o){return '<option value="'+text(o.value)+'"'+(o.value===e.category?' selected':'')+'>'+text(o.textContent)+'</option>';}).join('');
      if(!Array.from(el('expense-category').options).some(function(o){return o.value===e.category;})) options='<option selected value="'+text(e.category||'')+'">'+text(e.category||'Diğer')+'</option>'+options;
      box.innerHTML='<form id="expense-record-form" class="space-y-4">'+
        '<label class="block text-xs text-slate-500">Maliyet türü<select id="expense-edit-category" class="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 text-sm text-slate-800">'+options+'</select></label>'+
        '<label class="block text-xs text-slate-500">Tutar<input id="expense-edit-amount" type="number" min="0.01" step="any" required value="'+text(e.amount)+'" class="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 text-sm text-slate-800"></label>'+
        '<label class="block text-xs text-slate-500">Tarih<input id="expense-edit-date" type="date" required value="'+text(e.date||'')+'" class="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 text-sm text-slate-800"></label>'+
        '<label class="block text-xs text-slate-500">Sayaç ('+text(distLabel())+')<input id="expense-edit-odo" type="number" min="0" step="any" value="'+text(e.odometer==null?'':displayKm(e.odometer))+'" class="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 text-sm text-slate-800"></label>'+
        '<label class="block text-xs text-slate-500">Açıklama<textarea id="expense-edit-note" rows="3" class="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-3 text-sm text-slate-800">'+text(e.note||'')+'</textarea></label>'+
        '<p class="text-xs text-slate-500">Mevcut fotoğraflar, tekrar planı ve hatırlatıcı hedefleri korunur. Tekrarlayan kayıtların gelecekteki tutar ve açıklaması güncellenir.</p><button type="submit" class="w-full rounded-xl bg-slate-800 text-white px-4 py-3 text-sm font-semibold">Değişiklikleri kaydet</button></form>';
      var snapshot=JSON.stringify(e), owner=e.vehicleId;
      el('expense-record-form').addEventListener('submit',function(event){
        event.preventDefault(); var amount=Number(el('expense-edit-amount').value), date=el('expense-edit-date').value, raw=el('expense-edit-odo').value.trim(), odo=raw===''?null:Number(raw);
        if(!Number.isFinite(amount)||amount<=0||!window.OktanoteDate.toDateKey(date)|| (odo!==null&&(!Number.isFinite(odo)||odo<0))){showToast('Geçerli tutar, tarih ve sayaç girin.');return;}
        var category=el('expense-edit-category').value, note=el('expense-edit-note').value.trim();
        var result=YakitApp.commitState(function(d){var current=d.expenses.find(function(x){return x.id===id&&x.vehicleId===owner;});if(!current||d.activeVehicleId!==owner||JSON.stringify(current)!==snapshot)throw new Error('Kayıt değişti; listeyi yenileyip tekrar deneyin.');
          Object.assign(current,{category:category,amount:amount,date:date,note:note,odometer:odo===null?null:fromKm(odo)});
          (d.reminders||[]).filter(function(r){return r.expenseId===id&&r.vehicleId===owner;}).forEach(function(r){r.title='Maliyet: '+category;r.note=note;});
        },{afterCommit:function(){closeRecord();renderAll();showToast('Maliyet güncellendi');}});
        if(!result.ok)showToast('Maliyet güncellenemedi: '+(result.error&&result.error.message||'kayıt hatası'));
      });
    } else {
      var reminder=(YakitApp.getState().reminders||[]).find(function(r){return r.expenseId===id&&r.vehicleId===e.vehicleId;});
      var series=e.series ? (e.series.active ? (e.series.intervalMonths===1?'Aylık':'Yıllık')+' · Sonraki: '+fmtDate(e.series.nextDate) : 'Durdurulmuş') : 'Tek seferlik';
      box.innerHTML='<div class="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3 text-sm text-slate-700">'+
        '<div><span class="text-xs text-slate-500">Tür</span><div class="font-semibold">'+text(e.category||'Maliyet')+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Tutar</span><div class="font-semibold">'+text(formatCurrency(e.amount))+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Tarih</span><div>'+text(fmtDate(e.date||''))+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Sayaç</span><div>'+text(e.odometer==null?'Belirtilmedi':fmtDistance(e.odometer,0))+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Açıklama</span><div class="whitespace-pre-wrap">'+text(e.note||'Belirtilmedi')+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Tekrar</span><div>'+text(series)+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Hatırlatıcı</span><div>'+text(reminder ? ((reminder.done?'Tamamlandı · ':'')+(reminder.dueDate?fmtDate(reminder.dueDate):'')+(reminder.dueKm!=null?' · '+fmtDistance(reminder.dueKm,0):'')) : 'Yok')+'</div></div>'+
        '<div><span class="text-xs text-slate-500">Fotoğraf</span><div>'+((e.photos||[]).length)+' adet · Fotoğrafları kayıt kartından açabilirsiniz.</div></div></div>'+
        '<button type="button" id="expense-detail-edit" class="w-full rounded-xl bg-slate-800 text-white px-4 py-3 text-sm font-semibold">Düzenle</button>';
      el('expense-detail-edit').addEventListener('click',function(){showRecord(id,true);});
    }
    modal.classList.remove('hidden'); el('expense-record-close').focus();
  }
  function deleteRecord(id) {
    var e=findRecord(id);if(!e){showToast('Maliyet kaydı bulunamadı.');return;}
    var owner=e.vehicleId,snapshot=JSON.stringify(e),hasReminder=(YakitApp.getState().reminders||[]).some(function(r){return r.expenseId===id&&r.vehicleId===owner;});
    var warning='Bu maliyet kaydı silinecek.'+(e.series&&e.series.active?' Gelecek tekrarlar duracak; önceden kaydedilen tekrarlar korunacak.':'')+(hasReminder?' Bağlı hatırlatıcı da silinecek.':'')+' Emin misiniz?';
    if(!window.confirm(warning))return;
    var result=YakitApp.commitState(function(d){var found=d.expenses.find(function(x){return x.id===id&&x.vehicleId===owner;});if(!found||d.activeVehicleId!==owner||JSON.stringify(found)!==snapshot)throw new Error('Kayıt değişti; tekrar deneyin.');
      d.expenses=d.expenses.filter(function(x){return !(x.id===id&&x.vehicleId===owner);});
      d.reminders=(d.reminders||[]).filter(function(r){return !(r.expenseId===id&&r.vehicleId===owner);});
    },{afterCommit:function(){renderAll();showToast('Maliyet silindi');}});
    if(!result.ok)showToast('Maliyet silinemedi: '+(result.error&&result.error.message||'kayıt hatası'));
  }
  function openDue(id){var st=YakitApp.getState(),root=st.expenses.find(function(e){return e.id===id&&e.vehicleId===st.activeVehicleId&&e.series&&e.series.active&&e.series.nextDate<=window.OktanoteDate.todayKey();});if(!root)return;openExpenseModal();selectedSeries={id:root.id,date:root.series.nextDate};el('expense-category').value=root.category;el('expense-amount').value=root.amount;el('expense-date').value=root.series.nextDate;el('expense-note').value=root.note||'';el('expense-repeat').value='once';el('expense-repeat').disabled=true;showToast('Maliyeti kontrol edip kaydedin');}
  function stopSeries(id){if(!window.confirm('Bu maliyetin tekrarlarını durdurmak istiyor musunuz?'))return;var result=YakitApp.commitState(function(d){var e=d.expenses.find(function(x){return x.id===id&&x.vehicleId===d.activeVehicleId;});if(!e||!e.series)throw new Error('Tekrar bulunamadı');e.series.active=false;if(e.series.reminderId){var r=d.reminders.find(function(x){return x.id===e.series.reminderId;});if(r&&e.series.reminderFrequency==='repeat')r.done=true;}},{afterCommit:function(){renderAll();showToast('Maliyet tekrarı durduruldu');}});if(!result.ok)showToast('Tekrar durdurulamadı');}
  document.addEventListener('DOMContentLoaded',function(){
    ['expense-reminder-enabled','expense-repeat','expense-reminder-km','expense-reminder-before-km'].forEach(function(id){el(id).addEventListener('change',update);el(id).addEventListener('input',update);});
    document.querySelectorAll('input[name="expense-reminder-frequency"],input[name="expense-reminder-mode"]').forEach(function(node){node.addEventListener('change',update);});el('expense-photo-files').addEventListener('change',photos);
    el('expense-record-close').addEventListener('click',closeRecord);
    document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;if(!el('expense-record-modal').classList.contains('hidden'))closeRecord();else closeExpenseMenus(true);});
    document.addEventListener('click',function(e){var trigger=e.target.closest('[data-expense-menu-trigger]');if(trigger){var menu=trigger.closest('.expense-menu'),options=menu.querySelector('[data-expense-menu-options]'),opening=options.hidden;closeExpenseMenus(false);if(opening){options.hidden=false;trigger.setAttribute('aria-expanded','true');menu.closest('.expense-card').classList.add('expense-menu-open');}return;}var detail=e.target.closest('[data-expense-detail]'),edit=e.target.closest('[data-expense-edit]'),del=e.target.closest('[data-expense-delete]');closeExpenseMenus(!!(detail||edit||del));if(detail)showRecord(detail.dataset.expenseDetail,false);if(edit)showRecord(edit.dataset.expenseEdit,true);if(del)deleteRecord(del.dataset.expenseDelete);var confirm=e.target.closest('[data-expense-confirm]'),stop=e.target.closest('[data-expense-stop]'),photo=e.target.closest('[data-expense-photo]'),legacy=e.target.closest('[data-legacy-recurring]');if(legacy&&window.YakitBudget)window.YakitBudget.openRecurring();if(confirm)openDue(confirm.dataset.expenseConfirm);if(stop)stopSeries(stop.dataset.expenseStop);if(photo){var record=YakitApp.getState().expenses.find(function(x){return x.id===photo.dataset.expensePhoto&&x.vehicleId===YakitApp.getState().activeVehicleId;}),ref=record&&record.photos&&record.photos[Number(photo.dataset.photoIndex)];if(ref)showRefuelPhotoReference(ref);}});
  });
  window.OktanoteExpenses={reset:reset,cancel:cancel,saved:saved,read:read,apply:apply,renderList:renderList,renderDue:renderDue,dueItems:dueItems,showRecord:showRecord,deleteRecord:deleteRecord};
})();
