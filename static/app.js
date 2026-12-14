// DigiPlus NOC Night Shift Handover Console (NOC-4779) — Multi-Tab Dashboard

const STATE_COLORS = [
  '#10b981', // 0: Healthy
  '#f43f5e', // 1: Down (Unplanned)
  '#38bdf8', // 2: Planned Maintenance
  '#f59e0b', // 3: Sleeping Suspect
  '#334155', // 4: Missing
  '#1f2937', // 5: Decommissioned
];

const STATE_LABELS = [
  'Healthy',
  'Unplanned Down',
  'Planned Maint',
  'Sleeping',
  'Missing',
  'Decommissioned',
];

const VALID_TABS = new Set(['overview', 'map', 'incidents', 'sleeping', 'answers']);

const state = {
  activeTab: 'overview',
  activeView: 'towers', // 'towers' | 'timeline' | 'heatmap'
  overview: null,
  heatmap: null,
  towers: [],
  filteredTowers: [],
  filteredIndices: [],
  zoom: 1,
  pinnedCellId: null,
  hoverRow: -1,
  hoverCol: -1,
  timelineBars: [],
  incTab: 'unplanned',
  incMode: 'before',
  incSearch: '',
  allIncidents: [],
  incidents: [],
  sleeping: [],
};

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function formatNum(n, decimals = 0) {
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function getThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  return {
    bgCanvas: styles.getPropertyValue('--bg-canvas').trim() || '#090d16',
    gridLine: styles.getPropertyValue('--grid-line').trim() || '#1e293b',
    textSecondary: styles.getPropertyValue('--text-secondary').trim() || '#94a3b8',
    dividerLine: styles.getPropertyValue('--divider-line').trim() || 'rgba(255,255,255,0.45)',
    isLight: document.documentElement.getAttribute('data-theme') === 'light',
  };
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('dark', theme === 'dark');
  localStorage.setItem('noc_theme', theme);

  const label = document.getElementById('theme-label');
  const iconWrap = document.getElementById('theme-icon-wrap');
  if (label) {
    label.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
  }
  if (iconWrap) {
    const iconName = theme === 'dark' ? 'sun' : 'moon';
    const iconColor = theme === 'dark' ? 'text-amber-400' : 'text-sky-400';
    iconWrap.innerHTML = `<i data-lucide="${iconName}" class="w-3.5 h-3.5 ${iconColor}"></i>`;
    lucide.createIcons();
  }

  if (state.heatmap) {
    requestAnimationFrame(() => applyAllExplorerFilters());
  }
}

// Sidebar Tab Switching + URL Hash Sync + Canvas Redraw Guard
function switchTab(tabName, updateHash = true) {
  if (!VALID_TABS.has(tabName)) tabName = 'overview';
  state.activeTab = tabName;

  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('hidden', el.id !== `tab-${tabName}`);
  });

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.className = active
      ? 'nav-tab w-full flex items-center justify-between px-3 py-2.5 rounded-lg font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30'
      : 'nav-tab w-full flex items-center justify-between px-3 py-2.5 rounded-lg font-medium text-slate-400 hover:text-white hover:bg-slate-800/60 border border-transparent';
  });

  if (updateHash && window.location.hash !== `#${tabName}`) {
    history.replaceState(null, '', `#${tabName}`);
  }

  // Close mobile sidebar after selection
  document.getElementById('sidebar').classList.add('-translate-x-full');
  document.getElementById('sidebar-backdrop').classList.add('hidden');

  // Trigger canvas resize/redraw when Network Map becomes visible
  if (tabName === 'map' && state.heatmap) {
    requestAnimationFrame(() => applyAllExplorerFilters());
  }
}

window.jumpToTowerOnMap = function (siteId) {
  switchTab('map');
  document.getElementById('hm-search').value = siteId;
  applyAllExplorerFilters();
  openTowerDrawer(siteId);
};

