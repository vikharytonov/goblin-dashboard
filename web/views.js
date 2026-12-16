function renderHeaderAndKpis() {
  const m = DATA.meta;
  document.getElementById('realm-badge').textContent = m.realm_label;
  document.getElementById('house-badge').textContent = `house_id: ${m.house_id}`;
  document.getElementById('meta-line').innerHTML = `AH Snapshot <span class="font-mono text-foreground">${escHtml(m.snapshot_ts)}</span> · Source: <span class="font-mono">forever-ah.com</span> + Local <span class="font-mono">SavedVariables</span>`;
  updateLastScanLine();
  document.getElementById('history-footer').textContent = `Snapshots tracked: ${m.history_count}`;

  const s = DATA.summary;
  const adj = getAdjustedTotals();
  let deltaHtml = `<span>${DATA.characters.length} Characters</span>`;
  if (s.gold_delta !== null && s.gold_delta !== undefined) {
    if (s.gold_delta > 0) {
      deltaHtml = `<span tabindex="0" data-tooltip="Up ${fmtCoins(s.gold_delta, true).replace(/<[^>]+>/g, '')} vs previous scan" class="inline-flex items-center gap-1 text-emerald-400 font-semibold"><svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg><span>${fmtCoins(s.gold_delta, true)}</span></span>`;
    } else if (s.gold_delta < 0) {
      deltaHtml = `<span tabindex="0" data-tooltip="Down ${fmtCoins(Math.abs(s.gold_delta)).replace(/<[^>]+>/g, '')} vs previous scan" class="inline-flex items-center gap-1 text-red-400 font-semibold"><svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/></svg><span>${fmtCoins(s.gold_delta)}</span></span>`;
    } else {
      deltaHtml = `<span tabindex="0" data-tooltip="No gold change since previous scan" aria-label="Unchanged vs previous scan" class="inline-flex items-center gap-1 text-muted-foreground"><svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg><span>Flat</span></span>`;
    }
  }
  const farmedNote = adj.farmedSavings > 0
    ? `Includes ${fmtCoins(adj.farmedSavings, true)} farmed mats`
    : `~${fmtCoins(adj.adjProfit * 7)}/week after 5% AH cut`;

  const goldTip = 'Total gold held across all tracked characters, read from local Syndicator SavedVariables. Delta compares against your previous scan.';
  const spendTip = s.spend_reason || 'Budget cap is a maximum ceiling. Each craft is also capped at <=4% of daily realm sales (max 60 units) and <=45% of budget so auctions sell fast.';
  const profitTip = 'Projected net profit after the 5% AH cut if all batches sell at listed sell price. ROI = Net Profit / Cash Spend. Toggling mats to Farmed updates both live.';
  const progressTip = 'Tracks checked-off shopping and crafting steps for this snapshot. Saved in your browser and resets automatically on a new scan.';

  const unusedBudget = Math.max(0, s.budget_cap - adj.adjSpend);
  const spendSubline = unusedBudget > 0 && !(s.filter_stats?.hit_budget_cap)
    ? `Cap: ${s.budget_cap_pct}% (${fmtCoins(s.budget_cap)}) · ${fmtCoins(unusedBudget)} unused`
    : `Cap: ${s.budget_cap_pct}% (${fmtCoins(s.budget_cap)})`;

  document.getElementById('kpi-grid').innerHTML = `
    <div class="rounded-lg border bg-card text-card-foreground shadow-sm p-5 space-y-1.5">
      <div class="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span class="inline-flex items-center gap-1.5">
          <span>Liquid Gold</span>
          ${infoTip('Liquid gold info', goldTip)}
        </span>
        ${deltaHtml}
      </div>
      <div class="text-2xl font-bold tabular-nums">${fmtCoins(s.liquid_gold)}</div>
      <p class="text-xs text-muted-foreground">Across ${DATA.characters.length} character${DATA.characters.length === 1 ? '' : 's'}</p>
    </div>

    <div class="rounded-lg border bg-card text-card-foreground shadow-sm p-5 space-y-1.5">
      <div class="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span class="inline-flex items-center gap-1.5">
          <span>Daily Cash Spend</span>
          ${infoTip('Daily cash spend info', spendTip)}
        </span>
        <span class="text-emerald-400 font-semibold">${adj.adjBudgetPct}% of gold</span>
      </div>
      <div class="text-2xl font-bold tabular-nums">${fmtCoins(adj.adjSpend)}</div>
      <p class="text-xs text-muted-foreground">${spendSubline}</p>
    </div>

    <div class="rounded-lg border bg-card text-card-foreground shadow-sm p-5 space-y-1.5">
      <div class="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span class="inline-flex items-center gap-1.5">
          <span>Est. Daily Net Profit</span>
          ${infoTip('Estimated daily net profit info', profitTip)}
        </span>
        <span class="text-emerald-400 font-semibold">+${adj.adjRoi}% ROI</span>
      </div>
      <div class="text-2xl font-bold tabular-nums text-emerald-400">${fmtCoins(adj.adjProfit, true)}</div>
      <p class="text-xs text-muted-foreground">${farmedNote}</p>
    </div>

    <div class="rounded-lg border bg-card text-card-foreground shadow-sm p-5 space-y-1.5">
      <div class="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span class="inline-flex items-center gap-1.5">
          <span>Routine Progress</span>
          ${infoTip('Routine progress info', progressTip)}
        </span>
        <span id="progress-label" class="font-mono text-foreground">0 / 0</span>
      </div>
      <div class="h-2.5 w-full overflow-hidden rounded-full bg-secondary mt-3">
        <div id="progress-bar" role="progressbar" aria-label="Routine progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" class="h-full bg-emerald-500 transition-all duration-300" style="width: 0%"></div>
      </div>
      <p class="text-xs text-muted-foreground pt-1">Check off buys &amp; crafts below</p>
    </div>
  `;

  const tip = document.getElementById('vendor-tip');
  if (s.vendor_savings > 0) {
    tip.classList.remove('hidden');
    tip.innerHTML = `<div class="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300 flex items-start gap-2.5"><svg class="h-4 w-4 shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg><span><strong>Vendor Savings:</strong> Buying vendor mats from NPCs instead of AH saves <strong>${fmtCoins(s.vendor_savings)}</strong> on this batch.</span></div>`;
  } else {
    tip.classList.add('hidden');
    tip.innerHTML = '';
  }

  const budgetNote = document.getElementById('budget-note');
  if (budgetNote) {
    const showUnusedNote = s.budget_cap > 0 && adj.adjSpend < s.budget_cap * 0.85;
    const hitCap = !!s.filter_stats?.hit_budget_cap;
    if (showUnusedNote || hitCap) {
      const headline = hitCap
        ? `Budget cap reached (${fmtCoins(adj.adjSpend)} of ${fmtCoins(s.budget_cap)})`
        : `Why ${fmtCoins(adj.adjSpend)} of your ${fmtCoins(s.budget_cap)} cap (${fmtCoins(unusedBudget)} unused)`;
      const adviceText = s.spend_advice || 'Lower Min Daily Sales or raise Max Crafts in Setup, or unlock higher-tier recipes to deploy more gold.';
      const setupAction = window.location.protocol !== 'file:'
        ? `<button id="budget-adjust-btn" type="button" class="shrink-0 rounded-md border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent transition-colors">Adjust Rules</button>`
        : '';
      budgetNote.dataset.hasNote = '1';
      const isOverview = !document.getElementById('kpi-grid')?.classList.contains('hidden');
      budgetNote.classList.toggle('hidden', !isOverview);
      budgetNote.innerHTML = `
        <div class="rounded-lg border bg-card/70 px-4 py-3 text-xs text-muted-foreground flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="flex items-start gap-2.5 min-w-0">
            <svg class="h-4 w-4 shrink-0 mt-0.5 text-foreground/70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
            <div class="space-y-0.5">
              <p class="text-foreground font-medium">${headline}</p>
              <p>${escHtml(spendTip)} <span class="text-foreground/80">${escHtml(adviceText)}</span></p>
            </div>
          </div>
          ${setupAction}
        </div>
      `;
      const adjustBtn = document.getElementById('budget-adjust-btn');
      if (adjustBtn) {
        adjustBtn.addEventListener('click', () => openSetupModal(3));
      }
    } else {
      budgetNote.dataset.hasNote = '';
      budgetNote.classList.add('hidden');
      budgetNote.innerHTML = '';
    }
  }
}

