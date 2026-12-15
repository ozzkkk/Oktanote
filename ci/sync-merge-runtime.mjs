import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error('Production function not found: ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unclosed production function: ' + signature);
}

export function runSyncMergeChecks() {
  const source = readFileSync(new URL('../sync-plan.js', import.meta.url), 'utf8');
  const names = ['stable', 'same', 'mergeAppState', 'planMerge'];
  const functions = names.map(name => extractFunction(source, 'function ' + name + '('));
  const context = { Object, Array, Set, JSON, String };
  runInNewContext(functions.join('\n') + '\nthis.planMerge = planMerge; this.stable = stable;', context, { timeout: 3000 });
  const planMerge = context.planMerge;
  const results = [];
  const check = (name, passed) => results.push({ name: name + (passed ? '' : ' — ' + JSON.stringify(p)), passed: !!passed });
  const key = 'refuels/r1';
  const baseRecord = { id: 'r1', totalCost: 500, liters: 10 };
  const localEdit = { id: 'r1', totalCost: 600, liters: 10 };
  const remoteEdit = { id: 'r1', totalCost: 500, liters: 12 };
  const run = (l, r, b = baseRecord, choices = {}) => planMerge(
    l === undefined ? {} : { [key]: l }, r === undefined ? {} : { [key]: r },
    b === null ? null : { [key]: b }, choices);

  let p = run(localEdit, remoteEdit);
  check('concurrent different edits conflict without cloud mutation',
    p.conflicts.includes(key) && !p.merged[key] && !p.upserts.some(x => x.collection === 'refuels') && !p.deletes.length);
  p = run(undefined, remoteEdit);
  check('local delete versus remote edit conflicts without deletion', p.conflicts.includes(key) && !p.deletes.length);
  p = run(localEdit, undefined);
  check('local edit versus remote delete conflicts without resurrection', p.conflicts.includes(key) && !p.upserts.some(x => x.collection === 'refuels'));
  p = run(undefined, baseRecord);
  check('local delete against unchanged cloud creates a delete plan', !p.conflicts.length && !p.merged[key] && p.deletes.includes(key));
  p = run(baseRecord, undefined);
  check('remote-only delete is accepted without duplicate delete', !p.conflicts.length && !p.merged[key] && !p.deletes.length);
  p = run(localEdit, baseRecord);
  check('local-only edit becomes an upsert', !p.conflicts.length && p.merged[key].totalCost === 600 && p.upserts.some(x => x.data.totalCost === 600));
  p = run(baseRecord, remoteEdit);
  check('remote-only edit is adopted without redundant upsert', !p.conflicts.length && p.merged[key].liters === 12 && !p.upserts.some(x => x.collection === 'refuels'));
  p = run(localEdit, localEdit);
  check('identical concurrent edits converge', !p.conflicts.length && p.merged[key].totalCost === 600 && !p.upserts.some(x => x.collection === 'refuels'));

  const fingerprint = context.stable({ local: localEdit, remote: remoteEdit, base: baseRecord });
  p = run(localEdit, remoteEdit, baseRecord, { [key]: { side: 'local', fingerprint } });
  check('local conflict choice applies to its exact fingerprint', !p.conflicts.length && p.merged[key].totalCost === 600 && p.upserts.some(x => x.data.totalCost === 600));
  p = run(localEdit, remoteEdit, baseRecord, { [key]: { side: 'remote', fingerprint } });
  check('remote conflict choice preserves cloud version', !p.conflicts.length && p.merged[key].liters === 12 && !p.upserts.some(x => x.collection === 'refuels'));
  p = run(localEdit, remoteEdit, baseRecord, { [key]: { side: 'local', fingerprint: 'stale-choice' } });
  check('stale conflict choice requires a fresh decision', p.conflicts.includes(key) && !p.upserts.some(x => x.collection === 'refuels'));

  const newKey = 'expenses/e-new', newLocal = { id: 'e-new', amount: 100 }, newRemote = { id: 'e-new', amount: 200 };
  p = planMerge({ [newKey]: newLocal }, { [newKey]: newRemote }, null, {});
  check('independent creation with same ID and different contents conflicts', p.conflicts.includes(newKey) && !p.upserts.some(x => x.collection === 'expenses'));
  p = planMerge({ [newKey]: newLocal }, { [newKey]: newLocal }, null, {});
  check('same new ID and identical contents converge', !p.conflicts.length && p.merged[newKey].amount === 100 && !p.upserts.some(x => x.collection === 'expenses'));

  const appBase = { budgets: { v1: 500 }, activeVehicleId: 'v1' };
  const appLocal = { budgets: { v1: 600 }, activeVehicleId: 'v1' };
  const appRemote = { budgets: { v1: 700 }, activeVehicleId: 'v1' };
  p = planMerge({ 'app_state/__app_state__': appLocal }, { 'app_state/__app_state__': appRemote }, { 'app_state/__app_state__': appBase }, {});
  check('concurrent budget edits create a field-level conflict', p.conflicts.includes('app_state/budgets/v1') && p.conflictItems.some(x => x.key === 'app_state/budgets/v1'));
  return results;
}