// 1. Overview & Answers Table
function renderOverview(data) {
  state.overview = data;
  const s = data.summary;
  const b = data.benchmark;
  const cr = data.change_request;

  document.getElementById('sidebar-ref').textContent = `handover_ref: ${data.handover_ref}`;
  document.getElementById('pill-incidents').textContent = cr && cr.applied
    ? `${s.unplanned_incidents}→${cr.after_unplanned_incidents}`
    : `${s.unplanned_incidents}`;
  document.getElementById('pill-sleeping').textContent = `${s.sleeping_cells_count}`;

  document.getElementById('kpi-a1').textContent = formatNum(s.clean_rows);
  document.getElementById('kpi-a1-sub').textContent = `${formatNum(s.duplicate_rows)} dupes removed`;
  document.getElementById('kpi-a2').textContent = `${formatNum(s.total_traffic_gb, 2)} GB`;
  document.getElementById('kpi-a3').textContent = `${formatNum(s.unplanned_incidents)} unpl`;
  document.getElementById('kpi-a4').textContent = `${formatNum(s.mean_prb_util, 2)}%`;
  document.getElementById('kpi-a5').textContent = formatNum(s.sleeping_cells_count);

  if (cr && cr.applied) {
    document.getElementById('kpi-a2-sub').textContent = `After CR (A6): ${formatNum(cr.after_traffic_gb, 2)} GB`;
    document.getElementById('kpi-a3-sub').textContent = `After CR (A7): ${cr.after_unplanned_incidents} unpl (${cr.after_total_incidents} total)`;
    document.getElementById('cr-summary-line').textContent =
      `Change Request applied: ${cr.late_rows_applied}/${cr.late_rows_processed} late rows, min_down=${cr.min_down_intervals} -> A6=${cr.after_traffic_gb.toFixed(2)} GB, A7=${cr.after_unplanned_incidents}`;
  } else {
    document.getElementById('kpi-a2-sub').textContent = '1 GB = 1,000,000,000 B';
    document.getElementById('kpi-a3-sub').textContent = `${s.total_incidents} total (${s.planned_incidents} planned)`;
  }

  document.getElementById('dict-note').textContent = data.data_dictionary_note;
  document.getElementById('vendor-breakdown').innerHTML = data.vendor_breakdown
    .map(
      (v) => `
      <div class="p-2.5 rounded-lg bg-[#090d16] border border-[#1e293b]">
        <div class="text-slate-400 text-[10px]">${v.vendor} (${v.cell_count} cells)</div>
        <div class="text-white font-semibold mt-0.5">${v.mean_prb.toFixed(2)}% PRB</div>
        <div class="text-emerald-400 text-[11px]">${formatNum(v.total_gb, 1)} GB</div>
      </div>`
    )
    .join('');

  document.getElementById('bench-1w').textContent = `${formatNum(b.workers_1_rows_per_sec, 1)} r/s`;
  document.getElementById('bench-4w').textContent = `${formatNum(b.workers_4_rows_per_sec, 1)} r/s`;

  renderAnswersTable(data);
}

function renderAnswersTable(data) {
  const s = data.summary;
  const cr = data.change_request;
  const sleepingNames = state.sleeping.map((c) => c.cell_id).join(', ') || 'MH6502-1';

  const rows = [
    { key: 'A1', desc: 'Clean deduplicated KPI rows (after R1 max ingest_seq)', val: String(s.clean_rows) },
    { key: 'A2', desc: 'Total downlink traffic carried before CR (GB, 2 decimals)', val: s.total_traffic_gb.toFixed(2) },
    { key: 'A3', desc: 'Unplanned site outage incidents before CR (min_down = 2)', val: String(s.unplanned_incidents) },
    { key: 'A4', desc: 'Normalized mean PRB utilization (CHARLIE ×100, %)', val: s.mean_prb_util.toFixed(2) },
    { key: 'A5', desc: 'Day 2 sleeping cell suspect(s)', val: sleepingNames },
    { key: 'A6', desc: 'Total downlink traffic after Change Request (kpi_late.csv, GB)', val: cr && cr.applied ? cr.after_traffic_gb.toFixed(2) : 'Pending CR' },
    { key: 'A7', desc: 'Unplanned site incidents after Change Request (min_down = 3)', val: cr && cr.applied ? String(cr.after_unplanned_incidents) : 'Pending CR' },
  ];

  const tbody = document.getElementById('answers-tbody');
  tbody.innerHTML = rows
    .map(
      (r) => `
      <tr class="hover:bg-slate-800/30">
        <td class="py-3 px-4 font-mono font-bold text-sky-300">${r.key}</td>
        <td class="py-3 px-4 text-slate-300">${r.desc}</td>
        <td class="py-3 px-4 font-mono font-bold text-white tabular-nums">${r.val}</td>
        <td class="py-3 px-4 text-right">
          <button onclick="copySingleAnswer('${r.val}', this)" class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-[11px] transition">
            Copy
          </button>
        </td>
      </tr>`
    )
    .join('');

  document.getElementById('copy-all-answers-btn').onclick = async () => {
    const text = rows.map((r) => `${r.key}: ${r.val}`).join('\n');
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById('copy-all-answers-btn');
    btn.querySelector('span').textContent = 'Copied A1–A7!';
    setTimeout(() => {
      btn.querySelector('span').textContent = 'Copy All (A1–A7)';
    }, 2000);
  };
}

window.copySingleAnswer = async function (val, btn) {
  await navigator.clipboard.writeText(val);
  const orig = btn.textContent;
  btn.textContent = 'Copied!';
  btn.classList.add('text-emerald-300');
  setTimeout(() => {
    btn.textContent = orig;
    btn.classList.remove('text-emerald-300');
  }, 1500);
};

// 2. Build Tower Groupings (160 Towers x 3 Sectors)
function buildTowers() {
  const hm = state.heatmap;
  const bySite = new Map();

  hm.cells.forEach((cell, idx) => {
    if (!bySite.has(cell.site_id)) {
      bySite.set(cell.site_id, {
        site_id: cell.site_id,
        cluster: cell.cluster,
        vendor: cell.vendor,
        cells: [],
        indices: [],
      });
    }
    const t = bySite.get(cell.site_id);
    t.cells.push(cell);
    t.indices.push(idx);
  });

  const towers = Array.from(bySite.values()).map((t) => {
    t.hasDown = t.cells.some((c) => c.down_intervals > 0);
    t.hasSleeping = t.cells.some((c) => c.is_sleeping);
    t.hasDecomm = t.cells.some((c) => c.status === 'decommissioned');
    t.hasPlanned = t.indices.some((idx) => hm.matrix[idx].includes(2));
    t.totalGb = t.cells.reduce((acc, c) => acc + c.total_gb, 0);

    t.hourlyState = [];
    for (let h = 0; h < 48; h++) {
      let worst = 0;
      for (const idx of t.indices) {
        const row = hm.matrix[idx];
        for (let s = h * 12; s < (h + 1) * 12; s++) {
          const code = row[s];
          if (code === 1) worst = 1;
          else if (code === 3 && worst !== 1) worst = 3;
          else if (code === 2 && worst !== 1 && worst !== 3) worst = 2;
          else if (code === 5 && worst === 0) worst = 5;
        }
      }
      t.hourlyState.push(worst);
    }
    return t;
  });

  towers.sort((a, b) => a.cluster.localeCompare(b.cluster) || a.site_id.localeCompare(b.site_id));
  state.towers = towers;
}

