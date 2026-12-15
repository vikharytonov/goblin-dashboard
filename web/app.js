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
