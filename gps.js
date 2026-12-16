/* Oktanote v12.9.40 — GPS ile gezi takibi (ekran açıkken) */
(function () {
  'use strict';
  var watchId = null, points = [], distance = 0, startedAt = null, timer = null;
  var vehicleId = null, startOdo = 0, tripId = null, paused = false, anchor = null, storageWarned = false;
  var DRAFT_KEY = 'oktanote-gps-draft-v1';
  function saveDraft() {
    try {
      var existing = localStorage.getItem(DRAFT_KEY);
      if (existing && JSON.parse(existing).tripId !== tripId) throw new Error('Başka bir GPS taslağı var');
      var raw = JSON.stringify({ version: 1, vehicleId: vehicleId, startOdo: startOdo,
        tripId: tripId, startedAt: startedAt, distance: distance, points: points });
      localStorage.setItem(DRAFT_KEY, raw);
      if (localStorage.getItem(DRAFT_KEY) !== raw) throw new Error('Taslak doğrulanamadı');
      return true;
    } catch (e) {
      if (!storageWarned) { storageWarned = true; toast('GPS taslağı cihaza kaydedilemedi; uygulama kapanırsa gezi kaybolabilir.'); }
      return false;
    }
  }
  function clearDraft() { try { var raw = localStorage.getItem(DRAFT_KEY); if (raw && JSON.parse(raw).tripId === tripId) localStorage.removeItem(DRAFT_KEY); } catch (e) {} }
  function restoreDraft() {
    try {
      var draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!draft || draft.version !== 1 || typeof draft.vehicleId !== 'string' || typeof draft.tripId !== 'string' ||
          !Number.isFinite(draft.startOdo) || !Number.isFinite(draft.startedAt) || !Number.isFinite(draft.distance) ||
          draft.distance < 0 || !Array.isArray(draft.points) || draft.points.length > 1500 ||
          !draft.points.every(function (p) { return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180; })) return;
      vehicleId = draft.vehicleId; tripId = draft.tripId; startOdo = draft.startOdo;
      startedAt = draft.startedAt; distance = draft.distance; points = draft.points;
      paused = true; anchor = null;
    } catch (e) { /* Invalid drafts are never deleted automatically. */ }
  }
  function st() { return window.YakitApp && YakitApp.getState(); }
  function toast(m) { if (window.OktanoteUI) OktanoteUI.toast(m); else if (window.showToast) window.showToast(m); }
  function S() { return window.YakitSettings; }
  function distLabel() { return S() && S().get().distanceUnit === 'mi' ? 'mi' : 'km'; }
  function toDisplay(km) { return S() && S().get().distanceUnit === 'mi' ? km * 0.621371 : km; }
  function haversine(a, b) {
    var R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  // GPS mesafesi ve sayaç değerleri uygulama genelinde daima km olarak saklanır.
  // Seçili mil/km birimi yalnızca arayüzde gösterim için kullanılır.
  function tripMetrics(distanceKm, startOdoKm) {
    var canonicalDistanceKm = Math.round(Number(distanceKm || 0) * 100) / 100;
    var start = Number(startOdoKm || 0);
    return {
      distance: canonicalDistanceKm,
      startOdo: start,
      endOdo: start + canonicalDistanceKm
    };
  }
  // Yerel takvim tarihi (UTC kayması yok): YYYY-MM-DD.
  // startTime/endTime zaten yerel (toTimeString); tarih de yerel olmalı.
  function localKey(d) { return window.OktanoteDate.toDateKey(d); }
  function supported() { return 'geolocation' in navigator; }
  function renderPanel() {
    var host = document.getElementById('gps-panel'); if (!host) return;
    if (watchId == null && !paused) {
      host.innerHTML = '';
      return;
    }
    var sec = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
    var mm = String(Math.floor(sec / 60)).padStart(2, '0'), ss = String(sec % 60).padStart(2, '0');
    host.innerHTML = '<div class="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2">' +
      '<div class="flex items-center justify-between"><span class="text-xs font-bold text-slate-700 flex items-center gap-1.5"><i class="fa-solid fa-location-crosshairs text-emerald-500"></i> ' + (paused ? 'GPS gezisi kurtarıldı · duraklatıldı' : 'GPS gezisi sürüyor') + '</span>' +
      '<span class="text-[11px] text-slate-500">' + mm + ':' + ss + '</span></div>' +
      '<div class="text-2xl font-bold text-slate-800">' + (S() ? S().num(toDisplay(distance), 2) : distance.toFixed(2)) + ' <span class="text-sm text-slate-500">' + distLabel() + '</span></div>' +
      '<div class="text-[11px] text-slate-500">' + points.length + ' nokta · Mesafe tahminidir. Takip ekran açıkken çalışır.</div>' +
      (paused ? '<button type="button" id="gps-resume" class="w-full bg-blue-50 text-blue-700 py-2 rounded-xl text-sm font-semibold">Takibe devam et</button>' : '') +
      '<div class="flex gap-2"><button type="button" id="gps-stop" class="flex-1 bg-emerald-600 text-white py-2 rounded-xl text-sm font-semibold">Bitir ve kaydet</button>' +
      '<button type="button" id="gps-cancel" class="px-3 bg-slate-100 text-slate-600 py-2 rounded-xl text-sm">İptal</button></div></div>';
    if (paused) document.getElementById('gps-resume').addEventListener('click', resume);
    document.getElementById('gps-stop').addEventListener('click', stop);
    document.getElementById('gps-cancel').addEventListener('click', cancel);
  }
  function onPos(pos) {
    var c = pos.coords;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude) || Math.abs(c.latitude) > 90 || Math.abs(c.longitude) > 180 ||
        (c.accuracy != null && (!Number.isFinite(c.accuracy) || c.accuracy < 0 || c.accuracy > 100))) return;
    var p = { lat: c.latitude, lon: c.longitude, t: Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now(), acc: c.accuracy };
    if (anchor) {
      var d = haversine(anchor, p), elapsed = (p.t - anchor.t) / 1000;
      var threshold = Math.max(0.005, Math.max(anchor.acc || 0, p.acc || 0) / 2000);
      if (elapsed <= 0 || d < threshold || d / elapsed > 0.067) return;
      distance += d;
    }
    anchor = p;
    points.push(p);
    if (points.length > 1500) points = points.filter(function (_, i) { return i === 0 || i === points.length - 1 || i % 2 === 0; });
    saveDraft(); renderPanel();
  }
  function onErr(err) { toast('Konum alınamadı: ' + (err && err.message ? err.message : 'izin gerekli')); }
  function resume() {
    if (!supported()) { toast('Tarayıcı konum desteklemiyor'); return; }
    try {
      anchor = null;
      watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
    } catch (e) { watchId = null; paused = true; toast('GPS başlatılamadı'); renderPanel(); return; }
    paused = false;
    timer = setInterval(renderPanel, 1000);
    renderPanel();
  }
  function start() {
    if (watchId != null) { toast('GPS gezisi zaten sürüyor'); renderPanel(); return; }
    if (paused) { toast('Önce kurtarılan geziyi kaydedin, sürdürün veya iptal edin.'); renderPanel(); return; }
    if (!supported()) { toast('Tarayıcı konum desteklemiyor'); return; }
    try { if (localStorage.getItem(DRAFT_KEY)) { restoreDraft(); renderPanel(); toast('Mevcut GPS taslağını önce tamamlayın veya iptal edin.'); return; } } catch (e) {}
    var s = st(), vehicle = s && (s.vehicles.find(function (x) { return x.id === s.activeVehicleId; }) || s.vehicles[0]);
    if (!vehicle) { toast('GPS gezisi için araç bulunamadı.'); return; }
    points = []; distance = 0; startedAt = Date.now();
    vehicleId = vehicle.id; startOdo = Number(vehicle.odometer || 0);
    tripId = window.YakitDataSafety.createId('t', s.trips); storageWarned = false;
    saveDraft(); paused = true; resume();
  }
  function cleanup() {
    if (watchId != null) { try { navigator.geolocation.clearWatch(watchId); } catch (e) {} }
    watchId = null; if (timer) clearInterval(timer); timer = null;
  }
  function cancel() { cleanup(); clearDraft(); points = []; distance = 0; startedAt = null; paused = false; anchor = null; vehicleId = null; tripId = null; renderPanel(); }
  // Rota kayıtlarının depolama ve eşitleme boyutunu sınırla; ilk ve son noktayı koru.
  function routeSnapshot(source) {
    var valid = source.filter(function (p) { return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180; });
    var limit = 1500, count = Math.min(valid.length, limit), result = [];
    for (var i = 0; i < count; i++) {
      var p = valid[count === 1 ? 0 : Math.round(i * (valid.length - 1) / (count - 1))];
      result.push([+p.lat.toFixed(5), +p.lon.toFixed(5)]);
    }
    return result;
  }
  function stop() {
    var s = st(); if (!s) return;
    var start = points[0], end = points[points.length - 1];
    var now = new Date();
    var tripData = {
      title: 'GPS gezisi',
      start: start ? ('GPS ' + start.lat.toFixed(4) + ',' + start.lon.toFixed(4)) : 'GPS başlangıç',
      end: end ? ('GPS ' + end.lat.toFixed(4) + ',' + end.lon.toFixed(4)) : 'GPS bitiş',
      startDate: localKey(startedAt ? new Date(startedAt) : now),
      startTime: startedAt ? new Date(startedAt).toTimeString().slice(0, 5) : now.toTimeString().slice(0, 5),
      endDate: localKey(now),
      endTime: now.toTimeString().slice(0, 5),
      category: 'Diğer',
      note: 'GPS ile ölçüldü · ' + points.length + ' nokta',
      route: routeSnapshot(points)
    };
    var result = window.YakitApp.commitState(function (draft) {
      var vehicle = draft.vehicles.find(function (x) { return x.id === vehicleId; });
      if (!vehicle) throw new Error('Gezinin başlangıç aracı bulunamadı; gezi taslağı korundu.');
      if (draft.trips.some(function (x) { return x.id === tripId; })) throw new Error('Bu gezi zaten kaydedilmiş olabilir; yinelenen kayıt oluşturulmadı.');
      var metrics = tripMetrics(distance, startOdo);
      draft.trips.push(Object.assign({
        id: tripId,
        vehicleId: vehicle.id,
        startOdo: metrics.startOdo,
        endOdo: metrics.endOdo,
        distance: metrics.distance
      }, tripData));
    }, {
      afterCommit: function () {
        try {
          cleanup();
          clearDraft();
          paused = false; anchor = null; vehicleId = null; tripId = null;
          points = [];
          distance = 0;
          startedAt = null;
          if (window.renderAll) renderAll();
          renderPanel();
          toast('GPS gezisi kaydedildi');
        } catch (error) {
          console.error('GPS gezisi kaydedildi ancak ekran güncellenemedi:', error);
          toast('GPS gezisi kaydedildi; ekran yenilenirken bir sorun oluştu.');
        }
      }
    });
    if (!result.ok) {
      toast(result.rollbackOk === false
        ? 'GPS gezisi kaydedilemedi. Veri güvenliği kilidi etkinleştirildi; izleme verileri korunuyor.'
        : 'GPS gezisi kaydedilemedi: ' + (result.error && result.error.message || 'kayıt hatası') + '. İzleme devam ediyor.');
    }
  }
  document.addEventListener('DOMContentLoaded', function () { restoreDraft(); renderPanel(); });
  window.YakitGPS = { supported: supported, start: start, stop: stop, cancel: cancel, renderPanel: renderPanel, haversine: haversine, state: function () { return { active: watchId != null, distance: distance, points: points.length }; }, tripMetrics: tripMetrics, routeSnapshot: routeSnapshot };
})();
