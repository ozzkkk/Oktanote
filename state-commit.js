(function (root) {
  'use strict';

  function cloneJson(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function isPromiseLike(value) {
    return value != null && (typeof value === 'object' || typeof value === 'function') &&
      typeof value.then === 'function';
  }

  function validationPassed(result) {
    return result === true || !!(result && result.ok === true);
  }

  function createStateCommit(adapters) {
    adapters = adapters || {};
    var required = ['getState', 'setState', 'readPersisted', 'restorePersisted', 'validateState', 'persist'];
    for (var i = 0; i < required.length; i++) {
      if (typeof adapters[required[i]] !== 'function') {
        throw new Error('StateCommit adapter eksik: ' + required[i]);
      }
    }

    var busy = false;

    function commit(mutation, options) {
      options = options || {};
      if (typeof mutation !== 'function') {
        return { ok: false, error: new Error('Değişiklik fonksiyonu gerekli.'), rollbackOk: true };
      }
      if (busy) {
        return { ok: false, error: new Error('Başka bir kayıt işlemi devam ediyor.'), rollbackOk: true };
      }

      busy = true;
      var stateSnapshot;
      var persistedSnapshot;
      var contextSnapshot;
      var snapshotReady = false;
      var rollbackOk = true;

      try {
        stateSnapshot = cloneJson(adapters.getState());
        persistedSnapshot = adapters.readPersisted();
        if (persistedSnapshot != null && typeof persistedSnapshot !== 'string') {
          throw new Error('Önceki kalıcı kayıt ham metin olarak okunamadı.');
        }
        contextSnapshot = typeof adapters.captureContext === 'function'
          ? adapters.captureContext()
          : undefined;
        snapshotReady = true;

        var draftState = cloneJson(stateSnapshot);
        var mutationResult = mutation(draftState);
        if (isPromiseLike(mutationResult)) {
          throw new Error('Kayıt değişikliği eşzamanlı olmalı; async işlem commit dışında yürütülmeli.');
        }

        adapters.setState(draftState);
        var stateAfterMutation = adapters.getState();
        var validation = adapters.validateState(stateAfterMutation);
        if (!validationPassed(validation)) {
          throw new Error(validation && validation.reason
            ? validation.reason
            : 'Değişiklik sonrası kayıt yapısı doğrulanamadı.');
        }

        var expectedRaw = (adapters.serialize || JSON.stringify)(stateAfterMutation);
        if (typeof expectedRaw !== 'string' || !expectedRaw) {
          throw new Error('Yeni kayıt verisi serileştirilemedi.');
        }

        if (typeof options.beforePersist === 'function') {
          var beforePersistResult = options.beforePersist(adapters.getState(), cloneJson(stateSnapshot));
          if (isPromiseLike(beforePersistResult)) {
            throw new Error('beforePersist işlemi eşzamanlı olmalı.');
          }
        }

        var persistResult = adapters.persist();
        if (isPromiseLike(persistResult)) {
          throw new Error('Kalıcı kayıt fonksiyonu eşzamanlı olmalı.');
        }
        if (persistResult !== true) {
          throw new Error('Kalıcı kayıt başarısız oldu.');
        }

        var readBack = adapters.readPersisted();
        if (typeof readBack !== 'string' || readBack !== expectedRaw) {
          throw new Error('Kaydedilen veri depodan geri okunduğunda eşleşmedi.');
        }

        var parsedReadBack;
        try {
          parsedReadBack = JSON.parse(readBack);
        } catch (readError) {
          throw new Error('Depodan geri okunan kayıt geçerli JSON değil.');
        }
        var readBackValidation = adapters.validateState(parsedReadBack);
        if (!validationPassed(readBackValidation)) {
          throw new Error('Depodan geri okunan kayıt doğrulamadan geçemedi.');
        }

        var afterCommitError = null;
        if (typeof options.afterCommit === 'function') {
          try {
            var effectResult = options.afterCommit(cloneJson(adapters.getState()), cloneJson(stateSnapshot));
            if (isPromiseLike(effectResult)) {
              effectResult.catch(function (error) {
                if (typeof adapters.onPostCommitError === 'function') {
                  try { adapters.onPostCommitError(error); } catch (ignored) {}
                }
              });
            }
          } catch (effectError) {
            afterCommitError = effectError;
            if (typeof adapters.onPostCommitError === 'function') {
              try { adapters.onPostCommitError(effectError); } catch (ignored) {}
            }
          }
        }
        if (typeof adapters.onVerifiedCommit === 'function' && expectedRaw !== (adapters.serialize || JSON.stringify)(stateSnapshot)) {
          try { adapters.onVerifiedCommit(); } catch (notifyError) { console.error('Bulut yedeği planlanamadı:', notifyError); }
        }
        return { ok: true, afterCommitError: afterCommitError, rollbackOk: true };
      } catch (error) {
        if (snapshotReady) {
          try {
            adapters.setState(cloneJson(stateSnapshot));
            var restoredStateRaw = (adapters.serialize || JSON.stringify)(adapters.getState());
            var snapshotStateRaw = (adapters.serialize || JSON.stringify)(stateSnapshot);
            if (restoredStateRaw !== snapshotStateRaw) rollbackOk = false;
          } catch (stateRestoreError) {
            rollbackOk = false;
          }
          try {
            // A persistence failure may happen before storage is touched. Do not
            // perform an unnecessary write-back if the original bytes are intact.
            if (adapters.readPersisted() !== persistedSnapshot) {
              adapters.restorePersisted(persistedSnapshot);
            }
            if (adapters.readPersisted() !== persistedSnapshot) rollbackOk = false;
          } catch (storageRestoreError) {
            rollbackOk = false;
          }
          if (typeof adapters.restoreContext === 'function') {
            try { adapters.restoreContext(contextSnapshot); }
            catch (contextRestoreError) { rollbackOk = false; }
          }
        }

        if (!rollbackOk && typeof adapters.onRollbackFailure === 'function') {
          try { adapters.onRollbackFailure(error); } catch (ignored) {}
        }
        if (typeof options.onError === 'function') {
          try { options.onError(error, { rollbackOk: rollbackOk }); } catch (ignored) {}
        }
        return { ok: false, error: error, rollbackOk: rollbackOk };
      } finally {
        busy = false;
      }
    }

    return {
      commit: commit,
      isBusy: function () { return busy; }
    };
  }

  root.YakitStateCommit = { create: createStateCommit };
})(typeof window !== 'undefined' ? window : globalThis);
