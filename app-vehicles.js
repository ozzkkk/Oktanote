/* Oktanote v12.9.39 — Araç işlemleri; klasik scriptler ortak uygulama kapsamını paylaşır. */
    function addVehicle() {
        const name = document.getElementById('new-vehicle-name')?.value.trim();
        const odo = readDistInput('new-vehicle-odo') || 0;
        const tank = readVolInput('new-vehicle-tank') || 50;
        const fuel = document.getElementById('new-vehicle-fuel')?.value || 'Benzin';
        if (!name) { showToast('Lütfen araç adı girin'); return; }
        const result = stateCommit.commit(draft => {
            const addedVehicle = {
                id: window.YakitDataSafety.createId('v', draft.vehicles),
                name, odometer: odo, fuelType: fuel, tankCapacity: tank,
                icon: newVehicleIcon, color: newVehicleColor
            };
            draft.vehicles.push(addedVehicle);
            draft.activeVehicleId = addedVehicle.id;
        }, {
            afterCommit: () => {
                try {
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
        writeDistInput('edit-vehicle-odo', v.odometer);
        writeVolInput('edit-vehicle-tank', v.tankCapacity || 50);
        document.getElementById('edit-vehicle-fuel').value = v.fuelType;
        editVehicleIcon = v.icon || 'car';
        editVehicleColor = v.color || 'slate';
        renderEditVehicleIconBtn();
        const delBtn = document.getElementById('delete-vehicle-btn');
        if (delBtn) delBtn.style.display = 'block';
        document.getElementById('edit-vehicle-modal').classList.remove('hidden');
    }

    function saveVehicleEdit() {
        const id = document.getElementById('edit-vehicle-id').value;
        const existing = state.vehicles.find(item => item.id === id);
        if (!existing) return;
        const name = document.getElementById('edit-vehicle-name').value.trim();
        const odometer = readDistInput('edit-vehicle-odo');
        const tankCapacity = readVolInput('edit-vehicle-tank');
        const fuelType = document.getElementById('edit-vehicle-fuel').value;
        const result = stateCommit.commit(draft => {
            const vehicle = draft.vehicles.find(item => item.id === id);
            if (!vehicle) throw new Error('Düzenlenecek araç artık bulunamıyor.');
            vehicle.name = name || vehicle.name;
            vehicle.odometer = odometer || vehicle.odometer;
            vehicle.tankCapacity = tankCapacity || vehicle.tankCapacity;
            vehicle.fuelType = fuelType;
            vehicle.icon = editVehicleIcon;
            vehicle.color = editVehicleColor;
        }, { afterCommit: () => {
            try {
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
                    const photoIds = collectIdbPhotoIds(removedRefuels.concat(removedExpenses));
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

