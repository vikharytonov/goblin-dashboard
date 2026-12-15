function readStoredJson(key, fallback = {}) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : fallback;
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

let DATA = window.__REPORT_DATA__;
let STORAGE_KEY = `wow_ah_checks_${(DATA.meta?.generated_date || 'today')}`;
const FARMED_KEY = 'wow_ah_farmed_mats';
let checked = readStoredJson(STORAGE_KEY, {});
let farmed = readStoredJson(FARMED_KEY, {});
let scanTimer = null;

function getAdjustedTotals() {
  const s = DATA.summary;
  let farmedSavings = 0;
  for (const item of DATA.shopping || []) {
    if (item.source !== 'Vendor' && farmed[item.name]) {
      farmedSavings += item.spend;
    }
  }
  const adjSpend = Math.max(0, s.total_spend - farmedSavings);
  const adjProfit = s.total_profit + farmedSavings;
  const adjRoi = adjSpend > 0 ? Math.round((adjProfit / adjSpend) * 100) : (adjProfit > 0 ? 999 : 0);
  const adjBudgetPct = s.liquid_gold > 0 ? Math.round((adjSpend / s.liquid_gold) * 100) : 0;
  return { farmedSavings, adjSpend, adjProfit, adjRoi, adjBudgetPct };
}

function toggleFarmed(name) {
  farmed[name] = !farmed[name];
  if (!farmed[name]) delete farmed[name];
  localStorage.setItem(FARMED_KEY, JSON.stringify(farmed));
  renderHeaderAndKpis();
  renderShopping();
  renderCrafting();
  renderOverview();
  updateProgress();
  updateNavCounts();
}

