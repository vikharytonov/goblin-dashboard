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
  sel.innerHTML = filtered.map((h) => `<option value="${escAttr(h.house_key)}" ${Number(h.house_key) === Number(selectedKey) ? 'selected' : ''}>${escHtml(h.label)}</option>`).join('');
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


renderAll();
applyView(viewFromHash());
setInterval(updateLastScanLine, 30000);
