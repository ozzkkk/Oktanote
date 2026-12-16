/* Oktanote v12.9.40 — Dolum işlemleri; klasik scriptler ortak uygulama kapsamını paylaşır. */
    // Dolumlar (eski ad: Kilometre Günlüğü) Kayıt Menüsü İşlemleri
    function toggleTimelineMenu(event, id) {
        event.stopPropagation();
        openTimelineMenuId = (openTimelineMenuId === id) ? null : id;
        renderSection('timeline');
    }

    // Kayıt fotoğraflarını yalnızca yerel data/blob URL ile göster; geciken yükleme
    // başka bir render ya da silinmiş kaydın öğesini güncelleyemez.
    function loadRefuelImages(root) {
        if (!root) return;
        root.querySelectorAll('img[data-refuel-image]').forEach(async img => {
            const record = state.refuels.find(r => r.id === img.dataset.refuelImage);
            const index = Number(img.dataset.photoIndex);
            const ref = record && Array.isArray(record.photos) && record.photos[index];
            if (!ref) return;
            try {
                const url = await resolvePhotoUrl(ref);
                const current = state.refuels.find(r => r.id === img.dataset.refuelImage);
                if (!img.isConnected || !current || !Array.isArray(current.photos) || current.photos[index] !== ref) return;
                if (typeof url !== 'string' || !/^(blob:|data:image\/)/i.test(url)) return;
                img.onload = () => { if (img.isConnected) img.classList.add('is-loaded'); };
                img.src = url;
            } catch (e) { console.warn('Dolum fotoğrafı yüklenemedi:', e); }
        });
    }
    function showRefuelDetails(id) {
        const vehicle = getActiveVehicle();
        const r = state.refuels.find(item => item.id === id && vehicle && item.vehicleId === vehicle.id);
        if (!r || !window.OktanoteUI) return;
        openTimelineMenuId = null;
        renderSection('timeline');
        const S = window.YakitSettings;
        const price = Number(r.pricePerLiter) > 0 ? (S ? S.pricePerVolume(r.pricePerLiter) : formatCurrency(r.pricePerLiter)) + ' / ' + volLabel() : '—';
        const row = (label, value) => '<div class="refuel-detail-row"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value || '—') + '</strong></div>';
        const photos = Array.isArray(r.photos) ? r.photos.map((_, index) => '<button type="button" class="refuel-thumbnail" data-app-action="refuel-stored-photo" data-rid="' + escapeHtml(r.id) + '" data-photo-index="' + index + '" aria-label="Dolum fotoğrafını büyüt"><img data-refuel-image="' + escapeHtml(r.id) + '" data-photo-index="' + index + '" alt="Dolum fotoğrafı"><span class="refuel-thumbnail-fallback">Fotoğraf</span></button>').join('') : '';
        const html = '<div class="refuel-details">' + row('Tarih', fmtDate(r.date)) + row('Saat', r.time) + row('Sayaç', fmtDistance(r.odometer, 0)) + row('Yakıt miktarı', fmtVolume(r.liters, 2)) + row('Litre fiyatı', price) + row('Toplam maliyet', formatCurrency(r.totalCost)) + row('Yakıt türü', r.fuelType) + row('Depo', r.fullTank === false ? 'Kısmi dolum' : 'Tam dolum') + row('İstasyon', r.station) + row('Hava durumu', r.weather) + (r.note ? row('Not', r.note) : '') + (photos ? '<div class="refuel-detail-photos">' + photos + '</div>' : '') + '</div>';
        const modal = OktanoteUI.open('refuel-details-modal', 'Dolum ayrıntıları', html);
        loadRefuelImages(modal);
    }
    async function openStoredRefuelPhoto(id, index) {
        const vehicle = getActiveVehicle();
        const record = state.refuels.find(r => r.id === id && vehicle && r.vehicleId === vehicle.id);
        const ref = record && Array.isArray(record.photos) ? record.photos[index] : null;
        if (ref) await showRefuelPhotoReference(ref);
    }

    function deleteRefuelRecord(id) {
        if (!confirm('Bu dolum kaydı silinecek. Emin misiniz?')) return;
        openTimelineMenuId = null;

        const commitResult = stateCommit.commit(draft => {
            const removed = draft.refuels.find(r => r.id === id);
            draft.refuels = draft.refuels.filter(r => r.id !== id);

            // Araç güncel kilometresini kalan kayıtlara göre senkronize et.
            const vehicle = draft.vehicles.find(v => v.id === draft.activeVehicleId);
            if (vehicle) {
                const vRefuels = draft.refuels.filter(r => r.vehicleId === vehicle.id);
                if (vRefuels.length > 0) {
                    const maxOdo = Math.max(...vRefuels.map(r => r.odometer));
                    vehicle.odometer = maxOdo;
                }
            }
        }, {
            afterCommit: (_committed, previous) => {
                // Fotoğraflar ancak dolum kaydının silinmesi kalıcı olarak
                // doğrulandıktan sonra temizlenir.
                const removed = previous.refuels.find(r => r.id === id);
                const photoIds = removed ? collectIdbPhotoIds([removed]) : [];
                if (photoIds.length) {
                    photoIds.forEach(revokePhotoUrl);
                    idbDeletePhotos(photoIds).catch(e => console.warn('Fotoğraflar silinemedi:', e));
                }
                renderAll();
                showToast('Kayıt silindi');
            },
            onError: (error, info) => {
                if (info && info.rollbackOk === false) {
                    console.error('Dolum silme işleminde geri alma doğrulanamadı.', error);
                }
            }
        });

        if (!commitResult.ok) {
            const error = commitResult.error || new Error('Dolum kaydı silinemedi.');
            const message = commitResult.rollbackOk === false
                ? 'Kayıt silinemedi. Önceki verinin geri yüklenmesi doğrulanamadı; veri güvenliği kilidi etkinleştirildi.'
                : 'Kayıt silinemedi: ' + (error.message || String(error));
            console.error('Dolum silme hatası:', error);
            showToast(message);
        }
    }

    function openEditRefuelModal(id) {
        openTimelineMenuId = null;
        const record = state.refuels.find(r => r.id === id);
        if (!record) return;

        const vehicle = getActiveVehicle();
        document.getElementById('edit-refuel-id').value = record.id;
        document.getElementById('refuel-modal-title').textContent = 'Dolumu Düzenle';
        writeDistInput('refuel-odo', record.odometer);
        document.getElementById('refuel-last-odo-hint').textContent = `Son değer: ${fmtDistance(vehicle.odometer, 0)}`;
        writeVolInput('refuel-liters', record.liters);
        setRefuelFuelType(record.fuelType);
        writePriceInput('refuel-price', record.pricePerLiter);
        document.getElementById('refuel-total').value = record.totalCost;
        document.getElementById('refuel-date').value = record.date || '';
        document.getElementById('refuel-time').value = record.time || '';
        document.getElementById('refuel-full').checked = record.fullTank !== false;
        
        const tankCapEl = document.getElementById('refuel-tank-capacity');
        if (tankCapEl) writeVolInput('refuel-tank-capacity', vehicle.tankCapacity || '');

        selectedStationName = (record.station && record.station !== 'Belirtilmedi') ? record.station : '';
        selectedStationMeta = (record.stationLat != null && record.stationLon != null && isFiniteCoord(Number(record.stationLat), Number(record.stationLon)))
            ? { lat: Number(record.stationLat), lon: Number(record.stationLon), address: record.stationAddress || '', source: record.stationSource || 'kayıt', osmType: record.stationOsmType || null, osmId: record.stationOsmId || null }
            : null;
        updateSelectedStationDisplay();

        // Hava durumu ayrıştırma
        if (record.weather) {
            const parts = record.weather.split('·');
            const condStr = parts[0].trim();
            const tempStr = parts[1] ? parts[1].replace('°C', '').trim() : (condStr.endsWith('°C') ? condStr.replace('°C', '').trim() : '');
            const condEl = document.getElementById('refuel-weather-cond');
            const tempEl = document.getElementById('refuel-weather-temp');
            if (condEl) condEl.value = condStr.endsWith('°C') ? '' : condStr;
            if (tempEl) tempEl.value = tempStr && !isNaN(parseFloat(tempStr)) ? parseFloat(tempStr) : '';
            document.getElementById('weather-status-text').textContent = `Kayıtlı hava durumu: ${record.weather}`;
        } else {
            const condReset = document.getElementById('refuel-weather-cond');
            const tempReset = document.getElementById('refuel-weather-temp');
            if (condReset) condReset.value = '';
            if (tempReset) tempReset.value = '';
            const weatherStatus = document.getElementById('weather-status-text');
            if (weatherStatus) weatherStatus.textContent = weatherText('Bu kayıtta hava durumu yok. İsterseniz elle seçin.', 'This record has no weather. Pick manually if you like.');
        }

        discardSessionPhotos(); // önceki oturumdan kalan kaydedilmemiş fotoğrafları temizle
        currentRefuelPhotos = record.photos ? [...record.photos] : [];
        renderRefuelPhotos();
        document.getElementById('refuel-note').value = record.note || '';

        document.getElementById('refuel-modal').classList.remove('hidden');
    }

    function openRefuelModal(prefill = {}) {
        const vehicle = getActiveVehicle();
        const vRefuels = state.refuels.filter(r => r.vehicleId === vehicle.id);
        const lastRefuel = [...vRefuels].sort(compareRefuelsDesc)[0];

        guardBypass = false;
        closeGuardModal();
        document.getElementById('edit-refuel-id').value = '';
        document.getElementById('refuel-modal-title').textContent = 'Dolum';
        writeDistInput('refuel-odo', prefill.odometer || '');
        document.getElementById('refuel-last-odo-hint').textContent = `Son değer: ${fmtDistance(vehicle.odometer, 0)}`;
        writeVolInput('refuel-liters', prefill.liters || '');
        writePriceInput('refuel-price', prefill.price || (lastRefuel ? lastRefuel.pricePerLiter : 81.60));
        document.getElementById('refuel-total').value = prefill.total || '';
        setRefuelFuelType(prefill.fuelType || (lastRefuel && lastRefuel.fuelType) || vehicleFuelToRefuelType(vehicle.fuelType));
        document.getElementById('refuel-full').checked = true;
        const tankCapEl = document.getElementById('refuel-tank-capacity');
        if (tankCapEl) writeVolInput('refuel-tank-capacity', vehicle.tankCapacity || '');

        const now = new Date();
        document.getElementById('refuel-date').value = prefill.date || todayKey();
        document.getElementById('refuel-time').value = prefill.time || now.toTimeString().slice(0, 5);
        document.getElementById('refuel-note').value = '';

        selectedStationName = '';
        selectedStationMeta = null;
        updateSelectedStationDisplay();
        discardSessionPhotos();
        currentRefuelPhotos = [];
        renderRefuelPhotos();

        // v4 gizlilik: konum yalnızca kullanıcı isterse alınır (harita/konum düğmeleri).
        const weatherStatus = document.getElementById('weather-status-text');
        if (weatherStatus) weatherStatus.textContent = weatherText('Şehir seçilmedi. “Şehir seç” ile bir şehir seçin.', 'No city selected. Use “Choose city” to pick one.');
        const condEl = document.getElementById('refuel-weather-cond');
        const tempEl = document.getElementById('refuel-weather-temp');
        if (condEl) condEl.value = '';
        if (tempEl) tempEl.value = '';
        // v10.9: seçili şehir varsa hava durumunu otomatik getir (formu kilitlemez)
        try { updateWeatherCityBadge(); refreshWeatherForCity({ silent: false }); } catch (e) {}
        document.getElementById('refuel-modal').classList.remove('hidden');
    }

    function closeRefuelModal() {
        guardBypass = false;
        closeGuardModal();
        discardSessionPhotos(); // kaydedilmemiş yeni fotoğrafları çöpe at
        currentRefuelPhotos = [];
        document.getElementById('edit-refuel-id').value = '';
        document.getElementById('refuel-modal').classList.add('hidden');
    }

    function autoCalcRefuel(changedField) {
        const litersEl = document.getElementById('refuel-liters');
        const priceEl = document.getElementById('refuel-price');
        const totalEl = document.getElementById('refuel-total');

        const liters = parseFloat(litersEl.value);
        const price = parseFloat(priceEl.value);
        const total = parseFloat(totalEl.value);

        if (changedField === 'liters' || changedField === 'price') {
            if (!isNaN(liters) && !isNaN(price)) {
                totalEl.value = (liters * price).toFixed(2);
            }
        } else if (changedField === 'total') {
            if (!isNaN(total) && !isNaN(price) && price > 0) {
                litersEl.value = (total / price).toFixed(2);
            } else if (!isNaN(total) && !isNaN(liters) && liters > 0) {
                priceEl.value = (total / liters).toFixed(2);
            }
        }
    }

    async function handleRefuelPhotos(event) {
        const files = Array.from(event.target.files || []);
        event.target.value = ''; // aynı dosya tekrar seçilebilsin
        if (!files.length) return;
        showToast('Fotoğraflar işleniyor...');
        for (const file of files) {
            try {
                const { blob, width, height } = await compressImage(file);
                try {
                    const id = newPhotoId();
                    await idbPutPhoto(id, blob, { width, height, originalName: file.name || '' });
                    currentRefuelPhotos.push(IDB_PREFIX + id);
                    sessionAddedPhotoIds.add(id);
                } catch (dbErr) {
                    // IndexedDB yoksa base64 yedek modu (küçültülmüş blob ile)
                    console.warn('IndexedDB yazma hatası, base64 yedeği:', dbErr);
                    const dataUrl = await blobToDataUrl(blob);
                    currentRefuelPhotos.push(dataUrl);
                    showToast('⚠️ IndexedDB kullanılamadı; fotoğraf küçültülerek yedek modda eklendi');
                }
                await renderRefuelPhotos();
            } catch (e) {
                console.error('Fotoğraf işlenemedi:', e);
                showToast('Bir fotoğraf işlenemedi');
            }
        }
    }

    async function renderRefuelPhotos() {
        const container = document.getElementById('refuel-photos-preview');
        if (!container) return;
        const token = ++photoRenderToken;
        const refs = [...currentRefuelPhotos];
        const urls = await Promise.all(refs.map(ref => resolvePhotoUrl(ref).catch(() => null)));
        if (token !== photoRenderToken) return; // daha güncel bir render başladıysa bunu atla
        container.innerHTML = refs.map((ref, idx) => {
            const url = urls[idx];
            const inner = url
                ? `<button type="button" data-app-action="photo-open" data-photo-index="${idx}" aria-label="Fotoğrafı büyüt" class="block w-full h-full cursor-zoom-in"><img src="${escapeHtml(url)}" class="w-full h-full object-cover" alt="Fiş"></button>`
                : '<div class="w-full h-full bg-slate-100 flex items-center justify-center text-slate-400 text-lg" title="Fotoğraf bulunamadı"><i class="fa-solid fa-image"></i></div>';
            return `
            <div class="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 shrink-0">
                ${inner}
                <button type="button" data-app-action="photo-remove" data-photo-index="${idx}" aria-label="Fotoğrafı kaldır" class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-slate-900/70 text-white text-[10px] flex items-center justify-center z-10">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </div>`;
        }).join('');
    }

    async function openRefuelPhoto(idx) {
        const ref = currentRefuelPhotos[idx];
        if (ref) await showRefuelPhotoReference(ref);
    }

    async function showRefuelPhotoReference(ref) {
        try {
            const url = await resolvePhotoUrl(ref);
            if (typeof url !== 'string' || !/^(blob:|data:image\/)/i.test(url)) { showToast('Fotoğraf açılamadı'); return; }
            const viewer = document.getElementById('refuel-photo-viewer');
            const image = document.getElementById('refuel-photo-viewer-image');
            if (!viewer || !image) return;
            // Görüntüleyiciyi #app/modal stacking context'inden çıkar.
            // Böylece dolum penceresinin veya uygulama kabuğunun arkasında kalmaz.
            if (viewer.parentElement !== document.body) document.body.appendChild(viewer);
            viewer.style.position = 'fixed';
            viewer.style.inset = '0';
            viewer.style.zIndex = '2147483647';
            image.src = url;
            viewer.classList.remove('hidden');
            viewer.setAttribute('aria-hidden', 'false');
        } catch (e) {
            console.error('Fotoğraf görüntülenemedi:', e);
            showToast('Fotoğraf görüntülenemedi');
        }
    }

    function closeRefuelPhotoViewer(event) {
        if (event && event.target && event.target.id !== 'refuel-photo-viewer' &&
            event.target.id !== 'refuel-photo-viewer-close') return;
        const viewer = document.getElementById('refuel-photo-viewer');
        const image = document.getElementById('refuel-photo-viewer-image');
        if (image) image.removeAttribute('src');
        if (viewer) {
            viewer.classList.add('hidden');
            viewer.setAttribute('aria-hidden', 'true');
        }
    }

    function removeRefuelPhoto(idx) {
        const ref = currentRefuelPhotos[idx];
        currentRefuelPhotos.splice(idx, 1);
        if (isIdbRef(ref)) {
            const id = refToId(ref);
            if (sessionAddedPhotoIds.has(id)) {
                // Henüz kaydedilmemiş yeni fotoğraf → hemen sil
                sessionAddedPhotoIds.delete(id);
                revokePhotoUrl(id);
                idbDeletePhotos([id]).catch(() => {});
            }
            // Kayıtlı fotoğraf ise silme işlemi kaydetme anında yapılır (iptal edilirse geri gelsin)
        }
        renderRefuelPhotos();
    }

    // ============================================================
    // v10.9 — SEÇİLİ ŞEHRE GÖRE OTOMATİK HAVA DURUMU
    // Konum izni istenmez; yalnızca seçilen şehrin koordinatı gönderilir.
    // ============================================================