function formatRelative(isoStr) {
  if (!isoStr) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function updateLastScanLine() {
  const iso = DATA.meta?.generated_iso;
  const el = document.getElementById('last-scan-line');
  if (!el) return;
  if (!iso) {
    el.textContent = `Last scan: ${DATA.meta?.generated_at || 'unknown'}`;
    return;
  }
  const localStr = new Date(iso).toLocaleString();
  el.textContent = `Last scan: ${localStr} (${formatRelative(iso)})`;
}

function showBanner(msg, tone = 'info') {
  const banner = document.getElementById('scan-banner');
  const styles = {
    info: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    error: 'border-red-500/30 bg-red-500/10 text-red-300',
  };
  banner.className = `rounded-md border px-4 py-3 text-xs flex items-center justify-between gap-2 ${styles[tone] || styles.info}`;
  banner.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'opacity-70 hover:opacity-100';
  btn.textContent = 'Dismiss';
  btn.onclick = () => banner.classList.add('hidden');
  banner.append(span, btn);
}

function fmtCoins(copper, showPlus = false) {
  if (copper === null || copper === undefined) return '—';
  const sign = copper < 0 ? '-' : (showPlus && copper > 0 ? '+' : '');
  const abs = Math.abs(Math.round(copper));
  const g = Math.floor(abs / 10000);
  const s = Math.floor((abs % 10000) / 100);
  const c = abs % 100;
  const parts = [];
  if (g > 0) parts.push(`${g}<span class="coin-g">g</span>`);
  if (s > 0 || g > 0) parts.push(`${String(s).padStart(g > 0 ? 2 : 1, '0')}<span class="coin-s">s</span>`);
  if (g === 0) parts.push(`${String(c).padStart(s > 0 ? 2 : 1, '0')}<span class="coin-c">c</span>`);
  return `${sign}${parts.join(' ')}`;
}

function escAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
const escHtml = escAttr;

function itemLink(item) {
  const id = Number(item.item_id || 0);
  const label = escHtml(item.name);
  if (id > 0) {
    return `<a href="https://www.wowhead.com/forever/item=${id}" data-wowhead="item=${id}&amp;domain=classicplus" target="_blank" rel="noopener noreferrer" class="wh-item-link hover:underline">${label}</a>`;
  }
  return label;
}

let whRefreshQueued = false;
function refreshWowheadLinks() {
  if (whRefreshQueued) return;
  whRefreshQueued = true;
  requestAnimationFrame(() => {
    whRefreshQueued = false;
    if (window.$WowheadPower && typeof window.$WowheadPower.refreshLinks === 'function') {
      window.$WowheadPower.refreshLinks();
    }
  });
}

function getCraftAdjNet(item) {
  let farmedBoost = 0;
  for (const rg of item.batch_reagents || []) {
    if (farmed[rg.name]) farmedBoost += (Number(rg.qty) || 0) * (Number(rg.price) || 0);
  }
  return (Number(item.net_profit) || 0) + farmedBoost;
}

function sourceBadge(src) {
  if (src === 'Vendor') {
    const tip = 'Buy from a city NPC vendor (Trade Goods / Alchemy / Cooking). Always cheaper than Auction House listings.';
    return `<span tabindex="0" data-tooltip="${escAttr(tip)}" class="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400">NPC Vendor</span>`;
  }
  const tip = 'Buy on the Auction House only up to the Max Buy ceiling to protect your crafting margin.';
  return `<span tabindex="0" data-tooltip="${escAttr(tip)}" class="inline-flex items-center rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">AH</span>`;
}

function profBadge(prof, charName = '') {
  const map = {
    Alchemy: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
    Engineering: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
    Cooking: 'border-sky-500/30 bg-sky-500/15 text-sky-400',
    Blacksmithing: 'border-orange-500/30 bg-orange-500/15 text-orange-400',
  };
  const short = { Alchemy: 'Alch', Engineering: 'Eng', Cooking: 'Cook', Blacksmithing: 'BS' }[prof] || prof;
  let skillStr = '';
  const ch = (DATA.characters || []).find((c) => c.name === charName || c.name.split(' ').pop() === charName);
  const pObj = ch?.professions?.find((p) => p.name === prof);
  if (pObj) skillStr = ` (${pObj.skill}/${pObj.max})`;
  const tip = `${prof}${skillStr} — learned recipe verified from local ForeverArtisan SavedVariables.`;
  return `<span tabindex="0" data-tooltip="${escAttr(tip)}" class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${map[prof] || ''}">${escHtml(short)}</span>`;
}

function signalBadge(item) {
  const styles = {
    emerald: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
    amber: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
    zinc: 'border bg-secondary text-secondary-foreground',
  };
  const diffPct = item.mv ? Math.round(((item.min - item.mv) / item.mv) * 100) : 0;
  const rules = {
    'BUY NOW': `Current min is ${Math.abs(diffPct)}% below 14d Market Value while trending UP (+${item.trend.toFixed(1)}%). Buy before prices climb further. Rule: >=10% below MV and trend > +5%.`,
    'BUY DIP': `Current min is ${Math.abs(diffPct)}% below 14d Market Value (${item.trend > 0 ? '+' : ''}${item.trend.toFixed(1)}% 14d trend). Good entry price to stock up. Rule: >=5% below MV.`,
    'WAIT': `Current min is ${diffPct}% above 14d Market Value. Hold off unless you need this for raid tonight. Rule: >=12% above MV.`,
    'FAIR': `Current min is within normal range (${diffPct > 0 ? '+' : ''}${diffPct}% vs 14d Market Value). Safe to buy as needed.`,
    'NO SUPPLY': 'No active AH listings right now. Check back after the next hourly snapshot.',
  };
  const tip = rules[item.signal] || item.note;
  return `<div class="flex flex-wrap items-center gap-2"><span tabindex="0" data-tooltip="${escAttr(tip)}" class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[item.tone] || styles.zinc}">${escHtml(item.signal)}</span><span class="text-xs text-muted-foreground">${escHtml(item.note)}</span></div>`;
}

function infoTip(label, tooltip) {
  return `<button type="button" aria-label="${escAttr(label)}" data-tooltip="${escAttr(tooltip)}" class="inline-flex items-center justify-center rounded-full text-muted-foreground/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"><svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg></button>`;
}

function renderHeaderAndKpis() {
  const m = DATA.meta;
  document.getElementById('realm-badge').textContent = m.realm_label;
  document.getElementById('house-badge').textContent = `house_id: ${m.house_id}`;
  document.getElementById('meta-line').innerHTML = `AH Snapshot <span class="font-mono text-foreground">${escHtml(m.snapshot_ts)}</span> · Source: <span class="font-mono">forever-ah.com</span> + Local <span class="font-mono">SavedVariables</span>`;
  updateLastScanLine();
  document.getElementById('history-footer').textContent = `Snapshots tracked: ${m.history_count}`;

  const s = DATA.summary;
  const adj = getAdjustedTotals();
  const deltaHtml = s.gold_delta !== null
    ? `<span class="${s.gold_delta >= 0 ? 'text-emerald-400' : 'text-red-400'} font-semibold">${fmtCoins(s.gold_delta, true)} vs prev</span>`
    : `<span>${DATA.characters.length} Characters</span>`;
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
    let cmpHtml = '';
    const cmp = item.buy_vs_craft;
    if (cmp && cmp.alt_unit_cost > 0) {
      const verb = cmp.is_smelt ? 'smelting' : 'crafting';
      const actionVerb = cmp.is_smelt ? 'Smelt' : 'Craft';
      if (cmp.action === 'craft' && cmp.diff_per_unit > 0) {
        cmpHtml = `<div class="mt-0.5 text-[11px] text-emerald-400/90">${actionVerb} → ${escHtml(cmp.target_name)} · saves ${fmtCoins(cmp.diff_per_unit)}/ea vs AH (${fmtCoins(cmp.alt_unit_cost)})</div>`;
      } else if (cmp.action === 'buy') {
        const note = cmp.diff_per_unit > 0
          ? `Buy AH · ${fmtCoins(cmp.diff_per_unit)}/ea cheaper than ${verb} (${fmtCoins(cmp.alt_unit_cost)})`
          : `Buy AH · same cost as ${verb} (${fmtCoins(cmp.alt_unit_cost)})`;
        cmpHtml = `<div class="mt-0.5 text-[11px] text-muted-foreground">${note}</div>`;
      }
    }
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

function fmtHistoryLabel(point, sameDay) {
  if (!point) return '';
  if (sameDay && point.ts) {
    const dt = new Date(point.ts);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }
  return point.date || '';
}

function renderGoldSparkline(historyPoints, fallbackGold) {
  const hasHistory = Array.isArray(historyPoints) && historyPoints.length > 0;
  if (!hasHistory) {
    return {
      subtitle: 'No history yet',
      latestHtml: fmtCoins(fallbackGold),
      bodyHtml: `<div class="h-24 flex flex-col items-center justify-center rounded-md border border-dashed text-center px-4 space-y-1">
        <div class="text-sm font-mono font-semibold tabular-nums">${fmtCoins(fallbackGold)}</div>
        <p class="text-[11px] text-muted-foreground">No history yet — run scans to build your gold curve.</p>
      </div>`,
      footerHtml: '<span>Scan history</span>',
    };
  }
  const vals = historyPoints.map((p) => Number(p.liquid_gold) || 0);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = maxV - minV || 1;
  const W = 320;
  const H = 88;
  const padX = 8;
  const padY = 10;
  const pts = historyPoints.map((p, idx) => {
    const val = Number(p.liquid_gold) || 0;
    const x = historyPoints.length === 1
      ? W / 2
      : padX + (idx / (historyPoints.length - 1)) * (W - padX * 2);
    const y = historyPoints.length === 1 || maxV === minV
      ? H / 2
      : H - padY - ((val - minV) / span) * (H - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), date: p.date, val };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const areaPath = pts.length > 1
    ? `${linePath} L${pts[pts.length - 1].x},${H} L${pts[0].x},${H} Z`
    : '';
  const bodyHtml = pts.length > 1
    ? `<svg viewBox="0 0 ${W} ${H}" class="w-full h-24 overflow-visible" role="img" aria-label="Liquid gold history trend">
         <defs>
           <linearGradient id="gold-trend-fill" x1="0" y1="0" x2="0" y2="1">
             <stop offset="0%" stop-color="#10b981" stop-opacity="0.28"/>
             <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
           </linearGradient>
         </defs>
         <path d="${areaPath}" fill="url(#gold-trend-fill)"/>
         <path d="${linePath}" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
         <circle cx="${pts[pts.length - 1].x}" cy="${pts[pts.length - 1].y}" r="3.5" fill="#10b981"/>
       </svg>`
    : `<div class="h-24 flex flex-col items-center justify-center rounded-md border border-dashed text-center px-4 space-y-1">
         <div class="text-sm font-mono font-semibold tabular-nums">${fmtCoins(vals[0] || 0)}</div>
         <p class="text-[11px] text-muted-foreground">1 scan tracked — run another scan after gold changes to build your curve.</p>
       </div>`;
  const firstPt = historyPoints[0];
  const lastPt = historyPoints[historyPoints.length - 1];
  const sameDay = Boolean(firstPt?.date && firstPt.date === lastPt?.date);
  const footerHtml = historyPoints.length > 1
    ? `<span>${escHtml(fmtHistoryLabel(firstPt, sameDay))}</span><span>Range: ${fmtCoins(minV)} – ${fmtCoins(maxV)}</span><span>${escHtml(fmtHistoryLabel(lastPt, sameDay))}</span>`
    : `<span>${escHtml(fmtHistoryLabel(firstPt, true))}</span><span>Scan history</span>`;
  return {
    subtitle: `${historyPoints.length} scan${historyPoints.length === 1 ? '' : 's'} tracked`,
    latestHtml: fmtCoins(vals[vals.length - 1] || 0),
    bodyHtml,
    footerHtml,
  };
}

function renderOverview() {
  const root = document.getElementById('overview-bento');
  if (!root) return;

  const adj = getAdjustedTotals();
  const craftItems = (DATA.crafts || []).map((item) => ({ ...item, adjNet: getCraftAdjNet(item) }));
  const totalCraftProfit = craftItems.reduce((sum, c) => sum + Math.max(0, c.adjNet), 0);
  const topDrivers = [...craftItems].sort((a, b) => b.adjNet - a.adjNet).slice(0, 5);

  const profitBarsHtml = topDrivers.length
    ? topDrivers.map((c) => {
        const share = totalCraftProfit > 0 ? Math.round((Math.max(0, c.adjNet) / totalCraftProfit) * 100) : 0;
        return `
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="truncate font-medium">${itemLink(c)}</span>
              <span class="shrink-0 font-mono tabular-nums text-emerald-400">${fmtCoins(c.adjNet, true)} <span class="text-muted-foreground">(${share}%)</span></span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div class="h-full rounded-full bg-emerald-500/85 transition-all duration-300" style="width:${Math.max(4, share)}%"></div>
            </div>
          </div>
        `;
      }).join('')
    : '<p class="text-xs text-muted-foreground">No qualifying crafts in this snapshot.</p>';

  const spark = renderGoldSparkline(DATA.history, Number(DATA.summary?.liquid_gold) || 0);

  const shopSorted = [...(DATA.shopping || [])].sort((a, b) => Number(!!checked[a.id]) - Number(!!checked[b.id]) || b.spend - a.spend);
  const shopLeft = (DATA.shopping || []).filter((i) => !checked[i.id]).length;
  const shopPreviewHtml = shopSorted.slice(0, 5).map((item) => {
    const isDone = !!checked[item.id];
    const isFarmed = item.source !== 'Vendor' && !!farmed[item.name];
    return `
      <li class="flex items-center justify-between gap-3 py-2.5 ${isDone ? 'row-done' : ''}">
        <div class="flex items-center gap-2.5 min-w-0">
          <input type="checkbox" class="shadcn-checkbox row-check-input shrink-0" data-check-id="${escAttr(item.id)}" ${isDone ? 'checked' : ''} aria-label="Mark ${escAttr(item.name)} bought" />
          <div class="min-w-0">
            <div class="text-sm font-medium truncate">${itemLink(item)}</div>
            <div class="text-[11px] text-muted-foreground font-mono">×${Number(item.qty) || 0} · ${isFarmed ? 'Farmed' : escHtml(item.source)}</div>
          </div>
        </div>
        <div class="text-right shrink-0 font-mono text-xs tabular-nums">
          ${isFarmed ? '<span class="text-emerald-400">0c</span>' : fmtCoins(item.spend)}
        </div>
      </li>
    `;
  }).join('') || '<li class="py-4 text-xs text-muted-foreground">No shopping items needed.</li>';

  const craftSorted = [...craftItems].sort((a, b) => Number(!!checked[a.id]) - Number(!!checked[b.id]) || b.adjNet - a.adjNet);
  const craftLeft = (DATA.crafts || []).filter((i) => !checked[i.id]).length;
  const craftPreviewHtml = craftSorted.slice(0, 5).map((item) => {
    const isDone = !!checked[item.id];
    return `
      <li class="flex items-center justify-between gap-3 py-2.5 ${isDone ? 'row-done' : ''}">
        <div class="flex items-center gap-2.5 min-w-0">
          <input type="checkbox" class="shadcn-checkbox row-check-input shrink-0" data-check-id="${escAttr(item.id)}" ${isDone ? 'checked' : ''} aria-label="Mark ${escAttr(item.name)} crafted" />
          <div class="min-w-0">
            <div class="text-sm font-medium truncate">${itemLink(item)}</div>
            <div class="text-[11px] text-muted-foreground font-mono">${Number(item.make_units) || 0} units · ${escHtml(item.stacks)}</div>
          </div>
        </div>
        <div class="text-right shrink-0 font-mono text-xs tabular-nums text-emerald-400 font-semibold">${fmtCoins(item.adjNet, true)}</div>
      </li>
    `;
  }).join('') || '<li class="py-4 text-xs text-muted-foreground">No crafts scheduled.</li>';

  const signalRank = { 'BUY NOW': 0, 'BUY DIP': 1, 'FAIR': 2, 'WAIT': 3, 'NO SUPPLY': 4 };
  const consumesSorted = [...(DATA.consumes || [])].sort((a, b) => (signalRank[a.signal] ?? 9) - (signalRank[b.signal] ?? 9));
  const urgentCount = consumesSorted.filter((c) => c.signal === 'BUY NOW' || c.signal === 'BUY DIP').length;
  const consumesPreviewHtml = consumesSorted.slice(0, 5).map((item) => {
    const trendVal = Number(item.trend) || 0;
    const trendCls = trendVal < 0 ? 'text-emerald-400' : 'text-red-400';
    const trendStr = `${trendVal > 0 ? '+' : ''}${trendVal.toFixed(1)}%`;
    const badgeStyles = {
      emerald: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
      amber: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
      zinc: 'border bg-secondary text-secondary-foreground',
    };
    return `
      <li class="flex items-center justify-between gap-3 py-2.5">
        <div class="min-w-0">
          <div class="text-sm font-medium truncate">${itemLink(item)}</div>
          <div class="text-[11px] text-muted-foreground font-mono">${fmtCoins(item.min)} <span class="${trendCls}">(${trendStr})</span></div>
        </div>
        <span class="shrink-0 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeStyles[item.tone] || badgeStyles.zinc}">${escHtml(item.signal)}</span>
      </li>
    `;
  }).join('') || '<li class="py-4 text-xs text-muted-foreground">No consumables tracked.</li>';

  const nextMilestone = (DATA.milestones || []).find((m) => (Number(m.current) || 0) < (Number(m.target) || 0)) || (DATA.milestones || [])[0];
  const milestoneHtml = nextMilestone
    ? (() => {
        const cur = Number(nextMilestone.current) || 0;
        const tgt = Number(nextMilestone.target) || 0;
        const pct = tgt > 0 ? Math.min(100, Math.round((cur / tgt) * 100)) : 0;
        return `
          <div class="rounded-md border bg-background/70 p-3.5 space-y-2">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400">${escHtml(nextMilestone.priority)}</span>
              <span class="font-mono text-muted-foreground">${cur}/${tgt} (${pct}%)</span>
            </div>
            <div class="text-sm font-semibold">${escHtml(nextMilestone.title)}</div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div class="h-full bg-amber-500" style="width:${pct}%"></div>
            </div>
            <p class="text-[11px] text-muted-foreground">${escHtml(nextMilestone.reward)}</p>
          </div>
        `;
      })()
    : '';
  const rosterHtml = (DATA.characters || []).slice(0, 4).map((ch) => `
    <li class="flex items-center justify-between gap-2 py-2 text-xs">
      <div class="min-w-0">
        <span class="font-medium text-foreground">${escHtml(ch.name)}</span>
        <span class="text-muted-foreground ml-1.5">Lv ${Number(ch.level) || 1} ${escHtml(ch.class_name)}</span>
      </div>
      <span class="font-mono tabular-nums shrink-0">${fmtCoins(ch.money)}</span>
    </li>
  `).join('') || '<li class="py-2 text-xs text-muted-foreground">No local SavedVariables characters synced.</li>';

  const viewAllBtn = (tab, count) => `
    <button type="button" data-goto-tab="${tab}" class="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors">
      <span>View all${count !== undefined ? ` (${count})` : ''}</span>
      <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
    </button>
  `;

  root.innerHTML = `
    <!-- Row 1: Executive Insights -->
    <div class="grid gap-6 xl:grid-cols-12">
      <div class="xl:col-span-7 rounded-lg border bg-card text-card-foreground shadow-xs p-5 space-y-4">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold tracking-tight">Profit Drivers by Craft</h2>
            <p class="text-xs text-muted-foreground">Share of your ${fmtCoins(adj.adjProfit, true)} projected daily net profit</p>
          </div>
          ${viewAllBtn('crafting', craftItems.length)}
        </div>
        <div class="space-y-3">${profitBarsHtml}</div>
      </div>

      <div class="xl:col-span-5 rounded-lg border bg-card text-card-foreground shadow-xs p-5 flex flex-col justify-between gap-4">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold tracking-tight">Liquid Gold Trend</h2>
            <p class="text-xs text-muted-foreground">${spark.subtitle}</p>
          </div>
          <span class="font-mono text-xs tabular-nums text-foreground">${spark.latestHtml}</span>
        </div>
        <div>${spark.bodyHtml}</div>
        <div class="flex items-center justify-between text-[11px] font-mono text-muted-foreground">${spark.footerHtml}</div>
      </div>
    </div>

    <!-- Row 2: 2x2 Bento Route Previews -->
    <div class="grid gap-6 xl:grid-cols-2">
      <div class="rounded-lg border bg-card text-card-foreground shadow-xs p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold tracking-tight">Shopping List</h2>
            <span id="overview-shop-left" class="rounded-full bg-muted px-2 py-0.5 text-[11px] font-mono text-muted-foreground">${shopLeft} left</span>
          </div>
          ${viewAllBtn('shopping', (DATA.shopping || []).length)}
        </div>
        <ul class="divide-y">${shopPreviewHtml}</ul>
      </div>

      <div class="rounded-lg border bg-card text-card-foreground shadow-xs p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold tracking-tight">Craft &amp; Sell</h2>
            <span id="overview-craft-left" class="rounded-full bg-muted px-2 py-0.5 text-[11px] font-mono text-muted-foreground">${craftLeft} left</span>
          </div>
          ${viewAllBtn('crafting', (DATA.crafts || []).length)}
        </div>
        <ul class="divide-y">${craftPreviewHtml}</ul>
      </div>

      <div class="rounded-lg border bg-card text-card-foreground shadow-xs p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold tracking-tight">Raid Buy Signals</h2>
            ${urgentCount > 0 ? `<span class="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono text-emerald-400">${urgentCount} buy</span>` : ''}
          </div>
          ${viewAllBtn('consumes', (DATA.consumes || []).length)}
        </div>
        <ul class="divide-y">${consumesPreviewHtml}</ul>
      </div>

      <div class="rounded-lg border bg-card text-card-foreground shadow-xs p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-semibold tracking-tight">Roster &amp; Next Unlock</h2>
            <span class="rounded-full bg-muted px-2 py-0.5 text-[11px] font-mono text-muted-foreground">${(DATA.characters || []).length} chars</span>
          </div>
          ${viewAllBtn('characters')}
        </div>
        ${milestoneHtml}
        <ul class="divide-y">${rosterHtml}</ul>
      </div>
    </div>
  `;
  refreshWowheadLinks();
}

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

// Re-Scan AH & Setup Modal
const rescanBtn = document.getElementById('rescan-btn');
const rescanIcon = document.getElementById('rescan-icon');
const rescanLabel = document.getElementById('rescan-label');
const setupBtn = document.getElementById('setup-btn');
const setupModal = document.getElementById('setup-modal');
const setupError = document.getElementById('setup-error');
let rolePresetsCache = {};

function setScanningUI(active, initialElapsed = 0) {
  clearInterval(scanTimer);
  scanTimer = null;
  rescanBtn.disabled = active;
  if (active) {
    const baseStart = Date.now() - initialElapsed * 1000;
    rescanBtn.setAttribute('aria-busy', 'true');
    rescanIcon.classList.add('animate-spin');
    rescanLabel.textContent = `Scanning... ${initialElapsed}s`;
    showBanner('Scanning live AH + local SavedVariables... (usually 15–60s)', 'info');
    scanTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - baseStart) / 1000);
      rescanLabel.textContent = `Scanning... ${sec}s`;
    }, 1000);
  } else {
    rescanBtn.removeAttribute('aria-busy');
    rescanIcon.classList.remove('animate-spin');
    rescanLabel.textContent = 'Re-Scan AH';
  }
}

