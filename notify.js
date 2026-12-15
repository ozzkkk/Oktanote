/* Oktanote v12.9.39 — yerel bildirimler (push sunucusu yok) */
(function () {
  'use strict';
  var LOG_KEY = 'oktanoteNotifyLog';
  function S() { return window.YakitSettings; }
  function enabled() { return !!(S() && S().get().notifications); }
  function supported() { return 'Notification' in window; }
  function permission() { return supported() ? Notification.permission : 'unsupported'; }
  var sessionLog = {};
  function log() {
    try {
      var parsed = JSON.parse(localStorage.getItem(LOG_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (e) { return {}; }
  }
  function saveLog(l) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(l)); return true; }
    catch (e) { return false; }
  }
  function dateKey(value) { return window.OktanoteDate.toDateKey(value); }
  function today() { return window.OktanoteDate.todayKey(); }
  var pending = {};
  async function once(key, title, body) {
    var day = today();
    var l = log();
    if (l[key] === day || sessionLog[key] === day || pending[key]) return false;
    pending[key] = true;
    try {
      if (!await notify(title, body, key)) return false;
      // Yeniden oku: aynı anda tamamlanan farklı bildirimlerin kayıtları kaybolmasın.
      l = log();
      l[key] = day;
      sessionLog[key] = day;
      saveLog(l);
      return true;
    } finally { delete pending[key]; }
  }
  async function notify(title, body, tag) {
    if (!enabled() || !supported() || Notification.permission !== 'granted') return false;
    var options = { body: body || '', tag: tag || title, icon: './icon-192.png' };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        var registration = await navigator.serviceWorker.getRegistration();
        if (registration && registration.active && registration.showNotification) {
          await registration.showNotification(title, options);
          return true;
        }
      }
    } catch (e) { /* SW kullanılamıyorsa pencere bildirimini dene. */ }
    try {
      var n = new Notification(title, options);
      setTimeout(function () { try { n.close(); } catch (e) {} }, 8000);
      return true;
    } catch (e) { return false; }
  }
  async function requestPermission() {
    if (!supported()) { if (window.OktanoteUI) OktanoteUI.toast('Bu tarayıcı bildirimi desteklemiyor'); return 'unsupported'; }
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') { if (window.OktanoteUI) OktanoteUI.toast('Bildirim izni reddedilmiş; tarayıcı ayarlarından açın'); return 'denied'; }
    try { return await Notification.requestPermission(); } catch (e) { return Notification.permission; }
  }
  async function toggle() {
    var s = S().get();
    if (!s.notifications) {
      var p = await requestPermission();
      if (p !== 'granted') { S().set('notifications', false); if (window.YakitSettingsUI) YakitSettingsUI.render(); return false; }
      S().set('notifications', true);
      if (window.OktanoteUI) OktanoteUI.toast('Bildirimler açık');
      notify('Oktanote', 'Bildirimler etkinleştirildi.');
    } else {
      S().set('notifications', false);
      if (window.OktanoteUI) OktanoteUI.toast('Bildirimler kapalı');
    }
    if (window.YakitSettingsUI) YakitSettingsUI.render();
    return enabled();
  }
  function daysBetween(a, b) { return window.OktanoteDate.daysBetween(a, b); }
  function checkAll() {
    if (!enabled() || !window.YakitApp) return;
    var st = YakitApp.getState(); if (!st) return;
    var v = st.vehicles.find(function (x) { return x.id === st.activeVehicleId; }) || st.vehicles[0];
    var t = today();
    // bakım
    var due = (st.reminders || []).filter(function (r) {
      if (r.done) return false;
      var d = r.dueDate ? daysBetween(t, r.dueDate) : null;
      var km = r.dueKm != null ? Number(r.dueKm) - (v ? v.odometer : 0) : null;
      if (r.expenseId) { var own = st.vehicles.find(function(vehicle){return vehicle.id===r.vehicleId;}); var costKm = r.dueKm != null && own ? Number(r.dueKm)-Number(own.odometer||0) : null; return (d != null && d <= 0) || (costKm != null && costKm <= 0); }
      return (d != null && d <= 14) || (km != null && km <= 500);
    });
    if (due.length) once('maintenance-' + t, 'Bakım hatırlatması', due.length + ' bakım kaydı yaklaşıyor veya gecikti.');
    if (window.OktanoteExpenses) { var pendingCosts=window.OktanoteExpenses.dueItems(); if(pendingCosts.length) once('expense-approval-'+(v?v.id:'')+'-'+t,'Maliyet onayı bekliyor',pendingCosts.length+' yinelenen maliyet onayınızı bekliyor.'); }
    // bütçe
    if (window.YakitBudget && v) {
      var b = YakitBudget.status(v.id);
      if (b && b.budget > 0 && b.spent >= b.budget) once('budget-' + v.id + '-' + t.slice(0, 7), 'Bütçe aşıldı', 'Bu ayki yakıt harcaması bütçeyi aştı.');
      else if (b && b.budget > 0 && b.spent >= b.budget * 0.9) once('budget90-' + v.id + '-' + t.slice(0, 7), 'Bütçe uyarısı', 'Yakıt bütçesinin %90’ına ulaşıldı.');
    }
    // yedek
    var last = S().get().lastBackupAt;
    if (S().get().autoBackupReminder && (!last || daysBetween(last, new Date().toISOString()) > 30)) {
      once('backup-' + t, 'Yedek hatırlatması', '30 günden uzun süredir yedek alınmadı.');
    }
  }
  document.addEventListener('DOMContentLoaded', function () { setTimeout(checkAll, 1500); });
  window.YakitNotify = { enabled: enabled, supported: supported, permission: permission, notify: notify, once: once, checkAll: checkAll, requestPermission: requestPermission, today: today, dateKey: dateKey, daysBetween: daysBetween };
})();
