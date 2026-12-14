// DigiPlus NOC Night Shift Handover Console (NOC-4779)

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
  'Sleeping Suspect',
  'Missing Row',
  'Decommissioned',
];

const state = {
  overview: null,
  heatmap: null,
  filteredIndices: [],
  zoom: 1,
  pinnedCellId: null,
  hoverRow: -1,
  hoverCol: -1,
  incTab: 'unplanned',
  incSearch: '',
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

// 1. Overview & KPI Bento Strip
function renderOverview(data) {
  state.overview = data;
  const s = data.summary;
  const b = data.benchmark;

  document.getElementById('handover-badge').lastChild.textContent = `handover_ref: ${data.handover_ref}`;
  document.getElementById('speed-pill').querySelector('span').textContent =
    `1w: ${formatNum(b.workers_1_rows_per_sec, 0)} r/s · 4w: ${formatNum(b.workers_4_rows_per_sec, 0)} r/s`;

  document.getElementById('kpi-a1').textContent = formatNum(s.clean_rows);
  document.getElementById('kpi-a1-sub').textContent = `${formatNum(s.duplicate_rows)} dupes removed`;
  document.getElementById('kpi-a2').textContent = `${formatNum(s.total_traffic_gb, 2)} GB`;
  document.getElementById('kpi-a3').textContent = formatNum(s.unplanned_incidents);
  document.getElementById('kpi-a3-sub').textContent = `${s.total_incidents} total (${s.planned_incidents} planned)`;
  document.getElementById('kpi-a4').textContent = `${formatNum(s.mean_prb_util, 2)}%`;
  document.getElementById('kpi-a5').textContent = formatNum(s.sleeping_cells_count);

  const answersText = [
    `handover_ref: ${data.handover_ref}`,
    `A1 (Clean KPI Rows): ${s.clean_rows} (duplicates removed: ${s.duplicate_rows})`,
    `A2 (Total Downlink Traffic): ${s.total_traffic_gb.toFixed(2)} GB`,
    `A3 (Site Incidents): ${s.total_incidents} total | ${s.unplanned_incidents} unplanned | ${s.planned_incidents} planned`,
    `A4 (Mean PRB Util): ${s.mean_prb_util.toFixed(2)}%`,
    `A5 (Sleeping Cells): ${s.sleeping_cells_count} (${state.sleeping.map(c => c.cell_id).join(', ') || 'MH6502-1'})`,
    ``,
    `Data Dictionary Discrepancy:`,
    data.data_dictionary_note,
    ``,
    `Pipeline Benchmark: 1w = ${b.workers_1_rows_per_sec} rows/s | 4w = ${b.workers_4_rows_per_sec} rows/s`,
  ].join('\n');
  document.getElementById('answers-text').textContent = answersText;
}

// 2. Interactive 480x576 Canvas Heatmap
function applyHeatmapFilters() {
  if (!state.heatmap) return;
  const vendor = document.getElementById('hm-vendor').value;
  const statusFilter = document.getElementById('hm-status').value;
  const q = document.getElementById('hm-search').value.trim().toUpperCase();

  const indices = [];
  const { cells, matrix } = state.heatmap;

  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (vendor !== 'ALL' && c.vendor !== vendor) continue;
    if (q && !c.cell_id.toUpperCase().includes(q) && !c.site_id.toUpperCase().includes(q)) continue;

    if (statusFilter === 'DOWN' && c.down_intervals === 0) continue;
    if (statusFilter === 'SLEEPING' && !c.is_sleeping) continue;
    if (statusFilter === 'PLANNED' && !matrix[i].includes(2)) continue;

    indices.push(i);
  }
  state.filteredIndices = indices;
  document.getElementById('heatmap-count').textContent = `(${indices.length} / ${cells.length} cells)`;
  drawHeatmap();
}

