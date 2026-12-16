/* Oktanote v12.9.39 — Ayarlar, birimler, dosya yedekleme + uygulama içi otomatik yedek
 * Bağımsız modül: window.YakitSettings
 * Veri modeli: state.settings (localStorage içinde, ana state ile birlikte)
 */
(function () {
  'use strict';

  var SETTINGS_KEY = 'yakitTakipSettings';
  // version.json kaynağından tools/sync-version.mjs ile eşitlenir.
  var APP_VERSION = '12.9.39';

  var DEFAULTS = {
    distanceUnit: 'km',        // 'km' | 'mi'
    volumeUnit: 'L',           // 'L' | 'galUS' | 'galUK'
    consumptionUnit: 'L/100km', // 'L/100km' | 'km/L' | 'MPG-US' | 'MPG-UK'
    currency: 'TRY',
    dateFormat: 'DD/MM/YYYY',
    defaultView: 'home',
    navHomeVisible: true,       // Eski ayarlarda ana sayfa kısayolu korunur.
    navItems: ['timeline', 'calculator', 'stats', 'trips'],
    weekStart: 1,              // 1=Pazartesi, 0=Pazar
    autoBackupReminder: true,
    lastBackupAt: null,
    autoLocalBackup: true,     // uygulama açılışında günde 1 otomatik yedek
    localBackupKeep: 7,        // saklanacak yedek sayısı: 7 | 14 | 30
    dataGuards: true,          // v10.2: veri giriş uyarıları (mükerrer/sayaç/tüketim)
    language: 'tr',            // v10.5: arayüz dili — 'tr' | 'en'
    theme: 'system',           // v11.4: 'system' | 'light' | 'dark'
    notifications: false,      // v11.4: yerel bildirimler
    favoriteStations: [],      // Eski yedeklerdeki favorileri silmeden koru (arayüz kaldırıldı).
    // v10.9: hava durumu şehri (koordinatlar cihazda; konum izni istenmez)
    weatherCityId: '',         // 81 il için plaka kodu; özel yerde ''
    weatherCityName: '',
    weatherLat: null,
    weatherLon: null,
    weatherAuto: true          // açılışta ve dolum formunda otomatik güncelle
  };

  var CURRENCIES = {
    TRY: { symbol: '₺', name: 'Türk Lirası', locale: 'tr-TR' },
    USD: { symbol: '$', name: 'ABD Doları', locale: 'en-US' },
    EUR: { symbol: '€', name: 'Euro', locale: 'de-DE' },
    GBP: { symbol: '£', name: 'İngiliz Sterlini', locale: 'en-GB' },
    RUB: { symbol: '₽', name: 'Ruble', locale: 'ru-RU' },
    AZN: { symbol: '₼', name: 'Azerbaycan Manatı', locale: 'az-AZ' }
  };

  var DATE_FORMATS = ['DD/MM/YYYY'];

  var VEHICLE_ICONS = [
    { id: 'car', label: 'Otomobil' },
    { id: 'car-side', label: 'Sedan' },
    { id: 'truck-pickup', label: 'Pickup' },
    { id: 'truck', label: 'Kamyon' },
    { id: 'truck-monster', label: 'Arazi' },
    { id: 'van-shuttle', label: 'Minibüs' },
    { id: 'bus', label: 'Otobüs' },
    { id: 'motorcycle', label: 'Motosiklet' },
    { id: 'bicycle', label: 'Bisiklet' },
    { id: 'tractor', label: 'Traktör' },
    { id: 'caravan', label: 'Karavan' },
    { id: 'taxi', label: 'Taksi' },
    { id: 'ship', label: 'Tekne' },
    { id: 'plane', label: 'Uçak' },
    { id: 'helicopter', label: 'Helikopter' },
    { id: 'train', label: 'Tren' }
  ];

  var VEHICLE_COLORS = [
    { id: 'slate', bg: '#1e293b', label: 'Koyu gri' },
    { id: 'blue', bg: '#2563eb', label: 'Mavi' },
    { id: 'emerald', bg: '#059669', label: 'Yeşil' },
    { id: 'rose', bg: '#e11d48', label: 'Kırmızı' },
    { id: 'amber', bg: '#d97706', label: 'Turuncu' },
    { id: 'violet', bg: '#7c3aed', label: 'Mor' },
    { id: 'cyan', bg: '#0891b2', label: 'Turkuaz' },
    { id: 'stone', bg: '#57534e', label: 'Kahve' }
  ];

  var settings = Object.assign({}, DEFAULTS);

  // ---------- kalıcılık ----------
  function load() {
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') {
          Object.keys(DEFAULTS).forEach(function (k) {
            if (p[k] !== undefined && p[k] !== null) settings[k] = p[k];
          });
        }
      }
    } catch (e) { console.warn('Ayarlar okunamadı:', e); }
    return validate();
  }

  function validate() {
    if (['system', 'light', 'dark'].indexOf(settings.theme) < 0) settings.theme = 'system';
    if (!Array.isArray(settings.favoriteStations)) settings.favoriteStations = [];
    settings.favoriteStations = settings.favoriteStations.filter(function (s) { return s && typeof s.id === 'string' && /^(node|way|relation):[0-9]+$/.test(s.id) && typeof s.lat === 'number' && isFinite(s.lat) && Math.abs(s.lat) <= 90 && typeof s.lon === 'number' && isFinite(s.lon) && Math.abs(s.lon) <= 180; }).slice(0, 200).map(function (s) { return { id: s.id, lat: s.lat, lon: s.lon, name: String(s.name || 'İsimsiz istasyon').slice(0,160), brand: String(s.brand || '').slice(0,160), address: String(s.address || '').slice(0,300), hours: String(s.hours || '').slice(0,160) }; });
    if (['km', 'mi'].indexOf(settings.distanceUnit) < 0) settings.distanceUnit = 'km';
    if (['L', 'galUS', 'galUK'].indexOf(settings.volumeUnit) < 0) settings.volumeUnit = 'L';
    if (['L/100km', 'km/L', 'MPG-US', 'MPG-UK'].indexOf(settings.consumptionUnit) < 0) settings.consumptionUnit = 'L/100km';
    if (!CURRENCIES[settings.currency]) settings.currency = 'TRY';
    if (DATE_FORMATS.indexOf(settings.dateFormat) < 0) settings.dateFormat = 'DD/MM/YYYY';
    settings.weekStart = Number(settings.weekStart) === 0 ? 0 : 1;
    var navAllowed = ['timeline', 'calculator', 'stats', 'trips', 'reports', 'expenses', 'vehicles'];
    settings.navHomeVisible = settings.navHomeVisible !== false;
    var navInput = Array.isArray(settings.navItems) ? settings.navItems : ['timeline', 'calculator', 'stats', 'trips'];
    settings.navItems = navInput.filter(function (v, i, a) { return navAllowed.indexOf(v) >= 0 && a.indexOf(v) === i; }).slice(0, settings.navHomeVisible ? 4 : 5);
    if (!settings.navHomeVisible && !settings.navItems.length) { settings.navHomeVisible = true; }

    settings.autoLocalBackup = settings.autoLocalBackup !== false;
    if ([7, 14, 30].indexOf(Number(settings.localBackupKeep)) < 0) settings.localBackupKeep = 7;
    settings.localBackupKeep = Number(settings.localBackupKeep);
    settings.dataGuards = settings.dataGuards !== false;
    settings.language = settings.language === 'en' ? 'en' : 'tr';
    // v10.9: hava durumu şehri doğrulaması
    settings.weatherAuto = settings.weatherAuto !== false;
    settings.weatherCityId = String(settings.weatherCityId == null ? '' : settings.weatherCityId).slice(0, 8);
    settings.weatherCityName = String(settings.weatherCityName == null ? '' : settings.weatherCityName).slice(0, 80);
    var wlat = Number(settings.weatherLat), wlon = Number(settings.weatherLon);
    var okCoord = settings.weatherLat !== null && settings.weatherLon !== null &&
      isFinite(wlat) && isFinite(wlon) && wlat >= -90 && wlat <= 90 && wlon >= -180 && wlon <= 180;
    if (!okCoord) { settings.weatherLat = null; settings.weatherLon = null; settings.weatherCityId = ''; settings.weatherCityName = ''; }
    else { settings.weatherLat = wlat; settings.weatherLon = wlon; }
    return settings;
  }

  function save() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); return true; }
    catch (e) { console.error('Ayarlar kaydedilemedi:', e); return false; }
  }

  function get() { return Object.assign({}, settings); }

  function restoreSettingsSnapshot(snapshot) {
    Object.keys(settings).forEach(function (k) { delete settings[k]; });
    Object.keys(snapshot).forEach(function (k) { settings[k] = snapshot[k]; });
  }

  function set(key, value) {
    if (!(key in DEFAULTS)) return false;
    var previous = Object.assign({}, settings);
    settings[key] = value;
    validate();
    if (!save()) {
      restoreSettingsSnapshot(previous);
      return false;
    }
    if (key !== 'lastBackupAt' && JSON.stringify(previous) !== JSON.stringify(settings) && window.OktanoteCloudBackup) window.OktanoteCloudBackup.changed();
    return true;
  }

  // v10.9: birbiriyle ilişkili alanları TEK doğrulamada yaz.
  // (Örn. şehir adı + enlem + boylam: tek tek yazılırsa validate() ara durumda
  //  eksik koordinat görüp adı temizler ve seçim kaybolur.)
  function setMany(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    var previous = Object.assign({}, settings);
    var changed = false;
    Object.keys(obj).forEach(function (k) {
      if (k in DEFAULTS) { settings[k] = obj[k]; changed = true; }
    });
    if (!changed) return false;
    validate();
    if (!save()) {
      restoreSettingsSnapshot(previous);
      return false;
    }
    if (JSON.stringify(previous) !== JSON.stringify(settings) && window.OktanoteCloudBackup) window.OktanoteCloudBackup.changed();
    return true;
  }

  // ---------- birim dönüşümleri ----------
  var MI_PER_KM = 0.621371192;
  var L_PER_GALUS = 3.785411784;
  var L_PER_GALUK = 4.54609;

  function kmToDisplay(km) {
    return settings.distanceUnit === 'mi' ? Number(km || 0) * MI_PER_KM : Number(km || 0);
  }
  function displayToKm(v) {
    return settings.distanceUnit === 'mi' ? Number(v || 0) / MI_PER_KM : Number(v || 0);
  }
  function litersToDisplay(l) {
    var n = Number(l || 0);
    if (settings.volumeUnit === 'galUS') return n / L_PER_GALUS;
    if (settings.volumeUnit === 'galUK') return n / L_PER_GALUK;
    return n;
  }
  function displayToLiters(v) {
    var n = Number(v || 0);
    if (settings.volumeUnit === 'galUS') return n * L_PER_GALUS;
    if (settings.volumeUnit === 'galUK') return n * L_PER_GALUK;
    return n;
  }
  // v10.8: EN arayüzde mil kısaltması uluslararası 'mi' olur (TR'de 'mil' kalır).
  function distanceLabel() {
    if (settings.distanceUnit !== 'mi') return 'km';
    var en = window.YakitI18n && window.YakitI18n.getLang && window.YakitI18n.getLang() === 'en';
    return en ? 'mi' : 'mil';
  }
  function volumeLabel() {
    return settings.volumeUnit === 'galUS' ? 'gal (US)' : settings.volumeUnit === 'galUK' ? 'gal (UK)' : 'L';
  }

  // Tüketim: içeride her zaman L/100km saklanır
  function consumptionFromL100(l100) {
    var v = Number(l100 || 0);
    if (!v || !isFinite(v)) return 0;
    switch (settings.consumptionUnit) {
      case 'km/L': return 100 / v;
      case 'MPG-US': return (100 / v) * MI_PER_KM * L_PER_GALUS;
      case 'MPG-UK': return (100 / v) * MI_PER_KM * L_PER_GALUK;
      default: return v;
    }
  }
  function consumptionToL100(val) {
    var v = Number(val || 0);
    if (!v || !isFinite(v)) return 0;
    switch (settings.consumptionUnit) {
      case 'km/L': return 100 / v;
      case 'MPG-US': return 100 / ((v / L_PER_GALUS) / MI_PER_KM);
      case 'MPG-UK': return 100 / ((v / L_PER_GALUK) / MI_PER_KM);
      default: return v;
    }
  }
  function consumptionLabel() {
    return settings.consumptionUnit === 'L/100km' ? 'L/100km' : settings.consumptionUnit;
  }


  // ---------- hafta yardımcıları ----------
  function weekStartLabel(v) {
    var w = v === undefined ? settings.weekStart : Number(v);
    return w === 0 ? 'Pazar' : 'Pazartesi';
  }
  function dateKeyLocal(d) { return window.OktanoteDate.toDateKey(d); }
  // Seçilen haftanın ilk gününe göre [başlangıç, bitiş] (yerel tarih, DST güvenli)
  function weekRange(date, firstDay) {
    var d = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? window.OktanoteDate.parseDateKey(date) : (date ? new Date(date) : new Date());
    if (isNaN(d.getTime())) d = new Date();
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0);
    var fd = Number(firstDay === undefined ? settings.weekStart : firstDay) === 0 ? 0 : 1;
    var diff = (d.getDay() - fd + 7) % 7;
    var start = new Date(d); start.setDate(d.getDate() - diff);
    var end = new Date(start); end.setDate(start.getDate() + 6);
    return { start: start, end: end, startKey: dateKeyLocal(start), endKey: dateKeyLocal(end), firstDay: fd };
  }
  function inWeekRange(dateStr, range) {
    var k = String(dateStr || '').slice(0, 10);
    return !!k && k >= range.startKey && k <= range.endKey;
  }

  // ---------- biçimlendirme ----------
  function num(v, dec) {
    var d = dec === undefined ? 2 : dec;
    return Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function money(v) {
    var c = CURRENCIES[settings.currency] || CURRENCIES.TRY;
    return c.symbol + num(v, 2);
  }
  function currencySymbol() { return (CURRENCIES[settings.currency] || CURRENCIES.TRY).symbol; }
  function distance(km, dec) {
    return num(kmToDisplay(km), dec === undefined ? 0 : dec) + ' ' + distanceLabel();
  }
  function volume(l, dec) {
    return num(litersToDisplay(l), dec === undefined ? 2 : dec) + ' ' + volumeLabel();
  }
  function consumption(l100, dec) {
    return num(consumptionFromL100(l100), dec === undefined ? 1 : dec) + ' ' + consumptionLabel();
  }
  function pricePerVolume(pricePerLiter) {
    // L başına fiyatı seçilen hacim birimine çevir
    var v = Number(pricePerLiter || 0);
    if (settings.volumeUnit === 'galUS') v *= L_PER_GALUS;
    if (settings.volumeUnit === 'galUK') v *= L_PER_GALUK;
    return money(v);
  }

  function formatDate(iso) {
    var s = String(iso || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return s;
    return m[3] + '/' + m[2] + '/' + m[1];
  }

  // ---------- araç simgesi ----------
  function vehicleIcon(v) {
    var id = v && v.icon;
    if (!id || !VEHICLE_ICONS.some(function (i) { return i.id === id; })) {
      // yakıt türüne göre makul varsayılan
      var ft = v && v.fuelType;
      if (ft === 'Elektrik') id = 'car-side';
      else id = 'car';
    }
    return id;
  }
  function vehicleColor(v) {
    var id = v && v.color;
    var c = VEHICLE_COLORS.filter(function (x) { return x.id === id; })[0];
    return c || VEHICLE_COLORS[0];
  }
  function vehicleAvatarHtml(v, sizeClass) {
    var icon = vehicleIcon(v), col = vehicleColor(v);
    var cls = sizeClass || 'w-9 h-9 text-sm';
    return '<div class="' + cls + ' rounded-full text-white flex items-center justify-center shrink-0" ' +
      'style="background:' + col.bg + '"><i class="fa-solid fa-' + icon + '"></i></div>';
  }

  // ---------- YEDEKLEME ----------
  // Tüm veriyi (state + ayarlar + IndexedDB fotoğrafları) tek JSON'da toplar.
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error('Fotoğraf okunamadı')); };
      fr.readAsDataURL(blob);
    });
  }
  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl).split(',');
    var meta = parts[0] || '';
    var mime = (meta.match(/data:([^;]+)/) || [, 'image/jpeg'])[1];
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  // A MIME type and non-empty byte array do not prove that the bytes are an
  // actual image. Decode before changing any existing records or photo data.
  async function assertDecodableImage(blob) {
    var bitmapError = null;
    if (typeof createImageBitmap === 'function') {
      try {
        var bitmap = await createImageBitmap(blob);
        var validBitmap = bitmap && bitmap.width > 0 && bitmap.height > 0;
        if (bitmap && typeof bitmap.close === 'function') bitmap.close();
        if (validBitmap) return true;
        bitmapError = new Error('Görsel boyutları okunamadı');
      } catch (error) { bitmapError = error; }
    }

    if (typeof Image === 'function' && URL && typeof URL.createObjectURL === 'function') {
      var url = URL.createObjectURL(blob);
      try {
        await new Promise(function (resolve, reject) {
          var image = new Image();
          image.onload = function () {
            if (image.naturalWidth > 0 && image.naturalHeight > 0) resolve();
            else reject(new Error('Görsel boyutları geçersiz'));
          };
          image.onerror = function () { reject(new Error('Görsel dosyası çözümlenemedi')); };
          image.src = url;
        });
        return true;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    throw new Error(bitmapError && bitmapError.message
      ? bitmapError.message
      : 'Bu tarayıcıda görsel doğrulaması yapılamıyor.');
  }

  function missingPhotoReferences(state, photos) {
    var available = photos || {};
    var missing = Object.create(null);
    var refuels = state && Array.isArray(state.refuels) ? state.refuels : [];
    var expenses = state && Array.isArray(state.expenses) ? state.expenses : [];
    var vehicles = state && Array.isArray(state.vehicles) ? state.vehicles : [];
    refuels.concat(expenses, vehicles).forEach(function (record) {
      var refs = Array.isArray(record.photos) ? record.photos.slice() : [];
      if (record.profilePhoto) refs.push(record.profilePhoto);
      refs.forEach(function (ref) {
        if (typeof ref === 'string' && ref.indexOf('idb:') === 0) {
          var id = ref.slice(4);
          // An empty IndexedDB reference is malformed and must never be treated
          // as a valid photo key, even if a crafted backup contains photos[""].
          if (!id || !Object.prototype.hasOwnProperty.call(available, id)) missing[id || '(boş kimlik)'] = true;
        }
      });
    });
    return Object.keys(missing);
  }

  function photoReferenceError(state, photos) {
    var missing = missingPhotoReferences(state, photos);
    return missing.length
      ? 'Yedekte ' + missing.length + ' fotoğrafın verisi eksik. Fotoğraflı yedek oluşturulamadı.'
      : null;
  }

  async function buildBackup(opts) {
    var o = opts || {};
    var includePhotos = o.photos !== false;
    var api = window.YakitApp;
    if (includePhotos && api && typeof api.waitForPhotoInit === 'function') {
      await api.waitForPhotoInit();
    }
    var st = api && api.getState ? api.getState() : null;
    if (!st) throw new Error('Uygulama verisi okunamadı');

    var payload = {
      format: 'yakit-takip-backup',
      version: 7,
      createdAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      settings: get(),
      state: JSON.parse(JSON.stringify(st)),
      photos: {},
      photoCount: 0
    };

    if (includePhotos) {
      try {
        if (!api || typeof api.getAllPhotos !== 'function') {
          if (missingPhotoReferences(st, payload.photos).length) {
            throw new Error('Fotoğraf deposuna erişilemiyor; fotoğraflı yedek oluşturulamadı.');
          }
        } else {
          var all = await api.getAllPhotos();
          for (var i = 0; i < all.length; i++) {
            var rec = all[i];
            if (rec && rec.id && rec.blob) {
              payload.photos[String(rec.id)] = await blobToDataUrl(rec.blob);
            }
          }
        }
        var referenceError = photoReferenceError(st, payload.photos);
        if (referenceError) throw new Error(referenceError);
        payload.photoCount = Object.keys(payload.photos).length;
      } catch (e) {
        console.warn('Fotoğraflar yedeğe eklenemedi:', e);
        payload.photoWarning = e && e.message ? e.message : 'Fotoğraflar yedeğe eklenemedi.';
      }
    }
    return payload;
  }

  function backupFileName() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return 'oktanote-yedek-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.json';
  }

  function assertExportableBackup(payload) {
    if (payload.photoWarning) throw new Error(payload.photoWarning);
    var validationError = validateBackup(payload);
    if (validationError) throw new Error('Yedek doğrulanamadı: ' + validationError);
  }

  async function downloadBackup(opts) {
    var payload = await buildBackup(opts);
    assertExportableBackup(payload);
    var json = JSON.stringify(payload);
    var blob = new Blob([json], { type: 'application/json' });
    var name = backupFileName();
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    set('lastBackupAt', payload.createdAt);
    return { name: name, bytes: blob.size, photoCount: payload.photoCount, warning: payload.photoWarning };
  }

  async function shareBackup(opts) {
    var payload = await buildBackup(opts);
    assertExportableBackup(payload);
    var json = JSON.stringify(payload);
    var blob = new Blob([json], { type: 'application/json' });
    var name = backupFileName();
    var file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
      await navigator.share({ files: [file], title: 'Oktanote yedeği', text: 'Oktanote veri yedeği' });
      set('lastBackupAt', payload.createdAt);
      return { shared: true, name: name, bytes: blob.size, photoCount: payload.photoCount };
    }
    // Paylaşım desteklenmiyorsa indirmeye düş
    var r = await downloadBackup(opts);
    r.shared = false;
    return r;
  }

  function isRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function validateBackup(obj) {
    if (!isRecord(obj)) return 'Dosya okunamadı (geçersiz JSON).';
    if (obj.format !== 'yakit-takip-backup') return 'Bu bir Oktanote yedeği değil.';
    if (!isRecord(obj.state)) return 'Yedekte kayıt verisi yok.';
    var st = obj.state;
    if (!Array.isArray(st.vehicles) || !st.vehicles.length) return 'Yedekte araç bilgisi yok.';
    if (!Array.isArray(st.refuels)) return 'Yedekte dolum listesi bozuk.';

    var arrayFields = ['vehicles', 'refuels', 'expenses', 'trips', 'reminders', 'recurring'];
    for (var f = 0; f < arrayFields.length; f++) {
      var field = arrayFields[f];
      if (st[field] !== undefined && !Array.isArray(st[field])) return 'Yedekte "' + field + '" listesi bozuk.';
      if (Array.isArray(st[field])) {
        for (var i = 0; i < st[field].length; i++) {
          if (!isRecord(st[field][i])) return 'Yedekte "' + field + '" listesinde geçersiz kayıt var (sıra: ' + (i + 1) + ').';
        }
      }
    }

    // Her kayıt koleksiyonunda kimlik zorunlu ve koleksiyon içinde benzersiz olmalı.
    // Kimlikler farklı koleksiyonlarda aynı metin olabilir.
    var recordFields = ['refuels', 'expenses', 'trips', 'reminders', 'recurring'];
    for (var rf = 0; rf < recordFields.length; rf++) {
      var recordField = recordFields[rf];
      var records = st[recordField] || [];
      var recordIds = Object.create(null);
      for (var ri = 0; ri < records.length; ri++) {
        var recordId = records[ri].id;
        if (typeof recordId !== 'string' || !recordId.trim()) {
          return 'Yedekte "' + recordField + '" listesinde kimliği eksik veya geçersiz kayıt var (sıra: ' + (ri + 1) + ').';
        }
        if (Object.prototype.hasOwnProperty.call(recordIds, recordId)) {
          return 'Yedekte "' + recordField + '" listesinde yinelenen kayıt kimliği var.';
        }
        recordIds[recordId] = true;
      }
    }
    if (st.vehicles.length > 1000 || st.refuels.length > 100000 ||
        (st.expenses && st.expenses.length > 100000) ||
        (st.trips && st.trips.length > 100000) ||
        (st.reminders && st.reminders.length > 10000) ||
        (st.recurring && st.recurring.length > 10000)) {
      return 'Yedek, izin verilen kayıt sınırını aşıyor.';
    }
    var vehicleIds = Object.create(null);
    for (var v = 0; v < st.vehicles.length; v++) {
      var vehicle = st.vehicles[v];
      if (vehicle.id == null || !String(vehicle.id).trim() || String(vehicle.id).length > 200 || !String(vehicle.name || '').trim()) {
        return 'Yedekte araç kimliği veya adı eksik.';
      }
      var vid = String(vehicle.id);
      if (vehicleIds[vid]) return 'Yedekte yinelenen araç kimliği var.';
      vehicleIds[vid] = true;
    }
    if (st.activeVehicleId != null && !vehicleIds[String(st.activeVehicleId)]) {
      return 'Yedekte seçili araç bulunamadı.';
    }
    if (st.budgets !== undefined && !isRecord(st.budgets)) return 'Yedekte bütçe bilgisi bozuk.';
    if (obj.settings !== undefined && !isRecord(obj.settings)) return 'Yedekte ayar bilgisi bozuk.';

    if (obj.photos !== undefined && !isRecord(obj.photos)) return 'Yedekte fotoğraf listesi bozuk.';
    var photos = obj.photos || {}, photoIds = Object.keys(photos), totalBytes = 0;
    if (photoIds.length > 5000) return 'Yedekte izin verilenden fazla fotoğraf var.';
    for (var p = 0; p < photoIds.length; p++) {
      var data = photos[photoIds[p]];
      if (typeof data !== 'string' || data.length > 28 * 1024 * 1024 ||
          !/^data:image\/(?:jpeg|jpg|png|webp|gif|heic|heif);base64,[A-Za-z0-9+/]*={0,2}$/.test(data)) {
        return 'Yedekte geçersiz veya desteklenmeyen fotoğraf verisi var.';
      }
      var encoded = data.slice(data.indexOf(',') + 1);
      var bytes = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
      if (bytes <= 0 || bytes > 20 * 1024 * 1024) return 'Bir fotoğraf izin verilen 20 MB sınırını aşıyor.';
      totalBytes += bytes;
      if (totalBytes > 150 * 1024 * 1024) return 'Fotoğrafların toplam boyutu 150 MB sınırını aşıyor.';
    }
    var missingPhotoError = photoReferenceError(st, photos);
    if (missingPhotoError) return missingPhotoError;
    if (obj.version != null && (!Number.isInteger(Number(obj.version)) || Number(obj.version) < 1 || Number(obj.version) > 7)) {
      return 'Bu yedek biçimi desteklenmiyor.';
    }
    return null;
  }

  function summarizeBackup(obj) {
    var st = obj.state || {};
    return {
      createdAt: obj.createdAt || null,
      vehicles: (st.vehicles || []).length,
      refuels: (st.refuels || []).length,
      expenses: (st.expenses || []).length,
      trips: (st.trips || []).length,
      photos: obj.photoCount || Object.keys(obj.photos || {}).length,
      version: obj.version || null
    };
  }

  var restoreInProgress = false;

  // Birden fazla tıklama/çağrı aynı anda ayrı güvenlik yedekleri oluşturmasın.
  async function restoreBackup(obj, opts) {
    if (restoreInProgress) throw new Error('Bir geri yükleme işlemi zaten devam ediyor. Lütfen tamamlanmasını bekleyin.');
    restoreInProgress = true;
    if (window.OktanoteCloudBackup) window.OktanoteCloudBackup.invalidate();
    try { return await restoreBackupInternal(obj, opts); }
    finally { restoreInProgress = false; }
  }

  async function restoreBackupInternal(obj, opts) {
    var o = opts || {};
    var err = validateBackup(obj);
    if (err) throw new Error(err);

    var api = window.YakitApp;
    if (!api || !api.replaceState || !api.getState) throw new Error('Uygulama geri yükleme arayüzü bulunamadı');

    // Wait for startup migration/orphan cleanup before changing the photo store.
    // This prevents cleanup from using a stale record snapshot and deleting restored photos.
    if (typeof api.waitForPhotoInit === 'function') await api.waitForPhotoInit();

    // Bütün fotoğrafları herhangi bir veri değiştirilmeden önce bellekte doğrula.
    var preparedPhotos = [];
    if (o.photos !== false && obj.photos) {
      var photoIds = Object.keys(obj.photos);
      for (var i = 0; i < photoIds.length; i++) {
        try {
          var blob = dataUrlToBlob(obj.photos[photoIds[i]]);
          if (!blob || !/^image\//i.test(blob.type) || !blob.size) throw new Error('Geçersiz görsel');
          await assertDecodableImage(blob);
          preparedPhotos.push({ id: photoIds[i], blob: blob });
        } catch (photoError) {
          throw new Error('Fotoğraf doğrulanamadı (' + photoIds[i] + '): ' + (photoError.message || photoError));
        }
      }
    }

    var oldState = JSON.parse(JSON.stringify(api.getState()));
    var oldSettings = get();
    // Keep the exact persisted settings bytes as well as the in-memory snapshot.
    // A failed restore must not normalize or partially overwrite the user's prior settings.
    var oldSettingsRaw = localStorage.getItem(SETTINGS_KEY);
    var oldPhotos = null;
    if (o.photos !== false && obj.photos) {
      if (typeof api.getAllPhotos !== 'function' || typeof api.replaceAllPhotos !== 'function') {
        throw new Error('Fotoğraf deposu güvenli ve geri alınabilir biçimde değiştirilemiyor.');
      }
      oldPhotos = await api.getAllPhotos();
    }

    var safety = null;
    if (o.safety !== false) {
      try {
        safety = await createLocalBackup('safety');
        if (!safety || !safety.id || safety.warning) throw new Error(safety && safety.warning ? safety.warning : 'Güvenlik yedeği kimliği alınamadı.');
        // A successful IndexedDB write alone is insufficient: read the snapshot
        // back and require its SHA-256 checksum before allowing destructive restore.
        await verifyLocalBackup(safety.id);
      } catch (e) {
        throw new Error('Geri yükleme öncesi fotoğraflı güvenlik yedeği doğrulanamadı: ' + (e && e.message ? e.message : e));
      }
    }

    try {
      if (o.photos !== false && obj.photos) {
        await api.replaceAllPhotos(preparedPhotos);
        if (api.getAllPhotos) {
          var storedPhotos = await api.getAllPhotos();
          var storedPhotoMap = Object.create(null);
          storedPhotos.forEach(function (photo) {
            if (photo && photo.id != null && photo.blob && photo.blob.size > 0) storedPhotoMap[String(photo.id)] = true;
          });
          var missingStoredPhotos = missingPhotoReferences(obj.state, storedPhotoMap);
          if (missingStoredPhotos.length) {
            throw new Error('Geri yüklenen ' + missingStoredPhotos.length + ' fotoğraf depoda doğrulanamadı.');
          }
        } else if (preparedPhotos.length) {
          throw new Error('Geri yüklenen fotoğraflar depoda doğrulanamadı.');
        }
      }

      if (obj.settings && typeof obj.settings === 'object') {
        // Eski yedeklerde ana sayfa sabitti; bu tercihi geri yükle.
        if (Array.isArray(obj.settings.navItems) && obj.settings.navHomeVisible == null) settings.navHomeVisible = true;
        Object.keys(DEFAULTS).forEach(function (k) {
          if (obj.settings[k] !== undefined && obj.settings[k] !== null) settings[k] = obj.settings[k];
        });
        validate();
        if (!save()) throw new Error('Yedek ayarları kaydedilemedi');
      }
      api.replaceState(obj.state);
      // Eski yedeklerde görseller kayıtların içinde data URL olarak tutulabilir.
      // Açılış migrasyonu daha önce tamamlandığından restore sonrasında ayrıca taşı.
      if (typeof api.migrateRestoredPhotos === 'function') {
        await api.migrateRestoredPhotos();
      }
      if (api.getAllPhotos) {
        var finalPhotoRecords = await api.getAllPhotos();
        var finalPhotoMap = Object.create(null);
        finalPhotoRecords.forEach(function (photo) {
          if (photo && photo.id != null && photo.blob && photo.blob.size > 0) finalPhotoMap[String(photo.id)] = true;
        });
        var finalMissing = missingPhotoReferences(api.getState(), finalPhotoMap);
        if (finalMissing.length) {
          throw new Error('Geri yükleme sonrası ' + finalMissing.length + ' fotoğrafın depoda bulunduğu doğrulanamadı.');
        }
      }
    } catch (restoreError) {
      var rollbackErrors = [];
      try { if (oldPhotos !== null) await api.replaceAllPhotos(oldPhotos); }
      catch (photoRollbackError) { rollbackErrors.push('Fotoğraflar geri alınamadı'); }
      try {
        restoreSettingsSnapshot(oldSettings);
        if (oldSettingsRaw === null) localStorage.removeItem(SETTINGS_KEY);
        else localStorage.setItem(SETTINGS_KEY, oldSettingsRaw);
        if (localStorage.getItem(SETTINGS_KEY) !== oldSettingsRaw) throw new Error('Önceki ayar verisi geri okunamadı');
      } catch (settingsRollbackError) { rollbackErrors.push('Ayarlar geri alınamadı'); }
      try { api.replaceState(oldState); }
      catch (stateRollbackError) { rollbackErrors.push('Ana kayıtlar geri alınamadı'); }

      var message = 'Geri yükleme tamamlanamadı: ' + (restoreError && restoreError.message ? restoreError.message : restoreError);
      if (rollbackErrors.length) {
        message += '. UYARI: ' + rollbackErrors.join(', ') + '. Güvenlik yedeğini koruyun ve uygulamayı kapatmadan destek alın.';
        // A partial rollback must block further writes, and the lock must survive reload.
        try {
          if (typeof api.markDataRecoveryRequired === 'function') {
            api.markDataRecoveryRequired('Geri yükleme geri alınırken bazı veriler doğrulanamadı: ' + rollbackErrors.join(', '));
          }
        } catch (lockError) {
          message += ' Kurtarma kilidi kaydedilemedi; uygulamayı kapatmayın.';
        }
      }
      throw new Error(message);
    }

    return { photoCount: preparedPhotos.length, summary: summarizeBackup(obj), safetyBackupId: safety ? safety.id : null };
  }

  async function readBackupFile(file) {
    var text = await file.text();
    var obj;
    try { obj = JSON.parse(text); }
    catch (e) { throw new Error('Dosya geçerli bir JSON değil.'); }
    var err = validateBackup(obj);
    if (err) throw new Error(err);
    return obj;
  }


  // ---------- UYGULAMA İÇİ YEDEK (v10) ----------
  // Ayrı bir IndexedDB veritabanı: ana veri sıfırlansa bile yedekler kalır.
  // İnternet/Drive yoktur; her şey cihazda saklanır.
  var LOCAL_BACKUP_DB = 'yakitTakipBackups';
  var LOCAL_BACKUP_VERSION = 1;
  var localDbPromise = null;

  function openLocalBackupDb() {
    if (localDbPromise) return localDbPromise;
    localDbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') { reject(new Error('Bu tarayıcıda IndexedDB yok')); return; }
      var req = indexedDB.open(LOCAL_BACKUP_DB, LOCAL_BACKUP_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Yedek veritabanı açılamadı')); };
    });
    return localDbPromise;
  }

  function localReq(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Yedek işlemi başarısız')); };
    });
  }

  function localTxDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Yedek yazılamadı')); };
      tx.onabort = function () { reject(tx.error || new Error('Yedek işlemi yarıda kesildi')); };
    });
  }

  async function pruneLocalBackups(keep) {
    var n = Number(keep);
    if ([7, 14, 30].indexOf(n) < 0) n = settings.localBackupKeep || 7;
    var all = await listLocalBackups();
    // v10.1: en yeni güvenlik yedeği normal budamadan korunur
    var safety = null;
    for (var i = 0; i < all.length; i++) { if (all[i].kind === 'safety') { safety = all[i]; break; } }
    var pool = safety ? all.filter(function (m) { return m.id !== safety.id; }) : all;
    var old = pool.slice(n);
    if (!old.length) return 0;
    var tx = db.transaction('snapshots', 'readwrite');
    var st = tx.objectStore('snapshots');
    old.forEach(function (m) { st.delete(m.id); });
    await localTxDone(tx);
    return old.length;
  }

  async function backupChecksum(payload) {
    if (!window.crypto || !window.crypto.subtle || typeof TextEncoder === 'undefined') {
      throw new Error('Yedek bütünlük doğrulaması bu tarayıcıda kullanılamıyor.');
    }
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    var digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  // Güvenlik yedeklerinde createdAt ve lastBackupAt dışındaki içerik aynıysa
  // aynı mevcut durum için ikinci bir kopya üretme.
  function safetyBackupFingerprint(payload) {
    var copy = JSON.parse(JSON.stringify(payload));
    copy.createdAt = null;
    if (copy.settings && typeof copy.settings === 'object') copy.settings.lastBackupAt = null;
    return JSON.stringify(copy);
  }

  // kind: 'auto' | 'manual' | 'safety'. payload = buildBackup çıktısı (fotoğraflar dahil).
  async function createLocalBackup(kind) {
    var payload = await buildBackup({ photos: true });
    var validationError = validateBackup(payload);
    if (validationError) throw new Error('Yedek doğrulanamadı: ' + validationError);
    if (payload.photoWarning) throw new Error(payload.photoWarning);
    var json = JSON.stringify(payload);
    var checksum = await backupChecksum(payload);
    var k = (kind === 'manual' || kind === 'safety') ? kind : 'auto';
    var db = await openLocalBackupDb();
    var safetyFingerprint = k === 'safety' ? safetyBackupFingerprint(payload) : null;
    if (k === 'safety') {
      var readTx = db.transaction('snapshots', 'readonly');
      var existingSnapshots = await localReq(readTx.objectStore('snapshots').getAll());
      var matchingSafety = (existingSnapshots || []).filter(function (item) {
        if (!item || item.kind !== 'safety' || !item.payload) return false;
        try {
          var fingerprint = item.safetyFingerprint || safetyBackupFingerprint(item.payload);
          return fingerprint === safetyFingerprint;
        } catch (e) { return false; }
      }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
      if (matchingSafety.length) {
        var existing = matchingSafety[0];
        // Never reuse a legacy or damaged safety record without verifying its checksum.
        if (typeof existing.checksum === 'string' && /^[a-f0-9]{64}$/i.test(existing.checksum)) {
          var existingChecksum = await backupChecksum(existing.payload);
          if (existingChecksum === existing.checksum) {
            return { id: existing.id, createdAt: existing.createdAt, kind: existing.kind,
              bytes: existing.bytes, summary: existing.summary || summarizeBackup(existing.payload),
              photoCount: existing.payload.photoCount || Object.keys(existing.payload.photos || {}).length,
              warning: null, reused: true };
          }
        }
      }
    }
    var rec = {
      id: 'lb' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      createdAt: payload.createdAt,
      kind: k,
      bytes: new Blob([json]).size,
      checksum: checksum,
      safetyFingerprint: safetyFingerprint,
      appVersion: payload.appVersion,
      summary: summarizeBackup(payload),
      payload: payload
    };
    var tx = db.transaction('snapshots', 'readwrite');
    tx.objectStore('snapshots').put(rec);
    await localTxDone(tx);
    set('lastBackupAt', payload.createdAt);
    try { await pruneLocalBackups(settings.localBackupKeep); }
    catch (e) { console.warn('Eski yedekler budanamadı:', e); }
    return { id: rec.id, createdAt: rec.createdAt, kind: rec.kind, bytes: rec.bytes, summary: rec.summary, photoCount: payload.photoCount, warning: payload.photoWarning };
  }

  async function listLocalBackups() {
    var db = await openLocalBackupDb();
    var tx = db.transaction('snapshots', 'readonly');
    var all = await localReq(tx.objectStore('snapshots').getAll());
    return (all || []).map(function (r) {
      return { id: r.id, createdAt: r.createdAt, kind: r.kind, bytes: r.bytes, appVersion: r.appVersion, summary: r.summary };
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  }

  async function getLocalBackup(id) {
    var db = await openLocalBackupDb();
    var tx = db.transaction('snapshots', 'readonly');
    var rec = await localReq(tx.objectStore('snapshots').get(id));
    if (!rec) return null;
    var validationError = validateBackup(rec.payload);
    if (validationError) throw new Error('Yedek bozuk veya desteklenmiyor: ' + validationError);
    // Older local snapshots predate checksums; keep them restorable after schema validation.
    if (rec.checksum) {
      var actual = await backupChecksum(rec.payload);
      if (actual !== rec.checksum) throw new Error('Yedek bütünlük kontrolünden geçemedi. Orijinal yedek korunuyor.');
    }
    return rec.payload;
  }

  // Safety snapshots created immediately before restore must have a checksum.
  // Legacy user snapshots remain readable, but are never accepted as the restore safety point.
  async function verifyLocalBackup(id) {
    var db = await openLocalBackupDb();
    var tx = db.transaction('snapshots', 'readonly');
    var rec = await localReq(tx.objectStore('snapshots').get(id));
    if (!rec || !rec.payload) throw new Error('Güvenlik yedeği tekrar okunamadı.');
    if (typeof rec.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(rec.checksum)) {
      throw new Error('Güvenlik yedeğinde SHA-256 doğrulama bilgisi bulunamadı.');
    }
    var validationError = validateBackup(rec.payload);
    if (validationError) throw new Error('Güvenlik yedeği doğrulanamadı: ' + validationError);
    var actual = await backupChecksum(rec.payload);
    if (actual !== rec.checksum) throw new Error('Güvenlik yedeğinin SHA-256 doğrulaması başarısız.');
    return true;
  }

  async function deleteLocalBackup(id) {
    var db = await openLocalBackupDb();
    var tx = db.transaction('snapshots', 'readwrite');
    tx.objectStore('snapshots').delete(id);
    await localTxDone(tx);
  }

  async function clearLocalBackups() {
    var db = await openLocalBackupDb();
    var tx = db.transaction('snapshots', 'readwrite');
    tx.objectStore('snapshots').clear();
    await localTxDone(tx);
  }

  async function resetAllData() {
    var previousSettings = Object.assign({}, settings);
    var previousRaw = null;
    try { previousRaw = localStorage.getItem(SETTINGS_KEY); }
    catch (readError) { throw new Error('Mevcut ayarlar okunamadı; uygulama içi yedekler korunuyor.'); }

    Object.keys(DEFAULTS).forEach(function (k) { settings[k] = DEFAULTS[k]; });
    validate();
    if (!save()) {
      restoreSettingsSnapshot(previousSettings);
      try {
        var currentRaw = localStorage.getItem(SETTINGS_KEY);
        if (currentRaw !== previousRaw) {
          if (previousRaw == null) localStorage.removeItem(SETTINGS_KEY);
          else localStorage.setItem(SETTINGS_KEY, previousRaw);
        }
        if (localStorage.getItem(SETTINGS_KEY) !== previousRaw) {
          throw new Error('Önceki ayar verisi geri okunamadı.');
        }
      } catch (rollbackError) {
        throw new Error('Ayarlar sıfırlanamadı ve önceki ayar dosyası doğrulanamadı. Uygulama içi yedekler silinmedi.');
      }
      throw new Error('Ayarlar kaydedilemedi; mevcut ayarlar ve uygulama içi yedekler korundu.');
    }

    try { localStorage.removeItem(AUTO_STATUS_KEY); } catch (e) {}
    // Backup deletion is deliberately last: never clear recoverable backups
    // unless the reset settings have first been durably written.
    await clearLocalBackups();
    return true;
  }

  async function restoreLocalBackup(id) {
    var payload = await getLocalBackup(id);
    if (!payload) throw new Error('Yedek bulunamadı');
    return restoreBackup(payload, { photos: true });
  }

  // v10.1: otomatik yedek durumu (hata görünür uyarı için) — ayarlardan ayrı tutulur
  var AUTO_STATUS_KEY = 'yakitTakipAutoBackupStatus';
  function getAutoBackupStatus() {
    try {
      var raw = localStorage.getItem(AUTO_STATUS_KEY);
      if (!raw) return null;
      var p = JSON.parse(raw);
      return p && typeof p === 'object' ? p : null;
    } catch (e) { return null; }
  }
  function setAutoBackupStatus(st) {
    try { localStorage.setItem(AUTO_STATUS_KEY, JSON.stringify(st)); } catch (e) {}
  }

  // Açılışta çağrılır: açıksa ve son yedeğin üzerinden 24 saat geçtiyse alır.
  // force=true (tekrar dene) 24 saat kuralını atlar.
  async function maybeAutoBackup(force) {
    if (!settings.autoLocalBackup && !force) return null;
    try {
      if (!force) {
        var all = await listLocalBackups();
        if (all.length) {
          var age = Date.now() - new Date(all[0].createdAt).getTime();
          if (isFinite(age) && age < 24 * 3600 * 1000) {
            setAutoBackupStatus({ ok: true, at: all[0].createdAt, skipped: true });
            return null;
          }
        }
      }
      var r = await createLocalBackup('auto');
      setAutoBackupStatus({ ok: true, at: r.createdAt, error: null });
      return r;
    } catch (e) {
      console.warn('Otomatik yedek alınamadı:', e);
      setAutoBackupStatus({ ok: false, at: new Date().toISOString(), error: String(e && e.message ? e.message : e) });
      return null;
    }
  }

  async function retryAutoBackup() { return maybeAutoBackup(true); }

  // ---------- dışa aktarım ----------
  window.YakitSettings = {
    APP_VERSION: APP_VERSION,
    DEFAULTS: DEFAULTS,
    CURRENCIES: CURRENCIES,
    DATE_FORMATS: DATE_FORMATS,
    VEHICLE_ICONS: VEHICLE_ICONS,
    VEHICLE_COLORS: VEHICLE_COLORS,
    load: load, save: save, get: get, set: set, setMany: setMany,
    kmToDisplay: kmToDisplay, displayToKm: displayToKm,
    litersToDisplay: litersToDisplay, displayToLiters: displayToLiters,
    distanceLabel: distanceLabel, volumeLabel: volumeLabel,
    consumptionFromL100: consumptionFromL100, consumptionToL100: consumptionToL100,
    consumptionLabel: consumptionLabel,
    weekStartLabel: weekStartLabel, weekRange: weekRange, inWeekRange: inWeekRange,
    num: num, money: money, currencySymbol: currencySymbol,
    distance: distance, volume: volume, consumption: consumption,
    pricePerVolume: pricePerVolume, formatDate: formatDate,
    vehicleIcon: vehicleIcon, vehicleColor: vehicleColor, vehicleAvatarHtml: vehicleAvatarHtml,
    buildBackup: buildBackup, downloadBackup: downloadBackup, shareBackup: shareBackup,
    restoreBackup: restoreBackup, isRestoring: function () { return restoreInProgress; }, readBackupFile: readBackupFile,
    validateBackup: validateBackup, summarizeBackup: summarizeBackup,
    missingPhotoReferences: missingPhotoReferences,
    backupFileName: backupFileName,
    dataUrlToBlob: dataUrlToBlob, blobToDataUrl: blobToDataUrl,
    createLocalBackup: createLocalBackup, listLocalBackups: listLocalBackups,
    getLocalBackup: getLocalBackup, verifyLocalBackup: verifyLocalBackup, deleteLocalBackup: deleteLocalBackup,
    clearLocalBackups: clearLocalBackups, resetAllData: resetAllData,
    restoreLocalBackup: restoreLocalBackup, maybeAutoBackup: maybeAutoBackup,
    pruneLocalBackups: pruneLocalBackups,
    getAutoBackupStatus: getAutoBackupStatus, retryAutoBackup: retryAutoBackup
  };

  load();
})();
