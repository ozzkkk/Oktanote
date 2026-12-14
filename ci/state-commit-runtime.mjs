import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function fixture(options = {}) {
  let state = { count: 1, items: ['first'] };
  let raw = JSON.stringify(state);
  let failWrite = false;
  let corruptReadBack = false;
  let persistedCount = 0;
  let failRestore = false;
  let ignoreRestore = false;
  let context = { recoveryRequired: false, recoveryReason: '' };
  const events = [];
  const apiContext = { window: {} };
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), apiContext, { timeout: 3000 });

  const api = apiContext.window.YakitStateCommit.create({
    getState: () => state,
    setState: value => { state = value; },
    readPersisted: () => { if (corruptReadBack && persistedCount > 0) { corruptReadBack = false; return raw + ' '; } return raw; },
    writePersisted: value => { if (failWrite) throw new Error('storage write failed'); raw = value; },
    restorePersisted: value => { if (failRestore) throw new Error('storage restore failed'); if (!ignoreRestore) raw = value; },
    validateState: value => value && Number.isInteger(value.count) && Array.isArray(value.items)
      ? { ok: true } : { ok: false, reason: 'fixture state invalid' },
    persist: () => {
      if (options.partialWriteFailure) { raw = JSON.stringify(state); persistedCount++; return false; }
      if (options.persistFalse || failWrite) return false;
      raw = JSON.stringify(state);
      persistedCount++;
      return true;
    },
    captureContext: () => ({ ...context }),
    restoreContext: value => { context = { ...value }; },
    onRollbackFailure: () => events.push('rollback-failed')
  });

  return {
    api, events,
    get state() { return state; },
    get raw() { return raw; },
    set failWrite(value) { failWrite = value; },
    set corruptReadBack(value) { corruptReadBack = value; },
    set failRestore(value) { failRestore = value; },
    set ignoreRestore(value) { ignoreRestore = value; },
    set context(value) { context = value; },
    get context() { return context; }
  };
}

export function runStateCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = fixture();
  let afterCommitCalls = 0;
  const successResult = success.api.commit(state => {
    state.count = 2;
    state.items.push('second');
  }, { afterCommit: () => { afterCommitCalls++; } });
  check('commit persists a valid mutation and runs afterCommit once', successResult.ok &&
    success.state.count === 2 && JSON.parse(success.raw).count === 2 && afterCommitCalls === 1);

  const mutationError = fixture();
  const mutationErrorResult = mutationError.api.commit(state => {
    state.count = 9;
    throw new Error('mutation failed');
  });
  check('mutation exception restores memory and previous storage', !mutationErrorResult.ok &&
    mutationErrorResult.rollbackOk && mutationError.state.count === 1 &&
    JSON.parse(mutationError.raw).count === 1);

  const invalid = fixture();
  const invalidResult = invalid.api.commit(state => { state.items = null; });
  check('invalid state is rejected before persistence and rolled back', !invalidResult.ok &&
    invalidResult.rollbackOk && invalid.state.items[0] === 'first' &&
    JSON.parse(invalid.raw).items[0] === 'first');

  const persistFailure = fixture({ persistFalse: true });
  const persistFailureResult = persistFailure.api.commit(state => { state.count = 3; });
  check('persist false is treated as failure and rolled back', !persistFailureResult.ok &&
    persistFailureResult.rollbackOk && persistFailure.state.count === 1 &&
    JSON.parse(persistFailure.raw).count === 1);

  const mismatch = fixture();
  mismatch.corruptReadBack = true;
  const mismatchResult = mismatch.api.commit(state => { state.count = 4; });
  check('read-back mismatch triggers rollback', !mismatchResult.ok && mismatchResult.rollbackOk &&
    mismatch.state.count === 1 && JSON.parse(mismatch.raw).count === 1);

  const silentRollbackFailure = fixture();
  silentRollbackFailure.corruptReadBack = true;
  silentRollbackFailure.ignoreRestore = true;
  const silentRollbackResult = silentRollbackFailure.api.commit(state => { state.count = 11; });
  check('silent storage rollback failure is detected by read-back verification',
    !silentRollbackResult.ok && silentRollbackResult.rollbackOk === false);

  const postCommitFailure = fixture();
  const postCommitResult = postCommitFailure.api.commit(state => { state.count = 5; }, {
    afterCommit: () => { throw new Error('cleanup failed'); }
  });
  check('post-commit side-effect failure does not undo committed state', postCommitResult.ok &&
    !!postCommitResult.afterCommitError && postCommitFailure.state.count === 5 &&
    JSON.parse(postCommitFailure.raw).count === 5);

  const isolatedEffect = fixture();
  const isolatedEffectResult = isolatedEffect.api.commit(state => { state.count = 10; }, {
    afterCommit: committedState => { committedState.count = 100; }
  });
  check('afterCommit receives a detached snapshot, not the live state object',
    isolatedEffectResult.ok && isolatedEffect.state.count === 10 && JSON.parse(isolatedEffect.raw).count === 10);

  const recoveryUnlock = fixture();
  recoveryUnlock.context = { recoveryRequired: true, recoveryReason: 'previous invalid storage' };
  const recoveryUnlockResult = recoveryUnlock.api.commit(state => { state.count = 12; }, {
    beforePersist: () => { recoveryUnlock.context = { recoveryRequired: false, recoveryReason: '' }; }
  });
  check('beforePersist can unlock a validated restore before writing', recoveryUnlockResult.ok &&
    recoveryUnlock.context.recoveryRequired === false && recoveryUnlock.state.count === 12);

  const recoveryRollback = fixture({ persistFalse: true });
  recoveryRollback.context = { recoveryRequired: true, recoveryReason: 'previous invalid storage' };
  const recoveryRollbackResult = recoveryRollback.api.commit(state => { state.count = 13; }, {
    beforePersist: () => { recoveryRollback.context = { recoveryRequired: false, recoveryReason: '' }; }
  });
  check('failed restore preparation restores the original recovery lock', !recoveryRollbackResult.ok &&
    recoveryRollbackResult.rollbackOk && recoveryRollback.context.recoveryRequired === true &&
    recoveryRollback.context.recoveryReason === 'previous invalid storage');

  const asyncMutation = fixture();
  const asyncResult = asyncMutation.api.commit(async state => { state.count = 6; });
  check('async mutation is rejected and rolled back', !asyncResult.ok && asyncResult.rollbackOk &&
    asyncMutation.state.count === 1);

  const rollbackFailure = fixture({ partialWriteFailure: true });
  rollbackFailure.failRestore = true;
  rollbackFailure.api.commit(state => { state.count = 7; }, { onError: (_error, info) => {
    check('rollback failure is explicitly surfaced to caller', info.rollbackOk === false);
  }});
  check('rollback failure triggers fail-safe notification hook', rollbackFailure.events.includes('rollback-failed'));

  const reentrant = fixture();
  let nested;
  const outer = reentrant.api.commit(state => {
    state.count = 8;
    nested = reentrant.api.commit(inner => { inner.count = 99; });
  });
  check('nested commit is rejected while a commit is active', outer.ok && nested && !nested.ok &&
    reentrant.state.count === 8);

  const badAdapter = (() => {
    try {
      const ctx = { window: {} };
      runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), ctx);
      ctx.window.YakitStateCommit.create({});
      return false;
    } catch (_) { return true; }
  })();
  check('missing adapters are rejected at construction', badAdapter);

  return checks;
}