function applyNewPayload(json, elapsedSec) {
  DATA = json;
  STORAGE_KEY = `wow_ah_checks_${(DATA.meta?.generated_date || 'today')}`;
  checked = readStoredJson(STORAGE_KEY, {});
  renderAll();
  const dur = elapsedSec !== null ? ` in ${elapsedSec}s` : '';
  if (DATA.meta?.ah_stale) {
    showBanner(`Local gold & roster refreshed${dur} — forever-ah.com was unavailable, so cached AH prices were kept.`, 'info');
  } else {
    showBanner(`Scan complete${dur} — loaded ${DATA.crafts.length} crafts, est. +${(DATA.summary.total_profit / 10000).toFixed(2)}g/day.`, 'success');
  }
}

async function pollUntilScanFinishes(initialElapsed = 0) {
  setScanningUI(true, initialElapsed);
  const step = async () => {
    try {
      const res = await fetch('/api/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const st = await res.json();
      if (!st.scanning) {
        setScanningUI(false);
        const rep = await fetch('/api/report');
        if (rep.ok) {
          applyNewPayload(await rep.json(), null);
        } else {
          window.location.reload();
        }
        return;
      }
      setTimeout(step, 2000);
    } catch {
      setScanningUI(false);
    }
  };
  setTimeout(step, 2000);
}

async function syncScanStatusOnLoad() {
  try {
    const res = await fetch('/api/status');
    const st = await res.json();
    if (st.scanning) {
      pollUntilScanFinishes(Number(st.elapsed_sec || 0));
    }
  } catch {
    // ignore if server is unreachable
  }
}

async function triggerRescan() {
  if (rescanBtn.disabled) return;
  const startedAt = Date.now();
  setScanningUI(true, 0);

  try {
    const resp = await fetch('/api/rescan', { method: 'POST' });
    const json = await resp.json();
    if (resp.status === 409) {
      pollUntilScanFinishes(0);
      return;
    }
    if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    setScanningUI(false);
    applyNewPayload(json, sec);
  } catch (err) {
    setScanningUI(false);
    showBanner(`Re-scan failed: ${err.message}`, 'error');
  }
}

const ROLE_ADVICE = {
  'Prot Warrior': 'Tank tip: Stock up on Greater Stoneshield Potion, Mongoose, and Mighty Rage on Sun–Mon dips before raid resets.',
  'Melee DPS': 'Melee tip: Mongoose and Winterfall Firewater spike hardest on raid nights — watch for BUY DIP signals early in the week.',
  'Caster DPS': 'Caster tip: Greater Arcane Elixir and Major Mana Potions move fast; buy herbs or finished pots when 14d trend is negative.',
  'Healer': 'Healer tip: Major Mana Potion and Mageblood Potion are your biggest weekly sink — grab dips whenever 5%+ below Market Value.',
};
const STEP_TITLES = {
  1: 'Step 1 of 4 — WoW Account Folder',
  2: 'Step 2 of 4 — Auction House',
  3: 'Step 3 of 4 — Budget Rules',
  4: 'Step 4 of 4 — Raid Watchlist (Optional)',
};
let allHousesCache = [];
let currentStep = 1;
let selectedRegion = 'eu';

function setSetupStep(step) {
  currentStep = Math.max(1, Math.min(4, step));
  setupError.classList.add('hidden');
  document.getElementById('setup-step-sub').textContent = STEP_TITLES[currentStep];
  document.querySelectorAll('[data-step]').forEach((el) => {
    el.classList.toggle('hidden', Number(el.dataset.step) !== currentStep);
  });
  document.querySelectorAll('.step-pill').forEach((pill) => {
    const active = Number(pill.dataset.gotoStep) === currentStep;
    if (active) {
      pill.setAttribute('aria-current', 'step');
    } else {
      pill.removeAttribute('aria-current');
    }
    pill.classList.toggle('border-primary', active);
    pill.classList.toggle('text-foreground', active);
    pill.classList.toggle('border-transparent', !active);
    pill.classList.toggle('text-muted-foreground', !active);
  });
  document.getElementById('setup-back').disabled = currentStep === 1;
  document.getElementById('setup-next').classList.toggle('hidden', currentStep === 4);
  document.getElementById('setup-save').classList.toggle('hidden', currentStep !== 4);
}

function renderDetectedFolders(list) {
  const box = document.getElementById('detected-list');
  if (!list.length) {
    box.innerHTML = `<p class="text-[11px] text-muted-foreground">No default WoW _forever_ folder detected — paste your path above or leave blank for AH-only mode.</p>`;
    return;
  }
  box.innerHTML = `<p class="text-[11px] text-muted-foreground">Detected folders (click to select):</p>` + list.map((p) => `
    <button type="button" data-pick-dir="${escAttr(p)}" class="w-full text-left rounded-md border bg-background px-3 py-2 text-xs font-mono hover:bg-accent truncate transition-colors">${escHtml(p)}</button>
  `).join('');
  box.querySelectorAll('[data-pick-dir]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('cfg-wow-dir').value = btn.dataset.pickDir;
      document.getElementById('folder-status').innerHTML = `<span class="text-emerald-400">Selected detected account folder.</span>`;
    });
  });
}

