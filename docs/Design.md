# Design — DigiPlus NOC Console UI

- **Palette (Dark NOC)**:
  - Canvas background: `#090d16`
  - Cards / panels: `#111827`
  - Borders: `#1e293b`
  - Healthy: `#10b981` (emerald)
  - Down / Unplanned: `#f43f5e` (rose)
  - Sleeping suspect: `#f59e0b` (amber)
  - Planned maintenance: `#38bdf8` (sky)
  - Missing row: `#334155` (slate)
  - Decommissioned: `#1f2937`
- **Typography**:
  - Monospace tabular numerals (`JetBrains Mono` / `ui-monospace`, `tabular-nums`) for all KPIs, timestamps, GB, and percentages.
- **Interaction & Layout**:
  - Single-page layout, no login screen, top KPI strip (`A1`–`A5` + `NOC-4779` badge) + 3 view tabs.
  - Interactive 480×576 HTML5 `<canvas>` heatmap with hover crosshair/tooltip and click-to-open slide-over drill-down drawer.
