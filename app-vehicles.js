/* Oktanote v12.9.28 — Araç işlemleri; klasik scriptler ortak uygulama kapsamını paylaşır. */
    function addVehicle() {
        const name = document.getElementById('new-vehicle-name')?.value.trim();
        const odo = readDistInput('new-vehicle-odo') || 0;
        const tank = readVolInput('new-vehicle-tank') || 50;
        const fuel = document.getElementById('new-vehicle-fuel')?.value || 'Benzin';

        if (!name) {
            showToast('Lütfen araç adı girin');
            return;
        }

        const newV = {
            id: 'v' + Date.now(),
            name: name,
            odometer: odo,
            fuelType: fuel,
            tankCapacity: tank,
            icon: newVehicleIcon,
            color: newVehicleColor
        };

        state.vehicles.push(newV);
        state.activeVehicleId = newV.id;
        saveState();
        document.getElementById('new-vehicle-name').value = '';
        document.getElementById('new-vehicle-odo').value = '';
        document.getElementById('new-vehicle-tank').value = '';
        newVehicleIcon = 'car'; newVehicleColor = 'slate'; renderNewVehicleIconBtn();
        renderAll();
        showToast('Araç eklendi');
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
        state.activeVehicleId = id;
        saveState();
        renderAll();
        showToast('Aktif araç değiştirildi');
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
        const v = state.vehicles.find(item => item.id === id);
        if (!v) return;
        v.name = document.getElementById('edit-vehicle-name').value.trim() || v.name;
        v.odometer = readDistInput('edit-vehicle-odo') || v.odometer;
        v.tankCapacity = readVolInput('edit-vehicle-tank') || v.tankCapacity;
        v.fuelType = document.getElementById('edit-vehicle-fuel').value;
        v.icon = editVehicleIcon;
        v.color = editVehicleColor;
        saveState();
        document.getElementById('edit-vehicle-modal').classList.add('hidden');
        renderAll();
        showToast('Araç bilgileri güncellendi');
    }

    function deleteVehicle() {
        const id = document.getElementById('edit-vehicle-id').value;
        const v = state.vehicles.find(item => item.id === id);
        if (!v) return;
        const isLast = state.vehicles.length === 1;
        const message = isLast
            ? `"${v.name}" ve ona bağlı tüm dolum/gider/gezi/bakım kayıtları silinecek. Uygulamayı kullanmaya devam edebilmeniz için boş bir “Aracım” kaydı oluşturulacak. Emin misiniz?`
            : `"${v.name}" ve ona bağlı tüm dolum/gider/gezi/bakım kayıtları silinecek. Emin misiniz?`;
        if (!confirm(message)) return;
        const removedRefuels = state.refuels.filter(r => r.vehicleId === id);
        const photoIds = collectIdbPhotoIds(removedRefuels);
        photoIds.forEach(revokePhotoUrl);
        idbDeletePhotos(photoIds).catch(e => console.warn('Fotoğraflar silinemedi:', e));
        state.vehicles = state.vehicles.filter(item => item.id !== id);
        state.refuels = state.refuels.filter(r => r.vehicleId !== id);
        state.expenses = state.expenses.filter(e => e.vehicleId !== id);
        state.trips = state.trips.filter(t => t.vehicleId !== id);
        state.reminders = state.reminders.filter(r => r.vehicleId !== id);
        state.recurring = state.recurring.filter(r => r.vehicleId !== id);
        if (state.budgets && typeof state.budgets === 'object') delete state.budgets[id];
        if (!state.vehicles.length) {
            const replacementId = 'v' + Date.now();
            state.vehicles = [{ id: replacementId, name: 'Aracım', odometer: 0, fuelType: 'Benzin', tankCapacity: 50, icon: 'car', color: 'slate' }];
            state.activeVehicleId = replacementId;
        } else if (state.activeVehicleId === id || !state.vehicles.some(item => item.id === state.activeVehicleId)) {
            state.activeVehicleId = state.vehicles[0].id;
        }
        saveState();
        document.getElementById('edit-vehicle-modal').classList.add('hidden');
        renderAll();
        showToast(isLast ? 'Araç ve kayıtları silindi; boş araç oluşturuldu' : 'Araç ve kayıtları silindi');
    }

