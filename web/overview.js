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
         <p class="text-[11px] text-muted-foreground">1 scan tracked — run another scan to build your gold curve.</p>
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