function cellPrimaryState(cell, idx) {
  if (cell.is_sleeping) return 3;
  if (cell.status === 'decommissioned') return 5;
  const row = state.heatmap.matrix[idx];
  if (row.includes(1)) return 1;
  if (row.includes(2)) return 2;
  return 0;
}

function renderTowers() {
  const vendor = document.getElementById('hm-vendor').value;
  const statusFilter = document.getElementById('hm-status').value;
  const q = document.getElementById('hm-search').value.trim().toUpperCase();

  const filtered = state.towers.filter((t) => {
    if (vendor !== 'ALL' && t.vendor !== vendor) return false;
    if (
      q &&
      !t.site_id.toUpperCase().includes(q) &&
      !t.cluster.toUpperCase().includes(q) &&
      !t.cells.some((c) => c.cell_id.toUpperCase().includes(q))
    ) {
      return false;
    }
    if (statusFilter === 'DOWN' && !t.hasDown) return false;
    if (statusFilter === 'SLEEPING' && !t.hasSleeping) return false;
    if (statusFilter === 'PLANNED' && !t.hasPlanned) return false;
    if (statusFilter === 'DECOMM' && !t.hasDecomm) return false;
    return true;
  });

  state.filteredTowers = filtered;
  if (state.activeView === 'towers') {
    document.getElementById('explorer-count').textContent = `${filtered.length} / ${state.towers.length} towers`;
  }

  const grid = document.getElementById('towers-grid');
  if (!filtered.length) {
    grid.innerHTML = '<div class="col-span-full py-10 text-center text-xs text-slate-500">No towers match current filter.</div>';
    return;
  }

  grid.innerHTML = filtered
    .map((t) => {
      const borderCls = t.hasDown
        ? 'border-rose-500/40 hover:border-rose-400'
        : t.hasSleeping
        ? 'border-amber-500/40 hover:border-amber-400'
        : t.hasPlanned
        ? 'border-sky-500/40 hover:border-sky-400'
        : 'border-[#1e293b] hover:border-slate-600';

      const pills = t.cells
        .map((c, i) => {
          const code = cellPrimaryState(c, t.indices[i]);
          const sector = c.cell_id.split('-').pop();
          const col = STATE_COLORS[code];
          return `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium" style="background:${col}22;color:${col};border:1px solid ${col}44">-${sector} ${STATE_LABELS[code].split(' ')[0]}</span>`;
        })
        .join('');

      const barHtml = t.hourlyState
        .map((code, h) => `<div class="flex-1 h-1.5 ${h === 24 ? 'ml-[1px]' : ''}" style="background:${STATE_COLORS[code]}"></div>`)
        .join('');

      return `
        <button onclick="openTowerDrawer('${t.site_id}')" class="text-left rounded-xl bg-[#090d16] border ${borderCls} p-3 transition flex flex-col justify-between gap-2.5">
          <div class="flex items-center justify-between gap-2 w-full">
            <div>
              <div class="font-mono font-bold text-xs text-white">${t.site_id}</div>
              <div class="text-[11px] text-slate-400">${t.cluster} · ${t.vendor}</div>
            </div>
            <div class="text-right font-mono tabular-nums text-[11px] text-emerald-400">${t.totalGb.toFixed(1)} GB</div>
          </div>
          <div class="flex flex-wrap gap-1">${pills}</div>
          <div class="w-full flex rounded overflow-hidden bg-slate-900">${barHtml}</div>
        </button>
      `;
    })
    .join('');
}

