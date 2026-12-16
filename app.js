/* Oktanote v12.9.40 — Uygulama durumu ve başlatma; klasik scriptler ortak uygulama kapsamını paylaşır. */
    const STORAGE_KEY = 'yakit_takip_data_v1';
    const DATA_RECOVERY_LOCK_KEY = 'yakitTakipDataRecoveryLock';
    let lastSaveStateError = '';
    let dataRecoveryRequired = false, dataRecoveryRaw = null, dataRecoveryReason = '';


    // Aynı kimlik resetDemoData ile paylaşılır: farklı cihazlarda ilk kurulum ve
    // sıfırlama aynı boş araç kimliğini üretir (senkronizasyonda çift "Aracım" olmaz).
    const emptyVehicleId = 'v-oktanote-empty-default';
    // İlk açılışta demo/örnek kayıt YOK: boş "Aracım" + boş listeler.
    const defaultState = {
        activeVehicleId: emptyVehicleId,
        vehicles: [
            { id: emptyVehicleId, name: 'Aracım', odometer: 0, fuelType: 'Benzin', tankCapacity: 50, icon: 'car', color: 'slate' }
        ],
        refuels: [],
        expenses: [],
        trips: [],
        reminders: [],
        budgets: {},
        recurring: []
    };

    let state = loadState();
    let currentRefuelPhotos = [];
    let selectedStationName = '';
    let selectedStationMeta = null; // { lat, lon, address, source, osmType, osmId }
    let activeTripMapTarget = 'start';
    let openTimelineMenuId = null;

    // v4: Sahte istasyon listesi kaldırıldı. Gerçek veriler Photon/OpenStreetMap'ten
    // kullanıcı isteğiyle gelir; internet yoksa son kullanılanlar ve manuel giriş çalışır.

    function loadState() {
        let saved = null;
        let persistentRecoveryLock = null;
        try {
            const lockRaw = localStorage.getItem(DATA_RECOVERY_LOCK_KEY);
            if (lockRaw) {
                try { persistentRecoveryLock = JSON.parse(lockRaw); } catch (lockParseError) {}
            }
            saved = localStorage.getItem(STORAGE_KEY);
            if (persistentRecoveryLock && persistentRecoveryLock.active === true) {
                dataRecoveryRequired = true;
                dataRecoveryRaw = saved;
                dataRecoveryReason = String(persistentRecoveryLock.reason || 'Önceki bir işlem güvenli biçimde geri alınamadı.');
            }
            if (saved) {
                const inspection = window.YakitDataSafety.inspect(saved);
                if (!inspection.ok) {
                    dataRecoveryRequired = true;
                    dataRecoveryRaw = saved;
                    dataRecoveryReason = inspection.reason;
                    console.error('Kayıt kurtarma gerekli:', inspection.reason);
                    return JSON.parse(JSON.stringify(defaultState));
                }
                if (!persistentRecoveryLock || persistentRecoveryLock.active !== true) {
                    dataRecoveryRequired = false;
                    dataRecoveryRaw = null;
                    dataRecoveryReason = '';
                }
                return normalizeStateData(inspection.data);
            }
        } catch (e) {
            dataRecoveryRequired = true;
            dataRecoveryRaw = saved;
            dataRecoveryReason = 'Kayıt okunurken hata oluştu: ' + (e && e.message ? e.message : 'bilinmeyen hata');
            console.error('Veri yükleme hatası:', e);
        }
        return JSON.parse(JSON.stringify(defaultState));
    }

    function saveState() {
        lastSaveStateError = '';
        if (dataRecoveryRequired) {
            lastSaveStateError = 'Kayıt kurtarma kilidi etkin: ' + (dataRecoveryReason || 'mevcut kayıt yapısı doğrulanamadı.');
            showToast('⚠️ Eski kayıt korunuyor. Önce kurtarma/yedekleme işlemi yapın.');
            return false;
        }
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
            return true;
        } catch (e) {
            lastSaveStateError = (e && e.name ? e.name : 'Error') + ': ' + (e && e.message ? e.message : String(e));
            console.error('Veri kaydetme hatası:', e);
            showToast('⚠️ Veri kaydedilemedi! Depolama alanı dolu olabilir (fotoğraflar çok yer kaplar).');
            return false;
        }
    }

    function normalizeStateData(parsed) {
        if (parsed && typeof parsed === 'object') {
            // Şema doğrulama: eksik/bozuk alanları mevcut varsayılanlarla birleştir.
            const merged = {
                activeVehicleId: typeof parsed.activeVehicleId === 'string' ? parsed.activeVehicleId : defaultState.activeVehicleId,
                vehicles: Array.isArray(parsed.vehicles) && parsed.vehicles.length ? parsed.vehicles : JSON.parse(JSON.stringify(defaultState.vehicles)),
                refuels: Array.isArray(parsed.refuels) ? parsed.refuels : [],
                expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
                trips: Array.isArray(parsed.trips) ? parsed.trips : [],
                reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
                budgets: parsed.budgets && typeof parsed.budgets === 'object' ? parsed.budgets : {},
                recurring: Array.isArray(parsed.recurring) ? parsed.recurring : []
            };
            merged.vehicles = merged.vehicles.filter(v => v && typeof v.id === 'string' && typeof v.name === 'string')
                .map(v => ({ ...v, odometer: Number(v.odometer) || 0, tankCapacity: Number(v.tankCapacity) || 50, fuelType: v.fuelType || 'Benzin', icon: typeof v.icon === 'string' ? v.icon : 'car', color: typeof v.color === 'string' ? v.color : 'slate' }));
            if (!merged.vehicles.length) merged.vehicles = JSON.parse(JSON.stringify(defaultState.vehicles));
            merged.refuels = merged.refuels.filter(r => r && typeof r.id === 'string')
                .map(r => ({ ...r, odometer: Number(r.odometer) || 0, liters: Number(r.liters) || 0, totalCost: Number(r.totalCost) || 0, pricePerLiter: Number(r.pricePerLiter) || 0 }));
            merged.expenses = merged.expenses.filter(e => e && typeof e.id === 'string')
                .map(e => ({ ...e, amount: Number(e.amount) || 0 }));
            merged.trips = merged.trips.filter(t => t && typeof t.id === 'string')
                .map(t => ({ ...t, distance: Number(t.distance) || 0, startOdo: Number(t.startOdo) || 0, endOdo: Number(t.endOdo) || 0 }));
            merged.reminders = merged.reminders.filter(m => m && typeof m.id === 'string' && typeof m.vehicleId === 'string')
                .map(m => ({ ...m, type: typeof m.type === 'string' ? m.type : 'custom', title: typeof m.title === 'string' ? m.title : '',
                    dueDate: typeof m.dueDate === 'string' ? m.dueDate : '',
                    dueKm: m.dueKm == null || m.dueKm === '' ? null : Number(m.dueKm) || 0,
                    intervalKm: m.intervalKm == null || m.intervalKm === '' ? null : Number(m.intervalKm) || 0,
                    intervalMonths: m.intervalMonths == null || m.intervalMonths === '' ? null : Number(m.intervalMonths) || 0,
                    done: !!m.done, note: typeof m.note === 'string' ? m.note : '' }));
            merged.recurring = merged.recurring.filter(r => r && typeof r.id === 'string' && typeof r.vehicleId === 'string')
                .map(r => ({ ...r, amount: Number(r.amount) || 0, intervalMonths: Math.max(1, Number(r.intervalMonths) || 1), nextDate: typeof r.nextDate === 'string' ? r.nextDate : '' }));
            if (!merged.vehicles.some(v => v.id === merged.activeVehicleId)) merged.activeVehicleId = merged.vehicles[0].id;
            return merged;
        }
        return JSON.parse(JSON.stringify(defaultState));
    }

    function markDataRecoveryRequired(reason) {
        dataRecoveryRequired = true;
        try { dataRecoveryRaw = localStorage.getItem(STORAGE_KEY); }
        catch (readError) { dataRecoveryRaw = null; }
        dataRecoveryReason = String(reason || 'Veri geri alma işlemi doğrulanamadı.');
        lastSaveStateError = dataRecoveryReason;
        localStorage.setItem(DATA_RECOVERY_LOCK_KEY, JSON.stringify({
            active: true, reason: dataRecoveryReason, at: new Date().toISOString()
        }));
        showDataRecoveryNotice();
        return true;
    }

    function clearDataRecoveryLock() {
        localStorage.removeItem(DATA_RECOVERY_LOCK_KEY);
    }

    function restoreDataRecoveryLock(raw) {
        if (raw == null) localStorage.removeItem(DATA_RECOVERY_LOCK_KEY);
        else localStorage.setItem(DATA_RECOVERY_LOCK_KEY, raw);
    }

    async function idbReplaceAllPhotos(records) {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(PHOTO_STORE, 'readwrite');
                tx.oncomplete = () => {
                    photoUrlCache.forEach(url => URL.revokeObjectURL(url));
                    photoUrlCache.clear();
                    resolve(records.length);
                };
                tx.onerror = () => reject(tx.error || new Error('Fotoğraf deposu değiştirilemedi'));
                tx.onabort = () => reject(tx.error || new Error('Fotoğraf deposu değişikliği iptal edildi'));
                const store = tx.objectStore(PHOTO_STORE);
                store.clear();
                records.forEach(rec => {
                    store.put({
                        id: rec.id,
                        blob: rec.blob,
                        mime: rec.blob.type,
                        size: rec.blob.size,
                        createdAt: Date.now()
                    });
                });
            } catch (error) {
                if (tx) {
                    try { tx.abort(); } catch (abortError) {}
                }
                reject(error);
            }
        });
    }

    function showRefuelSaveDiagnostic(stage, name, message) {
        const box = document.getElementById('refuel-save-diagnostic');
        if (!box) {
            showToast('Dolum kaydedilemedi [' + stage + ']: ' + name + ' — ' + message);
            return;
        }
        box.textContent = 'Dolum kaydedilemedi. Aşama: ' + stage + '. Hata: ' + name + '. Açıklama: ' + message;
        box.classList.remove('hidden');
        box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const stateCommit = window.YakitStateCommit.create({
        getState: () => state,
        setState: nextState => { state = nextState; },
        readPersisted: () => localStorage.getItem(STORAGE_KEY),
        restorePersisted: raw => {
            if (raw == null) localStorage.removeItem(STORAGE_KEY);
            else localStorage.setItem(STORAGE_KEY, raw);
        },
        validateState: candidate => window.YakitDataSafety.inspect(JSON.stringify(candidate)),
        persist: () => {
            if (!saveState()) throw new Error(lastSaveStateError || 'Kalıcı kayıt başarısız oldu.');
            return true;
        },
        captureContext: () => ({
            dataRecoveryRequired,
            dataRecoveryRaw,
            dataRecoveryReason,
            lastSaveStateError,
            recoveryLockRaw: localStorage.getItem(DATA_RECOVERY_LOCK_KEY)
        }),
        restoreContext: snapshot => {
            dataRecoveryRequired = snapshot.dataRecoveryRequired;
            dataRecoveryRaw = snapshot.dataRecoveryRaw;
            dataRecoveryReason = snapshot.dataRecoveryReason;
            lastSaveStateError = snapshot.lastSaveStateError;
            restoreDataRecoveryLock(snapshot.recoveryLockRaw);
        },
        onVerifiedCommit: () => { if (window.OktanoteCloudBackup) window.OktanoteCloudBackup.changed(); },
        onRollbackFailure: error => {
            markDataRecoveryRequired('Kayıt işlemi geri alınırken doğrulama başarısız oldu. Yeni kayıtlar güvenlik için durduruldu. ' +
                (error && error.message ? error.message : String(error)));
            console.error('Kayıt geri alma hatası; kurtarma kilidi etkinleştirildi:', error);
        }
    });

    let resetInProgress = false;
    async function resetDemoData() {
        if (resetInProgress) return;
        const message = 'Araçlarınız, yakıt dolumları, giderler, geziler, bakım hatırlatıcıları, fotoğraflar, ayarlar ve uygulama içi yedekler silinecek. Uygulamayı kullanmaya devam edebilmeniz için boş bir “Aracım” kaydı oluşturulacak. Bu işlem geri alınamaz. Emin misiniz?';
        if (!confirm(message)) return;
        resetInProgress = true;
        const resetButton = document.getElementById('reset-data-button');
        if (resetButton) resetButton.disabled = true;
        const app = document.getElementById('app');
        if (app) { app.inert = true; app.setAttribute('aria-busy', 'true'); }
        let cleanupPromise;
        try {

        // Aynı hesabın farklı cihazlarında sıfırlama aynı boş araç kimliğini üretir.
        // Bulut senkronizasyon baseline'ları özellikle korunur: bunlar eski bulut
        // kayıtlarının silinmesini diğer cihaza güvenli biçimde iletmek için gereklidir.
        const emptyVehicleId = 'v-oktanote-empty-default';
        const result = stateCommit.commit(draft => {
            Object.keys(draft).forEach(key => { delete draft[key]; });
            Object.assign(draft, {
                activeVehicleId: emptyVehicleId,
                vehicles: [{
                    id: emptyVehicleId, name: 'Aracım', odometer: 0,
                    fuelType: 'Benzin', tankCapacity: 50, icon: 'car', color: 'slate'
                }],
                refuels: [], expenses: [], trips: [], reminders: [], budgets: {}, recurring: []
            });
        }, {
            // Kullanıcı açıkça tüm verileri sıfırladı. Kurtarma kilidi yalnızca
            // yeni boş kayıt kalıcı olarak yazılmaya hazırlanırken kaldırılır.
            beforePersist: () => {
                dataRecoveryRequired = false;
                dataRecoveryRaw = null;
                dataRecoveryReason = '';
                clearDataRecoveryLock();
            },
            afterCommit: () => (cleanupPromise = (async () => {
                const cleanupWarnings = [];
                try { if (window.YakitGPS) window.YakitGPS.cancel(); } catch (error) { cleanupWarnings.push('GPS taslağı'); }
                try {
                    photoUrlCache.forEach((url, id) => {
                        try { revokePhotoUrl(id); } catch (error) { cleanupWarnings.push('Fotoğraf bağlantıları'); }
                    });
                    photoUrlCache.clear();
                    sessionAddedPhotoIds.clear();
                    recentStations = [];
                    [RECENT_STATIONS_KEY, PHOTON_BASE_KEY, 'yakitTakipWeatherCache', 'oktanoteNotifyLog', 'oktanote-gps-draft-v1'].forEach(key => {
                        try { localStorage.removeItem(key); } catch (error) { cleanupWarnings.push('Geçici önbellek'); }
                    });
                } catch (error) {
                    cleanupWarnings.push('Fotoğraf/önbellek');
                    console.warn('Geçici veri temizliği tamamlanamadı:', error);
                }

                if (window.YakitSettings && window.YakitSettings.resetAllData) {
                    try { await window.YakitSettings.resetAllData(); if (window.YakitTheme) window.YakitTheme.apply(); }
                    catch (error) {
                        cleanupWarnings.push('Ayarlar veya uygulama içi yedekler');
                        console.warn('Ayar/yedek temizliği tamamlanamadı; yedekler korunmuş olabilir:', error);
                    }
                }
                try {
                    if (window.YakitI18n && window.YakitI18n.setLang) {
                        window.YakitI18n.setLang('tr', { force: true });
                    }
                } catch (error) { cleanupWarnings.push('Dil ayarı'); }

                try { await idbClearPhotos(); }
                catch (error) {
                    cleanupWarnings.push('Fotoğraf deposu');
                    console.warn('Fotoğraf deposu temizlenemedi:', error);
                }

                try { if (window.renderBottomNav) window.renderBottomNav(); renderAll(); } catch (error) { cleanupWarnings.push('Ekran yenileme'); }
                try { toggleDrawer(false); } catch (error) {}
                if (cleanupWarnings.length) {
                    showToast('Ana kayıtlar sıfırlandı; ancak şu temizlik tamamlanamadı: ' + cleanupWarnings.join(', ') + '.');
                    alert('Ana kayıtlar sıfırlandı, ancak şu temizlik tamamlanamadı: ' + cleanupWarnings.join(', ') + '.');
                } else {
                    showToast('Tüm kayıtlar silindi; boş araçla başlandı');
                }
            })())
        });

        if (cleanupPromise) await cleanupPromise;
        if (!result.ok) {
            const error = result.error || new Error('Veriler sıfırlanamadı.');
            showToast(result.rollbackOk === false
                ? 'Sıfırlama başarısız oldu. Önceki verinin geri yüklenmesi doğrulanamadı; veri güvenliği kilidi etkinleştirildi.'
                : 'Veriler sıfırlanamadı: ' + (error.message || String(error)));
        }
        } finally {
            resetInProgress = false;
            if (app) { app.inert = false; app.removeAttribute('aria-busy'); }
            if (resetButton) resetButton.disabled = false;
        }
    }

    function showDataRecoveryNotice() {
        if (!dataRecoveryRequired) return;
        const modal = document.getElementById('data-recovery-modal');
        const reason = document.getElementById('data-recovery-reason');
        const btn = document.getElementById('data-recovery-export');
        if (reason) reason.textContent = dataRecoveryReason;
        if (btn) btn.disabled = !dataRecoveryRaw;
        if (modal) modal.classList.remove('hidden');
    }
    function closeDataRecoveryNotice() {
        const modal = document.getElementById('data-recovery-modal');
        if (modal) modal.classList.add('hidden');
        showToast('Kayıt koruması etkin; geçerli yedek yüklenene kadar değişiklikler kaydedilmez.');
    }
    function downloadDataRecoveryBackup() {
        if (!dataRecoveryRaw) { showToast('Dışa aktarılabilecek kayıt verisi bulunamadı.'); return; }
        try {
            const blob = new Blob([dataRecoveryRaw], { type: 'application/json' });
            const url = URL.createObjectURL(blob), a = document.createElement('a');
            a.href = url; a.download = 'oktanote-kurtarma-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            showToast('Mevcut kayıt dosyası dışa aktarıldı; güvenli yerde saklayın.');
        } catch (e) { console.error('Kurtarma dışa aktarma hatası:', e); showToast('Kurtarma dosyası dışa aktarılamadı.'); }
    }

    function showToast(msg) {
        const box = document.getElementById('toast-box');
        if (!box) return;
        box.textContent = msg;
        box.classList.remove('hidden');
        setTimeout(() => box.classList.add('hidden'), 2400);
    }

    function formatCurrency(val) {
        if (window.YakitSettings) return window.YakitSettings.money(val);
        return '₺' + Number(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    // v7: birim/tarih yardımcıları
    function fmtDistance(km, dec) { return window.YakitSettings ? window.YakitSettings.distance(km, dec) : Number(km||0).toLocaleString('tr-TR') + ' km'; }
    function fmtVolume(l, dec) { return window.YakitSettings ? window.YakitSettings.volume(l, dec) : Number(l||0).toFixed(2) + ' L'; }
    function fmtConsumption(l100, dec) { return window.YakitSettings ? window.YakitSettings.consumption(l100, dec) : Number(l100||0).toFixed(1) + ' L'; }
    function fmtDate(iso) { return window.YakitSettings ? window.YakitSettings.formatDate(iso) : String(iso||''); }
    function distLabel() { return window.YakitSettings ? window.YakitSettings.distanceLabel() : 'km'; }
    function volLabel() { return window.YakitSettings ? window.YakitSettings.volumeLabel() : 'L'; }
    function consLabel() { return window.YakitSettings ? window.YakitSettings.consumptionLabel() : 'L/100km'; }

    // v7: giriş alanları seçilen birimde gösterilir, içeride hep km / L / TL saklanır.
    function readDistInput(id) {
        const el = document.getElementById(id);
        const v = parseFloat(el && el.value);
        if (!isFinite(v)) return NaN;
        return window.YakitSettings ? window.YakitSettings.displayToKm(v) : v;
    }
    function writeDistInput(id, km, dec) {
        const el = document.getElementById(id);
        if (!el) return;
        if (km === '' || km === null || km === undefined || !isFinite(km)) { el.value = ''; return; }
        const v = window.YakitSettings ? window.YakitSettings.kmToDisplay(km) : km;
        el.value = +Number(v).toFixed(dec === undefined ? 1 : dec);
    }
    function readVolInput(id) {
        const el = document.getElementById(id);
        const v = parseFloat(el && el.value);
        if (!isFinite(v)) return NaN;
        return window.YakitSettings ? window.YakitSettings.displayToLiters(v) : v;
    }
    function writeVolInput(id, l, dec) {
        const el = document.getElementById(id);
        if (!el) return;
        if (l === '' || l === null || l === undefined || !isFinite(l)) { el.value = ''; return; }
        const v = window.YakitSettings ? window.YakitSettings.litersToDisplay(l) : l;
        el.value = +Number(v).toFixed(dec === undefined ? 2 : dec);
    }
    // Birim fiyat: ekranda seçilen hacim birimi başına, içeride L başına
    function priceDisplayFromLiter(ppl) {
        const S = window.YakitSettings;
        if (!S) return Number(ppl || 0);
        const per = S.litersToDisplay(1); // 1 L'nin seçilen hacim birimindeki karşılığı
        return per ? Number(ppl || 0) / per : Number(ppl || 0);
    }
    function priceLiterFromDisplay(v) {
        const S = window.YakitSettings;
        if (!S) return Number(v || 0);
        const per = S.litersToDisplay(1);
        return per ? Number(v || 0) * per : Number(v || 0);
    }
    function readPriceInput(id) {
        const el = document.getElementById(id);
        const v = parseFloat(el && el.value);
        return isFinite(v) ? priceLiterFromDisplay(v) : NaN;
    }
    function writePriceInput(id, ppl) {
        const el = document.getElementById(id);
        if (!el) return;
        if (ppl === '' || ppl === null || ppl === undefined || !isFinite(ppl)) { el.value = ''; return; }
        el.value = +priceDisplayFromLiter(ppl).toFixed(2);
    }
    // v9: hesaplayıcı girdileri birim değişince fiziksel değeri koruyarak çevrilir
    let lastCalcCanonical = null;
    let lastCalcSig = '';
    function vehicleFuelToRefuelType(ft) {
        if (ft === 'Dizel') return 'Motorin (Dizel)';
        if (ft === 'LPG') return 'LPG';
        if (ft === 'Benzin') return 'Kurşunsuz 95';
        return 'Kurşunsuz 95';
    }
    function setRefuelFuelType(ft) {
        const el = document.getElementById('refuel-type');
        if (!el) return;
        const allowed = Array.from(el.options).map(o => o.value);
        el.value = allowed.includes(ft) ? ft : 'Kurşunsuz 95';
    }
    // Etiketleri güncelle
    function updateUnitLabels() {
        const S = window.YakitSettings;
        if (!S) return;
        const d = S.distanceLabel(), v = S.volumeLabel(), c = S.currencySymbol(), cons = S.consumptionLabel();
        const map = {
            'label-refuel-odo': `Mesafe sayacı (${d})`,
            'label-refuel-liters': `Yakıt (${v})`,
            'label-refuel-price': `Fiyat/${v} (${c})`,
            'label-refuel-total': `Toplam maliyet (${c})`,
            'label-calc-distance': `Mesafe (${d})`,
            'label-calc-price': `Yakıt Fiyatı (${c}/${v})`,
            'label-calc-consumption': `Tüketim (${cons})`,
            'label-trip-start-odo': `Başlangıç sayacı (${d})`,
            'label-trip-end-odo': `Bitiş sayacı (${d})`,
            'label-expense-amount': `Tutar (${c})`,
            'label-new-vehicle-odo': null, 'label-edit-vehicle-odo': `Güncel ${d === 'km' ? 'Kilometre' : 'Mil'}`,
            'label-edit-vehicle-tank': `Tank Kapasitesi (${v})`,
            'label-consumption-analysis': `Yakıt Tüketim Analizi (${cons})`
        };
        Object.keys(map).forEach(id => {
            const el = document.getElementById(id);
            if (el && map[id]) el.textContent = map[id];
        });
        const np = document.getElementById('new-vehicle-odo');
        if (np) np.placeholder = d === 'km' ? 'Güncel Km' : 'Güncel Mil';
        const nt = document.getElementById('new-vehicle-tank');
        if (nt) nt.placeholder = `Tank (${v})`;
        const sig = [S.get().distanceUnit, S.get().volumeUnit, S.get().consumptionUnit].join('|');
        if (lastCalcSig && sig !== lastCalcSig && lastCalcCanonical) {
            writeDistInput('calc-distance', lastCalcCanonical.distance, 3);
            writePriceInput('calc-price', lastCalcCanonical.pricePerLiter);
            const ce = document.getElementById('calc-consumption');
            if (ce) ce.value = lastCalcCanonical.consumptionL100 == null ? '' : +S.consumptionFromL100(lastCalcCanonical.consumptionL100).toFixed(4);
        }
        lastCalcSig = sig;
    }

    // --- Güvenlik: HTML kaçışı (XSS önleme) ---
    function escapeHtml(value) { return window.OktanoteEscape(value); }

    // --- Yerel saat dilimine göre tarih anahtarları (UTC kaymasını önler) ---
    function toDateKey(d) { return window.OktanoteDate.toDateKey(d); }
    function todayKey() { return window.OktanoteDate.todayKey(); }
    function thisMonthKey() { return todayKey().slice(0, 7); }
    function lastMonthKey() {
        const n = new Date();
        return toDateKey(new Date(n.getFullYear(), n.getMonth() - 1, 1)).slice(0, 7);
    }
    function parseDateKey(key) { return window.OktanoteDate.parseDateKey(key); }

    // --- Sıralama yardımcıları (tarih metni ISO olduğu için sözlük sıralaması yeterli) ---
    function compareRefuelsDesc(a, b) {
        return String(b.date || '').localeCompare(String(a.date || '')) || b.odometer - a.odometer;
    }
    function compareRefuelsAsc(a, b) {
        return String(a.date || '').localeCompare(String(b.date || '')) || a.odometer - b.odometer;
    }

    // --- Tüketim analizi: yalnızca tam depolar arası geçerli aralıklar ---
    // Kısmi dolumların litresi, bir sonraki tam doluma kadar biriktirilir.
    function analyzeConsumption(refuels) {
        const sorted = [...refuels].sort((a, b) => a.odometer - b.odometer || String(a.date || '').localeCompare(String(b.date || '')));
        const intervals = [];
        let base = null, accL = 0, accC = 0, firstFullId = null;
        for (const r of sorted) {
            const isFull = r.fullTank !== false;
            if (!isFull) {
                if (base) { accL += r.liters; accC += r.totalCost; }
                continue;
            }
            if (firstFullId === null) firstFullId = r.id;
            if (base) {
                const km = r.odometer - base.odometer;
                if (km > 0) {
                    const liters = accL + r.liters;
                    const cost = accC + r.totalCost;
                    intervals.push({
                        endId: r.id, km, liters, cost,
                        l100: (liters / km) * 100,
                        costPerKm: cost / km
                    });
                }
                accL = 0; accC = 0;
            }
            base = r;
        }
        return { intervals, firstFullId };
    }

    // ============================================================
    // FOTOĞRAF DEPOSU — IndexedDB (v3)
    // Fotoğraf baytları localStorage'da DEĞİL, IndexedDB'de tutulur.
    // Kayıtlarda yalnızca 'idb:<id>' referansı saklanır.
    // Eski 'data:' (base64) fotoğraflar açılışta otomatik taşınır.
    // IndexedDB kullanılamazsa base64 yedek moduna düşülür (uyarıyla).
    // ============================================================
    const PHOTO_DB_NAME = 'yakit_takip_photos';
    const PHOTO_DB_VERSION = 1;
    const PHOTO_STORE = 'photos';
    const IDB_PREFIX = 'idb:';
    const MAX_PHOTO_DIM = 1600;        // uzun kenar en fazla 1600px
    const PHOTO_JPEG_QUALITY = 0.82;

    let photoDb = null;
    let photoDbFailed = false;
    let photoInitPromise = null;
    let sessionAddedPhotoIds = new Set();   // bu modal oturumunda eklenip henüz kaydedilmeyenler
    const photoUrlCache = new Map();        // id -> objectURL (bellek sızıntısını önlemek için)
    let photoRenderToken = 0;

    function newPhotoId() {
        return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }
    function isIdbRef(ref) { return typeof ref === 'string' && ref.startsWith(IDB_PREFIX); }
    function refToId(ref) { return ref.slice(IDB_PREFIX.length); }

    function openPhotoDb() {
        return new Promise((resolve, reject) => {
            if (photoDb) return resolve(photoDb);
            if (photoDbFailed || typeof indexedDB === 'undefined') return reject(new Error('IndexedDB kullanılamıyor'));
            let req;
            try { req = indexedDB.open(PHOTO_DB_NAME, PHOTO_DB_VERSION); }
            catch (e) { photoDbFailed = true; return reject(e); }
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(PHOTO_STORE)) db.createObjectStore(PHOTO_STORE, { keyPath: 'id' });
            };
            req.onsuccess = () => {
                photoDb = req.result;
                photoDb.onversionchange = () => { photoDb.close(); photoDb = null; };
                resolve(photoDb);
            };
            req.onerror = () => { photoDbFailed = true; reject(req.error || new Error('IndexedDB açılamadı')); };
        });
    }

    async function idbPutPhoto(id, blob, meta = {}) {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(PHOTO_STORE, 'readwrite');
            tx.objectStore(PHOTO_STORE).put({ id, blob, mime: blob.type, size: blob.size, createdAt: Date.now(), ...meta });
            tx.oncomplete = () => resolve(id);
            tx.onerror = () => reject(tx.error || new Error('Fotoğraf yazılamadı'));
            tx.onabort = () => reject(tx.error || new Error('Fotoğraf yazma işlemi iptal edildi'));
        });
    }

    async function idbGetPhoto(id) {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const req = db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    async function idbDeletePhotos(ids) {
        if (!ids || !ids.length) return;
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(PHOTO_STORE, 'readwrite');
            const store = tx.objectStore(PHOTO_STORE);
            ids.forEach(id => store.delete(id));
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    }

    async function idbGetAllPhotoIds() {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const req = db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).getAllKeys();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    async function idbPhotoStats() {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const req = db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).openCursor();
            let count = 0, bytes = 0;
            req.onsuccess = () => {
                const cursor = req.result;
                if (cursor) {
                    count++;
                    bytes += cursor.value.size || (cursor.value.blob ? cursor.value.blob.size : 0);
                    cursor.continue();
                } else resolve({ count, bytes });
            };
            req.onerror = () => reject(req.error);
        });
    }

    async function idbClearPhotos() {
        const db = await openPhotoDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(PHOTO_STORE, 'readwrite');
            tx.objectStore(PHOTO_STORE).clear();
            tx.oncomplete = () => {
                photoUrlCache.forEach(url => URL.revokeObjectURL(url));
                photoUrlCache.clear();
                resolve();
            };
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('Fotoğraf temizleme işlemi iptal edildi'));
        });
    }

    function dataUrlToBlob(dataUrl) {
        const comma = dataUrl.indexOf(',');
        const header = dataUrl.slice(0, comma);
        const b64 = dataUrl.slice(comma + 1);
        const mime = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }

    function blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    // Fotoğrafı küçült + JPEG'e çevir. Canvas/createImageBitmap yoksa orijinali sakla.
    async function compressImage(file) {
        if (!file.type || !file.type.startsWith('image/')) return { blob: file };
        let temporaryUrl = null;
        try {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) return { blob: file };
            let source, width, height;
            if (typeof createImageBitmap === 'function') {
                try { source = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
                catch (e) { source = await createImageBitmap(file); }
                width = source.width; height = source.height;
            } else {
                temporaryUrl = URL.createObjectURL(file);
                source = await new Promise((res, rej) => {
                    const img = new Image();
                    const timer = setTimeout(() => rej(new Error('Görsel yükleme zaman aşımı')), 10000);
                    img.onload = () => { clearTimeout(timer); res(img); };
                    img.onerror = () => { clearTimeout(timer); rej(new Error('Görsel yüklenemedi')); };
                    img.src = temporaryUrl;
                });
                width = source.naturalWidth; height = source.naturalHeight;
            }
            if (!width || !height) return { blob: file };
            const scale = Math.min(1, MAX_PHOTO_DIM / Math.max(width, height));
            // Zaten küçükse yeniden kodlama (kalite kaybını önle)
            if (scale === 1 && file.size < 300 * 1024) return { blob: file, width, height };
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
            if (source.close) source.close();
            const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', PHOTO_JPEG_QUALITY));
            if (blob && blob.size < file.size) return { blob, width: canvas.width, height: canvas.height };
            return { blob: file, width, height };
        } catch (e) {
            console.warn('Fotoğraf sıkıştırılamadı, orijinal saklanacak:', e);
            return { blob: file };
        } finally {
            if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
        }
    }

    // Referansı görüntülenebilir URL'ye çevir (idb: → objectURL, data: → olduğu gibi)
    async function resolvePhotoUrl(ref) {
        if (!isIdbRef(ref)) return ref;
        const id = refToId(ref);
        if (photoUrlCache.has(id)) return photoUrlCache.get(id);
        const rec = await idbGetPhoto(id);
        if (!rec || !rec.blob) return null;
        const url = URL.createObjectURL(rec.blob);
        photoUrlCache.set(id, url);
        return url;
    }

    function revokePhotoUrl(id) {
        const url = photoUrlCache.get(id);
        if (url) { URL.revokeObjectURL(url); photoUrlCache.delete(id); }
    }

    function collectIdbPhotoIds(refuels) {
        const ids = [];
        refuels.forEach(r => {
            (Array.isArray(r.photos) ? r.photos : []).forEach(p => { if (isIdbRef(p)) ids.push(refToId(p)); });
            if (isIdbRef(r.profilePhoto)) ids.push(refToId(r.profilePhoto));
        });
        return ids;
    }

    // Açılışta: eski base64 fotoğrafları IndexedDB'ye taşı
    async function migratePhotosToIndexedDb() {
        const candidates = [];
        let failed = 0;
        const originalRefuels = Array.isArray(state.refuels) ? state.refuels : [];

        // Önce Blob'ları IndexedDB'ye yaz; canlı state'i henüz değiştirme.
        for (const r of originalRefuels) {
            if (!Array.isArray(r.photos)) continue;
            for (let i = 0; i < r.photos.length; i++) {
                const ref = r.photos[i];
                if (typeof ref === 'string' && ref.startsWith('data:')) {
                    try {
                        const blob = dataUrlToBlob(ref);
                        const id = newPhotoId();
                        await idbPutPhoto(id, blob, { migratedFrom: 'localStorage' });
                        candidates.push({ refuelId: r.id, index: i, oldRef: ref, newRef: IDB_PREFIX + id, photoId: id });
                    } catch (e) {
                        failed++;
                        console.error('Fotoğraf taşınamadı:', e);
                    }
                }
            }
        }

        // IDB yazımları sürerken kullanıcı aynı fotoğrafı değiştirmiş olabilir.
        // Yalnızca hâlâ aynı base64 referansını taşıyan kayıtları commit et.
        const applicable = candidates.filter(item => {
            const current = state.refuels.find(r => r.id === item.refuelId);
            return !!(current && Array.isArray(current.photos) && current.photos[item.index] === item.oldRef);
        });
        const orphanIds = candidates.filter(item => !applicable.includes(item)).map(item => item.photoId);

        if (applicable.length) {
            const result = stateCommit.commit(draft => {
                applicable.forEach(item => {
                    const refuel = draft.refuels.find(r => r.id === item.refuelId);
                    if (!refuel || !Array.isArray(refuel.photos) || refuel.photos[item.index] !== item.oldRef) {
                        throw new Error('Fotoğraf kaydı taşıma sırasında değişti; eski fotoğraf verisi korundu.');
                    }
                    refuel.photos[item.index] = item.newRef;
                });
            }, {
                afterCommit: () => showToast(`${applicable.length} fotoğraf IndexedDB'ye taşındı ✓`)
            });

            if (!result.ok) {
                const cleanupIds = candidates.map(item => item.photoId);
                try { await idbDeletePhotos(cleanupIds); }
                catch (cleanupError) { console.warn('Başarısız fotoğraf taşıma artıkları temizlenemedi:', cleanupError); }
                failed += applicable.length;
                showToast(result.rollbackOk === false
                    ? 'Fotoğraf taşıma kaydı başarısız. Veri güvenliği kilidi etkinleştirildi; eski fotoğraflar korunuyor.'
                    : 'Fotoğraflar taşındı ancak kayıt güncellenemedi; eski fotoğraflar korundu.');
                return 0;
            }
        }

        if (orphanIds.length) {
            try { await idbDeletePhotos(orphanIds); }
            catch (cleanupError) { console.warn('Kullanılmayan taşınmış fotoğraflar temizlenemedi:', cleanupError); }
        }
        if (failed > 0) showToast(`⚠️ ${failed} fotoğraf taşınamadı, eski yerde kaldı`);
        return applicable.length;
    }

    // Hiçbir kaydın referans vermediği fotoğrafları temizle
    async function cleanupOrphanPhotos() {
        try {
            const referenced = new Set(collectIdbPhotoIds(state.refuels.concat(state.expenses || [], state.vehicles || [])));
            sessionAddedPhotoIds.forEach(id => referenced.add(id)); // açık modal oturumundakileri koru
            const allIds = await idbGetAllPhotoIds();
            const orphans = allIds.filter(id => !referenced.has(id));
            if (orphans.length) {
                await idbDeletePhotos(orphans);
                orphans.forEach(revokePhotoUrl);
            }
            return orphans.length;
        } catch (e) {
            console.warn('Yetim fotoğraf temizliği yapılamadı:', e);
            return 0;
        }
    }

    // Modal oturumu: kaydedilmemiş yeni fotoğrafları çöpe at
    function discardSessionPhotos() {
        if (sessionAddedPhotoIds.size) {
            const ids = [...sessionAddedPhotoIds];
            sessionAddedPhotoIds.clear();
            ids.forEach(revokePhotoUrl);
            idbDeletePhotos(ids).catch(() => {});
        }
    }

    async function updateStorageInfo() {
        const el = document.getElementById('report-storage-info');
        if (!el) return;
        try {
            const stats = await idbPhotoStats();
            const mb = (stats.bytes / 1024 / 1024).toFixed(2);
            el.textContent = `${stats.count} fotoğraf · ${mb} MB (IndexedDB)`;
        } catch (e) {
            el.textContent = 'IndexedDB kullanılamıyor — fotoğraflar base64 yedek modunda';
        }
    }

    function switchView(viewName) {
        openTimelineMenuId = null;
        const mapOptions = document.getElementById('map-options');
        if (mapOptions) mapOptions.classList.add('hidden');
        const mapInfo = document.getElementById('browse-map-info');
        if (mapInfo) mapInfo.classList.add('hidden');
        const mapMenuToggle = document.getElementById('map-menu-toggle');
        if (mapMenuToggle) mapMenuToggle.setAttribute('aria-expanded', 'false');
        const appShell = document.getElementById('app');
        if (appShell) {
            const previousView = appShell.dataset.currentView || 'home';
            appShell.dataset.compactView = String(viewName !== 'home');
            appShell.dataset.currentView = viewName;
            if (previousView !== viewName) {
                if (previousView === 'vehicles' && typeof resetNewVehicleForm === 'function') resetNewVehicleForm();
                const main = appShell.querySelector('main');
                if (main) main.scrollTop = 0;
            }
        }
        const title = document.getElementById('compact-view-title');
        const titles = {map:'Harita', timeline:'Dolumlar', calculator:'Yolculuk Hesaplama', stats:'Grafikler', summary:'İstatistikler', trips:'Gezi Kayıtları', reports:'Raporlar', vehicles:'Araçlar', maintenance:'Bakım Hatırlatıcıları', settings:'Ayarlar', expenses:'Maliyetler'};
        const submenuTitle = document.getElementById('drawer-submenu-title');
        if (title) title.textContent = viewName === 'drawer-submenu' && submenuTitle ? submenuTitle.textContent : (titles[viewName] || 'Menü');
        const views = ['home', 'timeline', 'calculator', 'stats', 'summary', 'trips', 'reports', 'vehicles', 'maintenance', 'settings', 'drawer-submenu', 'expenses', 'map'];
        views.forEach(v => {
            const el = document.getElementById('view-' + v);
            if (el) el.classList.toggle('hidden', v !== viewName);
        });

        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.removeAttribute('aria-current');
            btn.classList.remove('text-slate-800');
            btn.classList.add('text-slate-500');
            const pill = btn.querySelector('.nav-pill');
            if (pill) pill.classList.remove('bg-slate-200/90');
        });

        const activeBtn = document.querySelector('[data-nav-view="' + viewName + '"]');
        if (activeBtn) {
            activeBtn.setAttribute('aria-current', 'page');
            activeBtn.classList.remove('text-slate-500');
            activeBtn.classList.add('text-slate-800');
            const pill = activeBtn.querySelector('.nav-pill');
            if (pill) pill.classList.add('bg-slate-200/90');
        }

        const addButton = document.getElementById('global-add-button');
        if (addButton) addButton.classList.toggle('hidden', viewName === 'settings');
        // Ekran değişiminde yan menü ve tüm açılır paneller tek noktadan kapanır.
        toggleDrawer(false);
        // Ekran değişirken açık kalmış tüm alt işlem katmanlarını kapat.
        toggleActionSheet(false);

        renderAll();
        if (viewName === 'reports') updateStorageInfo();
        if (viewName === 'settings' && window.YakitSettingsUI) window.YakitSettingsUI.render();
    }

    function renderBottomNav() {
        const S = window.YakitSettings;
        const saved = S && S.get ? S.get().navItems : null;
        const showHome = !S || !S.get || S.get().navHomeVisible !== false;
        const homeButton = document.getElementById('nav-home');
        if (homeButton) homeButton.classList.toggle('hidden', !showHome);
        const selected = Array.isArray(saved) ? saved.slice(0, showHome ? 4 : 5) : ['timeline','calculator','stats','trips'];
        const defs = {
            timeline: ['Dolumlar','gas-pump'],
            calculator: ['Yolculuk Hesaplama','turkish-lira-sign'],
            stats: ['Grafikler','chart-pie'],
            trips: ['Gezi Kayıtları','route'],
            reports: ['Raporlar','file-lines'],
            expenses: ['Maliyetler','coins'],
            vehicles: ['Araçlar','car-side']
        };
        selected.forEach((view, index) => {
            const btn = document.getElementById('nav-slot-' + (index + 1));
            const def = defs[view];
            if (!btn || !def) return;
            btn.dataset.navView = view;
            const viewEl = document.getElementById('view-' + view);
            if (viewEl && !viewEl.classList.contains('hidden')) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
            btn.dataset.appAction = 'nav-dynamic';
            btn.innerHTML = '<div class="nav-pill px-3.5 py-0.5 rounded-full mb-0.5 transition"><i class="fa-solid fa-' + def[1] + ' text-xs"></i></div><span class="text-[10px] font-medium whitespace-nowrap">' + def[0] + '</span>';
            btn.classList.remove('hidden');
        });
        for (let index = selected.length; index < 5; index++) {
            const btn = document.getElementById('nav-slot-' + (index + 1));
            if (btn) { btn.classList.add('hidden'); btn.removeAttribute('aria-current'); }
        }
    }
    window.renderBottomNav = renderBottomNav;

    const drawerSubmenus = {
        account: { title: 'Hesap', items: [
            ['Hesap ve bulut ayarları','cloud-arrow-up',function(){if(window.YakitAuth){YakitAuth.refreshDrawerMenu();YakitAuth.open();}}],
            ['Hesabı sil','user-xmark',function(){if(window.YakitAuth)YakitAuth.openDeleteAccount();}],
            ['Oturumu kapat','right-from-bracket',function(){if(window.YakitAuth)YakitAuth.signOutFromMenu();}]
        ]},
        settings: { title: 'Ayarlar', items: [
            ['Genel tercihler','sliders',function(){switchView('settings');YakitSettingsUI.openGroup('Genel tercihler');}],
            ['Hava durumu','cloud-sun',function(){switchView('settings');YakitSettingsUI.openGroup('Hava durumu');}],
            ['Fiş okuma (OCR)','receipt',function(){switchView('settings');YakitSettingsUI.openGroup('Fiş okuma (OCR)');}],
            ['Güncellemeleri denetle','rotate-left',function(){switchView('settings');YakitSettingsUI.openGroup('Güncellemeler');}],
            ['Uygulama hakkında','circle-info',function(){switchView('settings');YakitSettingsUI.openGroup('Uygulama hakkında');}],
            ['Uygulamayı yükle','download',function(){if(window.YakitPWA)YakitPWA.installFromMenu();}],

        ]},
        records: { title: 'Kayıtlar', items: [
            ['Dolumlar','gas-pump',function(){switchView('timeline');}],
            ['Maliyetler','coins',function(){switchView('expenses');}],
            ['Maliyet ekle','receipt',function(){openExpenseModal();}],
            ['Gezi Kayıtları','route',function(){switchView('trips');}]
        ]},
        analysis: { title: 'Analiz', items: [
            ['İstatistikler','chart-column',function(){switchView('summary');}],
            ['Rapor oluştur','file-lines',function(){switchView('reports');}]
        ]},
    };
    function openDrawerSubmenu(name) {
        var config = drawerSubmenus[name]; if (!config) return;
        toggleDrawer(false);
        var title = document.getElementById('drawer-submenu-title');
        var body = document.getElementById('drawer-submenu-body');
        if (title) title.textContent = config.title;
        if (body) {
            body.innerHTML = config.items.map(function(item,index) {
                return '<button type="button" data-submenu-index="' + index + '" class="w-full flex items-center gap-3 rounded-2xl bg-white border border-slate-100 shadow-sm px-4 py-3.5 text-left hover:bg-slate-50"><span class="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center"><i class="fa-solid fa-' + item[1] + '"></i></span><span class="flex-1 text-sm font-semibold text-slate-700">' + item[0] + '</span><i class="fa-solid fa-chevron-right text-xs text-slate-300"></i></button>';
            }).join('');
            body.onclick = function(event) { var btn=event.target.closest('[data-submenu-index]'); if(!btn)return; var item=config.items[Number(btn.getAttribute('data-submenu-index'))]; if(item){ if(name==='account' && item[0]==='Hesap ve bulut ayarları'){item[2]();} else if(name==='vehicles' && item[0]==='Tekrarlayan giderler'){item[2]();} else {item[2]();} } };
        }
        switchView('drawer-submenu');
    }
    function renderExpensesList() {
        if(window.OktanoteExpenses){window.OktanoteExpenses.renderList();return;}
        var host=document.getElementById('expenses-list-body'); if(!host)return;
        var vehicle=getActiveVehicle();
        var items=state.expenses.filter(function(e){return e.vehicleId===vehicle.id;}).slice().sort(function(a,b){return String(b.date||'').localeCompare(String(a.date||''));});
        if(!items.length){host.innerHTML='<div class="rounded-2xl bg-white border border-slate-100 p-5 text-center text-sm text-slate-500">Henüz diğer maliyet kaydı yok.</div>';return;}
        host.innerHTML=items.map(function(e){return '<article class="rounded-2xl bg-white border border-slate-100 shadow-sm p-4 space-y-1"><div class="flex items-center justify-between gap-3"><div class="font-semibold text-sm text-slate-800">'+escapeHtml(e.category||'Diğer maliyet')+'</div><div class="font-bold text-sm text-slate-800">'+formatCurrency(e.amount)+'</div></div><div class="text-[11px] text-slate-400">'+escapeHtml(fmtDate(e.date||''))+'</div>'+(e.note?'<div class="text-xs text-slate-600">'+escapeHtml(e.note)+'</div>':'')+'</article>';}).join('');
    }

    function toggleDrawerGroup(name) {
        const panel = document.querySelector('[data-drawer-panel="' + name + '"]');
        const button = document.querySelector('[data-drawer-panel="' + name + '"]')?.previousElementSibling;
        if (!panel || !button) return;
        const open = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !open);
        button.setAttribute('aria-expanded', open ? 'true' : 'false');
        const chevron = button.querySelector('[data-drawer-chevron]');
        if (chevron) chevron.classList.toggle('rotate-180', open);
    }

    function toggleDrawer(open) {
        const drawer = document.getElementById('nav-drawer');
        const backdrop = document.getElementById('drawer-backdrop');
        if (open) {
            backdrop.classList.remove('hidden');
            drawer.classList.remove('-translate-x-full');
            if (window.YakitAuth) window.YakitAuth.refreshDrawerMenu();
        } else {
            drawer.classList.add('-translate-x-full');
            backdrop.classList.add('hidden');
        }
    }

    function toggleActionSheet(open) {
        const sheet = document.getElementById('action-sheet');
        const backdrop = document.getElementById('sheet-backdrop');
        if (!sheet || !backdrop) return;

        if (open) {
            sheet.style.display = 'block';
            backdrop.style.display = 'block';
            sheet.classList.remove('hidden', 'translate-y-full');
            backdrop.classList.remove('hidden');
        } else {
            // CSS transform animasyonu veya eski görünürlük durumu takılı kalsa bile
            // işlem menüsünü DOM görünürlüğünden kesin olarak kaldır.
            sheet.classList.add('translate-y-full', 'hidden');
            backdrop.classList.add('hidden');
            sheet.style.display = 'none';
            backdrop.style.display = 'none';
        }
    }

    function getActiveVehicle() {
        return state.vehicles.find(v => v.id === state.activeVehicleId) || state.vehicles[0];
    }

    function weatherText(tr, en) {
        const isEn = window.YakitI18n && window.YakitI18n.getLang() === 'en';
        return isEn ? en : tr;
    }

    function updateWeatherCityBadge() {
        const badge = document.getElementById('weather-city-badge');
        if (!badge) return;
        const city = window.YakitWeather && window.YakitWeather.selected();
        if (city && city.name) {
            badge.textContent = city.name;
            badge.classList.remove('hidden');
        } else {
            badge.textContent = '';
            badge.classList.add('hidden');
        }
    }

    function updateHomeClockBadge(weather) {
        const clock = document.getElementById('home-clock-top');
        const badge = document.getElementById('weather-badge-top');
        const now = new Date();
        const time = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        if (clock) clock.textContent = time;
        if (!badge) return;
        const cached = weather && weather.ok ? weather : (window.YakitWeather && window.YakitWeather.readCache());
        badge.textContent = cached && isFinite(Number(cached.temp)) ? Math.round(Number(cached.temp)) + '°C' : '';
        badge.title = badge.textContent ? 'Güncel sıcaklık' : '';
    }
    function startHomeClock() {
        updateHomeClockBadge();
        if (window.__oktanoteClockTimer) clearInterval(window.__oktanoteClockTimer);
        window.__oktanoteClockTimer = setInterval(function () { updateHomeClockBadge(); }, 30000);
    }

    function applyWeatherResult(res) {
        const statusEl = document.getElementById('weather-status-text');
        const condEl = document.getElementById('refuel-weather-cond');
        const tempEl = document.getElementById('refuel-weather-temp');
        const iconEl = document.getElementById('weather-icon');
        const topBadge = document.getElementById('weather-badge-top');
        if (!res || !res.ok) {
            if (statusEl) {
                const why = res && res.reason;
                statusEl.textContent = why === 'no-city'
                    ? weatherText('Şehir seçilmedi. “Şehir seç” ile bir şehir seçin.', 'No city selected. Use “Choose city” to pick one.')
                    : why === 'offline'
                        ? weatherText('Çevrimdışı: hava durumu alınamadı. Değerleri elle girebilirsiniz.', 'Offline: weather unavailable. You can enter values manually.')
                        : weatherText('Hava durumu alınamadı. Değerleri elle girebilirsiniz.', 'Weather unavailable. You can enter values manually.');
            }
            return false;
        }
        if (condEl) condEl.value = res.cond;
        if (tempEl) tempEl.value = res.temp;
        if (iconEl && window.YakitWeather) iconEl.className = 'fa-solid ' + window.YakitWeather.iconFor(res.cond) + ' text-amber-500';
        updateHomeClockBadge(res);
        const when = new Date(res.at || Date.now()).toTimeString().slice(0, 5);
        const name = (res.city && res.city.name) || '';
        if (statusEl) {
            const base = name + ' · ' + res.cond + ', ' + res.temp + '°C · ' + when;
            statusEl.textContent = res.stale
                ? base + weatherText(' (önbellek, çevrimdışı)', ' (cached, offline)')
                : res.cached ? base + weatherText(' (önbellek)', ' (cached)') : base;
        }
        return true;
    }

    // opts: { force, silent }
    async function refreshWeatherForCity(opts) {
        const o = opts || {};
        if (!window.YakitWeather) return false;
        const S = window.YakitSettings;
        if (S && S.get && S.get().weatherAuto === false && !o.force) return false;
        const city = window.YakitWeather.selected();
        updateWeatherCityBadge();
        const statusEl = document.getElementById('weather-status-text');
        if (!city) { if (!o.silent) applyWeatherResult({ ok: false, reason: 'no-city' }); return false; }
        const fresh = window.YakitWeather.freshFor(city.lat, city.lon);
        if (!fresh && statusEl && !o.silent) statusEl.textContent = weatherText('Hava durumu alınıyor…', 'Fetching weather…') + ' ' + city.name;
        const res = await window.YakitWeather.current({ force: !!o.force });
        if (o.silent && !res.ok) return false;
        applyWeatherResult(res);
        return !!res.ok;
    }

    function openWeatherCityPicker() {
        if (window.YakitSettingsUI && window.YakitSettingsUI.openCityPicker) window.YakitSettingsUI.openCityPicker();
        else { switchView('settings'); showToast(weatherText('Ayarlar’dan “Hava durumu şehri”ni seçin', 'Pick “Weather city” in Settings')); }
    }

    function openContactModal() {
        // İletişim, diğer ana ekranlar gibi tek sayfa katmanı olarak açılır.
        switchView('home');
        if (window.YakitContact) window.YakitContact.open();
    }

    // ============================================================
    // v10.9 — UYGULAMADAN ÇIKIŞ
    // Tarayıcı, kullanıcı açtığı sekmeyi kodla kapatmaya izin vermez.
    // Bu yüzden: kaydet → OCR motorunu durdur → kapatmayı dene → veda ekranı.
    // ============================================================
    let exitAttempted = false;
    async function exitApp() {
        const ok = confirm(weatherText(
            'Uygulamadan çıkılsın mı? Kayıtlarınız cihazınıza kaydedilecek.',
            'Exit the app? Your records will be saved on this device.'));
        if (!ok) return;
        toggleDrawer(false);
        if (window.YakitSync && window.YakitSync.isEnabled()) {
            try {
                await window.YakitSync.syncBeforeExit();
            } catch (syncError) {
                const continueExit = confirm('Kapanış öncesi bulut senkronizasyonu tamamlanamadı: ' + (syncError.message || 'Bilinmeyen hata') + '\n\nYerel verileriniz korunuyor. Yine de uygulamadan çıkılsın mı?');
                if (!continueExit) return;
            }
        }
        const exitSave = stateCommit.commit(() => {});
        if (!exitSave.ok) {
            const continueExit = confirm(weatherText(
                'Son yerel kayıt doğrulanamadı. Uygulamadan çıkarsanız son değişiklikler kaybolabilir. Yine de çıkılsın mı?',
                'The latest local save could not be verified. Some recent changes may be lost if you exit. Continue?'));
            if (!continueExit) return;
        }
        try { if (window.YakitSettings && window.YakitSettings.save) window.YakitSettings.save(); } catch (e) {}
        try { if (window.YakitOCR && window.YakitOCR.terminate) await window.YakitOCR.terminate(); } catch (e) {}
        try { if (window.YakitContact) window.YakitContact.close(); } catch (e) {}
        exitAttempted = true;
        // Script ile açılmamış sekmelerde window.close() sessizce reddedilir.
        try { window.close(); } catch (e) {}
        setTimeout(() => {
            if (!exitAttempted) return;
            const screen = document.getElementById('exit-screen');
            const note = document.getElementById('exit-screen-note');
            if (note) note.textContent = weatherText(
                'Verileriniz cihazınıza kaydedildi. Tarayıcı sekmeyi kodla kapatmaya izin vermedi; bu sekmeyi elle kapatabilirsiniz.',
                'Your records were saved on this device. The browser did not allow closing the tab from code; you can close it manually.');
            if (screen) screen.classList.remove('hidden');
        }, 400);
    }

    function cancelExit() {
        exitAttempted = false;
        const screen = document.getElementById('exit-screen');
        if (screen) screen.classList.add('hidden');
        renderAll();
    }

    // v10.9: tek seferlik konumdan güncelleme. Seçili şehri DEĞİŞTİRMEZ;
    // yalnızca bu kayıt için hava durumunu doldurur. Kod→durum eşlemesi
    // weather.js ile ortaktır (çift kod tablosu yok).
    function detectWeatherByLocation() {
        const statusEl = document.getElementById('weather-status-text');
        if (!statusEl) return;
        statusEl.textContent = weatherText('Konum ve hava durumu alınıyor…', 'Getting location and weather…');
        if (!navigator.geolocation) {
            statusEl.textContent = weatherText('Konum desteklenmiyor. Değerleri elle girebilirsiniz.', 'Location is not supported. You can enter values manually.');
            return;
        }
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const lat = pos.coords.latitude, lon = pos.coords.longitude;
                if (!window.YakitWeather) { statusEl.textContent = weatherText('Hava durumu alınamadı.', 'Weather unavailable.'); return; }
                const here = { id: '', name: weatherText('Konumum', 'My location'), lat: lat, lon: lon };
                const res = await window.YakitWeather.current({ city: here, force: true });
                if (res && res.ok) {
                    applyWeatherResult(res);
                    statusEl.textContent = weatherText('Konumum', 'My location') + ' · ' + res.cond + ', ' + res.temp + '°C · ' +
                        weatherText('seçili şehir değişmedi', 'selected city unchanged');
                } else {
                    statusEl.textContent = weatherText('Hava durumu alınamadı; değerleri elle girebilirsiniz.', 'Weather unavailable; you can enter values manually.');
                }
                updateWeatherCityBadge();
            },
            () => {
                statusEl.textContent = weatherText('Konum izni verilmedi. “Şehir seç” ile şehir seçebilirsiniz.', 'Location permission denied. Use “Choose city” to pick a city.');
            },
            { timeout: 6000 }
        );
    }

    // ============================================================
    // v10.2 — VERİ GİRİŞ UYARILARI (arayüz)
    // Kurallar guards.js içinde; burada yalnızca gösterim ve onay var.
    // ============================================================
    let guardBypass = false;

    function guardsEnabled() {
        try {
            return !window.YakitSettings || window.YakitSettings.get().dataGuards !== false;
        } catch (e) { return true; }
    }

    function guardFieldLabel(field) {
        if (field === 'odometer') return window.YakitSettings ? window.YakitSettings.distanceLabel() : 'km';
        if (field === 'liters') return window.YakitSettings ? window.YakitSettings.volumeLabel() : 'L';
        return '';
    }

    function guardFixLabel(fix) {
        if (!fix) return '';
        if (fix.field === 'odometer') return 'Sayaçı ' + fmtDistance(fix.value, 0) + ' yap';
        if (fix.field === 'liters') return 'Litreyi ' + fmtVolume(fix.value, 2) + ' yap';
        return fix.label || 'Düzelt';
    }

    function openGuardModal(warnings) {
        const box = document.getElementById('guard-list');
        const modal = document.getElementById('guard-modal');
        if (!box || !modal) { guardBypass = true; saveRefuel(); return; }
        const blocking = warnings.some(w => w.severity !== 'info');
        const cnt = document.getElementById('guard-count');
        if (cnt) cnt.textContent = blocking ? warnings.length + ' nokta bulundu' : 'Bilgilendirme — kaydı engellemez';
        const saveBtn = document.getElementById('guard-save');
        if (saveBtn) saveBtn.textContent = blocking ? 'Yine de kaydet' : 'Kaydet';
        const cancelBtn = document.getElementById('guard-cancel');
        if (cancelBtn) cancelBtn.textContent = blocking ? 'Düzelt' : 'Geri dön';
        box.innerHTML = warnings.map((w, i) => {
            const warn = w.severity !== 'info';
            const iconBg = warn ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700';
            const border = warn ? 'border-amber-200' : 'border-blue-200';
            const fixBtn = w.fix
                ? '<button type="button" data-guard-fix="' + i + '" class="mt-2 bg-white border border-slate-300 text-slate-700 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold">' + escapeHtml(guardFixLabel(w.fix)) + '</button>'
                : '';
            const goBtn = w.field
                ? '<button type="button" data-guard-goto="' + escapeHtml(w.field) + '" class="mt-2 ml-1.5 text-[11px] font-semibold text-slate-500 underline">Alanı düzenle</button>'
                : '';
            return '<div class="border ' + border + ' rounded-xl p-2.5 ' + (warn ? 'bg-amber-50/50' : 'bg-blue-50/40') + '">' +
                '<div class="flex items-start gap-2">' +
                '<span class="w-6 h-6 rounded-full ' + iconBg + ' flex items-center justify-center shrink-0 text-[11px]"><i class="fa-solid fa-' + (warn ? 'triangle-exclamation' : 'circle-info') + '"></i></span>' +
                '<div class="min-w-0"><div class="text-[12px] font-bold text-slate-800">' + escapeHtml(w.title) + '</div>' +
                '<div class="text-[11px] text-slate-600 leading-snug mt-0.5">' + escapeHtml(w.detail) + '</div>' +
                fixBtn + goBtn + '</div></div></div>';
        }).join('');
        box.querySelectorAll('[data-guard-fix]').forEach(btn => {
            btn.onclick = () => {
                const w = warnings[+btn.dataset.guardFix];
                if (!w || !w.fix) return;
                applyGuardFix(w.fix);
                closeGuardModal();
                showToast('Değer düzeltildi, kontrol edip kaydedin');
            };
        });
        box.querySelectorAll('[data-guard-goto]').forEach(btn => {
            btn.onclick = () => {
                const field = btn.dataset.guardGoto;
                closeGuardModal();
                const el = document.getElementById(field === 'odometer' ? 'refuel-odo' : 'refuel-liters');
                if (el) { el.focus(); el.select(); }
            };
        });
        modal.classList.remove('hidden');
    }

    function applyGuardFix(fix) {
        if (!fix) return;
        if (fix.field === 'odometer') writeDistInput('refuel-odo', fix.value, 0);
        else if (fix.field === 'liters') {
            writeVolInput('refuel-liters', fix.value, 2);
            if (typeof autoCalcRefuel === 'function') autoCalcRefuel('liters');
        }
    }

    function closeGuardModal() {
        const modal = document.getElementById('guard-modal');
        if (modal) modal.classList.add('hidden');
    }

    function guardSaveAnyway() {
        closeGuardModal();
        guardBypass = true;
        saveRefuel();
    }

    function saveRefuel() {
        const skipGuards = guardBypass;
        guardBypass = false;
        let editId = '';
        let removedPhotoIds = [];
        let saveStage = 'başlangıç';

        try {
            saveStage = 'aktif aracı bulma';
            const vehicle = getActiveVehicle();
            if (!vehicle) throw new Error('Aktif araç bulunamadı.');

            saveStage = 'form alanlarını okuma';
            editId = document.getElementById('edit-refuel-id').value;
            const odo = readDistInput('refuel-odo') || vehicle.odometer;
            const liters = readVolInput('refuel-liters');
            const price = readPriceInput('refuel-price');
            const total = parseFloat(document.getElementById('refuel-total').value);

            if (isNaN(liters) || liters <= 0 || isNaN(total) || total <= 0) {
                showToast('Lütfen geçerli litre ve tutar girin');
                return;
            }

            const cond = document.getElementById('refuel-weather-cond').value;
            const temp = document.getElementById('refuel-weather-temp').value;
            const recordData = {
                vehicleId: vehicle.id,
                odometer: odo,
                liters: liters,
                pricePerLiter: !isNaN(price) && price > 0 ? price : +(total / liters).toFixed(2),
                totalCost: total,
                fuelType: document.getElementById('refuel-type').value,
                date: document.getElementById('refuel-date').value,
                time: document.getElementById('refuel-time').value,
                fullTank: document.getElementById('refuel-full').checked,
                station: selectedStationName || '',
                stationLat: selectedStationMeta ? selectedStationMeta.lat : null,
                stationLon: selectedStationMeta ? selectedStationMeta.lon : null,
                stationAddress: selectedStationMeta ? (selectedStationMeta.address || '') : '',
                stationSource: selectedStationMeta ? (selectedStationMeta.source || 'harita') : (selectedStationName ? 'manuel' : ''),
                stationOsmType: selectedStationMeta ? (selectedStationMeta.osmType || null) : null,
                stationOsmId: selectedStationMeta ? (selectedStationMeta.osmId || null) : null,
                weather: [cond, temp !== '' ? `${temp}°C` : ''].filter(Boolean).join(' · '),
                photos: [...currentRefuelPhotos],
                note: document.getElementById('refuel-note').value.trim()
            };

            saveStage = 'kayıt doğrulama';
            // Mevcut uyarı/onay akışı aynen korunur; kullanıcı onayı olmadan
            // dolum kaydı oluşturulmaz veya düzenlenmez.
            if (!skipGuards && window.YakitGuards && guardsEnabled()) {
                const warnings = window.YakitGuards.check(recordData, {
                    refuels: state.refuels, editId: editId, vehicle: vehicle
                });
                if (warnings.length) {
                    openGuardModal(warnings);
                    return;
                }
            }

            const tankCapVal = readVolInput('refuel-tank-capacity');
            const commitResult = stateCommit.commit(draft => {
                saveStage = editId ? 'mevcut dolumu güncelleme' : 'yeni dolum kimliği oluşturma ve listeye ekleme';
                const draftVehicle = draft.vehicles.find(v => v.id === vehicle.id);
                if (!draftVehicle) throw new Error('Kayıt sırasında aktif araç artık bulunamıyor.');

                if (editId) {
                    const old = draft.refuels.find(r => r.id === editId);
                    if (old && Array.isArray(old.photos)) {
                        const kept = new Set(currentRefuelPhotos);
                        removedPhotoIds = old.photos.filter(p => isIdbRef(p) && !kept.has(p)).map(refToId);
                    }
                    const idx = draft.refuels.findIndex(r => r.id === editId);
                    if (idx === -1) throw new Error('Düzenlenecek dolum kaydı artık bulunamıyor.');
                    draft.refuels[idx] = { ...draft.refuels[idx], ...recordData };
                } else {
                    draft.refuels.push({
                        id: window.YakitDataSafety.createId('r', draft.refuels),
                        ...recordData
                    });
                }

                saveStage = 'dolum listesini sıralama';
                draft.refuels.sort(compareRefuelsDesc);

                saveStage = 'araç sayacını güncelleme';
                const vRefuels = draft.refuels.filter(r => r.vehicleId === draftVehicle.id);
                if (vRefuels.length > 0) {
                    const maxOdo = Math.max(...vRefuels.map(r => r.odometer));
                    if (editId) draftVehicle.odometer = maxOdo;
                    else if (odo > draftVehicle.odometer) draftVehicle.odometer = odo;
                }

                saveStage = 'depo kapasitesini güncelleme';
                if (!isNaN(tankCapVal) && tankCapVal > 0) draftVehicle.tankCapacity = tankCapVal;
            }, {
                afterCommit: () => {
                    // Fotoğraf silme ve arayüz işlemleri yalnızca doğrulanmış
                    // kalıcı kayıt sonrasında yürütülür. Arayüz hatası kaydı geri almaz.
                    try {
                        sessionAddedPhotoIds.clear();
                        if (removedPhotoIds.length) {
                            removedPhotoIds.forEach(revokePhotoUrl);
                            idbDeletePhotos(removedPhotoIds).catch(e => console.warn('Kaldırılan fotoğraflar silinemedi:', e));
                        }
                        closeRefuelModal();
                        renderAll();
                        showToast(editId ? 'Dolum kaydı güncellendi' : 'Yeni yakıt dolumu eklendi');
                    } catch (e) {
                        console.error('Dolum kaydedildi ancak arayüz güncellenemedi:', e);
                        showToast('Dolum kaydedildi; ekran yenilenirken bir sorun oluştu. Ana ekranı yenileyebilirsiniz.');
                    }
                },
                onError: (error, info) => {
                    if (info && info.rollbackOk === false) {
                        console.error('Dolum işlemi başarısız; geri alma doğrulanamadı.', error);
                    }
                }
            });

            if (!commitResult.ok) {
                const error = commitResult.error || new Error('Ortak kayıt işlemi başarısız oldu.');
                const errorName = commitResult.rollbackOk === false ? 'RollbackVerificationFailed' :
                    (error.name ? String(error.name) : 'StateCommitFailed');
                const errorMessage = commitResult.rollbackOk === false
                    ? 'Önceki kayıt durumu eksiksiz geri yüklenemedi. Veri güvenliği kilidi etkinleştirildi. ' + (error.message || '')
                    : (error.message || String(error));
                showRefuelSaveDiagnostic(saveStage, errorName, errorMessage);
                return;
            }
        } catch (e) {
            const errorName = e && e.name ? String(e.name) : 'Error';
            const errorMessage = e && e.message ? String(e.message) : String(e);
            console.error('Dolum kaydetme hatası:', { stage: saveStage, name: errorName, message: errorMessage, stack: e && e.stack ? e.stack : '' });
            showRefuelSaveDiagnostic(saveStage, errorName, errorMessage);
        }
    }

    // Araca ait geçerli tam depo aralıklarının ortalaması ana sayfa/istatistik ile aynıdır.
    // Manuel değişiklikler, araç veya ilgili dolum verileri değişene kadar korunur.
    let tripCalcSourceKey = null;
    function seedTripCalculator(vehicle) {
        if (!vehicle) return;
        const refuels = state.refuels.filter(r => r.vehicleId === vehicle.id);
        const key = JSON.stringify([vehicle.id, refuels.map(r => [r.id, r.date, r.odometer, r.liters, r.totalCost, r.pricePerLiter, r.fullTank])]);
        if (key === tripCalcSourceKey) return;
        tripCalcSourceKey = key;
        const intervals = analyzeConsumption(refuels).intervals.filter(iv => Number.isFinite(iv.l100) && iv.l100 > 0);
        const average = intervals.length ? intervals.reduce((sum, iv) => sum + iv.l100, 0) / intervals.length : null;
        const latest = [...refuels].sort(compareRefuelsDesc).find(r => Number.isFinite(Number(r.pricePerLiter)) && Number(r.pricePerLiter) > 0);
        const priceEl = document.getElementById('calc-price');
        const consEl = document.getElementById('calc-consumption');
        if (priceEl) writePriceInput('calc-price', latest ? Number(latest.pricePerLiter) : null);
        if (consEl) {
            const S = window.YakitSettings;
            consEl.value = average === null ? '' : +(S ? S.consumptionFromL100(average) : average).toFixed(4);
        }
        const hint = document.getElementById('calc-data-hint');
        if (hint) {
            if (average !== null && latest) hint.textContent = 'Seçili aracın ortalama tüketimi ve son kayıtlı yakıt fiyatı kullanıldı. Değerleri değiştirebilirsiniz.';
            else if (average === null && !latest) hint.textContent = 'Ortalama tüketim ve yakıt fiyatı için yeterli kayıt yok. Değerleri elle girebilirsiniz.';
            else if (average === null) hint.textContent = 'Ortalama tüketim için en az iki geçerli tam depo dolumu gerekir. Tüketimi elle girebilirsiniz.';
            else hint.textContent = 'Kayıtlı yakıt fiyatı yok. Fiyatı elle girebilirsiniz.';
        }
    }
    function calculateTrip() {
        const distEl = document.getElementById('calc-distance');
        const priceEl = document.getElementById('calc-price');
        const consEl = document.getElementById('calc-consumption');
        const costEl = document.getElementById('calc-result-cost');
        const litersEl = document.getElementById('calc-result-liters');
        if (!distEl || !priceEl || !consEl) return;
        function inputNumber(el, allowZero) {
            if (el.value === '') return null;
            const value = Number(el.value);
            return Number.isFinite(value) && (allowZero ? value >= 0 : value > 0) ? value : null;
        }
        const S = window.YakitSettings;
        const distVal = inputNumber(distEl, true), priceVal = inputNumber(priceEl, false), consVal = inputNumber(consEl, false);
        const distance = distVal === null ? null : (S ? S.displayToKm(distVal) : distVal);
        const price = priceVal === null ? null : (S ? priceLiterFromDisplay(priceVal) : priceVal);
        const consumption = consVal === null ? null : (S ? S.consumptionToL100(consVal) : consVal);
        lastCalcCanonical = { distance: distance, pricePerLiter: price, consumptionL100: consumption };
        const neededLiters = distance !== null && consumption !== null && Number.isFinite(consumption) && consumption > 0 ? (distance * consumption) / 100 : null;
        if (costEl) costEl.textContent = neededLiters !== null && price !== null ? formatCurrency(neededLiters * price) : '—';
        if (litersEl) litersEl.textContent = neededLiters !== null ? fmtVolume(neededLiters, 2) : '—';
    }

    // ============================================================
    // GERÇEK HARİTA / İSTASYON (v4)
    // Harita: Leaflet + OpenStreetMap karoları.
    // İstasyon/adres: Photon (Komoot) — OpenStreetMap verisi.
    // Konum yalnızca kullanıcı düğmeye bastığında alınır/gönderilir.
    // Sahte istasyon yok; internet yoksa son kullanılanlar + manuel giriş.
    // ============================================================
    const PHOTON_DEFAULT_BASE = 'https://photon.komoot.io';
    const PHOTON_BASE_KEY = 'yakit_takip_photon_base';
    let PHOTON_BASE = PHOTON_DEFAULT_BASE;
    try {
        const savedBase = localStorage.getItem(PHOTON_BASE_KEY);
        if (savedBase && /^https?:\/\//i.test(savedBase)) PHOTON_BASE = savedBase.replace(/\/+$/, '');
    } catch (e) {}
    const PHOTON_MIN_INTERVAL_MS = 1100; // kamu demo sunucusunu yormamak için istekleri sıraya sok
    const PHOTON_CACHE_TTL_MS = 10 * 60 * 1000;
    const RECENT_STATIONS_KEY = 'yakit_takip_recent_stations_v1';
    const photonCache = new Map();
    let photonQueue = Promise.resolve();
    let lastPhotonRequestAt = 0;
    let recentStations = loadRecentStations();
    let stationSearchMode = 'fuel';
    let stationMap = null, stationTileLayer = null, stationMarkersLayer = null, stationRadiusCircle = null;
    let stationUserMarker = null, stationManualMarker = null, stationSelectedMarker = null;
    let stationUserLocation = null, stationPendingPoint = null;
    let stationSearchAbort = null, stationNearbyAbort = null, stationReverseAbort = null;
    let stationTileErrorShown = false;
    let stationMapLoading = false;
    const stationMapWaiters = [];

    function stationSleep(ms) { return new Promise(r => setTimeout(r, ms)); }
    function isFiniteCoord(lat, lon) {
        return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
    }
    function haversineKm(lat1, lon1, lat2, lon2) {
        const R = 6371, toRad = x => x * Math.PI / 180;
        const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(a));
    }
    function formatStationDistance(km) {
        if (!Number.isFinite(km)) return '';
        return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`;
    }
    function stationErrorMessage(err) {
        if (err && err.name === 'AbortError') return 'İstek iptal edildi veya zaman aşımına uğradı.';
        if (err && err.message === 'offline') return 'İnternet bağlantısı yok. Son kullanılanları seçebilir veya manuel ad girebilirsiniz.';
        if (err && err.status === 429) return 'Çok fazla istek gönderildi. Lütfen biraz bekleyip tekrar deneyin.';
        if (err && err.status >= 500) return 'Harita/arama servisi geçici olarak yanıt vermiyor. Manuel giriş kullanabilirsiniz.';
        return 'İstasyon/adres bilgisi alınamadı. İnterneti kontrol edip tekrar deneyin veya manuel giriş yapın.';
    }

    function loadRecentStations() {
        try {
            const arr = JSON.parse(localStorage.getItem(RECENT_STATIONS_KEY) || '[]');
            if (!Array.isArray(arr)) return [];
            return arr.filter(s => s && typeof s.name === 'string' && s.name.trim())
                .map(s => ({
                    name: s.name.slice(0, 160), address: String(s.address || '').slice(0, 300),
                    lat: Number.isFinite(Number(s.lat)) ? Number(s.lat) : null,
                    lon: Number.isFinite(Number(s.lon)) ? Number(s.lon) : null,
                    source: s.source || 'manuel', osmType: s.osmType || null, osmId: s.osmId || null,
                    isFuel: !!s.isFuel
                })).slice(0, 8);
        } catch (e) { return []; }
    }
    function saveRecentStation(entry) {
        if (!entry || !entry.name) return;
        const key = s => String(s.name).toLocaleLowerCase('tr-TR') + '|' + (Number.isFinite(s.lat) ? s.lat.toFixed(4) : '') + '|' + (Number.isFinite(s.lon) ? s.lon.toFixed(4) : '');
        recentStations = [entry, ...recentStations.filter(s => key(s) !== key(entry))].slice(0, 8);
        try { localStorage.setItem(RECENT_STATIONS_KEY, JSON.stringify(recentStations)); } catch (e) { console.warn('Son istasyonlar kaydedilemedi:', e); }
    }

    function buildPhotonAddress(p) {
        const street = [p.street, p.housenumber].filter(Boolean).join(' ');
        const parts = [street, p.district, p.city, p.county, p.state, p.postcode, p.country].filter(Boolean);
        return [...new Set(parts)].join(', ');
    }
    function normalizePhotonFeature(f, center) {
        const coords = f && f.geometry && f.geometry.coordinates;
        if (!Array.isArray(coords)) return null;
        const lon = Number(coords[0]), lat = Number(coords[1]);
        if (!isFiniteCoord(lat, lon)) return null;
        const p = f.properties || {};
        const extra = p.extra || {};
        const name = p.name || extra.brand || extra.operator || p.street || p.district || p.city || p.county || p.state || 'İsimsiz konum';
        const osmTypeMap = { N: 'node', W: 'way', R: 'relation', node: 'node', way: 'way', relation: 'relation' };
        const osmType = osmTypeMap[p.osm_type] || null;
        const osmId = p.osm_id != null ? String(p.osm_id) : null;
        return {
            id: osmType && osmId ? `${osmType}:${osmId}` : `pt:${lat.toFixed(6)},${lon.toFixed(6)}`,
            name: String(name).slice(0, 160), address: buildPhotonAddress(p), lat, lon,
            source: 'photon', osmType, osmId,
            isFuel: p.osm_key === 'amenity' && p.osm_value === 'fuel',
            distance: center ? haversineKm(center.lat, center.lon, lat, lon) : null
        };
    }
    function dedupeStations(list) {
        const seen = new Set(); const out = [];
        for (const s of list) {
            const k = s.id || `${s.name}|${s.lat.toFixed(4)}|${s.lon.toFixed(4)}`;
            if (seen.has(k)) continue;
            seen.add(k); out.push(s);
        }
        return out;
    }

    // Tek kuyruk + önbellek: otomatik arama yok, yalnızca kullanıcı eylemi.
    function photonFetch(path, params, opts = {}) {
        const qs = new URLSearchParams(params).toString();
        const cacheKey = path + '?' + qs;
        const cached = photonCache.get(cacheKey);
        if (cached && Date.now() - cached.ts < PHOTON_CACHE_TTL_MS) return Promise.resolve(JSON.parse(JSON.stringify(cached.data)));
        const run = photonQueue.then(async () => {
            if (opts.signal && opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
            if (typeof navigator !== 'undefined' && navigator.onLine === false) { const e = new Error('offline'); throw e; }
            const wait = Math.max(0, lastPhotonRequestAt + PHOTON_MIN_INTERVAL_MS - Date.now());
            if (wait) await stationSleep(wait);
            if (opts.signal && opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
            lastPhotonRequestAt = Date.now();
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 15000);
            const onAbort = () => ctrl.abort();
            if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });
            try {
                const res = await fetch(PHOTON_BASE + path + '?' + qs, { signal: ctrl.signal, headers: { 'Accept': 'application/json' } });
                if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
                const data = await res.json();
                if (!data || !Array.isArray(data.features)) throw new Error('Beklenmeyen Photon yanıtı');
                photonCache.set(cacheKey, { ts: Date.now(), data });
                if (photonCache.size > 60) photonCache.delete(photonCache.keys().next().value);
                return data;
            } finally {
                clearTimeout(timer);
                if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
            }
        });
        photonQueue = run.catch(() => {});
        return run;
    }

    function setStationLoading(loading) {
        ['station-search-btn', 'station-area-btn', 'station-reverse-btn'].forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.disabled = loading; el.classList.toggle('opacity-50', loading); }
        });
    }
    function setStationStatus(id, msg) { const el = document.getElementById(id); if (el) el.textContent = msg; }

    function initPhotonBaseSetting() {
        const el = document.getElementById('photon-base-input');
        if (el) el.value = PHOTON_BASE === PHOTON_DEFAULT_BASE ? '' : PHOTON_BASE;
    }
    function savePhotonBaseSetting() {
        const el = document.getElementById('photon-base-input');
        if (!el) return;
        const value = el.value.trim();
        if (!value) {
            PHOTON_BASE = PHOTON_DEFAULT_BASE;
            try { localStorage.removeItem(PHOTON_BASE_KEY); } catch (e) {}
            photonCache.clear();
            initPhotonBaseSetting();
            showToast('Varsayılan Photon sunucusu kullanılacak');
            return;
        }
        try {
            const u = new URL(value);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
            PHOTON_BASE = value.replace(/\/+$/, '');
            try { localStorage.setItem(PHOTON_BASE_KEY, PHOTON_BASE); } catch (e) {}
            photonCache.clear();
            showToast('Photon sunucusu kaydedildi');
        } catch (e) {
            showToast('Geçerli bir http(s) adresi girin');
        }
    }

    function renderStationResults(container, stations, emptyMsg, opts = {}) {
        if (!container) return;
        container.innerHTML = '';
        if (!stations.length) {
            const d = document.createElement('div');
            d.className = 'text-xs text-slate-400 text-center py-4';
            d.textContent = emptyMsg || 'Sonuç bulunamadı.';
            container.appendChild(d);
            return;
        }
        stations.forEach(s => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'w-full text-left p-3 bg-white hover:bg-slate-50 rounded-xl border border-slate-200/70 transition space-y-1';
            const top = document.createElement('div'); top.className = 'flex items-center gap-2';
            const name = document.createElement('div'); name.className = 'font-bold text-slate-800 text-xs truncate'; name.textContent = s.name;
            top.appendChild(name);
            if (s.isFuel) { const b = document.createElement('span'); b.className = 'text-[9px] font-bold bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded shrink-0'; b.textContent = 'İstasyon'; top.appendChild(b); }
            if (opts.recent) { const b = document.createElement('span'); b.className = 'text-[9px] font-bold bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded shrink-0'; b.textContent = 'Son'; top.appendChild(b); }
            if (Number.isFinite(s.distance)) { const b = document.createElement('span'); b.className = 'ml-auto text-[10px] font-semibold text-blue-600 shrink-0'; b.textContent = formatStationDistance(s.distance); top.appendChild(b); }
            const addr = document.createElement('div'); addr.className = 'text-[10px] text-slate-500 leading-relaxed'; addr.textContent = s.address || (Number.isFinite(s.lat) ? `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}` : 'Adres bilgisi yok');
            btn.appendChild(top); btn.appendChild(addr);
            btn.addEventListener('click', () => confirmStation(s.name, s));
            container.appendChild(btn);
        });
    }
    function renderRecentStations() {
        const list = document.getElementById('station-list');
        if (!list) return;
        if (recentStations.length) {
            setStationStatus('station-search-status', 'Son kullanılanlar · çevrimdışı da seçilebilir');
            renderStationResults(list, recentStations, '', { recent: true });
        } else {
            setStationStatus('station-search-status', 'Aramak için yazıp Ara\'ya basın. İnternet yoksa "Yazdığım adı kullan" ile devam edebilirsiniz.');
            renderStationResults(list, [], 'Henüz son kullanılan istasyon yok.');
        }
    }
    function setStationSearchMode(mode) {
        stationSearchMode = mode === 'place' ? 'place' : 'fuel';
        const fuel = document.getElementById('station-filter-fuel'), place = document.getElementById('station-filter-place');
        const active = 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white text-slate-800 shadow-sm';
        const passive = 'px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500';
        if (fuel) fuel.className = stationSearchMode === 'fuel' ? active : passive;
        if (place) place.className = stationSearchMode === 'place' ? active : passive;
        const input = document.getElementById('station-search-input');
        if (input) input.placeholder = stationSearchMode === 'fuel' ? 'İstasyon adı veya marka ara...' : 'Adres, semt veya yer ara...';
    }
    function getStationBias() {
        if (stationUserLocation) return stationUserLocation;
        if (selectedStationMeta && isFiniteCoord(selectedStationMeta.lat, selectedStationMeta.lon)) return selectedStationMeta;
        if (stationMap && stationMap.getZoom() >= 10) { const c = stationMap.getCenter(); return { lat: c.lat, lon: c.lng }; }
        return null;
    }

    async function searchStations() {
        const input = document.getElementById('station-search-input');
        const q = input ? input.value.trim() : '';
        if (q.length < 2) { showToast('En az 2 karakter yazın'); return; }
        if (stationSearchAbort) stationSearchAbort.abort();
        const ctrl = new AbortController(); stationSearchAbort = ctrl;
        setStationLoading(true);
        setStationStatus('station-search-status', 'Aranıyor...');
        try {
            const params = { q, limit: 8 };
            if (stationSearchMode === 'fuel') params.osm_tag = 'amenity:fuel';
            const bias = getStationBias();
            if (bias) { params.lat = bias.lat; params.lon = bias.lon; params.zoom = 12; }
            const data = await photonFetch('/api', params, { signal: ctrl.signal });
            if (stationSearchAbort !== ctrl) return;
            let stations = dedupeStations((data.features || []).map(f => normalizePhotonFeature(f, bias)).filter(Boolean));
            if (stationSearchMode === 'fuel') stations = stations.filter(s => s.isFuel);
            if (bias) stations.sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
            renderStationResults(document.getElementById('station-list'), stations, 'Sonuç bulunamadı. Farklı bir ad deneyin veya manuel giriş yapın.');
            setStationStatus('station-search-status', `${stations.length} sonuç · Photon/OpenStreetMap`);
        } catch (err) {
            if (stationSearchAbort !== ctrl) return;
            console.warn('İstasyon araması hatası:', err);
            setStationStatus('station-search-status', stationErrorMessage(err));
            renderStationResults(document.getElementById('station-list'), [], 'Arama tamamlanamadı. Manuel giriş kullanabilirsiniz.');
        } finally {
            if (stationSearchAbort === ctrl) { stationSearchAbort = null; setStationLoading(false); }
        }
    }
    function selectCustomAddressStation() {
        const query = document.getElementById('station-search-input')?.value.trim();
        if (query) confirmStation(query, null);
        else showToast('Lütfen bir istasyon adı girin');
    }

    function stationIcon(kind) {
        const color = kind === 'manual' ? '#e11d48' : kind === 'selected' ? '#0f172a' : '#059669';
        return L.divIcon({
            className: 'station-pin-wrap',
            html: `<div style="width:30px;height:38px;position:relative;filter:drop-shadow(0 2px 3px rgba(15,23,42,.35))"><svg viewBox="0 0 30 38" width="30" height="38" xmlns="http://www.w3.org/2000/svg"><path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.9 15 38 15 38s15-12.1 15-23.2C30 6.6 23.3 0 15 0z" fill="${color}"/><circle cx="15" cy="14" r="8" fill="white"/><path d="M11 9h7v10h-7zM18 12h2v4a1.5 1.5 0 0 0 3 0v-6l-2-2" stroke="${color}" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg></div>`,
            iconSize: [30, 38], iconAnchor: [15, 38], popupAnchor: [0, -34]
        });
    }
    function showSelectedStationOnMap() {
        if (!stationMap) return;
        if (stationSelectedMarker) { stationMap.removeLayer(stationSelectedMarker); stationSelectedMarker = null; }
        if (!stationBrowseOnly && selectedStationMeta && isFiniteCoord(selectedStationMeta.lat, selectedStationMeta.lon)) {
            stationSelectedMarker = L.marker([selectedStationMeta.lat, selectedStationMeta.lon], { icon: stationIcon('selected') }).addTo(stationMap);
            stationSelectedMarker.bindPopup(document.createTextNode(selectedStationName || 'Seçili istasyon'));
        }
    }
    function ensureStationMap() {
        const el = document.getElementById('station-leaflet-map');
        if (!el) return null;
        if (typeof L === 'undefined') {
            if (window.YakitMapLoader && !stationMapLoading) {
                stationMapLoading = true;
                setStationStatus('station-map-status', 'Harita yükleniyor...');
                YakitMapLoader.load().then(() => {
                    stationMapLoading = false;
                    const m = ensureStationMap();
                    const waiters = stationMapWaiters.splice(0);
                    if (m) waiters.forEach(fn => { try { fn(m); } catch (e) { console.warn('Harita işlemi hatası:', e); } });
                    else stationMapWaiters.length = 0;
                }).catch(() => {
                    stationMapLoading = false;
                    stationMapWaiters.length = 0;
                    setStationStatus('station-map-status', 'Harita kütüphanesi yüklenemedi. Manuel giriş kullanabilirsiniz.');
                });
            } else if (!window.YakitMapLoader) {
                setStationStatus('station-map-status', 'Harita kütüphanesi yüklenemedi. Manuel giriş kullanabilirsiniz.');
            }
            return null;
        }
        if (stationMap) { showSelectedStationOnMap(); return stationMap; }
        stationMap = L.map(el, { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView([39.0, 35.0], 6);
        stationTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıda bulunanlar'
        }).addTo(stationMap);
        stationTileLayer.on('tileerror', () => {
            if (stationTileErrorShown) return;
            stationTileErrorShown = true;
            setStationStatus('station-map-status', 'Harita karoları yüklenemedi. İnterneti kontrol edin; manuel giriş kullanılabilir.');
        });
        stationMarkersLayer = L.layerGroup().addTo(stationMap);
        stationMap.on('click', e => { if (!stationBrowseOnly) setManualPoint(e.latlng); });
        if (stationUserLocation) stationMap.setView([stationUserLocation.lat, stationUserLocation.lon], 15);
        else if (selectedStationMeta && isFiniteCoord(selectedStationMeta.lat, selectedStationMeta.lon)) stationMap.setView([selectedStationMeta.lat, selectedStationMeta.lon], 16);
        showSelectedStationOnMap();
        setTimeout(() => stationMap && stationMap.invalidateSize(), 80);
        return stationMap;
    }
    function withStationMap(fn) {
        const map = ensureStationMap();
        if (map) { fn(map); return true; }
        if (typeof L === 'undefined' && window.YakitMapLoader) stationMapWaiters.push(fn);
        return false;
    }
    function invalidateStationMap() { setTimeout(() => { if (stationMap) stationMap.invalidateSize(); }, 80); }

    let stationBrowseOnly = false;
    function openStationPicker(mode, browseOnly) {
        stationBrowseOnly = !!browseOnly;
        const modal = document.getElementById('station-modal');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.dataset.browseOnly = String(stationBrowseOnly);
        const title=document.getElementById('station-modal-title');
        if(title) title.textContent=stationBrowseOnly?'Harita':'İstasyon / Konum Seç';
        const carouselSection=document.getElementById('map-refuel-section');
        if(carouselSection) carouselSection.classList.toggle('hidden',!stationBrowseOnly);
        if(window.OktanoteMapRefuels) window.OktanoteMapRefuels.destroy();
        if(stationMap && stationManualMarker){stationMap.removeLayer(stationManualMarker);stationManualMarker=null;}
        if(stationBrowseOnly && stationMarkersLayer) stationMarkersLayer.clearLayers();
        stationTileErrorShown = false;
        setStationSearchMode(stationSearchMode);
        switchStationTab(mode);
    }
    function closeStationPicker() {
        const modal = document.getElementById('station-modal');
        if (modal) modal.classList.add('hidden');
        if (window.OktanoteMapRefuels) window.OktanoteMapRefuels.destroy();
        if (stationSearchAbort) stationSearchAbort.abort();
        if (stationNearbyAbort) stationNearbyAbort.abort();
        if (stationReverseAbort) stationReverseAbort.abort();
        stationSearchAbort = stationNearbyAbort = stationReverseAbort = null;
        setStationLoading(false);
        stationPendingPoint = null;
        const bar = document.getElementById('station-point-bar'); if (bar) bar.classList.add('hidden');
    }
    function switchStationTab(tab) {
        const addrPane = document.getElementById('station-address-pane');
        const mapPane = document.getElementById('station-map-pane');
        const btnAddr = document.getElementById('tab-station-address');
        const btnMap = document.getElementById('tab-station-map');
        const active = 'flex-1 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white';
        const passive = 'flex-1 py-2 rounded-xl text-xs font-bold bg-white text-slate-600 border border-slate-200';
        if (tab === 'map') {
            if (addrPane) addrPane.classList.add('hidden');
            if (mapPane) mapPane.classList.remove('hidden');
            if (btnMap) btnMap.className = active;
            if (btnAddr) btnAddr.className = passive;
            ensureStationMap(); invalidateStationMap();
            if(stationBrowseOnly && window.OktanoteMapRefuels) withStationMap(map => {
                const modal=document.getElementById('station-modal'), carousel=document.getElementById('map-refuel-carousel');
                const pane=document.getElementById('station-map-pane'), vehicle=getActiveVehicle();
                if(!stationBrowseOnly || !modal || modal.classList.contains('hidden') || !pane || pane.classList.contains('hidden') || !carousel || !vehicle)return;
                window.OktanoteMapRefuels.mount({map:map,container:carousel,empty:document.getElementById('map-refuel-empty'),count:document.getElementById('map-refuel-count'),refuels:state.refuels,vehicleId:vehicle.id,icon:stationIcon});
            });
        } else {
            if (window.OktanoteMapRefuels) window.OktanoteMapRefuels.destroy();
            if (addrPane) addrPane.classList.remove('hidden');
            if (mapPane) mapPane.classList.add('hidden');
            if (btnAddr) btnAddr.className = active;
            if (btnMap) btnMap.className = passive;
            renderRecentStations();
        }
    }

    function addUserLocationMarker(lat, lon, accuracy) {
        if (!stationMap) return;
        if (stationUserMarker) stationMap.removeLayer(stationUserMarker);
        stationUserMarker = L.circleMarker([lat, lon], { radius: 7, color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.9, weight: 2 }).addTo(stationMap);
        stationUserMarker.bindPopup(document.createTextNode(Number.isFinite(accuracy) ? `Konumunuz (±${Math.round(accuracy)} m)` : 'Konumunuz'));
    }
    async function locateAndFindNearby() {
        const btn = document.getElementById('station-locate-btn');
        if (!navigator.geolocation) { setStationStatus('station-map-status', 'Bu tarayıcı konum desteklemiyor. Haritayı kaydırıp bu alanda arayın.'); return; }
        if (btn) btn.disabled = true;
        setStationStatus('station-map-status', 'Konum alınıyor...');
        try {
            const pos = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }));
            const lat = pos.coords.latitude, lon = pos.coords.longitude;
            if (!isFiniteCoord(lat, lon)) throw new Error('Geçersiz konum');
            stationUserLocation = { lat, lon, accuracy: pos.coords.accuracy };
            withStationMap(map => {
                map.setView([lat, lon], 15);
                addUserLocationMarker(lat, lon, pos.coords.accuracy);
            });
            const radius = Number(document.getElementById('station-radius')?.value) || 5;
            await findNearbyStations(lat, lon, radius, true);
        } catch (err) {
            const msg = err && err.code === 1 ? 'Konum izni verilmedi. Haritayı kaydırıp bu alanda arayabilir veya manuel giriş yapabilirsiniz.'
                : err && err.code === 2 ? 'Konum alınamadı. Haritadan alan seçebilirsiniz.'
                : err && err.code === 3 ? 'Konum isteği zaman aşımına uğradı. Tekrar deneyin veya haritadan alan seçin.'
                : 'Konum alınamadı. Haritadan alan seçebilirsiniz.';
            setStationStatus('station-map-status', msg);
        } finally { if (btn) btn.disabled = false; }
    }
    function findNearbyMapArea() {
        withStationMap(map => {
            const c = map.getCenter();
            const radius = Number(document.getElementById('station-radius')?.value) || 5;
            findNearbyStations(c.lat, c.lng, radius, false);
        });
    }
    async function findNearbyStations(lat, lon, radius, fromLocation) {
        if (stationNearbyAbort) stationNearbyAbort.abort();
        const ctrl = new AbortController(); stationNearbyAbort = ctrl;
        setStationLoading(true);
        setStationStatus('station-map-status', `${radius} km içinde istasyonlar aranıyor...`);
        try {
            const center = { lat, lon };
            const params = { lat, lon, radius, osm_tag: 'amenity:fuel', limit: 30 };
            const data = await photonFetch('/reverse', params, { signal: ctrl.signal });
            if (stationNearbyAbort !== ctrl) return;
            let stations = (data.features || []).map(f => normalizePhotonFeature(f, center)).filter(Boolean)
                .filter(s => s.isFuel && Number.isFinite(s.distance) && s.distance <= radius + 0.05)
                .sort((a, b) => a.distance - b.distance);
            stations = dedupeStations(stations).slice(0, 30);
            withStationMap(map => {
                if (stationMarkersLayer) stationMarkersLayer.clearLayers();
                if (stationRadiusCircle) map.removeLayer(stationRadiusCircle);
                stationRadiusCircle = L.circle([lat, lon], { radius: radius * 1000, color: '#2563eb', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.05 }).addTo(map);
                stations.forEach(s => {
                    const marker = L.marker([s.lat, s.lon], { icon: stationIcon('fuel') });
                    const wrap = document.createElement('div'); wrap.className = 'text-xs space-y-1';
                    const t = document.createElement('div'); t.className = 'font-bold text-slate-800'; t.textContent = s.name; wrap.appendChild(t);
                    const a = document.createElement('div'); a.className = 'text-slate-500'; a.textContent = s.address || 'Adres bilgisi yok'; wrap.appendChild(a);
                    if (Number.isFinite(s.distance)) { const d = document.createElement('div'); d.className = 'text-blue-600 font-semibold'; d.textContent = formatStationDistance(s.distance); wrap.appendChild(d); }
                    const b = document.createElement('button'); b.type = 'button'; b.className = 'mt-1 bg-slate-800 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold'; b.textContent = 'Bu istasyonu seç';
                    if (!stationBrowseOnly) { b.addEventListener('click', () => confirmStation(s.name, s)); wrap.appendChild(b); }
                    marker.bindPopup(wrap);
                    stationMarkersLayer.addLayer(marker);
                });
                if (!fromLocation) map.setView([lat, lon], radius <= 3 ? 14 : 13);
            });
            renderStationResults(document.getElementById('station-map-list'), stations, 'Bu yarıçapta OSM kayıtlı istasyon bulunamadı. Yarıçapı artırın veya manuel giriş yapın.');
            setStationStatus('station-map-status', stations.length ? `${stations.length} istasyon bulundu · Photon/OpenStreetMap` : 'Bu yarıçapta istasyon bulunamadı. Yarıçapı artırın veya manuel giriş yapın.');
        } catch (err) {
            if (stationNearbyAbort !== ctrl) return;
            console.warn('Yakın istasyon hatası:', err);
            setStationStatus('station-map-status', stationErrorMessage(err));
            renderStationResults(document.getElementById('station-map-list'), [], 'İstasyonlar yüklenemedi. Manuel giriş kullanabilirsiniz.');
        } finally {
            if (stationNearbyAbort === ctrl) { stationNearbyAbort = null; setStationLoading(false); }
        }
    }

    function setManualPoint(latlng) {
        const lat = latlng.lat, lon = latlng.lng;
        if (!isFiniteCoord(lat, lon)) return;
        stationPendingPoint = { lat, lon, address: '', name: null };
        if (stationMap) {
            if (stationManualMarker) stationMap.removeLayer(stationManualMarker);
            stationManualMarker = L.marker([lat, lon], { icon: stationIcon('manual') }).addTo(stationMap);
        }
        const bar = document.getElementById('station-point-bar'); if (bar) bar.classList.remove('hidden');
        const label = document.getElementById('station-point-label'); if (label) label.textContent = `Seçilen nokta: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    }
    async function reverseSelectedPoint() {
        if (!stationPendingPoint) return;
        if (stationReverseAbort) stationReverseAbort.abort();
        const ctrl = new AbortController(); stationReverseAbort = ctrl;
        setStationLoading(true);
        const { lat, lon } = stationPendingPoint;
        try {
            const data = await photonFetch('/reverse', { lat, lon, radius: 0.05, limit: 1 }, { signal: ctrl.signal });
            if (stationReverseAbort !== ctrl) return;
            const s = (data.features || []).map(f => normalizePhotonFeature(f, null)).filter(Boolean)[0];
            if (s) {
                stationPendingPoint.address = s.address; stationPendingPoint.name = s.name;
                const label = document.getElementById('station-point-label');
                if (label) label.textContent = `${s.name}${s.address ? ' — ' + s.address : ''}`;
                showToast('Adres bulundu');
            } else showToast('Adres bulunamadı; koordinat kullanılacak');
        } catch (err) {
            if (stationReverseAbort !== ctrl) return;
            showToast(stationErrorMessage(err));
        } finally {
            if (stationReverseAbort === ctrl) { stationReverseAbort = null; setStationLoading(false); }
        }
    }
    function confirmSelectedPoint() {
        if (!stationPendingPoint) return;
        const p = stationPendingPoint;
        const name = p.name || `Harita noktası (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)})`;
        confirmStation(name, { lat: p.lat, lon: p.lon, address: p.address || '', source: 'harita-nokta' });
    }

    function updateSelectedStationDisplay() {
        const disp = document.getElementById('selected-station-display');
        const metaEl = document.getElementById('selected-station-meta');
        if (disp) { disp.textContent = selectedStationName || 'Seçilmedi'; disp.title = selectedStationMeta?.address || selectedStationName || ''; }
        if (metaEl) {
            if (selectedStationMeta && isFiniteCoord(selectedStationMeta.lat, selectedStationMeta.lon)) {
                metaEl.textContent = selectedStationMeta.address || `${selectedStationMeta.lat.toFixed(5)}, ${selectedStationMeta.lon.toFixed(5)}`;
                metaEl.classList.remove('hidden');
            } else { metaEl.textContent = ''; metaEl.classList.add('hidden'); }
        }
    }
    function confirmStation(name, meta) {
        if (stationBrowseOnly) { closeStationPicker(); return; }
        selectedStationName = String(name || '').trim();
        if (!selectedStationName) { showToast('Lütfen bir istasyon adı girin'); return; }
        if (meta && isFiniteCoord(Number(meta.lat), Number(meta.lon))) {
            selectedStationMeta = {
                lat: Number(meta.lat), lon: Number(meta.lon), address: String(meta.address || '').slice(0, 300),
                source: meta.source || 'photon', osmType: meta.osmType || null, osmId: meta.osmId || null, isFuel: !!meta.isFuel
            };
        } else selectedStationMeta = null;
        updateSelectedStationDisplay();
        saveRecentStation({ name: selectedStationName, address: selectedStationMeta?.address || '', lat: selectedStationMeta?.lat ?? null, lon: selectedStationMeta?.lon ?? null, source: selectedStationMeta?.source || 'manuel', osmType: selectedStationMeta?.osmType || null, osmId: selectedStationMeta?.osmId || null, isFuel: !!selectedStationMeta?.isFuel });
        closeStationPicker();
    }

    // openReceiptModal / processReceiptScan artık ocr.js içinde (gerçek OCR).

    function openExpenseModal() {
        const modal = document.getElementById('expense-modal');
        if (!modal) return;
        document.getElementById('expense-amount').value = '';
        document.getElementById('expense-note').value = '';
        document.getElementById('expense-date').value = todayKey();
        if(window.OktanoteExpenses) window.OktanoteExpenses.reset();
        modal.classList.remove('hidden');
    }

    function saveExpense() {
        const amount = parseFloat(document.getElementById('expense-amount')?.value);
        if (isNaN(amount) || amount <= 0) {
            showToast('Lütfen geçerli tutar girin');
            return;
        }

        const category = document.getElementById('expense-category').value;
        const date = document.getElementById('expense-date').value;
        const note = document.getElementById('expense-note').value.trim();
        let savedExpense = null;
        const extra = window.OktanoteExpenses ? window.OktanoteExpenses.read() : null;
        if (extra && extra.error) { showToast(extra.error); return; }

        const result = stateCommit.commit(draft => {
            const vehicle = draft.vehicles.find(v => v.id === draft.activeVehicleId);
            if (!vehicle) throw new Error('Aktif araç bulunamadı.');
            savedExpense = {
                id: window.YakitDataSafety.createId('e', draft.expenses),
                vehicleId: vehicle.id,
                category,
                amount,
                date,
                note
            };
            if (window.OktanoteExpenses) window.OktanoteExpenses.apply(draft, savedExpense, extra);
            draft.expenses.push(savedExpense);
        }, {
            afterCommit: () => {
                try {
                    if(window.OktanoteExpenses) window.OktanoteExpenses.saved();
                    document.getElementById('expense-modal').classList.add('hidden');
                    renderAll();
                    showToast('Maliyet eklendi');
                    if (window.YakitNotify) window.YakitNotify.checkAll();
                } catch (error) {
                    console.error('Maliyet kaydedildi ancak ekran güncellenemedi:', error);
                    showToast('Maliyet kaydedildi; ekran yenilenirken bir sorun oluştu.');
                }
            }
        });

        if (!result.ok) {
            const error = result.error || new Error('Maliyet kaydedilemedi.');
            showToast(result.rollbackOk === false
                ? 'Maliyet kaydedilemedi. Veri güvenliği kilidi etkinleştirildi.'
                : 'Maliyet kaydedilemedi: ' + (error.message || String(error)));
            return;
        }
        // Bu çağrı commit tamamlandıktan sonra yapılır; bakım modülü kendi
        // hatırlatıcısını ayrı ve güvenli bir işlem olarak güncelleyebilir.
        if (window.YakitMaintenance) window.YakitMaintenance.onExpenseSaved(savedExpense);
    }

    let editingTripId = null;
    let tripDetailsMap = null;
    let tripDetailsRequest = 0;
    function openTripModal(id) {
        const modal = document.getElementById('trip-modal');
        if (!modal) return;
        const vehicle = getActiveVehicle();
        const trip = typeof id === 'string' ? state.trips.find(t => t.id === id && t.vehicleId === vehicle.id) : null;
        if (typeof id === 'string' && !trip) { showToast('Gezi kaydı bulunamadı'); return; }
        editingTripId = trip ? trip.id : null;
        document.getElementById('trip-modal-title').textContent = trip ? 'Geziyi düzenle' : 'Gezi Ekle';
        document.getElementById('trip-title').value = trip ? (trip.title || '') : '';
        document.getElementById('trip-start').value = trip ? (trip.start || '') : 'Ev / İstanbul';
        document.getElementById('trip-end').value = trip ? (trip.end || '') : 'Ofis / Ankara';
        const category = document.getElementById('trip-category');
        const previous = category.querySelector('[data-trip-legacy-category]');
        if (previous) previous.remove();
        if (trip && trip.category && !Array.from(category.options).some(o => o.value === trip.category)) {
            const option = document.createElement('option'); option.value = trip.category; option.textContent = trip.category;
            option.setAttribute('data-trip-legacy-category', ''); category.appendChild(option);
        }
        category.value = trip && trip.category ? trip.category : 'Kişisel';
        const now = new Date(), dateStr = todayKey(), timeStr = now.toTimeString().slice(0, 5);
        document.getElementById('trip-start-date').value = trip ? (trip.startDate || trip.date || '') : dateStr;
        document.getElementById('trip-start-time').value = trip ? (trip.startTime || '') : timeStr;
        document.getElementById('trip-end-date').value = trip ? (trip.endDate || trip.startDate || trip.date || '') : dateStr;
        document.getElementById('trip-end-time').value = trip ? (trip.endTime || '') : timeStr;
        writeDistInput('trip-start-odo', trip ? trip.startOdo : vehicle.odometer, 2);
        writeDistInput('trip-end-odo', trip ? trip.endOdo : vehicle.odometer + 100, 2);
        updateTripDistancePreview();
        modal.classList.remove('hidden');
    }
    function deleteTripRecord(id) {
        const vehicle = getActiveVehicle();
        if (!state.trips.some(t => t.id === id && t.vehicleId === vehicle.id)) return;
        if (!confirm('Bu gezi kaydı ve varsa kayıtlı rotası silinecek. Emin misiniz?')) return;
        const result = stateCommit.commit(draft => {
            const index = draft.trips.findIndex(t => t.id === id && t.vehicleId === vehicle.id);
            if (index < 0) throw new Error('Gezi kaydı bulunamadı.');
            draft.trips.splice(index, 1);
        }, { afterCommit: () => { renderAll(); showToast('Gezi silindi'); } });
        if (!result.ok) showToast(result.rollbackOk === false ? 'Gezi silinemedi. Veri güvenliği kilidi etkinleştirildi.' : 'Gezi silinemedi: ' + (result.error && result.error.message || 'kayıt hatası'));
    }
    function showTripDetails(id) {
        const vehicle = getActiveVehicle();
        const trip = state.trips.find(t => t.id === id && t.vehicleId === vehicle.id);
        if (!trip || !window.OktanoteUI) return;
        const route = Array.isArray(trip.route) ? trip.route.filter(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180).slice(0, 1500) : [];
        if (tripDetailsMap) { tripDetailsMap.remove(); tripDetailsMap = null; }
        const row = (label, value) => '<div class="trip-detail-row"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value || '—') + '</strong></div>';
        const html = '<div class="trip-details-content">' +
            row('Başlık', trip.title) + row('Kategori', trip.category) + row('Başlangıç', trip.start) + row('Bitiş', trip.end) +
            row('Başlangıç tarihi', [fmtDate(trip.startDate || trip.date || ''), trip.startTime || ''].filter(Boolean).join(' ')) +
            row('Bitiş tarihi', [fmtDate(trip.endDate || ''), trip.endTime || ''].filter(Boolean).join(' ')) +
            row('Mesafe', fmtDistance(trip.distance, 2)) + (trip.note ? row('Not', trip.note) : '') +
            '<h4 class="trip-route-heading">Gezi rotası</h4>' +
            (route.length ? '<div id="trip-detail-map" class="trip-detail-map" role="region" aria-label="Kayıtlı GPS rotası"></div><p class="trip-map-note">Harita internet gerektirir. Harita görüntülenirken konum alanına ait harita istekleri OpenStreetMap sunucularına gönderilir.</p>' : '<p class="trip-map-note">Bu gezi için kayıtlı GPS rotası yok. Önceki GPS kayıtlarında rota verisi saklanmamış olabilir.</p>') + '</div>';
        OktanoteUI.open('trip-details-modal', 'Gezi ayrıntıları', html);
        const request = ++tripDetailsRequest;
        if (route.length) {
            const load = window.YakitMapLoader ? window.YakitMapLoader.load() : (window.L ? Promise.resolve(window.L) : Promise.reject(new Error('Harita yüklenemedi')));
            load.then(() => {
                const host = document.getElementById('trip-detail-map');
                const modal = document.getElementById('trip-details-modal');
                if (request !== tripDetailsRequest || !host || !modal || modal.classList.contains('hidden')) return;
                const map = L.map(host, { scrollWheelZoom: false });
                tripDetailsMap = map;
                L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
                const line = L.polyline(route, { color: '#2563eb', weight: 5 }).addTo(map);
                if (route.length > 1) map.fitBounds(line.getBounds(), { padding: [25, 25], maxZoom: 15 });
                else map.setView(route[0], 15);
                L.circleMarker(route[0], { radius: 6, color: '#059669', fillOpacity: 1 }).addTo(map);
                if (route.length > 1) L.circleMarker(route[route.length - 1], { radius: 6, color: '#dc2626', fillOpacity: 1 }).addTo(map);
                setTimeout(() => { if (tripDetailsMap === map) map.invalidateSize(); }, 50);
            }).catch(() => {
                const host = document.getElementById('trip-detail-map');
                if (request === tripDetailsRequest && host) host.textContent = 'Harita yüklenemedi.';
            });
        }
    }

    function updateTripDistancePreview() {
        const startOdo = parseFloat(document.getElementById('trip-start-odo')?.value) || 0;
        const endOdo = parseFloat(document.getElementById('trip-end-odo')?.value) || 0;
        const dist = Math.max(0, endOdo - startOdo);
        const distEl = document.getElementById('trip-calculated-dist');
        if (distEl) distEl.textContent = window.YakitSettings ? window.YakitSettings.num(dist, 0) + ' ' + distLabel() : dist + ' km';
    }

    function saveTrip() {
        const start = document.getElementById('trip-start')?.value || 'Başlangıç';
        const end = document.getElementById('trip-end')?.value || 'Bitiş';
        const startOdo = readDistInput('trip-start-odo') || 0;
        const endOdo = readDistInput('trip-end-odo') || 0;
        const dist = Math.max(0, endOdo - startOdo);

        const tripData = {
            title: document.getElementById('trip-title')?.value.trim() || `${start} - ${end}`,
            category: document.getElementById('trip-category')?.value || 'Kişisel',
            start,
            end,
            startDate: document.getElementById('trip-start-date')?.value,
            startTime: document.getElementById('trip-start-time')?.value,
            endDate: document.getElementById('trip-end-date')?.value,
            endTime: document.getElementById('trip-end-time')?.value,
            startOdo,
            endOdo,
            distance: dist
        };

        const editId = editingTripId;
        const result = stateCommit.commit(draft => {
            const vehicle = draft.vehicles.find(v => v.id === draft.activeVehicleId);
            if (!vehicle) throw new Error('Aktif araç bulunamadı.');
            if (editId) {
                const existing = draft.trips.find(t => t.id === editId && t.vehicleId === vehicle.id);
                if (!existing) throw new Error('Gezi kaydı bulunamadı.');
                Object.assign(existing, tripData);
            } else draft.trips.push({
                id: window.YakitDataSafety.createId('t', draft.trips),
                vehicleId: vehicle.id,
                ...tripData
            });
            if (endOdo > vehicle.odometer) vehicle.odometer = endOdo;
        }, {
            afterCommit: () => {
                try {
                    document.getElementById('trip-modal').classList.add('hidden');
                    editingTripId = null;
                    renderAll();
                    showToast(editId ? 'Gezi güncellendi' : 'Gezi kaydedildi');
                } catch (error) {
                    console.error('Gezi kaydedildi ancak ekran güncellenemedi:', error);
                    showToast('Gezi kaydedildi; ekran yenilenirken bir sorun oluştu.');
                }
            }
        });

        if (!result.ok) {
            const error = result.error || new Error('Gezi kaydedilemedi.');
            showToast(result.rollbackOk === false
                ? 'Gezi kaydedilemedi. Veri güvenliği kilidi etkinleştirildi.'
                : 'Gezi kaydedilemedi: ' + (error.message || String(error)));
        }
    }

    function setTripMapOfflineState() {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const overlay = document.getElementById('trip-map-offline');
        const iframe = document.getElementById('trip-google-map-iframe');
        if (overlay) overlay.classList.toggle('hidden', !offline);
        if (iframe && offline) iframe.src = 'about:blank';
        return offline;
    }
    function loadTripMap(src) {
        const iframe = document.getElementById('trip-google-map-iframe');
        if (!iframe) return;
        if (setTripMapOfflineState()) return;
        iframe.src = src || iframe.dataset.src || 'about:blank';
    }
    function openTripMapPicker(target) {
        activeTripMapTarget = target;
        const modal = document.getElementById('trip-map-modal');
        const titleEl = document.getElementById('trip-map-modal-title');
        if (modal) modal.classList.remove('hidden');
        if (titleEl) titleEl.textContent = target === 'start' ? 'Başlangıç Konumu Seç' : 'Bitiş Konumu Seç';
        // Google Haritalar yalnızca kullanıcı bu seçiciyi açtığında yüklenir.
        loadTripMap();
    }

    function closeTripMapPicker() {
        const modal = document.getElementById('trip-map-modal');
        if (modal) modal.classList.add('hidden');
        const iframe = document.getElementById('trip-google-map-iframe');
        if (iframe) iframe.src = 'about:blank'; // kapalıyken ağ isteği bırakma
    }

    function searchTripMapQuery() {
        const query = document.getElementById('trip-map-search')?.value.trim();
        if (query) {
            const labelInput = document.getElementById('trip-map-selected-label');
            if (labelInput) labelInput.value = query;
            if (setTripMapOfflineState()) { showToast('Çevrimdışı: etiket kaydedildi, harita yüklenemedi'); return; }
            loadTripMap(`https://maps.google.com/maps?q=${encodeURIComponent(query)}&z=13&output=embed`);
        }
    }

    function useCurrentGpsForTripMap() {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(pos => {
                const { latitude, longitude } = pos.coords;
                const labelInput = document.getElementById('trip-map-selected-label');
                if (labelInput) labelInput.value = `Mevcut Konum (${latitude.toFixed(3)}, ${longitude.toFixed(3)})`;
                if (setTripMapOfflineState()) { showToast('Konum etiketi alındı; harita çevrimdışı'); return; }
                loadTripMap(`https://maps.google.com/maps?q=${latitude},${longitude}&z=14&output=embed`);
            }, () => {
                showToast('Konum alınamadı');
            });
        }
    }
    window.addEventListener('online', () => { const m = document.getElementById('trip-map-modal'); if (m && !m.classList.contains('hidden')) loadTripMap(); });
    window.addEventListener('offline', () => { const m = document.getElementById('trip-map-modal'); if (m && !m.classList.contains('hidden')) setTripMapOfflineState(); });

    function confirmTripMapLocation() {
        const label = document.getElementById('trip-map-selected-label')?.value.trim() || 'Seçilen Konum';
        if (activeTripMapTarget === 'start') {
            const startInput = document.getElementById('trip-start');
            if (startInput) startInput.value = label;
        } else {
            const endInput = document.getElementById('trip-end');
            if (endInput) endInput.value = label;
        }
        closeTripMapPicker();
    }

    window.YakitApp = {
        // Restore must wait until startup migration/orphan cleanup has finished.
        // Otherwise cleanup can snapshot the old state and delete newly restored photos.
        waitForPhotoInit: async () => { if (photoInitPromise) await photoInitPromise; },
        // Restore sonrası base64 olarak gelen eski fotoğrafları IndexedDB'ye taşı.
        migrateRestoredPhotos: async () => {
            const migrated = await migratePhotosToIndexedDb();
            await cleanupOrphanPhotos();
            return migrated;
        },
        getState: () => state,
        isBackupReady: () => !resetInProgress && !dataRecoveryRequired,
        markDataRecoveryRequired: markDataRecoveryRequired,
        normalizeState: candidate => normalizeStateData(candidate),
        commitState: (mutation, options) => stateCommit.commit(mutation, options),
        replaceState: (next) => {
            const serialized = JSON.stringify(next);
            if (!serialized || !Array.isArray(next && next.vehicles)) {
                throw new Error('Geri yüklenecek ana kayıt yapısı geçersiz');
            }
            const inspection = window.YakitDataSafety.inspect(serialized);
            if (!inspection.ok) throw new Error(inspection.reason || 'Geri yüklenecek kayıtlar doğrulanamadı');

            const normalized = normalizeStateData(inspection.data);
            const result = stateCommit.commit(draft => {
                Object.keys(draft).forEach(key => { delete draft[key]; });
                Object.assign(draft, normalized);
            }, {
                // Geçerli yedek geri yüklenirken mevcut kurtarma kilidi kontrollü
                // olarak kaldırılır. Herhangi bir yazma hatasında helper kilidi geri kurar.
                beforePersist: () => {
                    dataRecoveryRequired = false;
                    dataRecoveryRaw = null;
                    dataRecoveryReason = '';
                    clearDataRecoveryLock();
                },
                afterCommit: () => {
                    sessionAddedPhotoIds.clear();
                    photoUrlCache.forEach((url, id) => revokePhotoUrl(id));
                    try { renderAll(); }
                    catch (error) {
                        console.error('Geri yükleme tamamlandı ancak ekran yenilenemedi:', error);
                    }
                }
            });
            if (!result.ok) {
                const error = result.error || new Error('Geri yükleme kaydedilemedi.');
                throw new Error(result.rollbackOk === false
                    ? 'Geri yükleme başarısız oldu; önceki kayıt geri yüklemesi doğrulanamadı. Veri güvenliği kilidi etkinleştirildi.'
                    : 'Geri yükleme başarısız oldu: ' + (error.message || String(error)));
            }
            return true;
        },
        getAllPhotos: async () => {
            const db = await openPhotoDb();
            return new Promise((resolve, reject) => {
                const req = db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => reject(req.error);
            });
        },
        putPhoto: async (id, blob) => { await idbPutPhoto(id, blob); },
        deletePhoto: async (id) => { await idbDeletePhotos([String(id)]); revokePhotoUrl(String(id)); },
        replaceAllPhotos: async (records) => {
            if (!Array.isArray(records)) throw new Error('Fotoğraf listesi geçersiz');
            const normalized = [];
            const seen = new Set();
            for (const rec of records) {
                if (!rec || rec.id == null || !String(rec.id).trim() ||
                    !(rec.blob instanceof Blob) || !rec.blob.size || !/^image[/]/i.test(rec.blob.type)) {
                    throw new Error('Fotoğraf kaydı geçersiz');
                }
                const id = String(rec.id);
                if (seen.has(id)) throw new Error('Fotoğraf listesinde yinelenen kimlik var');
                seen.add(id);
                normalized.push({ id, blob: rec.blob });
            }
            await idbReplaceAllPhotos(normalized);
            return normalized.length;
        },
        storageInfo: async () => {
            const s = await idbPhotoStats();
            return { text: `${s.count} fotoğraf · ${(s.bytes/1048576).toFixed(2)} MB` };
        }
    };

    function downloadCSVReport() {
        const vehicle = getActiveVehicle();
        const period = window.YakitAdvancedReports && window.YakitAdvancedReports.getFiltered();
        if (!period || !period.range || !period.range.start || !period.range.end) { showToast('Önce geçerli bir rapor dönemi seçin'); return; }
        const vRefuels = period.refuels || [], vExpenses = period.expenses || [];
        const csvEscape = val => '"' + String(val ?? '').replace(/"/g, '""') + '"';
        const curCode = window.YakitSettings ? window.YakitSettings.get().currency : 'TRY';
        const rows = [];
        rows.push(['Dönem raporu', vehicle.name], ['Başlangıç', period.range.start], ['Bitiş', period.range.end]);
        rows.push(['Yakıt toplamı', period.totals.fuel, curCode], ['Diğer giderler toplamı', period.totals.other, curCode], ['Toplam harcama', period.totals.total, curCode], []);
        rows.push(['YAKIT KAYITLARI'], ['Tarih','Saat','Mesafe (km)','Hacim (L)','Birim fiyat ('+curCode+')','Toplam ('+curCode+')','Yakıt tipi','İstasyon','Adres','Not']);
        [...vRefuels].sort(compareRefuelsAsc).forEach(r => rows.push([r.date,r.time||'',r.odometer,r.liters,r.pricePerLiter,r.totalCost,r.fuelType,r.station||'',r.stationAddress||'',r.note||'']));
        rows.push([], ['DİĞER GİDERLER'], ['Tarih','Kategori','Tutar ('+curCode+')','Not']);
        [...vExpenses].sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))).forEach(e=>rows.push([e.date,e.category||'',e.amount,e.note||'']));
        const csv = '\uFEFF' + rows.map(row => row.map(csvEscape).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url;
        a.download = vehicle.name.toLowerCase().replace(/\s+/g, '_') + '_rapor_' + period.range.start + '_' + period.range.end + '.csv';
        a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Seçili dönem CSV raporu indirildi');
    }
    window.addEventListener('click', () => {
        if (openTimelineMenuId !== null) {
            openTimelineMenuId = null;
            renderSection('timeline');
        }
    });

    window.addEventListener('DOMContentLoaded', () => {
        showDataRecoveryNotice();
        renderAll();
        // İlk birim değişikliğinden önce hesap makinesinin kanonik değerlerini al.
        calculateTrip();
        if (window.renderBottomNav) window.renderBottomNav();
        startHomeClock();
        initPhotonBaseSetting();
        // v10.9: açılışta seçili şehrin hava durumunu sessizce güncelle
        try { updateWeatherCityBadge(); } catch (e) {}
        setTimeout(() => { try { refreshWeatherForCity({ silent: true }); } catch (e) {} }, 800);
        // Hesap ve yerel veri arayüzleri hazır olduktan sonra etkin bulut eşitlemesini başlat.
        setTimeout(() => {
            if (window.YakitSync && window.YakitSync.isEnabled()) {
                window.YakitSync.autoSync('startup').catch((e) => console.warn('Açılış senkronizasyonu tamamlanamadı:', e));
            }
        }, 1800);
        // v10.2: veri giriş uyarısı düğmeleri
        const gCancel = document.getElementById('guard-cancel');
        const gSave = document.getElementById('guard-save');
        if (gCancel) gCancel.onclick = closeGuardModal;
        if (gSave) gSave.onclick = guardSaveAnyway;
        // v7: varsayılan sayfa
        try {
            const dv = window.YakitSettings && window.YakitSettings.get().defaultView;
            if (dv && dv !== 'home' && document.getElementById('view-' + dv)) switchView(dv);
        } catch (e) {}
        window.addEventListener('resize', () => {
            const pane = document.getElementById('station-map-pane');
            if (stationMap && pane && !pane.classList.contains('hidden')) stationMap.invalidateSize();
        });
        // v11.1: kısayollar (?action=) ve paylaşılan fiş (?shared=1)
        setTimeout(() => {
            try {
                const params = new URLSearchParams(location.search || '');
                const action = params.get('action');
                if (action) {
                    if (window.history && history.replaceState) history.replaceState(null, '', location.pathname);
                    if (action === 'refuel') openRefuelModal();
                    else if (action === 'trip') openTripModal();
                    else if (action === 'ocr') {
                        openRefuelModal();
                        setTimeout(() => { if (window.YakitOCR) window.YakitOCR.openReceiptModal(); }, 250);
                    }
                }
                if (window.YakitOCR && window.YakitOCR.consumeShared) {
                    window.YakitOCR.consumeShared().catch(() => {});
                }
            } catch (e) { console.warn('Kısayol açılamadı:', e); }
        }, 300);
        // Fotoğraf deposunu başlat: eski base64'leri taşı, yetimleri temizle
        photoInitPromise = (async () => {
            try {
                await openPhotoDb();
                const migrated = await migratePhotosToIndexedDb();
                const orphans = await cleanupOrphanPhotos();
                if (migrated > 0 || orphans > 0) renderAll();
                if (orphans > 0) console.info(`${orphans} yetim fotoğraf temizlendi`);
            } catch (e) {
                console.warn('Fotoğraf deposu başlatılamadı (base64 yedek modu):', e);
            }
            updateStorageInfo();
        })();
    });