function renderHouseDropdown(selectedKey) {
  const filtered = allHousesCache.filter((h) => h.region === selectedRegion);
  const sel = document.getElementById('cfg-house');
  sel.innerHTML = filtered.map((h) => `<option value="${h.house_key}" ${Number(h.house_key) === Number(selectedKey) ? 'selected' : ''}>${escHtml(h.label)}</option>`).join('');
  document.querySelectorAll('.region-pill').forEach((p) => {
    const active = p.dataset.region === selectedRegion;
    p.classList.toggle('bg-primary', active);
    p.classList.toggle('text-primary-foreground', active);
    p.classList.toggle('border-primary', active);
  });
}

let selectedRolePreset = 'Prot Warrior';
let lastFocusedBeforeModal = null;

function renderRolePills(activeRole) {
  selectedRolePreset = activeRole || 'Prot Warrior';
  const box = document.getElementById('role-pills');
  box.innerHTML = Object.keys(rolePresetsCache).map((role) => {
    const active = role === selectedRolePreset;
    return `<button type="button" aria-pressed="${active}" data-role="${escAttr(role)}" class="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${active ? 'bg-primary text-primary-foreground border-primary' : 'bg-background hover:bg-accent'}">${escHtml(role)}</button>`;
  }).join('');
  document.getElementById('role-advice').textContent = ROLE_ADVICE[selectedRolePreset] || 'Pick a role preset or enter custom consumables below.';
  box.querySelectorAll('[data-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = btn.dataset.role;
      document.getElementById('cfg-consumes').value = (rolePresetsCache[r] || []).join('\n');
      renderRolePills(r);
    });
  });
}