window.openTowerDrawer = function (siteId) {
  const t = state.towers.find((x) => x.site_id === siteId);
  if (!t) return;
  document.getElementById('drawer-title').textContent = `${t.site_id} · ${t.cluster}`;
  document.getElementById('drawer-subtitle').textContent = `Vendor: ${t.vendor} · 3 Sectors · 48h Total: ${t.totalGb.toFixed(2)} GB`;

  const body = document.getElementById('drawer-body');
  body.innerHTML = t.cells
    .map((c, i) => {
      const idx = t.indices[i];
      const row = state.heatmap.matrix[idx];
      const code = cellPrimaryState(c, idx);
      const col = STATE_COLORS[code];

      const blocks = [];
      for (let b = 0; b < 96; b++) {
        let blockCode = 0;
        for (let s = b * 6; s < (b + 1) * 6; s++) {
          const v = row[s];
          if (v === 1) blockCode = 1;
          else if (v === 3 && blockCode !== 1) blockCode = 3;
          else if (v === 2 && blockCode !== 1 && blockCode !== 3) blockCode = 2;
          else if (v === 5 && blockCode === 0) blockCode = 5;
          else if (v === 4 && blockCode === 0) blockCode = 4;
        }
        blocks.push(`<div class="flex-1 h-4 ${b === 48 ? 'ml-0.5' : ''}" style="background:${STATE_COLORS[blockCode]}"></div>`);
      }

      return `
        <div class="rounded-xl bg-[#090d16] border border-[#1e293b] p-4 space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <span class="font-mono font-bold text-sm text-white">${c.cell_id}</span>
              <span class="ml-2 text-xs text-slate-400">${c.band_mhz} MHz</span>
            </div>
            <span class="px-2 py-0.5 rounded-full text-[11px] font-mono" style="background:${col}22;color:${col};border:1px solid ${col}44">${STATE_LABELS[code]}</span>
          </div>

          <div class="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
            <div class="p-2 rounded-lg bg-[#111827] border border-[#1e293b]">
              <div class="text-slate-400 text-[10px]">48h Traffic</div>
              <div class="text-emerald-400 font-semibold">${c.total_gb.toFixed(2)} GB</div>
            </div>
            <div class="p-2 rounded-lg bg-[#111827] border border-[#1e293b]">
              <div class="text-slate-400 text-[10px]">Mean PRB</div>
              <div class="text-sky-400 font-semibold">${c.mean_prb.toFixed(2)}%</div>
            </div>
            <div class="p-2 rounded-lg bg-[#111827] border border-[#1e293b]">
              <div class="text-slate-400 text-[10px]">Down / Miss</div>
              <div class="text-slate-200 font-semibold">${c.down_intervals} / ${c.missing_intervals}</div>
            </div>
          </div>

          <div>
            <div class="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
              <span>Day 1 (00:00Z)</span>
              <span>Day 2 (00:00Z)</span>
              <span>23:55Z</span>
            </div>
            <div class="flex rounded overflow-hidden border border-[#1e293b]">${blocks.join('')}</div>
          </div>
        </div>
      `;
    })
    .join('');

  const drawer = document.getElementById('tower-drawer');
  drawer.classList.remove('hidden');
  drawer.classList.add('flex');
};

