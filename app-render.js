/* Oktanote v12.9.40 — Görünür ekranları hedefli çiz */
    // renderAll adı diğer modüller için uyumluluk köprüsüdür: gizli ekranları çizmez.
    const renderViewNames = ['home', 'timeline', 'calculator', 'stats', 'summary', 'trips', 'reports', 'vehicles', 'maintenance', 'settings', 'drawer-submenu', 'expenses', 'map'];
    function currentRenderView() {
        return renderViewNames.find(name => {
            const view = document.getElementById('view-' + name);
            return view && !view.classList.contains('hidden');
        }) || 'home';
    }
    function renderAll() {
        const vehicle = getActiveVehicle();
        if (!vehicle) return;
        const avatarEl = document.getElementById('active-vehicle-avatar');
        const nameEl = document.getElementById('active-vehicle-name');
        const odoEl = document.getElementById('active-vehicle-odo');
        if (avatarEl) {
            if (window.YakitSettings) {
                const col = window.YakitSettings.vehicleColor(vehicle);
                avatarEl.style.background = col.bg;
                avatarEl.innerHTML = '<i class="fa-solid fa-' + window.YakitSettings.vehicleIcon(vehicle) + ' text-sm"></i>';
            } else {
                avatarEl.textContent = vehicle.name.charAt(0).toUpperCase();
            }
        }
        if (avatarEl && vehicle.profilePhoto && window.OktanoteVehiclePhotos) {
            const img=document.createElement('img'); img.className='vehicle-profile-image hidden'; img.alt=''; img.dataset.vehicleProfile=vehicle.id; avatarEl.classList.add('vehicle-profile-wrap'); avatarEl.appendChild(img); window.OktanoteVehiclePhotos.hydrate(avatarEl);
        }
        if (nameEl) nameEl.textContent = vehicle.name;
        if (odoEl) odoEl.textContent = fmtDistance(vehicle.odometer, 0);
        const compactSelector = document.getElementById('compact-vehicle-select');
        if (compactSelector) {
            compactSelector.replaceChildren(...state.vehicles.map(v => {
                const option = document.createElement('option');
                option.value = v.id;
                option.textContent = v.name;
                return option;
            }));
            compactSelector.value = vehicle.id;
        }
        // Ortak üst bilgi ve formların birim etiketleri her görünümde güncel olmalı.
        updateUnitLabels();
        renderSection(currentRenderView());
    }
    function renderSection(name, options) {
        // Gizli görünüm bir sonraki açılışta güncel verilerden yeniden çizilir.
        // Yazdırma istisnasında rapor görünmese bile baskı içeriği hazırlanır.
        if (name !== currentRenderView() && !(options && options.forPrint && name === 'reports')) return false;
        const vehicle = getActiveVehicle();
        if (!vehicle) return false;
        if (name === 'map') { if (window.OktanoteBrowseMap) window.OktanoteBrowseMap.render({refuels:state.refuels,vehicleId:vehicle.id}); return true; }
        if (name === 'calculator') { seedTripCalculator(vehicle); calculateTrip(); return true; }
        if (name === 'vehicles') { renderNewVehicleIconBtn(); renderVehiclesSection(vehicle); return true; }
        if (name === 'expenses') { renderExpensesList(); return true; }
        if (name === 'maintenance') { if (window.YakitMaintenance) window.YakitMaintenance.renderView(); return true; }
        if (!['home', 'timeline', 'stats', 'summary', 'trips', 'reports'].includes(name)) return true;
        const vRefuels = state.refuels.filter(r => r.vehicleId === vehicle.id);
        if (name === 'timeline') { renderTimelineSection(vRefuels, analyzeConsumption(vRefuels)); return true; }
        if (name === 'trips') { renderTripsSection(state.trips.filter(t => t.vehicleId === vehicle.id)); return true; }
        const vExpenses = state.expenses.filter(e => e.vehicleId === vehicle.id);
        if (name === 'home') { renderHomeSection(vehicle, vRefuels, vExpenses); return true; }
        const analysis = analyzeConsumption(vRefuels);
        if (name === 'summary') { if(window.OktanoteSummary) window.OktanoteSummary.render({vehicle:vehicle,refuels:vRefuels,expenses:vExpenses,intervals:analysis.intervals}); }
        else if (name === 'stats') renderStatsSection(vehicle, vRefuels, vExpenses, state.trips.filter(t => t.vehicleId === vehicle.id), analysis);
        else renderReportsSection(vehicle, vRefuels, vExpenses, analysis);
        return true;
    }
    function renderHomeSection(vehicle, vRefuels, vExpenses) {
        if (window.YakitSettingsUI) window.YakitSettingsUI.renderReminder();
        if (window.YakitMaintenance) window.YakitMaintenance.renderHome();
        if (window.OktanoteExpenses) window.OktanoteExpenses.renderDue('expense-due-home');
        if (window.YakitBudget) { try { window.YakitBudget.renderHome(); } catch (e) { console.error('Bütçe çizilemedi:', e); } }
        const homeRefuelCount = document.getElementById('home-refuel-count');
        const homeRefuelsList = document.getElementById('home-refuels-list');
        if (homeRefuelCount) homeRefuelCount.textContent = `${vRefuels.length} kayıt`;
        if (homeRefuelsList) {
            const latest = [...vRefuels].sort(compareRefuelsDesc)[0];
            const intervals = analyzeConsumption(vRefuels).intervals;
            const avg = intervals.length ? intervals.reduce((sum, item) => sum + item.l100, 0) / intervals.length : null;
            const last = intervals.length ? intervals[intervals.length - 1].l100 : null;
            const price = latest && Number.isFinite(Number(latest.pricePerLiter)) && Number(latest.pricePerLiter) > 0
                ? (window.YakitSettings ? window.YakitSettings.pricePerVolume(latest.pricePerLiter) : formatCurrency(latest.pricePerLiter)) + ' / ' + volLabel()
                : '—';
            const age = latest && latest.date ? window.OktanoteDate.daysBetween(latest.date, todayKey()) : NaN;
            const ageText = Number.isFinite(age) && age >= 0 ? (age === 0 ? 'Bugün' : age === 1 ? 'Dün' : age + ' gün önce') : '';
            const fuelName = (latest && latest.fuelType) || vehicle.fuelType || 'Yakıt';
            homeRefuelsList.innerHTML = `
                <div class="home-summary-card home-fuel-card">
                    <div class="home-fuel-type">${escapeHtml(fuelName)}</div>
                    <dl class="home-summary-rows">
                        <div><dt>Ortalama yakıt tüketimi</dt><dd>${avg === null ? '—' : escapeHtml(fmtConsumption(avg, 1))}</dd></div>
                        <div><dt>Son yakıt tüketimi</dt><dd>${last === null ? '—' : escapeHtml(fmtConsumption(last, 1))}</dd></div>
                        <div><dt>Son yakıt fiyatı</dt><dd>${escapeHtml(price)}</dd></div>
                    </dl>
                    <div class="home-fuel-footer">
                        <span>${latest ? escapeHtml(fmtDate(latest.date)) : 'Henüz yakıt dolumu yok'}</span>
                        <span>${escapeHtml(ageText)}</span>
                    </div>
                </div>`;
        }

        const nowMonth = thisMonthKey();
        const prevMonth = lastMonthKey();

        const thisMonthRefuels = vRefuels.filter(r => (r.date || '').startsWith(nowMonth));
        const lastMonthRefuels = vRefuels.filter(r => (r.date || '').startsWith(prevMonth));

        const thisMonthFuel = thisMonthRefuels.reduce((sum, r) => sum + r.totalCost, 0);
        const thisMonthOther = vExpenses
            .filter(e => (e.date || '').startsWith(nowMonth))
            .reduce((sum, e) => sum + e.amount, 0);
        const lastMonthFuel = lastMonthRefuels.reduce((sum, r) => sum + r.totalCost, 0);
        const lastMonthOther = vExpenses
            .filter(e => (e.date || '').startsWith(prevMonth))
            .reduce((sum, e) => sum + e.amount, 0);

        const tmFuelEl = document.getElementById('home-this-month-fuel');
        const tmOtherEl = document.getElementById('home-this-month-other');
        const lmFuelEl = document.getElementById('home-last-month-fuel');
        const lmOtherEl = document.getElementById('home-last-month-other');
        if (tmFuelEl) tmFuelEl.textContent = formatCurrency(thisMonthFuel);
        if (tmOtherEl) tmOtherEl.textContent = formatCurrency(thisMonthOther);
        if (lmFuelEl) lmFuelEl.textContent = formatCurrency(lastMonthFuel);
        if (lmOtherEl) lmOtherEl.textContent = formatCurrency(lastMonthOther);

    }
    function renderTimelineSection(vRefuels, consumptionAnalysis) {
        const consByEndId = new Map(consumptionAnalysis.intervals.map(iv => [iv.endId, iv]));
        const timelineListEl = document.getElementById('timeline-list');
        // v11.1: arama / filtre / sıralama / sayfalama
        const sortedAllTimeline = [...vRefuels].sort(compareRefuelsDesc);
        const prevMapTimeline = new Map(sortedAllTimeline.map((r, i) => [r.id, sortedAllTimeline[i + 1]]));
        const tlBrowse = window.YakitBrowse
            ? window.YakitBrowse.applyRefuels(sortedAllTimeline)
            : { items: sortedAllTimeline, shown: sortedAllTimeline.length, filtered: sortedAllTimeline.length, total: sortedAllTimeline.length, hasMore: false, active: false };
        if (window.YakitBrowse) {
            const fuels = [...new Set(vRefuels.map(r => r.fuelType).filter(Boolean))].sort();
            window.YakitBrowse.render('timeline', tlBrowse, fuels, []);
        }
        if (timelineListEl) {
            const sortedRefuelsTimeline = tlBrowse.items;
            timelineListEl.innerHTML = sortedRefuelsTimeline.map(r => {
                const prev = prevMapTimeline.get(r.id);
                const iv = consByEndId.get(r.id);
                const diff = prev && Number(r.odometer) > Number(prev.odometer) ? Number(r.odometer) - Number(prev.odometer) : null;
                const temp = String(r.weather || '').match(/[-+]?\d+(?:[.,]\d+)?\s*°\s*[CF]/i);
                const S = window.YakitSettings;
                const price = Number(r.pricePerLiter) > 0 ? (S ? S.pricePerVolume(r.pricePerLiter) : formatCurrency(r.pricePerLiter)) + ' / ' + volLabel() : '—';
                const costDistance = iv && Number.isFinite(iv.costPerKm) ? formatCurrency(iv.costPerKm * (S ? S.displayToKm(1) : 1)) + ' / ' + distLabel() : '—';
                const consumption = iv && Number.isFinite(iv.l100) ? fmtConsumption(iv.l100, 1) : '—';
                const safeId = escapeHtml(r.id);
                const isMenuOpen = openTimelineMenuId === r.id;
                return `
                    <article class="refuel-card">
                        <div class="refuel-card-head">
                            <div class="refuel-grid refuel-grid-head"><strong>${escapeHtml(fmtDate(r.date) || '—')}</strong><strong>${escapeHtml(fmtDistance(r.odometer, 0))}</strong></div>
                            <div class="refuel-menu-wrap">
                                <button type="button" data-rid="${safeId}" data-app-action="toggletimelinemenu-1" class="refuel-menu-trigger" aria-label="Dolum işlemleri" aria-expanded="${isMenuOpen}"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>
                                ${isMenuOpen ? `<div data-app-action="event-stoppropagation-1" class="refuel-menu-options">
                                    <button type="button" data-rid="${safeId}" data-app-action="refuel-details">Ayrıntılar</button>
                                    <button type="button" data-rid="${safeId}" data-app-action="openeditrefuelmodal-1">Düzenle</button>
                                    <button type="button" data-rid="${safeId}" data-app-action="deleterefuelrecord-1">Sil</button>
                                </div>` : ''}
                            </div>
                        </div>
                        <div class="refuel-grid"><span>${escapeHtml(fmtVolume(r.liters, 2))}</span><span>${escapeHtml(price)}</span></div>
                        <div class="refuel-grid"><span>${escapeHtml(formatCurrency(r.totalCost))}</span><span>${diff === null ? '—' : '+' + escapeHtml(fmtDistance(diff, 0))}</span></div>
                        <div class="refuel-grid refuel-metrics"><span>${escapeHtml(consumption)}</span><span>${escapeHtml(costDistance)}</span></div>
                        <div class="refuel-grid refuel-station"><span><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${escapeHtml(r.station || 'Belirtilmedi')}</span><span>${temp ? escapeHtml(temp[0]) : '—'}</span></div>
                        ${Array.isArray(r.photos) && r.photos.length ? `<button type="button" class="refuel-thumbnail" data-app-action="refuel-stored-photo" data-rid="${safeId}" data-photo-index="0" aria-label="Dolum fotoğrafını büyüt"><img data-refuel-image="${safeId}" data-photo-index="0" alt="Dolum fotoğrafı"><span class="refuel-thumbnail-fallback">Fotoğraf</span></button>` : ''}
                    </article>`;
            }).join('') || (tlBrowse.active
                ? '<div class="text-center text-xs text-slate-400 py-8">Filtreye uyan kayıt yok. Filtreleri temizleyebilirsiniz.</div>'
                : '<div class="text-center text-xs text-slate-400 py-8">Henüz kayıt bulunmuyor.</div>');
            loadRefuelImages(timelineListEl);

        }

    }
    function renderStatsSection(vehicle, vRefuels, vExpenses, vTrips, consumptionAnalysis) {
        if (window.OktanoteStatsCharts) window.OktanoteStatsCharts.render({vehicle:vehicle, refuels:vRefuels, expenses:vExpenses, intervals:consumptionAnalysis.intervals});
    }
    function renderTripsSection(vTrips) {
        const tripsListEl = document.getElementById('trips-list');
        // v11.1: gezi arama / filtre / sıralama / sayfalama
        const tripBrowse = window.YakitBrowse
            ? window.YakitBrowse.applyTrips(vTrips)
            : { items: vTrips, shown: vTrips.length, filtered: vTrips.length, total: vTrips.length, hasMore: false, active: false };
        if (window.YakitBrowse) {
            const cats = [...new Set(vTrips.map(t => t.category).filter(Boolean))].sort();
            window.YakitBrowse.render('trips', tripBrowse, [], cats);
        }
        if (tripsListEl) {
            tripsListEl.innerHTML = tripBrowse.items.length
                ? tripBrowse.items.map(t => `
                    <div class="bg-white rounded-2xl p-3.5 shadow-sm border border-slate-100 space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <div class="trip-card-content">
                                <div class="flex items-center gap-2">
                                    <span class="font-bold text-slate-800 text-sm">${escapeHtml(t.title || `${t.start} → ${t.end}`)}</span>
                                    ${t.category ? `<span class="text-[10px] font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">${escapeHtml(t.category)}</span>` : ''}
                                </div>
                                <div class="text-xs text-slate-600 mt-1">${escapeHtml(t.start)} → ${escapeHtml(t.end)}</div>
                            </div>
                            <div class="trip-card-actions">
                                <span class="font-bold text-sm text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl">${fmtDistance(t.distance, 0)}</span>
                                <details class="trip-menu">
                                    <summary aria-label="Gezi işlemleri"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></summary>
                                    <div class="trip-menu-options">
                                        <button type="button" data-app-action="trip-edit" data-tid="${escapeHtml(t.id)}">Düzenle</button>
                                        <button type="button" data-app-action="trip-delete" data-tid="${escapeHtml(t.id)}">Sil</button>
                                        <button type="button" data-app-action="trip-details" data-tid="${escapeHtml(t.id)}">Ayrıntılar</button>
                                    </div>
                                </details>
                            </div>
                        </div>
                        <div class="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                            <span>${escapeHtml(fmtDate(t.startDate || t.date || ''))} ${escapeHtml(t.startTime || '')} → ${escapeHtml(t.endTime || '')}</span>
                            ${t.startOdo !== undefined && t.endOdo !== undefined ? `<span>${fmtDistance(t.startOdo, 0)} - ${fmtDistance(t.endOdo, 0)}</span>` : ''}
                        </div>
                    </div>
                `).join('')
                : (tripBrowse.active
                    ? '<div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-100">Filtreye uyan gezi yok. Filtreleri temizleyebilirsiniz.</div>'
                    : '<div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-100">Henüz kaydedilmiş bir gezi yok.</div>');
        }

    }
    function renderReportsSection(vehicle, vRefuels, vExpenses, consumptionAnalysis) {
        if (window.YakitAdvancedReports) {
            try { window.YakitAdvancedReports.render({ vehicle: vehicle, refuels: vRefuels, expenses: vExpenses, intervals: consumptionAnalysis.intervals, reminders: state.reminders.filter(r => r.vehicleId === vehicle.id) }); }
            catch (e) { console.error('Gelişmiş rapor oluşturulamadı:', e); }
        }
        if (window.YakitStations) { try { window.YakitStations.renderReport(); } catch (e) { console.error('İstasyon raporu çizilemedi:', e); } }
        const totalSpent = vRefuels.reduce((sum, r) => sum + r.totalCost, 0) + vExpenses.reduce((sum, e) => sum + e.amount, 0);
        const totalLiters = vRefuels.reduce((sum, r) => sum + r.liters, 0);
        const reportBox = document.getElementById('report-summary-box');
        if (reportBox) {
            reportBox.innerHTML = `
                <div class="flex justify-between"><span>Araç:</span><strong>${escapeHtml(vehicle.name)}</strong></div>
                <div class="flex justify-between"><span>Güncel Kilometre:</span><strong>${fmtDistance(vehicle.odometer, 0)}</strong></div>
                <div class="flex justify-between"><span>Toplam Dolum Sayısı:</span><strong>${vRefuels.length}</strong></div>
                <div class="flex justify-between"><span>Toplam Yakıt:</span><strong>${fmtVolume(totalLiters, 2)}</strong></div>
                <div class="flex justify-between"><span>Toplam Maliyet:</span><strong>${formatCurrency(totalSpent)}</strong></div>
            `;
        }

        const weekBox = document.getElementById('report-week-box');
        if (weekBox && window.YakitSettings) {
            const range = window.YakitSettings.weekRange(new Date());
            const weekRefuels = vRefuels.filter(r => window.YakitSettings.inWeekRange(r.date, range));
            const weekLiters = weekRefuels.reduce((a, r) => a + (Number(r.liters) || 0), 0);
            const weekCost = weekRefuels.reduce((a, r) => a + (Number(r.totalCost) || 0), 0);
            weekBox.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <span class="font-semibold text-slate-700">Bu hafta</span>
                    <span class="text-[10px] text-slate-400 text-right">${escapeHtml(window.YakitSettings.weekStartLabel())} başlangıçlı · ${fmtDate(range.startKey)} – ${fmtDate(range.endKey)}</span>
                </div>
                <div class="flex justify-between"><span>Dolum sayısı:</span><strong>${weekRefuels.length}</strong></div>
                <div class="flex justify-between"><span>Yakıt:</span><strong>${fmtVolume(weekLiters, 2)}</strong></div>
                <div class="flex justify-between"><span>Dolum maliyeti:</span><strong>${formatCurrency(weekCost)}</strong></div>
            `;
        }

    }
    function renderVehiclesSection(vehicle) {
        const vehiclesListEl = document.getElementById('vehicles-list');
        if (!vehiclesListEl) return;
        vehiclesListEl.innerHTML = state.vehicles.map(v => `
            <article class="vehicle-record bg-white rounded-2xl p-3.5 shadow-sm border ${v.id === vehicle.id ? 'border-slate-800 ring-1 ring-slate-800' : 'border-slate-100'}">
                <div class="vehicle-record-main">
                    <div class="vehicle-profile-wrap">${window.YakitSettings ? window.YakitSettings.vehicleAvatarHtml(v, 'w-10 h-10 text-sm') : ''}${v.profilePhoto ? `<img class="vehicle-profile-image hidden" data-vehicle-profile="${escapeHtml(v.id)}" alt="">` : ''}</div>
                    <div class="vehicle-record-info"><div class="font-bold text-slate-800 text-sm">${escapeHtml(v.name)}</div><div class="text-[11px] text-slate-500">${escapeHtml(fmtDistance(v.odometer,0))} · ${escapeHtml(v.fuelType || '—')}${v.modelYear ? ` · ${escapeHtml(v.modelYear)}` : ''}</div></div>
                    <button type="button" data-vid="${escapeHtml(v.id)}" data-app-action="selectvehicle-1" class="vehicle-select-btn">${v.id === vehicle.id ? 'Seçili' : 'Seç'}</button>
                </div>
                <div class="vehicle-record-actions"><button type="button" data-vid="${escapeHtml(v.id)}" data-app-action="vehicle-detail">Detay</button><button type="button" data-vid="${escapeHtml(v.id)}" data-app-action="event-stoppropagation-2">Düzenle</button><button type="button" data-vid="${escapeHtml(v.id)}" data-app-action="vehicle-delete">Sil</button></div>
            </article>`).join('');
        if(window.OktanoteVehiclePhotos) window.OktanoteVehiclePhotos.hydrate(vehiclesListEl);
    }

    window.addEventListener('beforeprint', () => renderSection('reports', { forPrint: true }));