async function openSetupModal(initialStep = 1) {
  lastFocusedBeforeModal = document.activeElement;
  setupError.classList.add('hidden');
  document.getElementById('folder-status').textContent = '';
  setSetupStep(typeof initialStep === 'number' ? initialStep : 1);
  setupModal.classList.remove('hidden');
  const focusMap = { 1: 'cfg-wow-dir', 2: 'cfg-house', 3: 'cfg-budget', 4: 'cfg-consumes' };
  document.getElementById(focusMap[currentStep] || 'cfg-wow-dir')?.focus();
  try {
    const [cfgRes, houseRes] = await Promise.all([fetch('/api/config'), fetch('/api/houses')]);
    if (!cfgRes.ok) throw new Error(`Config load failed (HTTP ${cfgRes.status})`);
    if (!houseRes.ok) throw new Error(`Houses load failed (HTTP ${houseRes.status})`);
    const cfgData = await cfgRes.json();
    const houseData = await houseRes.json();
    const c = cfgData.config || {};
    rolePresetsCache = cfgData.role_presets || {};
    allHousesCache = houseData.houses || [];

    renderDetectedFolders(cfgData.detected_accounts || []);
    document.getElementById('cfg-wow-dir').value = c.wow_dir || '';
    document.getElementById('cfg-realm-label').value = c.realm_label || '';
    document.getElementById('cfg-budget').value = Math.round((c.budget_pct || 0.25) * 100);
    document.getElementById('cfg-min-sold').value = c.min_sold || 100;
    document.getElementById('cfg-max-crafts').value = c.max_crafts || 6;
    document.getElementById('cfg-consumes').value = (c.consumes || []).join('\n');

    const curHouse = allHousesCache.find((h) => Number(h.house_key) === Number(c.house_key));
    selectedRegion = curHouse ? curHouse.region : 'eu';
    renderHouseDropdown(c.house_key);
    renderRolePills(c.role_preset || 'Prot Warrior');
  } catch (err) {
    setupError.textContent = `Could not load setup options: ${err.message}`;
    setupError.classList.remove('hidden');
  }
}