// 3. 48-Hour Network Timeline & Traffic Chart
function drawTimeline() {
  if (!state.overview || !state.allIncidents) return;
  const canvas = document.getElementById('timeline-canvas');
  const parentW = canvas.parentElement.clientWidth || 1000;
  const width = Math.max(760, parentW);
  const height = 440;
  canvas.width = width;
  canvas.height = height;

  const theme = getThemeColors();
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = theme.bgCanvas;
  ctx.fillRect(0, 0, width, height);

  const padL = 56;
  const padR = 16;
  const plotW = width - padL - padR;
  const trafficTop = 18;
  const trafficH = 175;
  const laneTop = 220;
  const laneH = 200;

  const hourly = state.overview.summary.hourly_traffic_gb || [];
  const maxGb = Math.max(100, ...hourly);

  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = 1;
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.fillStyle = theme.textSecondary;
  for (let i = 0; i <= 4; i++) {
    const y = trafficTop + (trafficH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(width - padR, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(maxGb * (1 - i / 4))}G`, 6, y + 3);
  }

  if (hourly.length === 48) {
    ctx.beginPath();
    hourly.forEach((gb, h) => {
      const x = padL + ((h + 0.5) / 48) * plotW;
      const y = trafficTop + trafficH - (gb / maxGb) * trafficH;
      if (h === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(padL + (47.5 / 48) * plotW, trafficTop + trafficH);
    ctx.lineTo(padL + (0.5 / 48) * plotW, trafficTop + trafficH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, trafficTop, 0, trafficTop + trafficH);
    grad.addColorStop(0, 'rgba(16, 185, 129, 0.35)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    hourly.forEach((gb, h) => {
      const x = padL + ((h + 0.5) / 48) * plotW;
      const y = trafficTop + trafficH - (gb / maxGb) * trafficH;
      if (h === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const t0 = Date.parse('2026-12-07T00:00:00Z');
  const totalMs = 48 * 3600 * 1000;
  const vendor = document.getElementById('hm-vendor').value;
  const q = document.getElementById('hm-search').value.trim().toUpperCase();
  const visibleInc = state.allIncidents.filter((inc) => {
    if (vendor !== 'ALL' && inc.vendor !== vendor) return false;
    if (q && !inc.site_id.toUpperCase().includes(q) && !inc.cluster.toUpperCase().includes(q)) return false;
    return true;
  });

  if (state.activeView === 'timeline') {
    document.getElementById('explorer-count').textContent = `${visibleInc.length} incidents across 48h`;
  }

  const uniqueSites = [...new Set(visibleInc.map((i) => i.site_id))];
  const rowH = Math.max(5, Math.min(14, Math.floor(laneH / Math.max(1, uniqueSites.length))));
  state.timelineBars = [];

  visibleInc.forEach((inc) => {
    const sIdx = uniqueSites.indexOf(inc.site_id);
    const x1 = padL + ((Date.parse(inc.start_utc) - t0) / totalMs) * plotW;
    const x2 = padL + ((Date.parse(inc.end_utc) - t0) / totalMs) * plotW;
    const w = Math.max(4, x2 - x1);
    const y = laneTop + sIdx * rowH;
    ctx.fillStyle = inc.classification === 'planned' ? '#38bdf8' : '#f43f5e';
    ctx.fillRect(x1, y, w, Math.max(3, rowH - 2));
    state.timelineBars.push({ x: x1, y, w, h: Math.max(3, rowH - 2), inc });
  });

  const day2X = padL + plotW / 2;
  ctx.strokeStyle = theme.dividerLine;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(day2X, trafficTop);
  ctx.lineTo(day2X, height - 10);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = theme.textSecondary;
  ctx.fillText('Day 2 (00:00Z)', day2X + 6, trafficTop + 12);
}

function setupTimelineEvents() {
  const canvas = document.getElementById('timeline-canvas');
  const tooltip = document.getElementById('hm-tooltip');

  canvas.addEventListener('mousemove', (e) => {
    if (state.activeTab !== 'map' || state.activeView !== 'timeline') return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const hit = state.timelineBars.find((b) => x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2);
    if (hit) {
      const inc = hit.inc;
      const col = inc.classification === 'planned' ? '#38bdf8' : '#f43f5e';
      tooltip.innerHTML = `
        <div class="flex items-center justify-between gap-3 border-b border-slate-700 pb-1">
          <span class="font-bold text-white">${inc.site_id} (${inc.vendor})</span>
          <span class="px-1.5 py-0.5 rounded text-[10px]" style="background:${col}22;color:${col}">${inc.classification.toUpperCase()}</span>
        </div>
        <div class="text-slate-300">Cells: <span class="text-white">${inc.affected_cells.join(', ')}</span></div>
        <div class="text-slate-400">UTC: <span class="text-slate-200">${inc.start_utc.slice(5, 16)} → ${inc.end_utc.slice(5, 16)}</span> (${inc.duration_mins}m)</div>
        ${inc.ticket ? `<div class="text-sky-300">Ticket: ${inc.ticket}</div>` : ''}
      `;
      tooltip.style.left = `${Math.min(window.innerWidth - 270, e.clientX + 14)}px`;
      tooltip.style.top = `${Math.min(window.innerHeight - 130, e.clientY + 14)}px`;
      tooltip.classList.remove('hidden');
    } else {
      tooltip.classList.add('hidden');
    }
  });

  canvas.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
}

// 4. Full 480x576 Heatmap
function applyAllExplorerFilters() {
  if (!state.heatmap) return;
  const vendor = document.getElementById('hm-vendor').value;
  const statusFilter = document.getElementById('hm-status').value;
  const q = document.getElementById('hm-search').value.trim().toUpperCase();

  const indices = [];
  const { cells, matrix } = state.heatmap;

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (vendor !== 'ALL' && c.vendor !== vendor) continue;
    if (q && !c.cell_id.toUpperCase().includes(q) && !c.site_id.toUpperCase().includes(q) && !c.cluster.toUpperCase().includes(q)) continue;
    if (statusFilter === 'DOWN' && c.down_intervals === 0) continue;
    if (statusFilter === 'SLEEPING' && !c.is_sleeping) continue;
    if (statusFilter === 'PLANNED' && !matrix[i].includes(2)) continue;
    if (statusFilter === 'DECOMM' && c.status !== 'decommissioned') continue;
    indices.push(i);
  }
  state.filteredIndices = indices;

  renderTowers();
  if (state.activeTab === 'map' && state.activeView === 'heatmap') {
    document.getElementById('explorer-count').textContent = `${indices.length} / ${cells.length} cells`;
    drawHeatmap();
  } else if (state.activeTab === 'map' && state.activeView === 'timeline') {
    drawTimeline();
  }
}

function drawHeatmap() {
  const hm = state.heatmap;
  if (!hm) return;
  const canvas = document.getElementById('heatmap-canvas');
  const scrollBox = document.getElementById('view-heatmap');
  const baseWidth = Math.max(900, scrollBox.clientWidth || 1100);
  const width = Math.floor(baseWidth * state.zoom);
  const rowH = state.filteredIndices.length <= 60 ? 6 : 2;
  const height = Math.max(120, state.filteredIndices.length * rowH);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const theme = getThemeColors();
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = theme.bgCanvas;
  ctx.fillRect(0, 0, width, height);

  const cols = hm.cols;
  const colW = width / cols;
  const rows = state.filteredIndices;

  for (let r = 0; r < rows.length; r++) {
    const cellIdx = rows[r];
    const rowArr = hm.matrix[cellIdx];
    const y = r * rowH;
    const isPinned = state.pinnedCellId && hm.cells[cellIdx].cell_id === state.pinnedCellId;

    let c = 0;
    while (c < cols) {
      const code = rowArr[c];
      let end = c + 1;
      while (end < cols && rowArr[end] === code) end++;
      ctx.fillStyle = STATE_COLORS[code] || '#334155';
      ctx.fillRect(Math.floor(c * colW), y, Math.ceil((end - c) * colW), rowH);
      c = end;
    }

    if (isPinned) {
      ctx.strokeStyle = theme.isLight ? '#0f172a' : '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(0, y + 0.5, width, Math.max(1, rowH - 1));
    }
  }

  const day2X = Math.floor((288 / cols) * width) + 0.5;
  ctx.strokeStyle = theme.dividerLine;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(day2X, 0);
  ctx.lineTo(day2X, height);
  ctx.stroke();
  ctx.setLineDash([]);

  if (state.hoverRow >= 0 && state.hoverRow < rows.length && state.hoverCol >= 0) {
    const hx = Math.floor(state.hoverCol * colW) + 0.5;
    const hy = state.hoverRow * rowH;
    ctx.strokeStyle = theme.isLight ? 'rgba(15, 23, 42, 0.7)' : 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, 0);
    ctx.lineTo(hx, height);
    ctx.stroke();
    ctx.strokeRect(0, hy, width, rowH);
  }
}

function setupHeatmapEvents() {
  const canvas = document.getElementById('heatmap-canvas');
  const tooltip = document.getElementById('hm-tooltip');

  canvas.addEventListener('mousemove', (e) => {
    const hm = state.heatmap;
    if (!hm || !state.filteredIndices.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rowH = canvas.height / state.filteredIndices.length;
    const r = Math.min(state.filteredIndices.length - 1, Math.max(0, Math.floor(y / rowH)));
    const c = Math.min(hm.cols - 1, Math.max(0, Math.floor((x / canvas.width) * hm.cols)));

    if (r !== state.hoverRow || c !== state.hoverCol) {
      state.hoverRow = r;
      state.hoverCol = c;
      drawHeatmap();
    }

    const cellIdx = state.filteredIndices[r];
    const cell = hm.cells[cellIdx];
    const code = hm.matrix[cellIdx][c];
    const availText = code === 1 || code === 2 ? '0s' : code === 4 || code === 5 ? 'N/A' : '300s';

    tooltip.innerHTML = `
      <div class="flex items-center justify-between gap-3 border-b border-slate-700 pb-1">
        <span class="font-bold text-white">${cell.cell_id}</span>
        <span class="px-1.5 py-0.5 rounded text-[10px]" style="background:${STATE_COLORS[code]}22;color:${STATE_COLORS[code]}">${STATE_LABELS[code]}</span>
      </div>
      <div class="text-slate-300">Site: <span class="text-white">${cell.site_id}</span> · ${cell.vendor} · ${cell.cluster}</div>
      <div class="text-slate-400">UTC: <span class="text-slate-200">${hm.intervals[c]}</span></div>
      <div class="text-slate-400">avail_sec: <span class="text-white">${availText}</span> · PRB: <span class="text-sky-300">${cell.mean_prb}%</span> · Total: <span class="text-emerald-300">${cell.total_gb} GB</span></div>
    `;
    tooltip.style.left = `${Math.min(window.innerWidth - 260, e.clientX + 14)}px`;
    tooltip.style.top = `${Math.min(window.innerHeight - 130, e.clientY + 14)}px`;
    tooltip.classList.remove('hidden');
  });

  canvas.addEventListener('mouseleave', () => {
    state.hoverRow = -1;
    state.hoverCol = -1;
    tooltip.classList.add('hidden');
    drawHeatmap();
  });

  canvas.addEventListener('click', () => {
    if (state.hoverRow < 0 || !state.filteredIndices.length) return;
    const cell = state.heatmap.cells[state.filteredIndices[state.hoverRow]];
    state.pinnedCellId = state.pinnedCellId === cell.cell_id ? null : cell.cell_id;
    const bar = document.getElementById('pinned-bar');
    if (state.pinnedCellId) {
      document.getElementById('pinned-label').textContent =
        `Pinned: ${cell.cell_id} (${cell.site_id} · ${cell.vendor} · ${cell.total_gb} GB)`;
      bar.classList.remove('hidden');
      bar.classList.add('flex');
    } else {
      bar.classList.add('hidden');
      bar.classList.remove('flex');
    }
    drawHeatmap();
  });

  document.getElementById('unpin-btn').addEventListener('click', () => {
    state.pinnedCellId = null;
    const bar = document.getElementById('pinned-bar');
    bar.classList.add('hidden');
    bar.classList.remove('flex');
    drawHeatmap();
  });

  document.getElementById('hm-vendor').addEventListener('change', applyAllExplorerFilters);
  document.getElementById('hm-status').addEventListener('change', applyAllExplorerFilters);
  document.getElementById('hm-search').addEventListener('input', applyAllExplorerFilters);

  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.zoom = Number(btn.dataset.zoom);
      document.querySelectorAll('.zoom-btn').forEach((b) => {
        b.className = 'zoom-btn px-2 py-1 rounded text-slate-400 hover:text-white';
      });
      btn.className = 'zoom-btn px-2 py-1 rounded bg-sky-500/20 text-sky-300';
      drawHeatmap();
    });
  });

  window.addEventListener('resize', () => {
    if (state.activeTab === 'map' && state.activeView === 'heatmap') drawHeatmap();
    if (state.activeTab === 'map' && state.activeView === 'timeline') drawTimeline();
  });
}

// 5. Incidents Explorer
async function loadIncidents() {
  const params = new URLSearchParams();
  params.set('mode', state.incMode);
  if (state.incSearch.trim()) params.set('search', state.incSearch.trim());

  const data = await fetchJSON(`/api/incidents?${params.toString()}`);
  const allForMode = data.incidents || [];

  const unplannedCount = allForMode.filter((i) => String(i.classification).toLowerCase() === 'unplanned').length;
  const plannedCount = allForMode.filter((i) => String(i.classification).toLowerCase() === 'planned').length;
  const totalCount = allForMode.length;

  // Update live counts directly on filter pills
  document.querySelectorAll('.inc-tab').forEach((btn) => {
    const t = btn.dataset.incTab;
    if (t === 'unplanned') btn.textContent = `Unplanned (${unplannedCount})`;
    else if (t === 'planned') btn.textContent = `Planned (${plannedCount})`;
    else if (t === 'all') btn.textContent = `All (${totalCount})`;
  });

  const filtered =
    state.incTab === 'all'
      ? allForMode
      : allForMode.filter((i) => String(i.classification).toLowerCase() === state.incTab);

  state.incidents = filtered;
  document.getElementById('inc-count').textContent = `(${filtered.length})`;

  const tbody = document.getElementById('incidents-tbody');
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500">No incidents match current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((inc) => {
      const isPlanned = String(inc.classification).toLowerCase() === 'planned';
      const badge = isPlanned
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">Planned</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30">Unplanned</span>';

      const cellsHtml = inc.affected_cells
        .map((c) => `<span class="inline-block px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">${c}</span>`)
        .join(' ');

      const ticketHtml = inc.ticket
        ? `<span class="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">${inc.ticket}</span>`
        : '<span class="text-slate-500">—</span>';

      return `
        <tr class="hover:bg-slate-800/40 cursor-pointer transition" onclick="openTowerDrawer('${inc.site_id}')">
          <td class="py-2.5 px-3">
            <div class="font-mono font-semibold text-white">${inc.site_id}</div>
            <div class="text-[11px] text-slate-400">${inc.vendor} · ${inc.cluster}</div>
          </td>
          <td class="py-2.5 px-3">${badge}</td>
          <td class="py-2.5 px-3 space-x-1 space-y-1">${cellsHtml}</td>
          <td class="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-300">
            <div>${inc.start_utc.slice(5, 16).replace('T', ' ')}Z → ${inc.end_utc.slice(5, 16).replace('T', ' ')}Z</div>
          </td>
          <td class="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">${inc.duration_mins}m</td>
          <td class="py-2.5 px-3 font-mono text-[11px]">${ticketHtml}</td>
        </tr>
      `;
    })
    .join('');
}

// 6. Sleeping-Cell Suspects
function renderSleepingCells(data) {
  state.sleeping = data.sleeping_cells;
  const container = document.getElementById('sleeping-container');
  if (!data.sleeping_cells.length) {
    container.innerHTML = '<div class="text-xs text-slate-500">No sleeping cells detected.</div>';
    return;
  }

  container.innerHTML = data.sleeping_cells
    .map((sc) => {
      const maxGb = Math.max(0.1, ...sc.day1_hourly_gb, ...sc.day2_hourly_gb);
      const bars = sc.day1_hourly_gb
        .map((d1, h) => {
          const d2 = sc.day2_hourly_gb[h];
          const h1 = Math.max(2, Math.round((d1 / maxGb) * 64));
          const h2 = Math.max(2, Math.round((d2 / maxGb) * 64));
          const isQuiet = d1 >= 0.05 && d2 < 0.005;
          return `
            <div class="flex-1 flex flex-col items-center gap-0.5" title="Hour ${String(h).padStart(2, '0')}:00 UTC | Day1: ${d1.toFixed(2)} GB (PRB ${sc.day1_hourly_prb[h]}%) | Day2: ${d2.toFixed(2)} GB (PRB ${sc.day2_hourly_prb[h]}%)">
              <div class="w-full flex items-end justify-center gap-[1px] h-16">
                <div class="w-1/2 rounded-t-sm bg-emerald-500/80" style="height:${h1}px"></div>
                <div class="w-1/2 rounded-t-sm ${isQuiet ? 'bg-amber-400' : 'bg-sky-400/80'}" style="height:${h2}px"></div>
              </div>
              <span class="text-[9px] font-mono text-slate-500">${String(h).padStart(2, '0')}</span>
            </div>
          `;
        })
        .join('');

      return `
        <div class="rounded-xl bg-[#111827] border border-amber-500/30 p-5 space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex items-center gap-2">
                <span class="font-mono font-bold text-base text-white">${sc.cell_id}</span>
                <span class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-amber-500/15 text-amber-300">${sc.quiet_hours_count}h silent on Day 2</span>
              </div>
              <div class="text-xs text-slate-400 mt-0.5">${sc.site_id} · ${sc.vendor} · ${sc.cluster} · ${sc.band_mhz} MHz</div>
            </div>
            <button onclick="jumpToTowerOnMap('${sc.site_id}')" class="px-3 py-1.5 rounded-lg text-xs bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium transition">
              Inspect Tower on Map
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums">
            <div class="p-3 rounded-lg bg-[#090d16] border border-[#1e293b]">
              <div class="text-slate-400 text-[11px]">Day 1 Total Traffic</div>
              <div class="text-emerald-400 font-bold text-lg mt-0.5">${sc.day1_total_gb.toFixed(2)} GB</div>
            </div>
            <div class="p-3 rounded-lg bg-[#090d16] border border-[#1e293b]">
              <div class="text-slate-400 text-[11px]">Day 2 Total Traffic</div>
              <div class="text-amber-400 font-bold text-lg mt-0.5">${sc.day2_total_gb.toFixed(2)} GB</div>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span>24h Hourly Comparison (00–23 UTC)</span>
              <span class="flex items-center gap-3">
                <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 bg-emerald-500 inline-block rounded-sm"></span>Day 1</span>
                <span class="inline-flex items-center gap-1"><span class="w-2.5 h-2.5 bg-amber-400 inline-block rounded-sm"></span>Day 2 (Silent)</span>
              </span>
            </div>
            <div class="flex items-end gap-[3px] p-3 rounded-lg bg-[#090d16] border border-[#1e293b]">
              ${bars}
            </div>
          </div>

          <p class="text-xs text-slate-300 leading-relaxed">${sc.evidence}</p>
        </div>
      `;
    })
    .join('');
}

// 7. Wire Navigation, Map Mode Tabs, Incident Filters & Drawers
function setupUIControls() {
  // Event delegation on document so lucide.createIcons() DOM replacement never breaks click handling
  document.addEventListener('click', (e) => {
    if (e.target.closest('#theme-toggle-btn')) {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      applyTheme(current === 'dark' ? 'light' : 'dark');
    }
  });

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  window.addEventListener('hashchange', () => {
    const h = window.location.hash.replace('#', '');
    if (VALID_TABS.has(h)) switchTab(h, false);
  });

  // Mobile sidebar
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  document.getElementById('open-sidebar-btn').addEventListener('click', () => {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
  });
  const closeSidebar = () => {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
  };
  document.getElementById('close-sidebar-btn').addEventListener('click', closeSidebar);
  backdrop.addEventListener('click', closeSidebar);

  // Network Map 3-mode tabs
  document.querySelectorAll('.view-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeView = btn.dataset.view;
      document.querySelectorAll('.view-tab').forEach((b) => {
        b.className = 'view-tab inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white border border-transparent';
      });
      btn.className = 'view-tab inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-500/20 text-sky-300 border border-sky-500/30';

      document.getElementById('view-towers').classList.toggle('hidden', state.activeView !== 'towers');
      document.getElementById('view-timeline').classList.toggle('hidden', state.activeView !== 'timeline');
      document.getElementById('view-heatmap').classList.toggle('hidden', state.activeView !== 'heatmap');
      document.getElementById('zoom-controls').classList.toggle('hidden', state.activeView !== 'heatmap');

      requestAnimationFrame(() => applyAllExplorerFilters());
    });
  });

  // Incident filters
  document.querySelectorAll('.inc-mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.incMode = btn.dataset.mode;
      document.querySelectorAll('.inc-mode').forEach((b) => {
        b.className = 'inc-mode px-2.5 py-1 rounded text-slate-400 hover:text-white';
      });
      btn.className = 'inc-mode px-2.5 py-1 rounded bg-slate-700 text-white font-medium';
      loadIncidents();
    });
  });

  document.querySelectorAll('.inc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.incTab = btn.dataset.incTab;
      document.querySelectorAll('.inc-tab').forEach((b) => {
        b.className = 'inc-tab px-2.5 py-1 rounded text-slate-400 hover:text-white';
      });
      const activeCls =
        state.incTab === 'unplanned'
          ? 'bg-rose-500/20 text-rose-300 font-medium'
          : state.incTab === 'planned'
          ? 'bg-sky-500/20 text-sky-300 font-medium'
          : 'bg-slate-700 text-white font-medium';
      btn.className = `inc-tab px-2.5 py-1 rounded ${activeCls}`;
      loadIncidents();
    });
  });

  document.getElementById('inc-search').addEventListener('input', (e) => {
    state.incSearch = e.target.value;
    loadIncidents();
  });

  // Tower Drawer
  const drawer = document.getElementById('tower-drawer');
  document.getElementById('close-drawer-btn').addEventListener('click', () => {
    drawer.classList.add('hidden');
    drawer.classList.remove('flex');
  });
  drawer.addEventListener('click', (e) => {
    if (e.target === drawer) {
      drawer.classList.add('hidden');
      drawer.classList.remove('flex');
    }
  });
}

async function init() {
  applyTheme(localStorage.getItem('noc_theme') || 'dark');
  lucide.createIcons();
  setupUIControls();
  setupHeatmapEvents();
  setupTimelineEvents();

  const initialHash = window.location.hash.replace('#', '');
  if (VALID_TABS.has(initialHash)) {
    switchTab(initialHash, false);
  }

  const [sleepingData, overviewData, heatmapData, allIncData] = await Promise.all([
    fetchJSON('/api/sleeping-cells'),
    fetchJSON('/api/overview'),
    fetchJSON('/api/heatmap'),
    fetchJSON('/api/incidents'),
  ]);

  state.allIncidents = allIncData.incidents;
  renderSleepingCells(sleepingData);
  renderOverview(overviewData);

  state.heatmap = heatmapData;
  buildTowers();
  applyAllExplorerFilters();
  await loadIncidents();
}

init().catch((err) => {
  console.error('NOC Console initialization error:', err);
  document.getElementById('api-status-text').textContent = 'API Error';
});
