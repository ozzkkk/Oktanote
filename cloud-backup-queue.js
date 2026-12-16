/* Account-bound latest-state queue. */
(function (root) {
  'use strict';
  function createQueue(options) {
    var pendingPrefix = 'oktanote-cloud-backup-pending-v1:';
    var generation = 0, active = null, timer = null;
    function key(owner) { return pendingPrefix + owner; }
    function pending(owner) { return options.storage.getItem(key(owner)); }
    function notify(status) { if (options.onStatus) options.onStatus(status); }
    function enqueue(owner) {
      if (!owner || typeof owner !== 'string') throw new Error('Yedek hesabı doğrulanamadı.');
      var token = options.randomToken();
      // A unique token and read-back prevent an in-flight upload from clearing
      // a newer change. Each owner has a separate durable marker.
      options.storage.setItem(key(owner), token);
      if (pending(owner) !== token) throw new Error('Bekleyen bulut yedeği kaydedilemedi.');
      generation++;
      notify({ state: 'pending', owner: owner });
      return token;
    }
    async function attempt(owner, kind) {
      if (!owner) throw new Error('Yedek hesabı doğrulanamadı.');
      if (active) { await active; return attempt(owner, kind); }
      var work = (async function () {
        var token = pending(owner), startGeneration = generation;
        if (kind !== 'manual' && !token) return null;
        if (await options.getOwner() !== owner) throw new Error('Etkin hesap yedek sahibinden farklı.');
        if (!options.isReady()) throw new Error('Kayıt veya fotoğraf işlemi tamamlanana kadar yedek bekliyor.');
        var backup = await options.buildBackup();
        var validationError = options.validateBackup(backup);
        if (backup.photoWarning || validationError) throw new Error(backup.photoWarning || validationError);
        if (!options.isReady() || generation !== startGeneration || (token && pending(owner) !== token) || await options.getOwner() !== owner) {
          throw new Error('Yedek hazırlanırken veriler veya hesap değişti; tekrar denenecek.');
        }
        // The server must compare expectedOwner to auth.uid(), including when the
        // SDK changes the request's session between this check and the request.
        var result = await options.saveBackup(backup, kind, owner);
        if (!result || !result.id) throw new Error('Bulut yedeği doğrulanamadı.');
        if (token && pending(owner) === token) options.storage.removeItem(key(owner));
        notify({ state: pending(owner) ? 'pending' : 'success', owner: owner, result: result });
        return result;
      })();
      active = work;
      try { return await work; }
      catch (error) { notify({ state: 'error', owner: owner, error: error }); throw error; }
      finally { if (active === work) active = null; }
    }
    function schedule(owner, delay) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        attempt(owner, 'auto').catch(function () {});
      }, delay == null ? 2000 : delay);
    }
    return { enqueue: enqueue, pending: pending, attempt: attempt, schedule: schedule, invalidate: function () { generation++; } };
  }
  root.OktanoteCloudBackupQueue = { create: createQueue };
})(typeof window === 'undefined' ? globalThis : window);