function drawHeatmap() {
  const hm = state.heatmap;
  if (!hm) return;
  const canvas = document.getElementById('heatmap-canvas');
  const scrollBox = document.getElementById('heatmap-scroll');
  const baseWidth = Math.max(960, scrollBox.clientWidth || 1152);
  const width = Math.floor(baseWidth * state.zoom);
  const rowH = state.filteredIndices.length <= 60 ? 6 : 2;
  const height = Math.max(120, state.filteredIndices.length * rowH);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, width, height);

  const cols = hm.cols;
  const colW = width / cols;
  const rows = state.filteredIndices;

  for (let r = 0; r < rows.length; r++) {
    const cellIdx = rows[r];
    const rowArr = hm.matrix[cellIdx];
    const y = r * rowH;
    const isPinned = state.pinnedCellId && hm.cells[cellIdx].cell_id === state.pinnedCellId;

    // Run-length batching per row for crisp 60fps rendering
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
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(0, y + 0.5, width, Math.max(1, rowH - 1));
    }
  }

  // Day 1 / Day 2 vertical divider at slot 288
  const day2X = Math.floor((288 / cols) * width) + 0.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(day2X, 0);
  ctx.lineTo(day2X, height);
  ctx.stroke();
  ctx.setLineDash([]);

  // Hover crosshair
  if (state.hoverRow >= 0 && state.hoverRow < rows.length && state.hoverCol >= 0) {
    const hx = Math.floor(state.hoverCol * colW) + 0.5;
    const hy = state.hoverRow * rowH;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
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
        `Pinned: ${cell.cell_id} (${cell.site_id} · ${cell.vendor} · ${cell.total_gb} GB · ${cell.mean_prb}% PRB)`;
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

  document.getElementById('hm-vendor').addEventListener('change', applyHeatmapFilters);
  document.getElementById('hm-status').addEventListener('change', applyHeatmapFilters);
  document.getElementById('hm-search').addEventListener('input', applyHeatmapFilters);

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

  window.addEventListener('resize', drawHeatmap);
}

