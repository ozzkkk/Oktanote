/* Oktanote v12.9.39 — Görünür ekranları hedefli çiz */
    // renderAll adı diğer modüller için uyumluluk köprüsüdür: gizli ekranları çizmez.
    const renderViewNames = ['home', 'timeline', 'calculator', 'stats', 'trips', 'reports', 'vehicles', 'maintenance', 'settings', 'drawer-submenu', 'expenses'];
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
        if (nameEl) nameEl.textContent = vehicle.name;
        if (odoEl) odoEl.textContent = fmtDistance(vehicle.odometer, 0);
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
        if (name === 'calculator') { calculateTrip(); return true; }
        if (name === 'vehicles') { renderNewVehicleIconBtn(); renderVehiclesSection(vehicle); return true; }
        if (name === 'expenses') { renderExpensesList(); return true; }
        if (name === 'maintenance') { if (window.YakitMaintenance) window.YakitMaintenance.renderView(); return true; }
        if (!['home', 'timeline', 'stats', 'trips', 'reports'].includes(name)) return true;
        const vRefuels = state.refuels.filter(r => r.vehicleId === vehicle.id);
        if (name === 'timeline') { renderTimelineSection(vRefuels, analyzeConsumption(vRefuels)); return true; }
        if (name === 'trips') { renderTripsSection(state.trips.filter(t => t.vehicleId === vehicle.id)); return true; }
        const vExpenses = state.expenses.filter(e => e.vehicleId === vehicle.id);
        if (name === 'home') { renderHomeSection(vehicle, vRefuels, vExpenses); return true; }
        const analysis = analyzeConsumption(vRefuels);
        if (name === 'stats') renderStatsSection(vehicle, vRefuels, vExpenses, state.trips.filter(t => t.vehicleId === vehicle.id), analysis);
        else renderReportsSection(vehicle, vRefuels, vExpenses, analysis);
        return true;
    }
    function renderHomeSection(vehicle, vRefuels, vExpenses) {
        if (window.YakitSettingsUI) window.YakitSettingsUI.renderReminder();
        if (window.YakitMaintenance) window.YakitMaintenance.renderHome();
        if (window.YakitBudget) { try { window.YakitBudget.renderHome(); } catch (e) { console.error('Bütçe çizilemedi:', e); } }
        const homeRefuelCount = document.getElementById('home-refuel-count');
        const homeRefuelsList = document.getElementById('home-refuels-list');
        if (homeRefuelCount) homeRefuelCount.textContent = `${vRefuels.length} kayıt`;
        if (homeRefuelsList) {
            const sortedRefuels = [...vRefuels].sort(compareRefuelsDesc);
            const totalCount = sortedRefuels.length;
            const latestRefuels = sortedRefuels.slice(0, 1);
            homeRefuelsList.innerHTML = latestRefuels.map((r, idx) => {
                const seqNum = totalCount - idx;
                const prev = sortedRefuels[idx + 1];
                let kmDiffText = '';
                if (prev && r.odometer > prev.odometer) {
                    kmDiffText = ` (+${fmtDistance(r.odometer - prev.odometer, 0)})`;
                }
                return `
                    <div class="bg-white rounded-2xl p-4 shadow-sm border border-slate-100 space-y-3">
                        <div class="flex items-center justify-between">
                            <div>
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="text-[10px] font-bold bg-slate-200 text-slate-700 px-2 py-0.5 rounded-md">#${seqNum}</span>
                                    <span class="inline-block bg-blue-100 text-blue-800 text-[10px] font-bold px-2 py-0.5 rounded-md uppercase tracking-wider">${escapeHtml(vehicle.fuelType)}</span>
                                </div>
                                <div class="flex items-center gap-2">
                                    <span class="text-xl font-bold text-slate-800">${formatCurrency(r.pricePerLiter)}</span>
                                    <span class="text-xs font-semibold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">${r.liters.toFixed(2).replace('.', ',')} L</span>
                                </div>
                            </div>
                            <div class="text-right">
                                <div class="text-xs font-bold text-slate-800">${formatCurrency(r.totalCost)}</div>
                                <div class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(fmtDate(r.date))} · ${fmtDistance(r.odometer, 0)}<span class="text-emerald-600 font-semibold">${kmDiffText}</span></div>
                            </div>
                        </div>
                        <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                            <span><i class="fa-solid fa-location-dot text-rose-400 mr-1"></i>${escapeHtml(r.station || 'Belirtilmedi')}</span>
                            <div class="flex items-center gap-2">
                                ${r.weather ? `<span class="text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">${escapeHtml(r.weather)}</span>` : ''}
                                <span class="font-medium text-slate-700">${escapeHtml(r.note || '')}</span>
                            </div>
                        </div>
                    </div>
                `;
            }).join('') || '<div class="bg-white rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-100">Henüz yakıt dolumu eklenmedi.</div>';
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
        const timelineCountEl = document.getElementById('timeline-count');
        const timelineListEl = document.getElementById('timeline-list');
        // v11.1: arama / filtre / sıralama / sayfalama
        const sortedAllTimeline = [...vRefuels].sort(compareRefuelsDesc);
        const prevMapTimeline = new Map(sortedAllTimeline.map((r, i) => [r.id, sortedAllTimeline[i + 1]]));
        const seqMapTimeline = new Map(sortedAllTimeline.map((r, i) => [r.id, sortedAllTimeline.length - i]));
        const tlBrowse = window.YakitBrowse
            ? window.YakitBrowse.applyRefuels(sortedAllTimeline)
            : { items: sortedAllTimeline, shown: sortedAllTimeline.length, filtered: sortedAllTimeline.length, total: sortedAllTimeline.length, hasMore: false, active: false };
        if (timelineCountEl) timelineCountEl.textContent = tlBrowse.active ? `${tlBrowse.filtered} / ${vRefuels.length} kayıt` : `${vRefuels.length} kayıt`;
        if (window.YakitBrowse) {
            const fuels = [...new Set(vRefuels.map(r => r.fuelType).filter(Boolean))].sort();
            window.YakitBrowse.render('timeline', tlBrowse, fuels, []);
        }
        if (timelineListEl) {
            const sortedRefuelsTimeline = tlBrowse.items;
            timelineListEl.innerHTML = sortedRefuelsTimeline.map((r, i) => {
                const prev = prevMapTimeline.get(r.id);
                const isFull = r.fullTank !== false;
                const iv = consByEndId.get(r.id);
                let consText;
                if (!isFull) {
                    consText = '<span class="text-[11px] font-semibold text-amber-600 bg-amber-50 px-2.5 py-1 rounded-md shrink-0">Kısmi dolum</span>';
                } else if (iv) {
                    consText = `<span class="text-[11px] font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-md shrink-0">${fmtConsumption(iv.l100, 1)}</span>`;
                } else if (r.id === consumptionAnalysis.firstFullId) {
                    consText = '<span class="text-[11px] font-medium text-slate-400">İlk tam dolum</span>';
                } else {
                    consText = '<span class="text-[11px] font-medium text-slate-400">Tam dolum</span>';
                }
                let kmDiffText = '';
                if (prev && r.odometer > prev.odometer) {
                    kmDiffText = ` (+${fmtDistance(r.odometer - prev.odometer, 0)})`;
                }
                const isMenuOpen = openTimelineMenuId === r.id;
                const safeId = escapeHtml(r.id); // data-* özniteliğinde kullanılır
                return `
                    <div class="bg-white rounded-2xl p-3.5 shadow-sm border border-slate-100 space-y-2.5 relative">
                        <div class="flex justify-between items-start gap-2">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <div class="w-9 h-9 rounded-full bg-slate-800 text-white flex items-center justify-center font-bold text-xs shrink-0">
                                    #${seqMapTimeline.get(r.id)}
                                </div>
                                <div class="min-w-0">
                                    <div class="font-bold text-slate-800 text-sm truncate">Dolum · ${Number(r.liters || 0).toFixed(2).replace('.', ',')} L</div>
                                    <div class="text-[11px] text-slate-400 truncate">${escapeHtml(fmtDate(r.date))} ${escapeHtml(r.time || '')} · ${fmtDistance(r.odometer, 0)}<span class="text-emerald-600 font-semibold">${kmDiffText}</span></div>
                                </div>
                            </div>
                            <div class="flex items-start gap-1.5 shrink-0">
                                <div class="text-right">
                                    <div class="font-bold text-slate-800 text-sm">${formatCurrency(r.totalCost)}</div>
                                    <div class="text-[11px] text-slate-400">${formatCurrency(r.pricePerLiter)}/L</div>
                                </div>
                                <div class="relative">
                                    <button type="button" data-rid="${safeId}" data-app-action="toggletimelinemenu-1" class="w-7 h-7 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700 transition -mr-1">
                                        <i class="fa-solid fa-ellipsis-vertical text-xs"></i>
                                    </button>
                                    ${isMenuOpen ? `
                                        <div data-app-action="event-stoppropagation-1" class="absolute right-0 top-8 w-32 bg-white rounded-xl shadow-lg border border-slate-200/80 py-1 z-30 text-xs overflow-hidden">
                                            <button type="button" data-rid="${safeId}" data-app-action="openeditrefuelmodal-1" class="w-full px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 font-medium transition">
                                                <i class="fa-solid fa-pen text-[11px] text-slate-500 w-3.5"></i>
                                                <span>Düzenle</span>
                                            </button>
                                            <button type="button" data-rid="${safeId}" data-app-action="deleterefuelrecord-1" class="w-full px-3.5 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2 font-medium transition">
                                                <i class="fa-solid fa-trash text-[11px] w-3.5"></i>
                                                <span>Sil</span>
                                            </button>
                                        </div>
                                    ` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                            <span class="truncate max-w-[140px]"><i class="fa-solid fa-location-dot text-rose-400 mr-1"></i>${escapeHtml(r.station || 'Belirtilmedi')}</span>
                            <div class="flex items-center gap-2 ml-auto">
                                ${r.weather ? `<span class="bg-slate-100 px-2 py-0.5 rounded-md">${escapeHtml(r.weather)}</span>` : ''}
                                ${consText}
                            </div>
                        </div>
                    </div>
                `;
            }).join('') || (tlBrowse.active
                ? '<div class="text-center text-xs text-slate-400 py-8">Filtreye uyan kayıt yok. Filtreleri temizleyebilirsiniz.</div>'
                : '<div class="text-center text-xs text-slate-400 py-8">Henüz kayıt bulunmuyor.</div>');
        }

    }
    function renderStatsSection(vehicle, vRefuels, vExpenses, vTrips, consumptionAnalysis) {
        if (window.YakitCharts) {
            try { window.YakitCharts.render({ refuels: vRefuels, expenses: vExpenses, intervals: consumptionAnalysis.intervals }); }
            catch (e) { console.error('Grafik çizilemedi:', e); }
        }
        const totalSpent = vRefuels.reduce((sum, r) => sum + r.totalCost, 0) + vExpenses.reduce((sum, e) => sum + e.amount, 0);
        const thisMonthRefuels = vRefuels.filter(r => (r.date || '').startsWith(thisMonthKey()));
        const thisYearRefuels = vRefuels.filter(r => (r.date || '').startsWith(todayKey().slice(0, 4)));
        const currentYearStr = String(new Date().getFullYear());
        const lastYearStr = String(new Date().getFullYear() - 1);
        const nowMonthStr = thisMonthKey();
        // Ayın 31'inde setMonth taşmasını önlemek için ayın 1'i üzerinden hesapla
        const lastMonthStr = lastMonthKey();

        const thisYearAll = [...vRefuels.filter(r => (r.date || '').startsWith(currentYearStr)), ...vExpenses.filter(e => (e.date || '').startsWith(currentYearStr))];
        const lastYearAll = [...vRefuels.filter(r => (r.date || '').startsWith(lastYearStr)), ...vExpenses.filter(e => (e.date || '').startsWith(lastYearStr))];
        const thisMonthAll = [...vRefuels.filter(r => (r.date || '').startsWith(nowMonthStr)), ...vExpenses.filter(e => (e.date || '').startsWith(nowMonthStr))];
        const lastMonthAll = [...vRefuels.filter(r => (r.date || '').startsWith(lastMonthStr)), ...vExpenses.filter(e => (e.date || '').startsWith(lastMonthStr))];

        const costYearVal = thisYearAll.reduce((s, x) => s + (x.totalCost || x.amount || 0), 0);
        const costLastYearVal = lastYearAll.reduce((s, x) => s + (x.totalCost || x.amount || 0), 0);
        const costMonthVal = thisMonthAll.reduce((s, x) => s + (x.totalCost || x.amount || 0), 0);
        const costLastMonthVal = lastMonthAll.reduce((s, x) => s + (x.totalCost || x.amount || 0), 0);

        const statCostYear = document.getElementById('stat-cost-year');
        const statCostLastYear = document.getElementById('stat-cost-last-year');
        const statCostMonth = document.getElementById('stat-cost-month');
        const statCostLastMonth = document.getElementById('stat-cost-last-month');
        if (statCostYear) statCostYear.textContent = formatCurrency(costYearVal);
        if (statCostLastYear) statCostLastYear.textContent = formatCurrency(costLastYearVal);
        if (statCostMonth) statCostMonth.textContent = formatCurrency(costMonthVal);
        if (statCostLastMonth) statCostLastMonth.textContent = formatCurrency(costLastMonthVal);

        const maxInvoiceEl = document.getElementById('stat-max-invoice');
        const minInvoiceEl = document.getElementById('stat-min-invoice');
        if (vRefuels.length > 0) {
            const maxR = [...vRefuels].reduce((max, r) => r.totalCost > max.totalCost ? r : max, vRefuels[0]);
            const minR = [...vRefuels].reduce((min, r) => r.totalCost < min.totalCost ? r : min, vRefuels[0]);
            if (maxInvoiceEl) maxInvoiceEl.textContent = formatCurrency(maxR.totalCost);
            if (minInvoiceEl) minInvoiceEl.textContent = formatCurrency(minR.totalCost);
        } else {
            if (maxInvoiceEl) maxInvoiceEl.textContent = '₺0,00';
            if (minInvoiceEl) minInvoiceEl.textContent = '₺0,00';
        }

        const bestPriceEl = document.getElementById('stat-best-price');
        const worstPriceEl = document.getElementById('stat-worst-price');
        if (vRefuels.length > 0) {
            const bestP = Math.min(...vRefuels.map(r => r.pricePerLiter));
            const worstP = Math.max(...vRefuels.map(r => r.pricePerLiter));
            if (bestPriceEl) bestPriceEl.textContent = (window.YakitSettings ? window.YakitSettings.pricePerVolume(bestP) : formatCurrency(bestP)) + '/' + volLabel();
            if (worstPriceEl) worstPriceEl.textContent = (window.YakitSettings ? window.YakitSettings.pricePerVolume(worstP) : formatCurrency(worstP)) + '/' + volLabel();
        } else {
            if (bestPriceEl) bestPriceEl.textContent = '₺0,00';
            if (worstPriceEl) worstPriceEl.textContent = '₺0,00';
        }

        const statCostPerKm = document.getElementById('stat-cost-per-km');
        const bestCostKmEl = document.getElementById('stat-best-cost-km');
        const worstCostKmEl = document.getElementById('stat-worst-cost-km');

        let totalKmCovered = 0;
        if (vRefuels.length >= 2) {
            const sorted = [...vRefuels].sort(compareRefuelsAsc);
            totalKmCovered = sorted[sorted.length - 1].odometer - sorted[0].odometer;
        }
        const overallCostPerKm = totalKmCovered > 0 ? totalSpent / totalKmCovered : 0;
        if (statCostPerKm) statCostPerKm.textContent = formatCurrency(overallCostPerKm);

        // Km başına maliyet: tam depolar arası geçerli aralıklardan (kısmi dolumlar dahil edilerek)
        const costPerKmList = consumptionAnalysis.intervals.map(iv => iv.costPerKm);
        if (costPerKmList.length > 0) {
            const bestCPK = Math.min(...costPerKmList);
            const worstCPK = Math.max(...costPerKmList);
            if (bestCostKmEl) bestCostKmEl.textContent = formatCurrency(bestCPK) + ' /' + distLabel();
            if (worstCostKmEl) worstCostKmEl.textContent = formatCurrency(worstCPK) + ' /' + distLabel();
        } else {
            if (bestCostKmEl) bestCostKmEl.textContent = '₺0,00 /km';
            if (worstCostKmEl) worstCostKmEl.textContent = '₺0,00 /km';
        }

        const avgDailyCostEl = document.getElementById('stat-avg-daily-cost');
        const avgMonthlyCostEl = document.getElementById('stat-avg-monthly-cost');
        if (vRefuels.length >= 2) {
            const sorted = [...vRefuels].sort(compareRefuelsAsc);
            const firstDate = parseDateKey(sorted[0].date);
            const lastDate = parseDateKey(sorted[sorted.length - 1].date);
            const diffDays = Math.max(1, Math.round((lastDate - firstDate) / (1000 * 60 * 60 * 24)));
            const dailyCost = totalSpent / diffDays;
            const monthlyCost = dailyCost * 30;

            if (avgDailyCostEl) avgDailyCostEl.textContent = formatCurrency(dailyCost);
            if (avgMonthlyCostEl) avgMonthlyCostEl.textContent = formatCurrency(monthlyCost);
        } else {
            if (avgDailyCostEl) avgDailyCostEl.textContent = '₺0,00';
            if (avgMonthlyCostEl) avgMonthlyCostEl.textContent = '₺0,00';
        }

        const yearLiters = thisYearRefuels.reduce((s, r) => s + r.liters, 0);
        const monthLiters = thisMonthRefuels.reduce((s, r) => s + r.liters, 0);

        const statYearRefuels = document.getElementById('stat-year-refuels');
        const statYearLiters = document.getElementById('stat-year-liters');
        const statMonthRefuels = document.getElementById('stat-month-refuels');
        const statMonthLiters = document.getElementById('stat-month-liters');
        const statSpentEl = document.getElementById('stat-total-spent');

        if (statYearRefuels) statYearRefuels.textContent = `${thisYearRefuels.length} dolum`;
        if (statYearLiters) statYearLiters.textContent = fmtVolume(yearLiters, 1);
        if (statMonthRefuels) statMonthRefuels.textContent = `${thisMonthRefuels.length} dolum`;
        if (statMonthLiters) statMonthLiters.textContent = fmtVolume(monthLiters, 1);
        if (statSpentEl) statSpentEl.textContent = formatCurrency(totalSpent);

        const minRefuelEl = document.getElementById('stat-min-refuel');
        const maxRefuelEl = document.getElementById('stat-max-refuel');
        if (vRefuels.length > 0) {
            const minR = [...vRefuels].reduce((min, r) => r.liters < min.liters ? r : min, vRefuels[0]);
            const maxR = [...vRefuels].reduce((max, r) => r.liters > max.liters ? r : max, vRefuels[0]);
            if (minRefuelEl) minRefuelEl.textContent = `${fmtVolume(minR.liters, 1)} / ${formatCurrency(minR.totalCost)}`;
            if (maxRefuelEl) maxRefuelEl.textContent = `${fmtVolume(maxR.liters, 1)} / ${formatCurrency(maxR.totalCost)}`;
        } else {
            if (minRefuelEl) minRefuelEl.textContent = '0 ' + volLabel() + ' / ' + formatCurrency(0);
            if (maxRefuelEl) maxRefuelEl.textContent = '0 ' + volLabel() + ' / ' + formatCurrency(0);
        }

        const avgDailyEl = document.getElementById('stat-avg-daily-km');
        const avgMonthlyEl = document.getElementById('stat-avg-monthly-km');

        const avgConsEl = document.getElementById('stat-avg-consumption');
        const bestConsEl = document.getElementById('stat-best-consumption');
        const worstConsEl = document.getElementById('stat-worst-consumption');

        // Tüketim istatistikleri: yalnızca tam depolar arası geçerli aralıklar
        const consumptions = consumptionAnalysis.intervals.map(iv => iv.l100);

        if (consumptions.length > 0) {
            const avgC = consumptions.reduce((a, b) => a + b, 0) / consumptions.length;
            const bestC = Math.min(...consumptions);
            const worstC = Math.max(...consumptions);

            if (avgConsEl) avgConsEl.textContent = fmtConsumption(avgC, 1);
            if (bestConsEl) bestConsEl.textContent = fmtConsumption(bestC, 1);
            if (worstConsEl) worstConsEl.textContent = fmtConsumption(worstC, 1);
        } else {
            if (avgConsEl) avgConsEl.textContent = '0,0 ' + consLabel();
            if (bestConsEl) bestConsEl.textContent = '0,0 ' + consLabel();
            if (worstConsEl) worstConsEl.textContent = '0,0 ' + consLabel();
        }

        const chronologicalRefuels = [...vRefuels].sort(compareRefuelsAsc);
        const nowObj = new Date();
        const curYear = nowObj.getFullYear();
        const prevYear = curYear - 1;
        const curMonthStr = thisMonthKey();
        const prevMonthStr = lastMonthKey();

        let calcTotalDist = 0;
        let distThisYear = 0;
        let distLastYear = 0;
        let distThisMonth = 0;
        let distLastMonth = 0;

        if (chronologicalRefuels.length >= 2) {
            for (let i = 1; i < chronologicalRefuels.length; i++) {
                const pRef = chronologicalRefuels[i - 1];
                const cRef = chronologicalRefuels[i];
                const delta = cRef.odometer - pRef.odometer;
                if (delta > 0) {
                    calcTotalDist += delta;
                    const rYear = parseDateKey(cRef.date).getFullYear();
                    const rMonthStr = (cRef.date || '').slice(0, 7);

                    if (rYear === curYear) distThisYear += delta;
                    if (rYear === prevYear) distLastYear += delta;
                    if (rMonthStr === curMonthStr) distThisMonth += delta;
                    if (rMonthStr === prevMonthStr) distLastMonth += delta;
                }
            }
        } else if (vTrips.length > 0) {
            vTrips.forEach(t => {
                const tDist = t.distance || 0;
                const tDateStr = t.startDate || t.date || '';
                const tYear = tDateStr ? parseDateKey(tDateStr).getFullYear() : curYear;
                const tMonthStr = tDateStr.slice(0, 7);

                calcTotalDist += tDist;
                if (tYear === curYear) distThisYear += tDist;
                if (tYear === prevYear) distLastYear += tDist;
                if (tMonthStr === curMonthStr) distThisMonth += tDist;
                if (tMonthStr === prevMonthStr) distLastMonth += tDist;
            });
        }

        const statTotalDistEl = document.getElementById('stat-total-dist');
        const statLastOdoEl = document.getElementById('stat-last-odo');
        const statDistThisYearEl = document.getElementById('stat-dist-this-year');
        const statDistLastYearEl = document.getElementById('stat-dist-last-year');
        const statDistThisMonthEl = document.getElementById('stat-dist-this-month');
        const statDistLastMonthEl = document.getElementById('stat-dist-last-month');

        if (statTotalDistEl) statTotalDistEl.textContent = fmtDistance(calcTotalDist, 0);
        if (statLastOdoEl) statLastOdoEl.textContent = fmtDistance(vehicle.odometer, 0);
        if (statDistThisYearEl) statDistThisYearEl.textContent = fmtDistance(distThisYear, 0);
        if (statDistLastYearEl) statDistLastYearEl.textContent = fmtDistance(distLastYear, 0);
        if (statDistThisMonthEl) statDistThisMonthEl.textContent = fmtDistance(distThisMonth, 0);
        if (statDistLastMonthEl) statDistLastMonthEl.textContent = fmtDistance(distLastMonth, 0);

        if (vRefuels.length >= 2) {
            const sorted = [...vRefuels].sort(compareRefuelsAsc);
            const firstDate = parseDateKey(sorted[0].date);
            const lastDate = parseDateKey(sorted[sorted.length - 1].date);
            const diffDays = Math.max(1, Math.round((lastDate - firstDate) / (1000 * 60 * 60 * 24)));
            const totalKm = sorted[sorted.length - 1].odometer - sorted[0].odometer;
            const dailyKm = totalKm / diffDays;
            const monthlyKm = dailyKm * 30;

            if (avgDailyEl) avgDailyEl.textContent = fmtDistance(dailyKm, 0);
            if (avgMonthlyEl) avgMonthlyEl.textContent = fmtDistance(monthlyKm, 0);
        } else {
            if (avgDailyEl) avgDailyEl.textContent = '0 km';
            if (avgMonthlyEl) avgMonthlyEl.textContent = '0 km';
        }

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
                        <div class="flex items-start justify-between">
                            <div>
                                <div class="flex items-center gap-2">
                                    <span class="font-bold text-slate-800 text-sm">${escapeHtml(t.title || `${t.start} → ${t.end}`)}</span>
                                    ${t.category ? `<span class="text-[10px] font-semibold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md">${escapeHtml(t.category)}</span>` : ''}
                                </div>
                                <div class="text-xs text-slate-600 mt-1">${escapeHtml(t.start)} → ${escapeHtml(t.end)}</div>
                            </div>
                            <span class="font-bold text-sm text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl">${fmtDistance(t.distance, 0)}</span>
                        </div>
                        <div class="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                            <span>${escapeHtml(t.startDate || t.date || '')} ${escapeHtml(t.startTime || '')} → ${escapeHtml(t.endTime || '')}</span>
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
            try { window.YakitAdvancedReports.render({ vehicle: vehicle, refuels: vRefuels, expenses: vExpenses, intervals: consumptionAnalysis.intervals }); }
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
        if (vehiclesListEl) {
            vehiclesListEl.innerHTML = state.vehicles.map(v => `
                <div data-vid="${escapeHtml(v.id)}" data-app-action="selectvehicle-1" class="bg-white rounded-2xl p-3.5 shadow-sm border ${v.id === vehicle.id ? 'border-slate-800 ring-1 ring-slate-800' : 'border-slate-100'} flex items-center justify-between cursor-pointer">
                    <div class="flex items-center gap-3">
                        ${window.YakitSettings ? window.YakitSettings.vehicleAvatarHtml(v, 'w-9 h-9 text-sm') : `<div class="w-9 h-9 rounded-full bg-slate-800 text-white font-bold flex items-center justify-center text-sm">${escapeHtml(v.name.charAt(0).toUpperCase())}</div>`}
                        <div>
                            <div class="font-bold text-slate-800 text-sm">${escapeHtml(v.name)}</div>
                            <div class="text-[11px] text-slate-500">${fmtDistance(v.odometer, 0)} · ${escapeHtml(v.fuelType)}${v.tankCapacity ? ` · ${fmtVolume(v.tankCapacity, 0)} depo` : ''}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-2">
                        <button type="button" data-vid="${escapeHtml(v.id)}" data-app-action="event-stoppropagation-2" title="Düzenle" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition">
                            <i class="fa-solid fa-pen text-xs"></i>
                        </button>
                        ${v.id === vehicle.id ? '<i class="fa-solid fa-circle-check text-slate-800"></i>' : ''}
                    </div>
                </div>
            `).join('');
        }

    }

    window.addEventListener('beforeprint', () => renderSection('reports', { forPrint: true }));
