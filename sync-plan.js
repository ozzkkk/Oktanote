/* Oktanote v12.9.39 — Saf senkronizasyon planlama ve çakışma kuralları */
(function () {
  'use strict';
  var COLLECTIONS = ['vehicles', 'refuels', 'expenses', 'trips', 'reminders', 'recurring'];
  function stable(value) {
    if (value === undefined) return '__undefined__';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(value[k]); }).join(',') + '}';
  }
  function same(a, b) { return stable(a) === stable(b); }
  function stateToMap(state) {
    var map = {};
    COLLECTIONS.forEach(function (collection) {
      (Array.isArray(state[collection]) ? state[collection] : []).forEach(function (record) {
        if (record && record.id != null) map[collection + '/' + String(record.id)] = record;
      });
    });
    // App-level state lives separately from actual budget records.
    map['app_state/__app_state__'] = {
      budgets: state.budgets && typeof state.budgets === 'object' ? state.budgets : {},
      activeVehicleId: state.activeVehicleId || null
    };
    return map;
  }
  function mapToState(map, original) {
    var next = Object.assign({}, original);
    COLLECTIONS.forEach(function (collection) {
      next[collection] = Object.keys(map).filter(function (key) { return key.indexOf(collection + '/') === 0; })
        .map(function (key) { return map[key]; });
    });
    var app = map['app_state/__app_state__'] || map['budgets/__app_state__'];
    next.budgets = app && app.budgets && typeof app.budgets === 'object' ? app.budgets : {};
    if (app && app.activeVehicleId) next.activeVehicleId = app.activeVehicleId;
    if (!next.vehicles.some(function (v) { return v.id === next.activeVehicleId; })) {
      next.activeVehicleId = next.vehicles[0] ? next.vehicles[0].id : null;
    }
    return next;
  }
  function remoteToMap(rows) {
    var map = {}, revisions = {}, physical = {};
    (rows || []).forEach(function (row) {
      var physicalKey = row.collection + '/' + row.record_id;
      var isLegacyAppState = row.collection === 'budgets' &&
        row.record_id === '__app_state__' && row.data &&
        typeof row.data === 'object' &&
        (Object.prototype.hasOwnProperty.call(row.data, 'budgets') ||
         Object.prototype.hasOwnProperty.call(row.data, 'activeVehicleId'));
      var key = isLegacyAppState ? 'app_state/__app_state__' : physicalKey;
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        throw new Error('Bulutta aynı mantıksal kimliğe karşılık gelen birden fazla kayıt bulundu (' + key + '). Hiçbir kayıt değiştirilmedi.');
      }
      map[key] = row.data;
      revisions[key] = Number(row.revision);
      physical[key] = { collection: row.collection, record_id: row.record_id };
    });
    return { map: map, revisions: revisions, physical: physical };
  }
  function mergeAppState(local, remote, base, mergedVehicles, resolutions) {
    local = local && typeof local === 'object' ? local : {};
    remote = remote && typeof remote === 'object' ? remote : {};
    base = base && typeof base === 'object' ? base : null;
    resolutions = resolutions || {};
    var localBudgets = local.budgets && typeof local.budgets === 'object' && !Array.isArray(local.budgets) ? local.budgets : {};
    var remoteBudgets = remote.budgets && typeof remote.budgets === 'object' && !Array.isArray(remote.budgets) ? remote.budgets : {};
    var baseBudgets = base && base.budgets && typeof base.budgets === 'object' && !Array.isArray(base.budgets) ? base.budgets : {};
    var budgets = {}, conflicts = [], conflictItems = [];
    var ids = new Set(Object.keys(localBudgets).concat(Object.keys(remoteBudgets), Object.keys(baseBudgets)));
    ids.forEach(function (id) {
      var hasLocal = Object.prototype.hasOwnProperty.call(localBudgets, id);
      var hasRemote = Object.prototype.hasOwnProperty.call(remoteBudgets, id);
      var hasBase = !!base && Object.prototype.hasOwnProperty.call(baseBudgets, id);
      var l = hasLocal ? localBudgets[id] : undefined;
      var r = hasRemote ? remoteBudgets[id] : undefined;
      var b = hasBase ? baseBudgets[id] : undefined;
      var localChanged = !same(l, b), remoteChanged = !same(r, b), chosen;
      var budgetKey = 'app_state/budgets/' + id;
      if (!hasBase) {
        if (hasLocal && hasRemote && !same(l, r)) {
          var firstFingerprint = stable({ local: l, remote: r, base: b });
          var firstChoice = resolutions[budgetKey];
          if (firstChoice && (firstChoice.side === 'local' || firstChoice.side === 'remote') && firstChoice.fingerprint === firstFingerprint) chosen = firstChoice.side === 'local' ? l : r;
          else { conflicts.push(budgetKey); conflictItems.push({ key: budgetKey, local: l, remote: r, base: b, fingerprint: firstFingerprint }); }
        } else chosen = hasLocal ? l : r;
      } else if (localChanged && remoteChanged && !same(l, r)) {
        var fingerprint = stable({ local: l, remote: r, base: b });
        var choice = resolutions[budgetKey];
        if (choice && (choice.side === 'local' || choice.side === 'remote') && choice.fingerprint === fingerprint) chosen = choice.side === 'local' ? l : r;
        else { conflicts.push(budgetKey); conflictItems.push({ key: budgetKey, local: l, remote: r, base: b, fingerprint: fingerprint }); }
      } else {
        chosen = localChanged ? l : r;
      }
      if (chosen !== undefined) budgets[id] = chosen;
    });
    var validIds = new Set((mergedVehicles || []).map(function (vehicle) { return vehicle && vehicle.id; }).filter(Boolean));
    var localActive = local.activeVehicleId || null;
    var remoteActive = remote.activeVehicleId || null;
    var activeVehicleId = validIds.has(localActive) ? localActive :
      (validIds.has(remoteActive) ? remoteActive : ((mergedVehicles || [])[0] || {}).id || null);
    return { value: { budgets: budgets, activeVehicleId: activeVehicleId }, conflicts: conflicts, conflictItems: conflictItems };
  }
  function planMerge(local, remote, base, resolutions) {
    var merged = {};
    var upserts = [], deletes = [], conflicts = [], conflictItems = [];
    resolutions = resolutions || {};
    var appKey = 'app_state/__app_state__';
    var keys = new Set(Object.keys(local).concat(Object.keys(remote), Object.keys(base || {})));
    keys.delete(appKey);
    keys.forEach(function (key) {
      var l = Object.prototype.hasOwnProperty.call(local, key) ? local[key] : undefined;
      var r = Object.prototype.hasOwnProperty.call(remote, key) ? remote[key] : undefined;
      var hasBase = !!base && Object.prototype.hasOwnProperty.call(base, key);
      var b = hasBase ? base[key] : undefined;
      var lc = !same(l, b), rc = !same(r, b);
      var chosen, resolved = false;
      if (!hasBase) {
        if (l !== undefined && r !== undefined && !same(l, r)) {
          var firstFingerprint = stable({ local: l, remote: r, base: b });
          var firstChoice = resolutions[key];
          if (firstChoice && (firstChoice.side === 'local' || firstChoice.side === 'remote') && firstChoice.fingerprint === firstFingerprint) { chosen = firstChoice.side === 'local' ? l : r; resolved = true; }
          else { conflicts.push(key); conflictItems.push({ key: key, local: l, remote: r, base: b, fingerprint: firstFingerprint }); }
        } else chosen = l !== undefined ? l : r;
      } else if (lc && rc && !same(l, r)) {
        var fingerprint = stable({ local: l, remote: r, base: b });
        var choice = resolutions[key];
        if (choice && (choice.side === 'local' || choice.side === 'remote') && choice.fingerprint === fingerprint) { chosen = choice.side === 'local' ? l : r; resolved = true; }
        else { conflicts.push(key); conflictItems.push({ key: key, local: l, remote: r, base: b, fingerprint: fingerprint }); }
      } else if (lc) {
        chosen = l;
      } else {
        chosen = r;
      }
      if (chosen !== undefined) merged[key] = chosen;
      if (chosen !== undefined && (r === undefined || !same(chosen, r))) {
        var parts = key.split('/');
        upserts.push({ collection: parts[0], record_id: parts.slice(1).join('/'), data: chosen });
      } else if (chosen === undefined && r !== undefined && hasBase && ((lc && !rc) || resolved)) {
        deletes.push(key);
      }
    });
    var vehicles = Object.keys(merged).filter(function (key) { return key.indexOf('vehicles/') === 0; }).map(function (key) { return merged[key]; });
    var app = mergeAppState(local[appKey], remote[appKey], base && base[appKey], vehicles, resolutions);
    conflicts = conflicts.concat(app.conflicts);
    conflictItems = conflictItems.concat(app.conflictItems);
    merged[appKey] = app.value;
    if (!Object.prototype.hasOwnProperty.call(remote, appKey) || !same(app.value, remote[appKey])) {
      upserts.push({ collection: 'app_state', record_id: '__app_state__', data: app.value });
    }
    return { merged: merged, upserts: upserts, deletes: deletes, conflicts: conflicts, conflictItems: conflictItems };
  }
  function detectConflicts(local, remote, base, resolutions) {
    return planMerge(local, remote, base, resolutions).conflictItems;
  }
  window.OktanoteSyncPlan = { stable: stable, same: same, stateToMap: stateToMap, mapToState: mapToState, remoteToMap: remoteToMap, mergeAppState: mergeAppState, planMerge: planMerge, detectConflicts: detectConflicts };
})();
