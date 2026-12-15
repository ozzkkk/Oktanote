import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function extractFunction(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Production function boundaries were not found.');
  return source.slice(start, end);
}

function baseState(oneVehicle = false) {
  const vehicles = [{ id: 'v1', name: 'Araç 1', odometer: 1000, tankCapacity: 50, fuelType: 'Benzin', profilePhoto: 'idb:vehicle-picture' }];
  if (!oneVehicle) vehicles.push({ id: 'v2', name: 'Araç 2', odometer: 2000, tankCapacity: 60, fuelType: 'Dizel' });
  return {
    activeVehicleId: 'v1', vehicles,
    refuels: [{ id: 'r1', vehicleId: 'v1', odometer: 1000, liters: 20, totalCost: 1000, photos: ['idb:photo1'] }],
    expenses: [{ id: 'e1', vehicleId: 'v1', amount: 100 }],
    trips: [{ id: 't1', vehicleId: 'v1', distance: 10 }],
    reminders: [{ id: 'm1', vehicleId: 'v1', title: 'Bakım' }],
    budgets: { v1: 500, v2: 700 },
    recurring: [{ id: 'rec1', vehicleId: 'v1', amount: 200, intervalMonths: 1, nextDate: '2027-01-01' }]
  };
}

function createVehicleHarness(options = {}) {
  const events = { toasts: [], rendered: 0, iconRendered: 0, modalClosed: 0, deletedPhotos: [], revokedPhotos: [] };
  let raw = null;
  const fields = {
    'new-vehicle-name': { value: 'Yeni Araç' },
    'new-vehicle-odo': { value: '1100' },
    'new-vehicle-tank': { value: '60' },
    'new-vehicle-fuel': { value: 'Dizel' },
    'edit-vehicle-id': { value: options.editId || 'v1' },
    'edit-vehicle-name': { value: 'Güncellenmiş Araç' },
    'edit-vehicle-fuel': { value: 'LPG' },
    'new-vehicle-icon-btn': {},
    'edit-vehicle-modal': { classList: { add(name) { if (name === 'hidden') events.modalClosed++; } } }
  };
  const context = {
    window: {}, state: options.state || baseState(),
    document: { getElementById(id) { return fields[id] || null; } },
    newVehicleIcon: 'truck', newVehicleColor: 'blue',
    editVehicleIcon: 'car-side', editVehicleColor: 'red',
    readDistInput(id) { return id === 'new-vehicle-odo' ? 1100 : 1400; },
    readVolInput(id) { return id === 'new-vehicle-tank' ? 60 : 65; },
    renderNewVehicleIconBtn() { events.iconRendered++; },
    renderAll() { events.rendered++; },
    showToast(message) { events.toasts.push(message); },
    confirm() { return options.confirm !== false; },
    collectIdbPhotoIds(records) {
      return records.flatMap(r => (Array.isArray(r.photos) ? r.photos : []).concat(r.profilePhoto ? [r.profilePhoto] : []).filter(p => typeof p === 'string' && p.startsWith('idb:')).map(p => p.slice(4)));
    },
    revokePhotoUrl(id) { events.revokedPhotos.push(id); },
    idbDeletePhotos(ids) { events.deletedPhotos.push(...ids); return Promise.resolve(); },
    console: { error() {}, warn() {} }
  };
  runInNewContext(readFileSync(new URL('../data-safety.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  runInNewContext(readFileSync(new URL('../state-commit.js', import.meta.url), 'utf8'), context, { timeout: 3000 });
  raw = JSON.stringify(context.state);
  context.stateCommit = context.window.YakitStateCommit.create({
    getState: () => context.state,
    setState: next => { context.state = next; },
    readPersisted: () => raw,
    restorePersisted: value => { raw = value; },
    validateState: value => context.window.YakitDataSafety.inspect(JSON.stringify(value)),
    persist: () => {
      if (options.failWrite) throw new Error('QuotaExceededError: quota exceeded');
      raw = JSON.stringify(context.state);
      return true;
    }
  });
  context.stateRaw = () => raw;
  context.testFields = fields;
  return { context, events };
}

export function runVehicleCommitChecks() {
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: !!passed });
  const html = readFileSync(new URL('../app-vehicles.js', import.meta.url), 'utf8') + '\n    function downloadCSVReport() {';

  const addSource = extractFunction(html, '    function addVehicle() {', '    // ===== v7: ARAÇ SİMGESİ =====');
  const add = createVehicleHarness();
  runInNewContext(addSource, add.context, { timeout: 3000 });
  add.context.addVehicle();
  check('production addVehicle persists the new vehicle and selects it',
    add.context.state.vehicles.length === 3 &&
    add.context.state.vehicles[2].name === 'Yeni Araç' &&
    add.context.state.activeVehicleId === add.context.state.vehicles[2].id &&
    JSON.parse(add.context.stateRaw()).vehicles.length === 3);
  check('vehicle form and icon defaults reset only after successful commit',
    add.context.testFields['new-vehicle-name'].value === '' &&
    add.context.newVehicleIcon === 'car' && add.context.newVehicleColor === 'slate' &&
    add.events.toasts.includes('Araç eklendi'));

  const detailedAdd = createVehicleHarness();
  detailedAdd.context.testFields['new-vehicle-name'].value = '';
  detailedAdd.context.testFields['new-vehicle-brand'] = {value:'Toyota'};
  detailedAdd.context.testFields['new-vehicle-model'] = {value:'Corolla'};
  detailedAdd.context.testFields['new-vehicle-year'] = {value:'2022'};
  let photoSaved = false;
  detailedAdd.context.window.OktanoteVehiclePhotos = {busy:()=>false,reference:()=> 'idb:car-photo',saved:()=>{photoSaved=true;}};
  runInNewContext(addSource, detailedAdd.context, { timeout: 3000 });detailedAdd.context.addVehicle();
  const detailedVehicle=detailedAdd.context.state.vehicles.at(-1);
  check('new vehicle persists brand, model, year and selected profile photo',detailedVehicle.name==='Toyota Corolla'&&detailedVehicle.brand==='Toyota'&&detailedVehicle.model==='Corolla'&&detailedVehicle.modelYear===2022&&detailedVehicle.profilePhoto==='idb:car-photo'&&photoSaved);
  const invalidYear = createVehicleHarness();invalidYear.context.testFields['new-vehicle-year']={value:'1800'};
  runInNewContext(addSource,invalidYear.context,{timeout:3000});invalidYear.context.addVehicle();
  check('invalid model year is rejected without changing vehicle records',invalidYear.context.state.vehicles.length===2);

  const failedAdd = createVehicleHarness({ failWrite: true });
  const beforeAdd = failedAdd.context.stateRaw();
  runInNewContext(addSource, failedAdd.context, { timeout: 3000 });
  failedAdd.context.addVehicle();
  check('failed addVehicle restores state and keeps entered form values',
    failedAdd.context.state.vehicles.length === 2 &&
    failedAdd.context.stateRaw() === beforeAdd &&
    failedAdd.context.testFields['new-vehicle-name'].value === 'Yeni Araç' &&
    !failedAdd.events.toasts.includes('Araç eklendi'));

  const selectSource = extractFunction(html, '    function selectVehicle(id) {', '    function openEditVehicleModal(id) {');
  const select = createVehicleHarness();
  runInNewContext(selectSource, select.context, { timeout: 3000 });
  select.context.selectVehicle('v2');
  check('selectVehicle commits a valid active vehicle selection',
    select.context.state.activeVehicleId === 'v2' &&
    JSON.parse(select.context.stateRaw()).activeVehicleId === 'v2' &&
    select.events.toasts.includes('Aktif araç değiştirildi'));
  select.context.selectVehicle('missing');
  check('selectVehicle rejects an unknown vehicle without corrupting the active selection',
    select.context.state.activeVehicleId === 'v2');

  const editSource = extractFunction(html, '    function saveVehicleEdit() {', '    function deleteVehicle() {');
  const edit = createVehicleHarness();
  runInNewContext(editSource, edit.context, { timeout: 3000 });
  edit.context.saveVehicleEdit();
  check('saveVehicleEdit persists vehicle details and icon preferences',
    edit.context.state.vehicles[0].name === 'Güncellenmiş Araç' &&
    edit.context.state.vehicles[0].odometer === 1400 &&
    edit.context.state.vehicles[0].tankCapacity === 65 &&
    edit.context.state.vehicles[0].fuelType === 'LPG' &&
    edit.context.state.vehicles[0].icon === 'car-side' &&
    edit.events.modalClosed === 1);
  const detailedEdit = createVehicleHarness();
  detailedEdit.context.state.vehicles[0].brand='Toyota';detailedEdit.context.state.vehicles[0].model='Corolla';detailedEdit.context.state.vehicles[0].name='Toyota Corolla';
  detailedEdit.context.testFields['edit-vehicle-name'].value='Toyota Corolla';detailedEdit.context.testFields['edit-vehicle-brand']={value:'Toyota'};detailedEdit.context.testFields['edit-vehicle-model']={value:'Yaris'};detailedEdit.context.testFields['edit-vehicle-year']={value:'2021'};
  let releasedOld=null;detailedEdit.context.window.OktanoteVehiclePhotos={busy:()=>false,reference:()=>null,saved:()=>{},removeUnreferenced:(ref)=>{releasedOld=ref;}};
  runInNewContext(editSource,detailedEdit.context,{timeout:3000});detailedEdit.context.saveVehicleEdit();
  check('editing vehicle updates auto-generated name and removes profile only after commit',detailedEdit.context.state.vehicles[0].name==='Toyota Yaris'&&detailedEdit.context.state.vehicles[0].modelYear===2021&&detailedEdit.context.state.vehicles[0].profilePhoto===null&&releasedOld==='idb:vehicle-picture');

  const failedEdit = createVehicleHarness({ failWrite: true });
  runInNewContext(editSource, failedEdit.context, { timeout: 3000 });
  failedEdit.context.saveVehicleEdit();
  check('failed saveVehicleEdit restores original vehicle details and keeps modal open',
    failedEdit.context.state.vehicles[0].name === 'Araç 1' &&
    failedEdit.context.state.vehicles[0].odometer === 1000 &&
    failedEdit.events.modalClosed === 0);

  const deleteSource = extractFunction(html, '    function deleteVehicle() {', '    function downloadCSVReport() {');
  const lastDelete = createVehicleHarness({ state: baseState(true) });
  runInNewContext(deleteSource, lastDelete.context, { timeout: 3000 });
  lastDelete.context.deleteVehicle();
  check('deleting the last vehicle creates a valid empty replacement and removes linked records',
    lastDelete.context.state.vehicles.length === 1 &&
    lastDelete.context.state.vehicles[0].name === 'Aracım' &&
    lastDelete.context.state.activeVehicleId === lastDelete.context.state.vehicles[0].id &&
    lastDelete.context.state.refuels.length === 0 &&
    lastDelete.context.state.expenses.length === 0 &&
    lastDelete.context.state.trips.length === 0 &&
    lastDelete.context.state.reminders.length === 0 &&
    lastDelete.context.state.recurring.length === 0 &&
    !Object.prototype.hasOwnProperty.call(lastDelete.context.state.budgets, 'v1'));
  check('vehicle deletion cleans photos only after successful state commit',
    lastDelete.events.deletedPhotos.includes('photo1') &&
    lastDelete.events.deletedPhotos.includes('vehicle-picture') &&
    lastDelete.events.revokedPhotos.includes('photo1') &&
    lastDelete.events.toasts.includes('Araç ve kayıtları silindi; boş araç oluşturuldu'));

  const failedDelete = createVehicleHarness({ state: baseState(true), failWrite: true });
  const beforeDelete = failedDelete.context.stateRaw();
  runInNewContext(deleteSource, failedDelete.context, { timeout: 3000 });
  failedDelete.context.deleteVehicle();
  check('failed vehicle deletion restores all linked records and vehicle state',
    failedDelete.context.stateRaw() === beforeDelete &&
    failedDelete.context.state.vehicles.length === 1 &&
    failedDelete.context.state.refuels.length === 1);
  check('failed vehicle deletion leaves photos untouched and modal open',
    failedDelete.events.deletedPhotos.length === 0 &&
    failedDelete.events.revokedPhotos.length === 0 &&
    failedDelete.events.modalClosed === 0);

  const cancelledDelete = createVehicleHarness({ state: baseState(true), confirm: false });
  const beforeCancelledDelete = cancelledDelete.context.stateRaw();
  runInNewContext(deleteSource, cancelledDelete.context, { timeout: 3000 });
  cancelledDelete.context.deleteVehicle();
  check('cancelled vehicle deletion leaves state and photos unchanged',
    cancelledDelete.context.state.vehicles.length === 1 &&
    cancelledDelete.context.stateRaw() === beforeCancelledDelete &&
    cancelledDelete.events.deletedPhotos.length === 0);

  const multiDelete = createVehicleHarness({ state: baseState() });
  runInNewContext(deleteSource, multiDelete.context, { timeout: 3000 });
  multiDelete.context.deleteVehicle();
  check('deleting one of multiple vehicles preserves the remaining vehicle and selects it',
    multiDelete.context.state.vehicles.length === 1 &&
    multiDelete.context.state.vehicles[0].id === 'v2' &&
    multiDelete.context.state.activeVehicleId === 'v2' &&
    multiDelete.context.state.expenses.length === 0 &&
    multiDelete.context.state.budgets.v2 === 700);

  return checks;
}
