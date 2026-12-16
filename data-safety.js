/* Oktanote v12.9.40 — Veri güvenliği */
(function (root) {
  'use strict';
  function inspect(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return { ok:false, reason:'Kayıt verisi boş veya okunamıyor.' };
    var data;
    try { data=JSON.parse(raw); } catch(e) { return {ok:false,reason:'Kayıt dosyası geçerli JSON değil: '+(e&&e.message?e.message:'ayrıştırma hatası')}; }
    if (!data || typeof data!=='object' || Array.isArray(data)) return {ok:false,reason:'Ana kayıt yapısı geçerli bir nesne değil.'};
    if (!Array.isArray(data.vehicles) || !data.vehicles.length) return {ok:false,reason:'Araç listesi eksik veya boş.'};
    var ids=Object.create(null);
    for(var i=0;i<data.vehicles.length;i++){
      var v=data.vehicles[i];
      if(!v||typeof v.id!=='string'||!v.id.trim()||typeof v.name!=='string'||!v.name.trim()) return {ok:false,reason:'Araç listesinde kimliği veya adı eksik kayıt var.'};
      if(ids[v.id]) return {ok:false,reason:'Araç listesinde yinelenen kimlik var: '+v.id};
      ids[v.id]=true;
    }
    var keys=['refuels','expenses','trips','reminders','recurring'];
    for(var c=0;c<keys.length;c++){
      var key=keys[c];
      if(data[key]!=null&&!Array.isArray(data[key])) return {ok:false,reason:key+' listesi geçerli bir liste değil.'};
      var rows=data[key]||[];
      var recordIds=Object.create(null);
      for(var j=0;j<rows.length;j++){
        var row=rows[j];
        if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.id!=='string'||!row.id.trim()) {
          return {ok:false,reason:key+' listesinde kimliği eksik veya bozuk kayıt var.'};
        }
        if(Object.prototype.hasOwnProperty.call(recordIds,row.id)) {
          return {ok:false,reason:key+' listesinde yinelenen kimlik var: '+row.id};
        }
        recordIds[row.id]=true;
      }
    }
    if(data.budgets!=null&&(!data.budgets||typeof data.budgets!=='object'||Array.isArray(data.budgets))) return {ok:false,reason:'Bütçe verilerinin yapısı geçersiz.'};
    if(data.activeVehicleId!=null&&typeof data.activeVehicleId!=='string') return {ok:false,reason:'Seçili araç kimliği geçersiz.'};
    if(data.activeVehicleId&&!ids[data.activeVehicleId]) return {ok:false,reason:'Seçili araç araç listesinde bulunamadı.'};
    return {ok:true,data:data,reason:''};
  }
  function createId(prefix, rows) {
    var used = Object.create(null);
    if (Array.isArray(rows)) {
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (row && typeof row.id === 'string') used[row.id] = true;
      }
    }
    for (var attempt = 0; attempt < 100; attempt++) {
      var suffix = '';
      try {
        if (root.crypto && typeof root.crypto.randomUUID === 'function') suffix = root.crypto.randomUUID();
      } catch (e) {}
      if (!suffix) suffix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      var id = String(prefix || '') + suffix;
      if (!Object.prototype.hasOwnProperty.call(used, id)) return id;
    }
    throw new Error('Benzersiz kayıt kimliği oluşturulamadı.');
  }
  root.YakitDataSafety={inspect:inspect,createId:createId};
})(typeof window!=='undefined'?window:globalThis);
