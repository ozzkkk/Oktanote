/* Account-bound cloud backup integration; device backups remain independent. */
(function () {
  'use strict';
  var OWNER_KEY = 'oktanote-cloud-sync-owner-v1';
  var status = { state: 'idle' };
  var queue;
  function owner() {
    try { return window.YakitSync && window.YakitSync.isEnabled() ? localStorage.getItem(OWNER_KEY) : null; }
    catch (_) { return null; }
  }
  async function connection(expected) {
    if (!expected || owner() !== expected) throw new Error('Bulut senkronizasyonu bu hesap için etkin değil.');
    var client = await window.YakitAuth.getClient();
    var response = await client.auth.getSession();
    if (response.error) throw response.error;
    var user = response.data.session && response.data.session.user;
    if (!user || user.id !== expected || owner() !== expected) throw new Error('Oturum yedek sahibiyle eşleşmiyor.');
    return client;
  }
  async function rpc(name, args, expected) {
    var client = await connection(expected);
    var result = await client.rpc(name, args);
    if (result.error) throw result.error;
    return result.data;
  }
  function ready() {
    return !!(window.YakitApp && window.YakitSettings && window.YakitApp.isBackupReady &&
      window.YakitApp.isBackupReady() && !window.YakitSettings.isRestoring() &&
      window.YakitSync && !window.YakitSync.isBusy());
  }
  function refreshStatus(next) {
    status = next;
    window.dispatchEvent(new Event('oktanote-cloud-backup-status'));
  }
  queue = window.OktanoteCloudBackupQueue.create({
    storage: localStorage,
    randomToken: function () {
      if (!window.crypto || !window.crypto.randomUUID) throw new Error('Güvenli yedek kimliği oluşturulamıyor.');
      return window.crypto.randomUUID();
    },
    getOwner: async function () { var expected = owner(); if (!expected) return null; await connection(expected); return expected; },
    isReady: ready,
    buildBackup: async function () {
      var stateBefore = JSON.stringify(window.YakitApp.getState());
      var settingsBefore = JSON.stringify(window.YakitSettings.get());
      var backup = await window.YakitSettings.buildBackup({ photos: true });
      if (stateBefore !== JSON.stringify(window.YakitApp.getState()) || settingsBefore !== JSON.stringify(window.YakitSettings.get())) {
        throw new Error('Yedek hazırlanırken veriler değişti; tekrar denenecek.');
      }
      return backup;
    },
    validateBackup: function (value) { return window.YakitSettings.validateBackup(value); },
    saveBackup: function (backup, kind, expected) {
      return rpc('oktanote_save_cloud_backup', { p_payload: backup, p_kind: kind, p_expected_user: expected }, expected);
    },
    onStatus: refreshStatus
  });
  function changed() {
    var uid = owner();
    if (!uid) return;
    try { queue.enqueue(uid); queue.schedule(uid, 3000); }
    catch (error) { refreshStatus({ state: 'error', owner: uid, error: error }); }
  }
  async function manual() {
    var uid = owner();
    if (!uid) throw new Error('Önce hesabınızda bulut senkronizasyonunu etkinleştirin.');
    return queue.attempt(uid, 'manual');
  }
  async function list() {
    var uid = owner();
    if (!uid) throw new Error('Bulut yedekleri için hesabınızda senkronizasyonu etkinleştirin.');
    return rpc('oktanote_list_cloud_backups', { p_expected_user: uid }, uid);
  }
  async function read(id) {
    var uid = owner();
    if (!uid) throw new Error('Bulut yedeği için hesabınıza giriş yapın.');
    var data = await rpc('oktanote_read_cloud_backup', { p_id: id, p_expected_user: uid }, uid);
    var error = window.YakitSettings.validateBackup(data);
    if (error || data.photoWarning) throw new Error(error || data.photoWarning);
    return data;
  }
  function retry() {
    var uid = owner();
    if (uid && queue.pending(uid)) queue.schedule(uid, 1000);
  }
  window.addEventListener('online', retry);
  window.addEventListener('storage', retry);
  window.addEventListener('DOMContentLoaded', function () { setTimeout(retry, 5000); });
  setInterval(retry, 30000);
  function getStatus() {
    var uid = owner();
    if (!uid) return { state: 'idle' };
    var hasPending = false;
    try { hasPending = !!queue.pending(uid); } catch (_) {}
    if (status.owner === uid && status.state === 'error') return { state: 'error', owner: uid, error: status.error, pending: hasPending };
    if (hasPending) return { state: 'pending', owner: uid };
    if (status.owner === uid && status.state === 'success') return status;
    return { state: 'idle', owner: uid };
  }
  window.OktanoteCloudBackup = { changed: changed, invalidate: function () { queue.invalidate(); }, manual: manual, list: list, read: read,
    retry: retry, getStatus: getStatus, isEnabled: function () { return !!owner(); } };
})();
