/* Oktanote v12.9.40 — Araç işlemleri; klasik scriptler ortak uygulama kapsamını paylaşır. */
    function addVehicle() {
        const nameInput = document.getElementById('new-vehicle-name')?.value.trim() || '';
        const brand = document.getElementById('new-vehicle-brand')?.value.trim() || '';
        const model = document.getElementById('new-vehicle-model')?.value.trim() || '';
        const yearText = document.getElementById('new-vehicle-year')?.value || '';
        const year = yearText ? Number(yearText) : null;
        const name = nameInput || [brand, model].filter(Boolean).join(' ');
        if (yearText && (!Number.isInteger(year) || year < 1886 || year > 2100)) { showToast('Geçerli model yılı girin'); return; }
        if (window.OktanoteVehiclePhotos && window.OktanoteVehiclePhotos.busy('new')) { showToast('Fotoğrafın işlenmesini bekleyin'); return; }
        const enteredOdo = readDistInput('new-vehicle-odo'), enteredTank = readVolInput('new-vehicle-tank');
        const odo = Number.isFinite(enteredOdo) ? enteredOdo : 0;
        const tank = Number.isFinite(enteredTank) ? enteredTank : 50;
        const fuel = document.getElementById('new-vehicle-fuel')?.value || 'Benzin';
        if (!Number.isFinite(odo) || odo < 0 || !Number.isFinite(tank) || tank <= 0) { showToast('Sayaç ve tank kapasitesini kontrol edin'); return; }
        if (!name) { showToast('Lütfen araç adı girin'); return; }
        const result = stateCommit.commit(draft => {
            const addedVehicle = {
                id: window.YakitDataSafety.createId('v', draft.vehicles),
                name, odometer: odo, fuelType: fuel, tankCapacity: tank,
                icon: newVehicleIcon, color: newVehicleColor, brand, model, modelYear: year,
                profilePhoto: window.OktanoteVehiclePhotos ? window.OktanoteVehiclePhotos.reference('new') : null
            };
            draft.vehicles.push(addedVehicle);
            draft.activeVehicleId = addedVehicle.id;
        }, {
            afterCommit: () => {
                try {
                    if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.saved('new');
                    ['new-vehicle-brand','new-vehicle-model','new-vehicle-year'].forEach(id => { const el = document.getElementById(id); if(el) el.value=''; });
                    const form = document.getElementById('new-vehicle-form'); if(form) form.classList.add('hidden');
                    document.getElementById('new-vehicle-name').value = '';
                    document.getElementById('new-vehicle-odo').value = '';
                    document.getElementById('new-vehicle-tank').value = '';
                    newVehicleIcon = 'car'; newVehicleColor = 'slate';
                    renderNewVehicleIconBtn(); renderAll(); showToast('Araç eklendi');
                } catch (error) {
                    console.error('Araç eklendi ancak ekran güncellenemedi:', error);
                    showToast('Araç eklendi; ekran yenilenirken bir sorun oluştu.');
                }
            }
        });
        if (!result.ok) {
            const error = result.error || new Error('Araç eklenemedi.');
            showToast(result.rollbackOk === false
                ? 'Araç eklenemedi. Veri güvenliği kilidi etkinleştirildi.'
                : 'Araç eklenemedi: ' + (error.message || String(error)));
        }
    }

    // ===== v7: ARAÇ SİMGESİ =====
    let newVehicleIcon = 'car', newVehicleColor = 'slate';
    let editVehicleIcon = 'car', editVehicleColor = 'slate';

    function renderNewVehicleIconBtn() {
        const el = document.getElementById('new-vehicle-icon-btn');
        if (el && window.YakitSettings) {
            el.innerHTML = window.YakitSettings.vehicleAvatarHtml({ icon: newVehicleIcon, color: newVehicleColor }, 'w-10 h-10 text-base');
        }
    }
    function renderEditVehicleIconBtn() {
        const el = document.getElementById('edit-vehicle-icon-btn');
        if (el && window.YakitSettings) {
            el.innerHTML = window.YakitSettings.vehicleAvatarHtml({ icon: editVehicleIcon, color: editVehicleColor }, 'w-12 h-12 text-lg');
        }
    }
    function resetNewVehicleForm() {
        if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.cancel('new');
        ['new-vehicle-name','new-vehicle-brand','new-vehicle-model','new-vehicle-year','new-vehicle-odo','new-vehicle-tank'].forEach(id => { const input=document.getElementById(id); if(input) input.value=''; });
        const fuel=document.getElementById('new-vehicle-fuel'); if(fuel) fuel.value='Benzin';
        const form=document.getElementById('new-vehicle-form'); if(form) form.classList.add('hidden');
        newVehicleIcon='car'; newVehicleColor='slate'; renderNewVehicleIconBtn();
    }
    function pickNewVehicleIcon() {
        if (!window.YakitSettingsUI) return;
        window.YakitSettingsUI.openIconPicker(newVehicleIcon, newVehicleColor, (icon, color) => {
            newVehicleIcon = icon; newVehicleColor = color; renderNewVehicleIconBtn();
        });
    }
    function pickEditVehicleIcon() {
        if (!window.YakitSettingsUI) return;
        window.YakitSettingsUI.openIconPicker(editVehicleIcon, editVehicleColor, (icon, color) => {
            editVehicleIcon = icon; editVehicleColor = color; renderEditVehicleIconBtn();
        });
    }

    // ===== v7: AYARLAR / YEDEKLEME KÖPRÜSÜ =====
    function selectVehicle(id) {
        const result = stateCommit.commit(draft => {
            if (!draft.vehicles.some(v => v.id === id)) throw new Error('Seçilen araç bulunamadı.');
            draft.activeVehicleId = id;
        }, { afterCommit: () => {
            try { renderAll(); showToast('Aktif araç değiştirildi'); }
            catch (error) {
                console.error('Aktif araç değiştirildi ancak ekran yenilenemedi:', error);
                showToast('Aktif araç kaydedildi; ekran yenilenirken bir sorun oluştu.');
            }
        }});
        if (!result.ok) {
            const error = result.error || new Error('Aktif araç değiştirilemedi.');
            showToast(result.rollbackOk === false
                ? 'Araç değiştirilemedi. Veri güvenliği kilidi etkinleştirildi.'
                : 'Araç değiştirilemedi: ' + (error.message || String(error)));
        }
    }

    function openEditVehicleModal(id) {
        const v = state.vehicles.find(item => item.id === id);
        if (!v) return;
        document.getElementById('edit-vehicle-id').value = v.id;
        document.getElementById('edit-vehicle-name').value = v.name;
        document.getElementById('edit-vehicle-brand').value = v.brand || '';
        document.getElementById('edit-vehicle-model').value = v.model || '';
        document.getElementById('edit-vehicle-year').value = v.modelYear || '';
        if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.begin('edit',v.profilePhoto);
        writeDistInput('edit-vehicle-odo', v.odometer);
        writeVolInput('edit-vehicle-tank', v.tankCapacity || 50);
        const fuelSelect = document.getElementById('edit-vehicle-fuel');
        fuelSelect.querySelectorAll('option[data-legacy-fuel]').forEach(option => option.remove());
        if (v.fuelType && !Array.from(fuelSelect.options).some(option => option.value === v.fuelType)) {
            const legacy = document.createElement('option'); legacy.value=v.fuelType; legacy.textContent=v.fuelType; legacy.dataset.legacyFuel='true'; fuelSelect.appendChild(legacy);
        }
        fuelSelect.value = v.fuelType;
        editVehicleIcon = v.icon || 'car';
        editVehicleColor = v.color || 'slate';
        renderEditVehicleIconBtn();
        const delBtn = document.getElementById('delete-vehicle-btn');
        if (delBtn) delBtn.style.display = 'block';
        document.getElementById('edit-vehicle-modal').classList.remove('hidden');
    }

    function showVehicleDetails(id) {
        const v = state.vehicles.find(item => item.id === id);
        if (!v || !window.OktanoteUI) return;
        const row = (label,value) => '<div class="vehicle-detail-row"><span>'+escapeHtml(label)+'</span><strong>'+escapeHtml(value || 'Belirtilmedi')+'</strong></div>';
        const avatar = '<div class="vehicle-profile-wrap vehicle-detail-avatar">'+(window.YakitSettings ? window.YakitSettings.vehicleAvatarHtml(v,'w-16 h-16 text-xl') : '')+(v.profilePhoto ? '<img class="vehicle-profile-image hidden" data-vehicle-profile="'+escapeHtml(v.id)+'" alt="Araç profil fotoğrafı">' : '')+'</div>';
        const html = avatar + row('Araç adı',v.name)+row('Marka',v.brand)+row('Model',v.model)+row('Model yılı',v.modelYear)+row('Yakıt tipi',v.fuelType)+row('Sayaç',fmtDistance(v.odometer,0))+row('Tank kapasitesi',fmtVolume(v.tankCapacity,1))+'<div class="vehicle-detail-actions"><button type="button" id="vehicle-detail-edit">Düzenle</button><button type="button" id="vehicle-detail-delete">Sil</button></div>';
        const modal=window.OktanoteUI.open('vehicle-detail-modal','Araç detayı',html);
        if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.hydrate(modal);
        document.getElementById('vehicle-detail-edit').onclick = () => { window.OktanoteUI.close('vehicle-detail-modal'); openEditVehicleModal(id); };
        document.getElementById('vehicle-detail-delete').onclick = () => { window.OktanoteUI.close('vehicle-detail-modal'); document.getElementById('edit-vehicle-id').value=id; deleteVehicle(); };
    }

    function saveVehicleEdit() {
        const id = document.getElementById('edit-vehicle-id').value;
        const existing = state.vehicles.find(item => item.id === id);
        if (!existing) return;
        const name = document.getElementById('edit-vehicle-name').value.trim();
        const odometer = readDistInput('edit-vehicle-odo');
        const tankCapacity = readVolInput('edit-vehicle-tank');
        const fuelType = document.getElementById('edit-vehicle-fuel').value;
        if ((Number.isFinite(odometer) && odometer < 0) || (Number.isFinite(tankCapacity) && tankCapacity <= 0)) { showToast('Sayaç ve tank kapasitesini kontrol edin'); return; }
        const brand = document.getElementById('edit-vehicle-brand')?.value.trim() || '';
        const model = document.getElementById('edit-vehicle-model')?.value.trim() || '';
        const yearText = document.getElementById('edit-vehicle-year')?.value || '';
        const modelYear = yearText ? Number(yearText) : null;
        if(yearText && (!Number.isInteger(modelYear) || modelYear < 1886 || modelYear > 2100)) { showToast('Geçerli model yılı girin'); return; }
        if(window.OktanoteVehiclePhotos && window.OktanoteVehiclePhotos.busy('edit')) { showToast('Fotoğrafın işlenmesini bekleyin'); return; }
        const newPhoto = window.OktanoteVehiclePhotos ? window.OktanoteVehiclePhotos.reference('edit') : existing.profilePhoto;
        const oldPhoto = existing.profilePhoto;
        const result = stateCommit.commit(draft => {
            const vehicle = draft.vehicles.find(item => item.id === id);
            if (!vehicle) throw new Error('Düzenlenecek araç artık bulunamıyor.');
            const previousAutoName=[vehicle.brand, vehicle.model].filter(Boolean).join(' ');
            const updatedAutoName=[brand,model].filter(Boolean).join(' ');
            vehicle.name = previousAutoName && name === previousAutoName && updatedAutoName ? updatedAutoName : (name || vehicle.name);
            vehicle.odometer = Number.isFinite(odometer) ? odometer : vehicle.odometer;
            vehicle.tankCapacity = Number.isFinite(tankCapacity) ? tankCapacity : vehicle.tankCapacity;
            vehicle.fuelType = fuelType;
            vehicle.icon = editVehicleIcon;
            vehicle.color = editVehicleColor;
            vehicle.brand = brand; vehicle.model = model; vehicle.modelYear = modelYear; vehicle.profilePhoto = newPhoto || null;
        }, { afterCommit: () => {
            try {
                if(window.OktanoteVehiclePhotos) { window.OktanoteVehiclePhotos.saved('edit'); if(oldPhoto !== newPhoto) window.OktanoteVehiclePhotos.removeUnreferenced(oldPhoto); }
                document.getElementById('edit-vehicle-modal').classList.add('hidden');
                renderAll(); showToast('Araç bilgileri güncellendi');
            } catch (error) {
                console.error('Araç güncellendi ancak ekran yenilenemedi:', error);
                showToast('Araç bilgileri kaydedildi; ekran yenilenirken bir sorun oluştu.');
            }
        }});
        if (!result.ok) {
            const error = result.error || new Error('Araç bilgileri güncellenemedi.');
            showToast(result.rollbackOk === false
                ? 'Araç güncellenemedi. Veri güvenliği kilidi etkinleştirildi.'
                : 'Araç güncellenemedi: ' + (error.message || String(error)));
        }
    }

    function deleteVehicle() {
        const id = document.getElementById('edit-vehicle-id').value;
        const vehicle = state.vehicles.find(item => item.id === id);
        if (!vehicle) return;
        const isLast = state.vehicles.length === 1;
        const message = isLast
            ? `"${vehicle.name}" ve ona bağlı tüm dolum/gider/gezi/bakım kayıtları silinecek. Uygulamayı kullanmaya devam edebilmeniz için boş bir “Aracım” kaydı oluşturulacak. Emin misiniz?`
            : `"${vehicle.name}" ve ona bağlı tüm dolum/gider/gezi/bakım kayıtları silinecek. Emin misiniz?`;
        if (!confirm(message)) return;

        const result = stateCommit.commit(draft => {
            draft.vehicles = draft.vehicles.filter(item => item.id !== id);
            draft.refuels = draft.refuels.filter(r => r.vehicleId !== id);
            draft.expenses = draft.expenses.filter(e => e.vehicleId !== id);
            draft.trips = draft.trips.filter(t => t.vehicleId !== id);
            draft.reminders = draft.reminders.filter(r => r.vehicleId !== id);
            draft.recurring = draft.recurring.filter(r => r.vehicleId !== id);
            if (draft.budgets && typeof draft.budgets === 'object') delete draft.budgets[id];
            if (!draft.vehicles.length) {
                const replacementId = window.YakitDataSafety.createId('v', draft.vehicles);
                draft.vehicles = [{
                    id: replacementId, name: 'Aracım', odometer: 0,
                    fuelType: 'Benzin', tankCapacity: 50, icon: 'car', color: 'slate'
                }];
                draft.activeVehicleId = replacementId;
            } else if (draft.activeVehicleId === id || !draft.vehicles.some(item => item.id === draft.activeVehicleId)) {
                draft.activeVehicleId = draft.vehicles[0].id;
            }
        }, {
            afterCommit: (_committed, previous) => {
                try {
                    const removedRefuels = previous.refuels.filter(r => r.vehicleId === id);
                    const removedExpenses = previous.expenses.filter(e => e.vehicleId === id);
                    const removedVehicle = previous.vehicles.filter(v => v.id === id);
                    const stillReferenced = new Set(collectIdbPhotoIds(state.vehicles.concat(state.refuels, state.expenses)));
                    const photoIds = collectIdbPhotoIds(removedRefuels.concat(removedExpenses, removedVehicle)).filter(id => !stillReferenced.has(id));
                    if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.cancel('edit');
                    if (photoIds.length) {
                        photoIds.forEach(revokePhotoUrl);
                        idbDeletePhotos(photoIds).catch(e => console.warn('Fotoğraflar silinemedi:', e));
                    }
                    document.getElementById('edit-vehicle-modal').classList.add('hidden');
                    renderAll();
                    showToast(isLast ? 'Araç ve kayıtları silindi; boş araç oluşturuldu' : 'Araç ve kayıtları silindi');
                } catch (error) {
                    console.error('Araç silindi ancak ekran güncellenemedi:', error);
                    showToast('Araç silindi; ekran yenilenirken bir sorun oluştu.');
                }
            }
        });
        if (!result.ok) {
            const error = result.error || new Error('Araç ve kayıtları silinemedi.');
            showToast(result.rollbackOk === false
                ? 'Araç silinemedi. Önceki verinin geri yüklenmesi doğrulanamadı; veri güvenliği kilidi etkinleştirildi.'
                : 'Araç silinemedi: ' + (error.message || String(error)));
        }
    }

