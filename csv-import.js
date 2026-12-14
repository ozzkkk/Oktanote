/* Oktanote v11.4 — CSV içe aktarma (dolum / gider) */
(function () {
  'use strict';
  function st() { return window.YakitApp && YakitApp.getState(); }
  function save() { return window.saveState && window.saveState(); }
  function toast(m) { if (window.OktanoteUI) OktanoteUI.toast(m); else if (window.showToast) window.showToast(m); }
  function esc(s) { return window.OktanoteUI ? OktanoteUI.esc(s) : String(s); }
  function num(v) {
    if (v == null || v === '') return NaN;
    var s = String(v).trim().replace(/\s/g, '').replace(/[₺$€]/g, '');
    if (s.indexOf(',') > -1 && s.indexOf('.') > -1) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else s = s.replace(',', '.');
    var n = Number(s); return isFinite(n) ? n : NaN;
  }
  function dateKey(v) {
    var s = String(v || '').trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/); if (m) return m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + '-' + String(m[1]).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0');
    var d = new Date(s); if (!isNaN(d)) return d.toISOString().slice(0, 10);
    return '';
  }
  function detectDelim(line) {
    var c = (line.match(/,/g) || []).length, s = (line.match(/;/g) || []).length, t = (line.match(/\t/g) || []).length;
    return s > c && s >= t ? ';' : t > c ? '\t' : ',';
  }
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var lines = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return { headers: [], rows: [] };
    function sectionName(line) { return String(line || '').trim().replace(/^"|"$/g, '').trim(); }
    var logAt = lines.findIndex(function (l) { return /^##\s*Log\s*$/i.test(sectionName(l)); });
    var special = logAt >= 0;
    if (special) {
      var endAt = lines.findIndex(function (l, i) { return i > logAt && /^##\s*/.test(sectionName(l)); });
      lines = lines.slice(logAt + 1, endAt < 0 ? lines.length : endAt);
    }
    if (!lines.length) return { headers: [], rows: [], special: special };
    var delim = detectDelim(lines[0]);
    function split(line) {
      var out = [], cur = '', q = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (q) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') q = false;
          else cur += ch;
        } else {
          if (ch === '"') q = true;
          else if (ch === delim) { out.push(cur); cur = ''; }
          else cur += ch;
        }
      }
      out.push(cur); return out.map(function (x) { return x.trim(); });
    }
    var headers = split(lines[0]);
    var rows = lines.slice(1).map(split);
    return { headers: headers, rows: rows, delim: delim, special: special };
  }
  function guess(headers, names) {
    for (var i = 0; i < headers.length; i++) {
      var h = headers[i].toLowerCase();
      for (var j = 0; j < names.length; j++) if (h.indexOf(names[j]) > -1) return i;
    }
    return -1;
  }
  var MAPS = {
    refuel: {
      date: ['date', 'tarih', 'datum', 'data'], odo: ['odometer', 'km', 'sayaç', 'sayac', 'mileage'],
      liters: ['liters', 'litre', 'volume', 'fuel (litres)', 'l'], price: ['price', 'fiyat', 'birim'],
      total: ['total', 'tutar', 'cost', 'toplam'], station: ['station', 'istasyon', 'brand', 'city'],
      fuel: ['fuel', 'yakıt', 'yakit'], note: ['note', 'not', 'comment'], time: ['time', 'saat'], volumePrice: ['volumeprice'], full: ['full'], latitude: ['latitude'], longitude: ['longitude'], sourceGuid: ['guid']
    },
    expense: { date: ['date', 'tarih'], category: ['category', 'kategori', 'type'], amount: ['amount', 'tutar', 'cost'], note: ['note', 'not'] }
  };
  var parsed = null, kind = 'refuel';
  function open() {
    var s = st(); if (!s) return;
    var preferred = s.vehicles.find(function (v) { return /toyota.*corolla.*cross|corolla.*cross/i.test([v.name, v.make, v.model].join(' ')); });
    var selectedVehicleId = preferred ? preferred.id : s.activeVehicleId;
    var vopts = s.vehicles.map(function (v) {
      var label = [v.name, v.year].filter(Boolean).join(' ');
      return '<option value="' + esc(v.id) + '"' + (v.id === selectedVehicleId ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
    var html = '<div class="space-y-3">' +
      '<p class="text-xs text-slate-500">Başka uygulamaların CSV dosyalarını içe aktarın. Sütunlar otomatik eşleştirilir; önizlemeden önce kaydedilmez.</p>' +
      '<div class="flex gap-2"><select id="csv-kind" class="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-sm"><option value="refuel">Dolum</option><option value="expense">Gider</option></select>' +
      '<select id="csv-vehicle" class="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-sm">' + vopts + '</select></div>' +
      '<input id="csv-file" type="file" accept=".csv,text/csv,text/plain" class="w-full text-xs">' +
      '<div id="csv-preview" class="text-xs text-slate-500"></div>' +
      '<button type="button" id="csv-import" disabled class="w-full bg-slate-800 text-white py-2 rounded-xl text-sm font-semibold opacity-40">İçe aktar</button></div>';
    OktanoteUI.open('csv-modal', 'CSV içe aktar', html);
    document.getElementById('csv-kind').addEventListener('change', function () { kind = this.value; if (parsed) preview(); });
    document.getElementById('csv-file').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () { parsed = parseCSV(r.result); preview(); };
      r.readAsText(f);
    });
    document.getElementById('csv-import').addEventListener('click', doImport);
  }
  function mapping() {
    var m = MAPS[kind], out = {};
    Object.keys(m).forEach(function (k) { out[k] = guess(parsed.headers, m[k]); });
    return out;
  }
  function preview() {
    var box = document.getElementById('csv-preview'); if (!box || !parsed) return;
    var m = mapping();
    var ok = 0, bad = 0;
    parsed.rows.forEach(function (row) { if (validateRow(row, m).ok) ok++; else bad++; });
    var cols = Object.keys(m).filter(function (k) { return m[k] > -1; }).map(function (k) { return k + '→' + parsed.headers[m[k]]; }).join(', ');
    box.innerHTML = '<div class="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-1">' +
      '<div><b>' + parsed.rows.length + '</b> satır · <b class="text-emerald-600">' + ok + '</b> geçerli · <b class="text-rose-500">' + bad + '</b> hatalı</div>' +
      '<div class="text-[10px] text-slate-400">Eşleşme: ' + esc(cols || 'yok') + '</div></div>';
    var btn = document.getElementById('csv-import');
    btn.disabled = ok === 0; btn.classList.toggle('opacity-40', ok === 0);
  }
  function validateRow(row, m) {
    function cell(k) { return m[k] > -1 ? row[m[k]] : ''; }
    var rawDate = cell('date');
    var date = dateKey(rawDate);
    if (!date) return { ok: false, err: 'tarih' };
    if (kind === 'expense') {
      var amount = num(cell('amount'));
      if (!(amount > 0)) return { ok: false, err: 'tutar' };
      return { ok: true, rec: { date: date, category: cell('category') || 'Diğer', amount: amount, note: cell('note') || 'CSV içe aktarma' } };
    }
    var liters = num(cell('liters')), price = num(cell('price')), total = num(cell('total')), odo = num(cell('odo'));
    var time = cell('time') || '';
    if (parsed.special) {
      total = num(cell('price'));
      var dt = String(rawDate || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
      if (dt) { date = dt[1]; time = dt[2]; }
      var volumePrice = num(cell('volumePrice'));
      if (total >= 0 && volumePrice >= 0) price = volumePrice;
      else if (total >= 0 && liters > 0) price = total / liters;
      var sourceFuel = String(cell('fuel') || '').trim();
      var vehicle = st().vehicles.find(function (v) { return v.id === document.getElementById('csv-vehicle').value; });
      var fuelType = sourceFuel === '110' ? 'Kurşunsuz 95' : (sourceFuel === '0' ? (vehicle && vehicle.fuelType === 'Dizel' ? 'Motorin (Dizel)' : 'Kurşunsuz 95') : sourceFuel);
      var lat = num(cell('latitude')), lon = num(cell('longitude'));
      var station = cell('station') || '';
      return { ok: true, rec: {
        date: date, time: time, odometer: isFinite(odo) ? odo : 0, liters: liters,
        pricePerLiter: price, totalCost: total, station: station || 'Belirtilmedi',
        stationLat: isFinite(lat) && lat !== 0 ? lat : null,
        stationLon: isFinite(lon) && lon !== 0 ? lon : null,
        stationAddress: station, stationSource: station ? 'import' : '',
        stationOsmId: null, stationOsmType: null, weather: '',
        fuelType: fuelType, note: cell('note') || '', fullTank: String(cell('full') || '1') === '1',
        photos: [], importSourceGuid: cell('sourceGuid') || ''
      } };
    }
    if (!(liters > 0)) return { ok: false, err: 'litre' };
    if (!(total >= 0) && !(price >= 0)) return { ok: false, err: 'tutar/fiyat' };
    if (!(total >= 0)) total = liters * price;
    if (!(price >= 0)) price = liters > 0 ? total / liters : 0;
    return { ok: true, rec: { date: date, time: time, odometer: isFinite(odo) ? odo : 0, liters: liters, pricePerLiter: price, totalCost: total, station: cell('station') || '', fuelType: cell('fuel') || '', note: cell('note') || 'CSV içe aktarma', fullTank: true, photos: [] } };
  }
  function doImport() {
    var current = st(); if (!current || !parsed) return;
    var vid = document.getElementById('csv-vehicle').value;
    var m = mapping();
    var added = 0, skipped = 0;

    if (!parsed.rows.length) {
      OktanoteUI.close('csv-modal');
      toast('İçe aktarılacak kayıt bulunamadı');
      return;
    }

    var result = window.YakitApp.commitState(function (draft) {
      if (!Array.isArray(draft.refuels)) draft.refuels = [];
      if (!Array.isArray(draft.expenses)) draft.expenses = [];
      var targetVehicle = draft.vehicles.find(function (v) { return v.id === vid; });
      if (!targetVehicle) throw new Error('CSV için seçilen araç bulunamadı.');

      parsed.rows.forEach(function (row) {
        var validated = validateRow(row, m);
        if (!validated.ok) { skipped++; return; }
        var record = validated.rec;
        if (kind === 'refuel') {
          var duplicate = draft.refuels.some(function (existing) {
            var sameSource = record.importSourceGuid && existing.importSourceGuid === record.importSourceGuid;
            var sameDetails = existing.vehicleId === vid && existing.date === record.date &&
              (existing.time || '') === (record.time || '') &&
              Number(existing.odometer) === Number(record.odometer) &&
              Math.abs(Number(existing.liters) - record.liters) < 0.001 &&
              Math.abs(Number(existing.totalCost) - record.totalCost) < 0.02;
            return sameSource || sameDetails;
          });
          if (duplicate) { skipped++; return; }
          draft.refuels.push(Object.assign({
            id: window.YakitDataSafety.createId('csv', draft.refuels),
            vehicleId: vid
          }, record));
        } else {
          draft.expenses.push(Object.assign({
            id: window.YakitDataSafety.createId('csvE', draft.expenses),
            vehicleId: vid
          }, record));
        }
        added++;
      });

      if (kind === 'refuel' && added) {
        targetVehicle.odometer = Math.max(
          Number(targetVehicle.odometer) || 0,
          ...draft.refuels.filter(function (x) { return x.vehicleId === vid; })
            .map(function (x) { return Number(x.odometer) || 0; })
        );
        draft.refuels.sort(function (a, b) {
          return String(b.date || '').localeCompare(String(a.date || '')) ||
            (Number(b.odometer) - Number(a.odometer));
        });
      }
    }, {
      afterCommit: function () {
        if (window.renderAll) renderAll();
        OktanoteUI.close('csv-modal');
        toast(added + ' kayıt içe aktarıldı' + (skipped ? ', ' + skipped + ' atlandı' : ''));
      }
    });

    if (!result.ok) {
      toast(result.rollbackOk === false
        ? 'İçe aktarma başarısız oldu. Önceki verinin geri yüklenmesi doğrulanamadı; veri güvenliği kilidi etkinleştirildi.'
        : 'Kayıtlar cihazda saklanamadı; içe aktarma geri alındı. ' +
          (result.error && result.error.message ? result.error.message : ''));
      return;
    }
  }
  window.YakitCSV = { open: open, parseCSV: parseCSV, num: num, dateKey: dateKey };
})();