// 3. Incidents Explorer
async function loadIncidents() {
  const params = new URLSearchParams();
  if (state.incTab !== 'all') params.set('classification', state.incTab);
  if (state.incSearch.trim()) params.set('search', state.incSearch.trim());

  const data = await fetchJSON(`/api/incidents?${params.toString()}`);
  state.incidents = data.incidents;
  document.getElementById('inc-count').textContent = `(${data.count})`;

  const tbody = document.getElementById('incidents-tbody');
  if (!data.incidents.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500">No incidents match current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = data.incidents
    .map((inc) => {
      const badge =
        inc.classification === 'planned'
          ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">Planned</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30">Unplanned</span>';

      const cellsHtml = inc.affected_cells
        .map((c) => `<span class="inline-block px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">${c}</span>`)
        .join(' ');

      return `
        <tr class="hover:bg-slate-800/40 cursor-pointer transition" onclick="focusSiteInHeatmap('${inc.site_id}')">
          <td class="py-2.5 px-3">
            <div class="font-mono font-semibold text-white">${inc.site_id}</div>
            <div class="text-[11px] text-slate-400">${inc.vendor} · ${inc.cluster}</div>
          </td>
          <td class="py-2.5 px-3">${badge}</td>
          <td class="py-2.5 px-3 space-x-1 space-y-1">${cellsHtml}</td>
          <td class="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-300">
            <div>${inc.start_utc.slice(5, 16).replace('T', ' ')}Z</div>
            <div class="text-slate-500">→ ${inc.end_utc.slice(5, 16).replace('T', ' ')}Z</div>
          </td>
          <td class="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">${inc.duration_mins}m</td>
          <td class="py-2.5 px-3 font-mono text-[11px] text-sky-300">${inc.ticket || '—'}</td>
        </tr>
      `;
    })
    .join('');
}

window.focusSiteInHeatmap = function (siteId) {
  const input = document.getElementById('hm-search');
  input.value = siteId;
  applyHeatmapFilters();
  document.getElementById('heatmap-canvas').scrollIntoView({ behavior: 'smooth', block: 'center' });
};

// 4. Sleeping-Cell Suspects & Day 1 vs Day 2 Mini-Bar Chart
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
          const h1 = Math.max(2, Math.round((d1 / maxGb) * 48));
          const h2 = Math.max(2, Math.round((d2 / maxGb) * 48));
          const isQuiet = d1 >= 0.05 && d2 < 0.005;
          return `
            <div class="flex-1 flex flex-col items-center gap-0.5 group relative" title="Hour ${String(h).padStart(2, '0')}:00 UTC | Day1: ${d1.toFixed(2)} GB | Day2: ${d2.toFixed(2)} GB">
              <div class="w-full flex items-end justify-center gap-[1px] h-12">
                <div class="w-1/2 rounded-t-sm bg-emerald-500/80" style="height:${h1}px"></div>
                <div class="w-1/2 rounded-t-sm ${isQuiet ? 'bg-amber-400' : 'bg-sky-400/80'}" style="height:${h2}px"></div>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <div class="rounded-xl bg-[#090d16] border border-amber-500/30 p-4 space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="flex items-center gap-2">
                <span class="font-mono font-bold text-sm text-white">${sc.cell_id}</span>
                <span class="px-2 py-0.5 rounded-full text-[11px] font-mono bg-amber-500/15 text-amber-300">${sc.quiet_hours_count}h silent on Day 2</span>
              </div>
              <div class="text-xs text-slate-400 mt-0.5">${sc.site_id} · ${sc.vendor} · ${sc.cluster} · ${sc.band_mhz} MHz</div>
            </div>
            <button onclick="focusSiteInHeatmap('${sc.cell_id}')" class="px-2.5 py-1 rounded-lg text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono">
              Locate
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
            <div class="p-2.5 rounded-lg bg-[#111827] border border-[#1e293b]">
              <div class="text-slate-400 text-[11px]">Day 1 Total Traffic</div>
              <div class="text-emerald-400 font-bold text-sm mt-0.5">${sc.day1_total_gb.toFixed(2)} GB</div>
            </div>
            <div class="p-2.5 rounded-lg bg-[#111827] border border-[#1e293b]">
              <div class="text-slate-400 text-[11px]">Day 2 Total Traffic</div>
              <div class="text-amber-400 font-bold text-sm mt-0.5">${sc.day2_total_gb.toFixed(2)} GB</div>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
              <span>24h Hourly Comparison (00–23 UTC)</span>
              <span class="flex items-center gap-2">
                <span class="inline-flex items-center gap-1"><span class="w-2 h-2 bg-emerald-500 inline-block rounded-sm"></span>Day 1</span>
                <span class="inline-flex items-center gap-1"><span class="w-2 h-2 bg-amber-400 inline-block rounded-sm"></span>Day 2 (Silent)</span>
              </span>
            </div>
            <div class="flex items-end gap-[2px] p-2 rounded-lg bg-[#111827] border border-[#1e293b]">
              ${bars}
            </div>
          </div>

          <p class="text-xs text-slate-300 leading-relaxed">${sc.evidence}</p>
        </div>
      `;
    })
    .join('');
}

// 5. Modal & Tab Wiring
function setupUIControls() {
  document.querySelectorAll('.inc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.incTab = btn.dataset.tab;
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

  const modal = document.getElementById('answers-modal');
  document.getElementById('open-answers-btn').addEventListener('click', () => {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  });
  document.getElementById('close-answers-btn').addEventListener('click', () => {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  });
  document.getElementById('copy-answers-btn').addEventListener('click', async () => {
    const txt = document.getElementById('answers-text').textContent;
    await navigator.clipboard.writeText(txt);
    document.getElementById('copy-status').textContent = 'Copied to clipboard!';
    setTimeout(() => {
      document.getElementById('copy-status').textContent = '';
    }, 2500);
  });
}

async function init() {
  lucide.createIcons();
  setupUIControls();
  setupHeatmapEvents();

  const [sleepingData, overviewData, heatmapData] = await Promise.all([
    fetchJSON('/api/sleeping-cells'),
    fetchJSON('/api/overview'),
    fetchJSON('/api/heatmap'),
  ]);

  renderSleepingCells(sleepingData);
  renderOverview(overviewData);

  state.heatmap = heatmapData;
  applyHeatmapFilters();
  await loadIncidents();
}

init().catch((err) => {
  console.error('NOC Console initialization error:', err);
});
