/* Oktanote v12.9.28 — yerel takvim tarihleri */
(function (root) {
  'use strict';
  function parseDateKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return new Date(NaN);
    var year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    if (!year || month < 1 || month > 12 || day < 1 || day > 31) return new Date(NaN);
    var d = new Date(0);
    d.setHours(12, 0, 0, 0);
    d.setFullYear(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return new Date(NaN);
    return d;
  }
  function toDateKey(value) {
    var d;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) d = parseDateKey(value);
    else d = value == null ? new Date() : new Date(value);
    if (isNaN(d.getTime())) return '';
    return String(d.getFullYear()).padStart(4, '0') + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function todayKey() { return toDateKey(new Date()); }
  function addMonths(key, months) {
    var d = parseDateKey(key), n = Number(months);
    if (isNaN(d.getTime()) || !Number.isFinite(n)) return '';
    n = Math.trunc(n);
    var day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    var last = new Date(d.getTime());
    last.setMonth(last.getMonth() + 1, 0);
    d.setDate(Math.min(day, last.getDate()));
    return toDateKey(d);
  }
  function daysBetween(a, b) {
    var ka = toDateKey(a), kb = toDateKey(b);
    if (!ka || !kb) return NaN;
    function utcDay(key) {
      var parts = key.split('-').map(Number), date = new Date(0);
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCFullYear(parts[0], parts[1] - 1, parts[2]);
      return date.getTime();
    }
    return Math.round((utcDay(kb) - utcDay(ka)) / 86400000);
  }
  root.OktanoteDate = Object.freeze({ toDateKey: toDateKey, parseDateKey: parseDateKey, todayKey: todayKey, addMonths: addMonths, daysBetween: daysBetween });
})(window);