function updateProgress() {
  const validIds = new Set([
    ...(DATA.shopping || []).map((i) => i.id),
    ...(DATA.crafts || []).map((i) => i.id),
  ]);
  const total = validIds.size;
  let done = 0;
  for (const id of validIds) {
    if (checked[id]) done += 1;
  }
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const lbl = document.getElementById('progress-label');
  const bar = document.getElementById('progress-bar');
  if (lbl) lbl.textContent = `${done} / ${total}`;
  if (bar) {
    bar.style.width = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
  }
}

function toggleCheck(id, checkboxEl = null) {
  checked[id] = !checked[id];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(checked));
  if (checkboxEl) {
    document.querySelectorAll('.row-check-input').forEach((el) => {
      if (el.dataset.checkId === id) {
        el.checked = !!checked[id];
        const row = el.closest('tr, li');
        if (row) row.classList.toggle('row-done', !!checked[id]);
      }
    });
  } else {
    renderShopping();
    renderCrafting();
    renderOverview();
  }
  updateProgress();
  updateNavCounts();
}

function renderShopping() {
  const filter = document.getElementById('source-filter').value;
  const rows = DATA.shopping.filter((i) => {
    if (filter === 'all') return true;
    const effective = i.source === 'Vendor' ? 'Vendor' : (farmed[i.name] ? 'Farmed' : 'AH');
    return effective === filter;
  });
  document.getElementById('shopping-tbody').innerHTML = rows.map((item) => {
    const isDone = !!checked[item.id];
    const isFarmed = item.source !== 'Vendor' && !!farmed[item.name];
    const sourceCell = item.source === 'Vendor'
      ? sourceBadge('Vendor')
      : `<div class="inline-flex items-center gap-2 whitespace-nowrap">
           <span class="text-xs font-medium ${isFarmed ? 'text-muted-foreground' : 'text-foreground'}">AH</span>
           <button type="button" role="switch" aria-checked="${isFarmed}" aria-label="Toggle ${escAttr(item.name)} farmed" data-farm-name="${escAttr(item.name)}" class="farm-toggle-btn shadcn-switch"><span class="shadcn-switch-thumb"></span></button>
           <span class="text-xs font-medium ${isFarmed ? 'text-amber-400' : 'text-muted-foreground'}">Farmed</span>
         </div>`;
    const spendHtml = isFarmed
      ? `<span tabindex="0" data-tooltip="Farmed — saves ${(item.spend / 10000).toFixed(2)}g AH cost" class="text-emerald-400 font-medium">0<span class="coin-c">c</span></span>`
      : fmtCoins(item.spend);
    const cmpList = Array.isArray(item.buy_vs_craft_list) && item.buy_vs_craft_list.length
      ? item.buy_vs_craft_list
      : (item.buy_vs_craft ? [item.buy_vs_craft] : []);
    const cmpHtml = cmpList.map((cmp) => {
      if (!cmp || !(cmp.alt_unit_cost > 0)) return '';
      const verb = cmp.is_smelt ? 'smelting' : 'crafting';
      const actionVerb = cmp.is_smelt ? 'Smelt' : 'Craft';
      if (cmp.action === 'craft' && cmp.diff_per_unit > 0) {
        return `<div class="mt-0.5 text-[11px] text-emerald-400/90">${actionVerb} → ${escHtml(cmp.target_name)} · saves ${fmtCoins(cmp.diff_per_unit)}/ea vs AH (${fmtCoins(cmp.alt_unit_cost)})</div>`;
      }
      if (cmp.action === 'buy') {
        const note = cmp.diff_per_unit > 0
          ? `Buy AH · ${fmtCoins(cmp.diff_per_unit)}/ea cheaper than ${verb} (${fmtCoins(cmp.alt_unit_cost)})`
          : `Buy AH · same cost as ${verb} (${fmtCoins(cmp.alt_unit_cost)})`;
        return `<div class="mt-0.5 text-[11px] text-muted-foreground">${note}</div>`;
      }
      return '';
    }).join('');
    return `
      <tr class="hover:bg-muted/40 transition-colors ${isDone ? 'row-done' : ''}">
        <td class="px-4 py-3"><input type="checkbox" class="shadcn-checkbox row-check-input" data-check-id="${escAttr(item.id)}" ${isDone ? 'checked' : ''} aria-label="Mark ${escAttr(item.name)} bought" /></td>
        <td class="px-4 py-3 font-medium">${itemLink(item)}${cmpHtml}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums">${item.qty}</td>
        <td class="px-4 py-3">${sourceCell}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums">${fmtCoins(item.current)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums font-medium">${fmtCoins(item.max_buy)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap min-w-[96px]">${spendHtml}</td>
        <td class="px-4 py-3 text-xs text-muted-foreground">${escHtml(item.used_for)}</td>
      </tr>
    `;
  }).join('');
  document.querySelectorAll('.farm-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => toggleFarmed(btn.dataset.farmName));
  });
  refreshWowheadLinks();
}

