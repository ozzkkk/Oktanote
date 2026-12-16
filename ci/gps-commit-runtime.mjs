import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function createGpsHarness(options = {}) {
  const events = { toasts: [], cleaned: 0, rendered: 0, panels: 0 };
  let raw = null;
  const state = options.state || {
    activeVehicleId: 'v1',
    vehicles: [{ id: 'v1', name: 'Test araç', odometer: 7778, tankCapacity: 50, fuelType: 'Benzin' }],
    refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
  };
  const context = {
    window: {},
    state,
    points: [{ lat: 39.9, lon: 32.8 }, { lat: 40.0, lon: 32.9 }],
    distance: 10,
    startedAt: Date.now() - 600000,
    vehicleId: 'v1', startOdo: 7778, tripId: 'test-trip-id', paused: false, anchor: null,
    clearDraft() {},
    st() { return context.state; },
    cleanup() { events.cleaned++; },
    renderPanel() { events.panels++; },
    renderAll() { events.rendered++; },
    toast(message) { events.toasts.push(message); },
    console: { error() {}, warn() {} }
  };
  runInNewContext(readFileSync(new URL('../oktanote-date.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  context.localKey = value => context.window.OktanoteDate.toDateKey(value);
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  raw = JSON.stringify(context.state);
  const commit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => raw,
    restorePersisted: value => { raw = value; },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      if (options.failWrite) return false;
      raw = JSON.stringify(context.state);
      return true;
    }
  });
  context.window.YakitApp = { commitState: (mutation, opts) => commit.commit(mutation, opts) };
  context.window.YakitDataSafety = context.window.YakitDataSafety;
  context.stateRaw = () => raw;
  const source = readFileSync(new URL('../gps.js', import.meta.url), 'utf8');
  const tripMetricsStart = source.indexOf('function tripMetrics(');
  const stopStart = source.indexOf('  function stop() {');
  const stopEnd = source.indexOf('\n  document.addEventListener', stopStart);
  if (tripMetricsStart < 0 || stopStart < 0 || stopEnd < 0) throw new Error('GPS production functions not found');
  const metricsEnd = (() => {
    const open = source.indexOf('{', tripMetricsStart);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) return i + 1;
    }
    throw new Error('tripMetrics function unclosed');
  })();
  runInNewContext(source.slice(tripMetricsStart, metricsEnd) + '\n' + source.slice(source.indexOf('  function routeSnapshot('), stopStart) + source.slice(stopStart, stopEnd), context, { timeout: 3000 });
  return { context, events };
}

export function runGpsCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });

  const success = createGpsHarness();
  success.context.stop();
  const trip = success.context.state.trips[0];
  check('GPS stop creates a persisted trip using the shared collision-safe record ID',
    success.context.state.trips.length === 1 &&
    trip.id === 'test-trip-id' && trip.vehicleId === 'v1' &&
    JSON.parse(success.context.stateRaw()).trips.length === 1);
  check('GPS route is persisted with the trip', trip.route.length === 2 && JSON.parse(success.context.stateRaw()).trips[0].route.length === 2);
  check('GPS trip keeps canonical kilometre metrics and stops tracking only after commit',
    trip.distance === 10 && trip.startOdo === 7778 && trip.endOdo === 7788 &&
    success.events.cleaned === 1 && success.context.points.length === 0 &&
    success.context.distance === 0 && success.events.toasts.includes('GPS gezisi kaydedildi'));

  const failed = createGpsHarness({ failWrite: true });
  const before = failed.context.stateRaw();
  failed.context.stop();
  check('failed GPS trip persistence restores state and leaves GPS tracking data intact',
    failed.context.state.trips.length === 0 &&
    failed.context.stateRaw() === before &&
    failed.context.points.length === 2 &&
    failed.context.distance === 10 &&
    failed.events.cleaned === 0 &&
    !failed.events.toasts.includes('GPS gezisi kaydedildi'));
  check('failed GPS trip reports the error instead of a false success',
    failed.events.toasts.some(x => x.includes('GPS gezisi kaydedilemedi')));

  return checks;
}