function closeSetupModal() {
  setupModal.classList.add('hidden');
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !setupModal.classList.contains('hidden')) {
    closeSetupModal();
  }
});

if (window.location.protocol === 'file:') {
  rescanBtn.disabled = true;
  rescanBtn.title = "Run './scan.py --serve' to enable live UI re-scanning";
  rescanLabel.textContent = 'Re-Scan (run --serve)';
  setupBtn.disabled = true;
  setupBtn.classList.add('opacity-50', 'pointer-events-none');
} else {
  rescanBtn.addEventListener('click', triggerRescan);
  setupBtn.addEventListener('click', openSetupModal);
  document.getElementById('setup-close').addEventListener('click', closeSetupModal);
  document.getElementById('setup-back').addEventListener('click', () => setSetupStep(currentStep - 1));
  document.querySelectorAll('.step-pill').forEach((p) => {
    p.addEventListener('click', () => setSetupStep(Number(p.dataset.gotoStep)));
  });
  document.querySelectorAll('.region-pill').forEach((p) => {
    p.addEventListener('click', () => {
      selectedRegion = p.dataset.region;
      renderHouseDropdown(null);
    });
  });
  document.getElementById('starter-defaults-btn').addEventListener('click', () => {
    document.getElementById('cfg-budget').value = 25;
    document.getElementById('cfg-min-sold').value = 100;
    document.getElementById('cfg-max-crafts').value = 6;
  });
  document.getElementById('clear-watchlist-btn').addEventListener('click', () => {
    document.getElementById('cfg-consumes').value = '';
  });
  document.getElementById('find-folder-btn').addEventListener('click', async () => {
    const statusEl = document.getElementById('folder-status');
    statusEl.textContent = 'Scanning default WoW locations...';
    try {
      const curDir = document.getElementById('cfg-wow-dir').value.trim();
      const res = await fetch(`/api/detect?dir=${encodeURIComponent(curDir)}`);
      const d = await res.json();
      renderDetectedFolders(d.detected_accounts || []);
      if (d.detected_accounts?.length) {
        if (!curDir) document.getElementById('cfg-wow-dir').value = d.detected_accounts[0];
        statusEl.innerHTML = `<span class="text-emerald-400">Found ${d.detected_accounts.length} WoW _forever_ account folder(s).</span>`;
      } else {
        statusEl.innerHTML = `<span class="text-amber-400">No default folder found — paste your path manually or leave blank.</span>`;
      }
    } catch (err) {
      statusEl.innerHTML = `<span class="text-red-400">Scan failed: ${escHtml(err.message)}</span>`;
    }
  });
  document.getElementById('setup-next').addEventListener('click', async () => {
    setupError.classList.add('hidden');
    if (currentStep === 1) {
      const dir = document.getElementById('cfg-wow-dir').value.trim();
      if (dir) {
        try {
          const res = await fetch(`/api/detect?dir=${encodeURIComponent(dir)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const d = await res.json();
          if (!d.valid) {
            setupError.textContent = `SavedVariables folder not found inside: ${dir}`;
            setupError.classList.remove('hidden');
            return;
          }
        } catch (err) {
          setupError.textContent = `Could not validate folder: ${err.message}`;
          setupError.classList.remove('hidden');
          return;
        }
      }
    }
    setSetupStep(currentStep + 1);
  });
  document.getElementById('setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    setupError.classList.add('hidden');
    const houseKey = Number(document.getElementById('cfg-house').value);
    if (!houseKey || houseKey < 1) {
      setupError.textContent = 'Please select a valid Auction House before saving.';
      setupError.classList.remove('hidden');
      return;
    }
    const consumes = document.getElementById('cfg-consumes').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const body = {
      wow_dir: document.getElementById('cfg-wow-dir').value.trim(),
      house_key: houseKey,
      realm_label: document.getElementById('cfg-realm-label').value.trim() || 'Goblin Dashboard',
      budget_pct: Math.max(0.05, Math.min(0.8, Number(document.getElementById('cfg-budget').value) / 100)),
      min_sold: Math.max(10, Number(document.getElementById('cfg-min-sold').value) || 100),
      max_crafts: Math.max(1, Math.min(20, Number(document.getElementById('cfg-max-crafts').value) || 6)),
      role_preset: selectedRolePreset,
      consumes,
    };
    try {
      const resp = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.error || `HTTP ${resp.status}`);
      closeSetupModal();
      triggerRescan();
    } catch (err) {
      setupError.textContent = err.message;
      setupError.classList.remove('hidden');
    }
  });

  if (DATA.meta?.needs_setup) {
    openSetupModal();
  }
  syncScanStatusOnLoad();
}

// Floating shadcn Tooltip logic (avoids clipping inside scrollable tables)
const tooltipEl = document.getElementById('shadcn-tooltip');
function showTooltip(target) {
  const text = target.getAttribute('data-tooltip');
  if (!text) return;
  tooltipEl.textContent = text;
  tooltipEl.classList.add('visible');
  const rect = target.getBoundingClientRect();
  const tipRect = tooltipEl.getBoundingClientRect();
  let top = rect.top - tipRect.height - 8;
  if (top < 8) top = rect.bottom + 8;
  let left = rect.left + (rect.width - tipRect.width) / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));
  tooltipEl.style.top = `${top}px`;
  tooltipEl.style.left = `${left}px`;
}
function hideTooltip() {
  tooltipEl.classList.remove('visible');
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tooltip]');
  if (t) showTooltip(t);
});
document.addEventListener('mouseout', (e) => {
  const t = e.target.closest('[data-tooltip]');
  if (t) hideTooltip();
});
document.addEventListener('focusin', (e) => {
  const t = e.target.closest('[data-tooltip]');
  if (t) showTooltip(t);
});
document.addEventListener('focusout', (e) => {
  const t = e.target.closest('[data-tooltip]');
  if (t) hideTooltip();
});
window.addEventListener('scroll', hideTooltip, true);

renderAll();
applyView(viewFromHash());
setInterval(updateLastScanLine, 30000);