function renderCrafting() {
  document.getElementById('crafting-tbody').innerHTML = DATA.crafts.map((item) => {
    const isDone = !!checked[item.id];
    const adjNet = getCraftAdjNet(item);
    const subHtml = (item.subcrafts || []).length
      ? `<div class="mt-1 space-y-0.5">${item.subcrafts.map((sc) =>
          `<div class="text-[11px] text-emerald-400/90">↳ Craft ${Number(sc.qty) || 0}× ${escHtml(sc.name)} (${escHtml(sc.char)})${sc.savings > 0 ? ` · saves ${fmtCoins(sc.savings)}` : ''}</div>`
        ).join('')}</div>`
      : '';
    return `
      <tr class="hover:bg-muted/40 transition-colors ${isDone ? 'row-done' : ''}">
        <td class="px-4 py-3"><input type="checkbox" class="shadcn-checkbox row-check-input" data-check-id="${escAttr(item.id)}" ${isDone ? 'checked' : ''} aria-label="Mark ${escAttr(item.name)} crafted" /></td>
        <td class="px-4 py-3"><div class="flex items-center gap-1.5"><span class="font-medium">${escHtml(item.char)}</span>${profBadge(item.profession, item.char)}</div></td>
        <td class="px-4 py-3 font-medium">${itemLink(item)}${subHtml}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums"><span tabindex="0" class="underline decoration-dotted underline-offset-4" data-tooltip="${escAttr(item.batch_reason || 'Sized to <=4% of daily realm sales (max 60 units) and <=45% of budget cap.')}">${item.make_units}</span></td>
        <td class="px-4 py-3 font-mono text-xs text-muted-foreground">${escHtml(item.stacks)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums">${fmtCoins(item.target_sell)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">${fmtCoins(item.break_even)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums text-emerald-400 font-semibold">${fmtCoins(adjNet, true)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums text-xs text-muted-foreground">${escHtml(item.demand)}</td>
      </tr>
    `;
  }).join('');
  refreshWowheadLinks();
}

