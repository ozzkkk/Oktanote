/* Oktanote v12.9.40 — Uygulama tıklama eylemleri */
(function () {
  'use strict';
  const actions = {
    'toggledrawer-1': function (event) { toggleDrawer(true); },
    'switchview-1': function (event) { switchView('vehicles'); },
    'switchview-2': function (event) { switchView('home'); },
    'switchview-3': function (event) { switchView('expenses'); },
    'savephotonbasesetting-1': function (event) { savePhotonBaseSetting(); },
    'document-getelementbyid-1': function (event) { document.getElementById('report-period-summary').scrollIntoView({behavior:'smooth',block:'center'}); },
    'window-print-1': function (event) { window.print(); },
    'downloadcsvreport-1': function (event) { downloadCSVReport(); },
    'picknewvehicleicon-1': function (event) { pickNewVehicleIcon(); },
    'addvehicle-1': function (event) { addVehicle(); },
    'openexpensemodal-1': function (event) { openExpenseModal(); },
    'toggleactionsheet-1': function (event) { toggleActionSheet(true); },
    'switchview-4': function (event) { switchView('timeline'); },
    'switchview-5': function (event) { switchView('calculator'); },
    'switchview-6': function (event) { switchView('stats'); },
    'switchview-7': function (event) { switchView('trips'); },
    'toggledrawer-2': function (event) { toggleDrawer(false); },
    'toggledrawer-3': function (event) { toggleDrawer(false); if(window.YakitAuth) window.YakitAuth.open(); },
    'drawer-alarm': function () { switchView('maintenance'); },
    'drawer-summary': function () { switchView('summary'); },
    'drawer-charts': function () { switchView('stats'); window.OktanoteStatsCharts.goTo(0); },
    'drawer-map': function () { switchView('map'); },
    'opendrawersubmenu-1': function (event) { openDrawerSubmenu('settings'); },
    'switchview-8': function (event) { switchView('settings'); YakitSettingsUI.openGroup('Genel tercihler'); toggleDrawer(false); },
    'switchview-9': function (event) { switchView('settings'); YakitSettingsUI.openGroup('Hava durumu'); toggleDrawer(false); },
    'switchview-10': function (event) { switchView('settings'); YakitSettingsUI.openGroup('Yedekler', 'drawer'); toggleDrawer(false); },
    'switchview-11': function (event) { switchView('settings'); YakitSettingsUI.openGroup('Fiş okuma (OCR)'); toggleDrawer(false); },
    'opendrawersubmenu-2': function (event) { openDrawerSubmenu('records'); },
    'openrefuelmodal-1': function (event) { openRefuelModal(); toggleDrawer(false); },
    'switchview-12': function (event) { switchView('expenses'); toggleDrawer(false); },
    'switchview-13': function (event) { switchView('timeline'); toggleDrawer(false); },
    'switchview-14': function (event) { switchView('trips'); toggleDrawer(false); },
    'opendrawersubmenu-3': function (event) { switchView('vehicles'); },
    'switchview-15': function (event) { switchView('calculator'); toggleDrawer(false); },
    'opendrawersubmenu-4': function (event) { openDrawerSubmenu('analysis'); },
    'switchview-16': function (event) { switchView('stats'); toggleDrawer(false); },
    'switchview-17': function (event) { switchView('reports'); toggleDrawer(false); },
    'switchview-18': function (event) { switchView('settings'); YakitSettingsUI.openGroup('Uygulama hakkında'); toggleDrawer(false); },
    'opencontactmodal-1': function (event) { openContactModal(); toggleDrawer(false); },
    'resetdemodata-1': function (event) { resetDemoData(); },
    'exitapp-1': function (event) { exitApp(); },
    'toggleactionsheet-2': function (event) { toggleActionSheet(false); },
    'toggleactionsheet-3': function (event) { toggleActionSheet(false); openRefuelModal(); },
    'toggleactionsheet-4': function (event) { toggleActionSheet(false); openReceiptModal(); },
    'toggleactionsheet-5': function (event) { toggleActionSheet(false); openExpenseModal(); },
    'trip-edit': function () { openTripModal(this.dataset.tid); },
    'trip-delete': function () { deleteTripRecord(this.dataset.tid); },
    'trip-details': function () { showTripDetails(this.dataset.tid); },
    'toggleactionsheet-6': function (event) { toggleActionSheet(false); openTripModal(); },
    'toggleactionsheet-7': function (event) { toggleActionSheet(false); switchView('trips'); if(window.YakitGPS) YakitGPS.start(); },
    'closerefuelmodal-1': function (event) { closeRefuelModal(); },
    'saverefuel-1': function (event) { saveRefuel(); },
    'openstationpicker-1': function (event) { openStationPicker('address'); },
    'openstationpicker-2': function (event) { openStationPicker('map'); },
    'openweathercitypicker-1': function (event) { openWeatherCityPicker(); },
    'detectweatherbylocation-1': function (event) { detectWeatherByLocation(); },
    'closerefuelphotoviewer-1': function (event) { closeRefuelPhotoViewer(event); },
    'event-stoppropagation-1': function (event) { event.stopPropagation(); },
    'closestationpicker-1': function (event) { closeStationPicker(); },
    'switchstationtab-1': function (event) { switchStationTab('address'); },
    'switchstationtab-2': function (event) { switchStationTab('map'); },
    'searchstations-1': function (event) { searchStations(); },
    'setstationsearchmode-1': function (event) { setStationSearchMode('fuel'); },
    'setstationsearchmode-2': function (event) { setStationSearchMode('place'); },
    'selectcustomaddressstation-1': function (event) { selectCustomAddressStation(); },
    'locateandfindnearby-1': function (event) { locateAndFindNearby(); },
    'findnearbymaparea-1': function (event) { findNearbyMapArea(); },
    'reverseselectedpoint-1': function (event) { reverseSelectedPoint(); },
    'confirmselectedpoint-1': function (event) { confirmSelectedPoint(); },
    'document-getelementbyid-2': function (event) { document.getElementById('trip-modal').classList.add('hidden'); },
    'savetrip-1': function (event) { saveTrip(); },
    'opentripmappicker-1': function (event) { openTripMapPicker('start'); },
    'opentripmappicker-2': function (event) { openTripMapPicker('end'); },
    'closetripmappicker-1': function (event) { closeTripMapPicker(); },
    'confirmtripmaplocation-1': function (event) { confirmTripMapLocation(); },
    'searchtripmapquery-1': function (event) { searchTripMapQuery(); },
    'usecurrentgpsfortripmap-1': function (event) { useCurrentGpsForTripMap(); },
    'yakitocr-closereceiptmodal-1': function (event) { YakitOCR.closeReceiptModal(); },
    'document-getelementbyid-3': function (event) { if(window.OktanoteExpenses) window.OktanoteExpenses.cancel(); document.getElementById('expense-modal').classList.add('hidden'); },
    'saveexpense-1': function (event) { saveExpense(); },
    'document-getelementbyid-4': function (event) { if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.cancel('edit'); document.getElementById('edit-vehicle-modal').classList.add('hidden'); },
    'savevehicleedit-1': function (event) { saveVehicleEdit(); },
    'pickeditvehicleicon-1': function (event) { pickEditVehicleIcon(); },
    'deletevehicle-1': function (event) { deleteVehicle(); },
    'contact-home': function () { YakitContact.close(); switchView('home'); },
    'contact-open-menu': function () { YakitContact.close(); toggleDrawer(true); },
    'event-preventdefault-1': function (event) { event.preventDefault(); YakitContact.openTerms(); },
    'yakitcontact-submit-1': function (event) { YakitContact.submit(); },
    'yakitcontact-copy-1': function (event) { YakitContact.copy(); },
    'yakitcontact-close-2': function (event) { YakitContact.close(); },
    'yakitcontact-closeterms-1': function (event) { YakitContact.closeTerms(); },
    'yakitcontact-acceptfromterms-1': function (event) { YakitContact.acceptFromTerms(); },
    'yakitlegal-close-1': function (event) { YakitLegal.close(); },
    'yakitlegal-copy-1': function (event) { YakitLegal.copy(); },
    'downloaddatarecoverybackup-1': function (event) { downloadDataRecoveryBackup(); },
    'closedatarecoverynotice-1': function (event) { closeDataRecoveryNotice(); },
    'cancelexit-1': function (event) { cancelExit(); },
    'refuel-details': function () { showRefuelDetails(this.dataset.rid); },
    'refuel-stored-photo': function () { openStoredRefuelPhoto(this.dataset.rid, Number(this.dataset.photoIndex)); },
    'toggletimelinemenu-1': function (event) { toggleTimelineMenu(event, this.dataset.rid); },
    'openeditrefuelmodal-1': function (event) { openEditRefuelModal(this.dataset.rid); },
    'deleterefuelrecord-1': function (event) { deleteRefuelRecord(this.dataset.rid); },
    'selectvehicle-1': function (event) { selectVehicle(this.dataset.vid); },
    'event-stoppropagation-2': function (event) { event.stopPropagation(); openEditVehicleModal(this.dataset.vid); },
    'vehicle-detail': function (event) { event.stopPropagation(); showVehicleDetails(this.dataset.vid); },
    'vehicle-delete': function (event) { event.stopPropagation(); document.getElementById('edit-vehicle-id').value=this.dataset.vid; deleteVehicle(); },
    'vehicle-add-open': function () { document.getElementById('new-vehicle-form').classList.remove('hidden'); document.getElementById('new-vehicle-brand').focus(); },
    'vehicle-add-cancel': function () { resetNewVehicleForm(); },
    'photo-open': function () { openRefuelPhoto(Number(this.dataset.photoIndex)); },
    'photo-remove': function () { removeRefuelPhoto(Number(this.dataset.photoIndex)); },
    'nav-dynamic': function () { switchView(this.dataset.navView); }
  };
  const root = document.getElementById('app');
  function dispatch(event, boundary, includeBoundary) {
    for (const element of event.composedPath()) {
      if (element === boundary && !includeBoundary) break;
      if (element && element.getAttribute) {
        const action = element.getAttribute('data-app-action');
        if (action && Object.prototype.hasOwnProperty.call(actions, action)) actions[action].call(element, event);
      }
      if (event.cancelBubble || element === boundary) break;
    }
  }
  // Bu sabit alanlar için dinleyiciler doğrudan öğeye bağlanır; özellikle
  // sekme klavyesinde event.currentTarget eski davranışla aynı kalır.
  function bind(ids, type, handler) {
    ids.forEach(id => {
      const element = document.getElementById(id);
      if (element) element.addEventListener(type, handler);
    });
  }
  bind(['compact-vehicle-select'], 'change', event => { selectVehicle(event.currentTarget.value); event.currentTarget.value = getActiveVehicle().id; });
  bind(['calc-distance', 'calc-price', 'calc-consumption'], 'input', () => calculateTrip());
  ['liters', 'price', 'total'].forEach(field => bind(['refuel-' + field], 'input', () => autoCalcRefuel(field)));
  bind(['trip-start-odo', 'trip-end-odo'], 'input', () => updateTripDistancePreview());
  bind(['report-period-mode'], 'change', event => YakitAdvancedReports.changeMode(event.currentTarget.value));
  bind(['report-month', 'report-year', 'report-start', 'report-end'], 'change', () => YakitAdvancedReports.refresh());
  bind(['refuel-photo-camera', 'refuel-photo-files'], 'change', event => handleRefuelPhotos(event));
  bind(['station-search-input'], 'keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); searchStations(); }
  });
  bind(['trip-map-search'], 'keydown', event => {
    if (event.key === 'Enter') searchTripMapQuery();
  });
  root.addEventListener('click', event => dispatch(event, root, false));
  // Fotoğraf görüntüleyicisi açıkken stacking context dışına, body'ye taşınır.
  const viewer = document.getElementById('refuel-photo-viewer');
  if (viewer) viewer.addEventListener('click', event => {
    if (!root.contains(viewer)) dispatch(event, viewer, true);
  });
})();