function renderConsumes() {
  document.getElementById('consumes-tbody').innerHTML = DATA.consumes.map((item) => {
    const trendCls = item.trend < 0 ? 'text-emerald-400' : 'text-red-400';
    const trendStr = `${item.trend > 0 ? '+' : ''}${item.trend.toFixed(1)}%`;
    return `
      <tr class="hover:bg-muted/40 transition-colors">
        <td class="px-4 py-3 font-medium">${itemLink(item)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums">${fmtCoins(item.min)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">${fmtCoins(item.mv)}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums font-medium ${trendCls}">${trendStr}</td>
        <td class="px-4 py-3 text-right font-mono tabular-nums text-xs text-muted-foreground">${escHtml(item.sold)}</td>
        <td class="px-4 py-3">${signalBadge(item)}</td>
      </tr>
    `;
  }).join('');
  refreshWowheadLinks();
}

function renderCharacters() {
  document.getElementById('chars-grid').innerHTML = DATA.characters.map((ch) => {
    const profLines = ch.professions.map((p) => {
      const pct = p.max ? Math.min(100, Math.round((p.skill / p.max) * 100)) : 0;
      return `
        <div class="space-y-1">
          <div class="flex justify-between text-xs">
            <span class="text-muted-foreground">${escHtml(p.name)}</span>
            <span class="font-mono">${p.skill}/${p.max}</span>
          </div>
          <div class="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
            <div class="h-full bg-primary" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    }).join('');
    const delta = ch.gold_delta !== null ? `<span class="text-xs ${ch.gold_delta >= 0 ? 'text-emerald-400' : 'text-red-400'}">${fmtCoins(ch.gold_delta, true)}</span>` : '';
    return `
      <div class="rounded-lg border bg-background p-4 space-y-3">
        <div class="flex items-start justify-between">
          <div>
            <h3 class="font-semibold text-sm">${escHtml(ch.name)}</h3>
            <p class="text-xs text-muted-foreground">Lv ${ch.level} ${escHtml(ch.race)} ${escHtml(ch.class_name)}</p>
          </div>
          <div class="text-right">
            <div class="text-sm font-mono tabular-nums">${fmtCoins(ch.money)}</div>
            ${delta}
          </div>
        </div>
        <div class="space-y-2 pt-1">${profLines || '<p class="text-xs text-muted-foreground">Gathering (Herb/Mining)</p>'}</div>
      </div>
    `;
  }).join('');

  document.getElementById('milestones-grid').innerHTML = DATA.milestones.map((m) => {
    const cur = Number(m.current) || 0;
    const tgt = Number(m.target) || 0;
    const pct = tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;
    const done = tgt > 0 && cur >= tgt;
    const mTip = done
      ? `Milestone reached! You can now train and craft these high-margin recipes.`
      : `${Math.max(0, tgt - cur)} remaining to unlock: ${m.reward}`;
    return `
      <div class="rounded-lg border bg-background p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span tabindex="0" data-tooltip="${escAttr(mTip)}" class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${done ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400' : 'border-amber-500/30 bg-amber-500/15 text-amber-400'}">${done ? 'Unlocked' : escHtml(m.priority)}</span>
          <span class="text-xs text-muted-foreground">${escHtml(m.char)}</span>
        </div>
        <h4 class="font-semibold text-sm">${escHtml(m.title)}</h4>
        <div class="space-y-1">
          <div class="flex justify-between text-xs font-mono">
            <span class="text-muted-foreground">Progress</span>
            <span>${m.current} / ${m.target} (${pct}%)</span>
          </div>
          <div class="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
            <div class="h-full ${done ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${pct}%"></div>
          </div>
        </div>
        <p class="text-xs text-muted-foreground">${escHtml(m.reward)}</p>
      </div>
    `;
  }).join('');
}

const VIEW_TITLES = {
  all: 'Overview',
  shopping: 'Shopping List',
  crafting: 'Craft & Sell',
  consumes: 'Raid Consumes',
  characters: 'Characters',
};

const sidebarEl = document.getElementById('app-sidebar');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const sidebarOpenBtn = document.getElementById('sidebar-open-btn');
const sidebarCloseBtn = document.getElementById('sidebar-close-btn');

function setSidebarOpen(open) {
  sidebarEl.classList.toggle('-translate-x-full', !open);
  sidebarBackdrop.classList.toggle('hidden', !open);
  sidebarOpenBtn.setAttribute('aria-expanded', String(open));
  if (window.innerWidth < 1024) {
    sidebarEl.inert = !open;
  } else {
    sidebarEl.inert = false;
  }
}
window.addEventListener('resize', () => {
  if (window.innerWidth >= 1024) sidebarEl.inert = false;
});
if (window.innerWidth < 1024) sidebarEl.inert = true;
sidebarOpenBtn.addEventListener('click', () => setSidebarOpen(true));
sidebarCloseBtn.addEventListener('click', () => {
  setSidebarOpen(false);
  sidebarOpenBtn.focus();
});
sidebarBackdrop.addEventListener('click', () => {
  setSidebarOpen(false);
  sidebarOpenBtn.focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !sidebarBackdrop.classList.contains('hidden')) {
    setSidebarOpen(false);
    sidebarOpenBtn.focus();
  }
});

const VALID_VIEWS = new Set(['all', 'shopping', 'crafting', 'consumes', 'characters']);

function viewFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!raw || raw === 'overview') return 'all';
  return VALID_VIEWS.has(raw) ? raw : 'all';
}

function hashForView(target) {
  return target === 'all' ? '#/' : `#/${target}`;
}

function applyView(target) {
  const view = VALID_VIEWS.has(target) ? target : 'all';
  const titleEl = document.getElementById('view-title');
  if (titleEl) titleEl.textContent = VIEW_TITLES[view] || 'Overview';
  document.querySelectorAll('.nav-btn').forEach((b) => {
    const active = b.dataset.tab === view;
    if (active) {
      b.setAttribute('aria-current', 'page');
    } else {
      b.removeAttribute('aria-current');
    }
    b.classList.toggle('bg-accent', active);
    b.classList.toggle('text-accent-foreground', active);
    b.classList.toggle('text-muted-foreground', !active);
  });
  const kpiGrid = document.getElementById('kpi-grid');
  if (kpiGrid) kpiGrid.classList.toggle('hidden', view !== 'all');
  const budgetNote = document.getElementById('budget-note');
  if (budgetNote) budgetNote.classList.toggle('hidden', view !== 'all' || budgetNote.dataset.hasNote !== '1');
  if (view === 'all') {
    renderOverview();
  }
  document.querySelectorAll('[data-section]').forEach((sec) => {
    const show = view === 'all' ? sec.dataset.section === 'overview' : sec.dataset.section === view;
    sec.classList.toggle('hidden', !show);
  });
  setSidebarOpen(false);
}

function navigateToView(target) {
  const view = VALID_VIEWS.has(target) ? target : 'all';
  const nextHash = hashForView(view);
  if (window.location.hash !== nextHash) {
    window.location.hash = nextHash;
  }
  applyView(view);
  document.getElementById('view-title')?.focus();
}

window.addEventListener('hashchange', () => {
  applyView(viewFromHash());
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => navigateToView(btn.dataset.tab));
});
document.addEventListener('click', (e) => {
  const gotoBtn = e.target.closest('[data-goto-tab]');
  if (gotoBtn) {
    navigateToView(gotoBtn.dataset.gotoTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

function updateNavCounts() {
  const shopLeft = DATA.shopping.filter((i) => !checked[i.id]).length;
  const craftLeft = DATA.crafts.filter((i) => !checked[i.id]).length;
  const buySignals = DATA.consumes.filter((i) => i.signal === 'BUY NOW' || i.signal === 'BUY DIP').length;
  const setBadge = (id, text, highlight = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(text);
    el.className = highlight
      ? 'rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono tabular-nums text-emerald-400'
      : 'rounded-full bg-muted px-2 py-0.5 text-[11px] font-mono tabular-nums text-muted-foreground';
  };
  setBadge('nav-count-shopping', shopLeft);
  setBadge('nav-count-crafting', craftLeft);
  setBadge('nav-count-consumes', buySignals > 0 ? `${buySignals} buy` : DATA.consumes.length, buySignals > 0);
  setBadge('nav-count-characters', DATA.characters.length);
  const ovShop = document.getElementById('overview-shop-left');
  if (ovShop) ovShop.textContent = `${shopLeft} left`;
  const ovCraft = document.getElementById('overview-craft-left');
  if (ovCraft) ovCraft.textContent = `${craftLeft} left`;
}

document.addEventListener('change', (e) => {
  const cb = e.target.closest('.row-check-input');
  if (cb && cb.dataset.checkId) toggleCheck(cb.dataset.checkId, cb);
});

document.getElementById('source-filter').addEventListener('change', renderShopping);

function buildAuctionatorExport(items, farmedMap = {}, listName = 'Goblin Shopping') {
  const clean = (val) => String(val ?? '').replace(/[\^";\r\n]/g, '').trim();
  const byName = new Map();
  for (const item of items || []) {
    if (!item || item.source === 'Vendor' || farmedMap?.[item.name]) continue;
    const name = clean(item.name);
    if (!name) continue;
    const rawQty = Number(item.qty);
    const qty = Number.isFinite(rawQty) ? Math.max(0, Math.round(rawQty)) : 0;
    byName.set(name, (byName.get(name) || 0) + qty);
  }
  if (!byName.size) return '';
  const terms = [];
  for (const [name, qty] of byName.entries()) {
    terms.push(qty > 0 ? `"${name}";;0;0;0;0;0;0;0;0;;#;;${qty}` : `"${name}"`);
  }
  const header = clean(listName) || 'Goblin Shopping';
  return `${header}^${terms.join('^')}`;
}

document.getElementById('copy-list-btn').addEventListener('click', async () => {
  const lines = DATA.shopping
    .filter((i) => i.source !== 'Vendor' && !farmed[i.name])
    .map((i) => `${i.qty}x ${i.name} (max ${(i.max_buy / 100).toFixed(2)}s)`);
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    const lbl = document.getElementById('copy-list-label');
    lbl.textContent = 'Copied!';
    setTimeout(() => (lbl.textContent = 'Copy List'), 1800);
  } catch {
    alert(lines.join('\n'));
  }
});

let exportAuctionatorResetTimer = null;
document.getElementById('export-auctionator-btn').addEventListener('click', async () => {
  const payload = buildAuctionatorExport(DATA.shopping, farmed);
  if (!payload) {
    showBanner('No AH items to export — all shopping items are Vendor or marked Farmed.', 'info');
    return;
  }
  try {
    await navigator.clipboard.writeText(payload);
    const lbl = document.getElementById('export-auctionator-label');
    lbl.textContent = 'Copied!';
    clearTimeout(exportAuctionatorResetTimer);
    exportAuctionatorResetTimer = setTimeout(() => {
      lbl.textContent = 'Export Auctionator';
    }, 1800);
    showBanner('Auctionator import string copied! In WoW: Auction House → Shopping → Import → Paste.', 'success');
  } catch {
    window.prompt('Copy Auctionator import string:', payload);
  }
});

document.getElementById('reset-checks-btn').addEventListener('click', () => {
  checked = {};
  localStorage.removeItem(STORAGE_KEY);
  renderShopping();
  renderCrafting();
  renderOverview();
  updateProgress();
  updateNavCounts();
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  const isDark = document.documentElement.classList.toggle('dark');
  document.getElementById('sun-icon').classList.toggle('hidden', !isDark);
  document.getElementById('moon-icon').classList.toggle('hidden', isDark);
  document.getElementById('theme-label').textContent = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
});

function renderAll() {
  renderHeaderAndKpis();
  renderShopping();
  renderCrafting();
  renderConsumes();
  renderCharacters();
  renderOverview();
  updateProgress();
  updateNavCounts();
}
