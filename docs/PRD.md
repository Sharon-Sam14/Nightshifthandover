# PRD — DigiPlus NOC Night Shift Handover

- **Target User**: Incoming NOC engineer taking over night-shift operations (zero login screen; immediate operational visibility).
- **Core Pipeline Outputs**:
  - `A1`: Deduplicated KPI row count & duplicate count (`(cell_id, ts)` keeping highest `ingest_seq`).
  - `A2`: Total downlink traffic (GB) computed from `dl_bytes_total` deltas.
  - `A3`: Site-level outage incidents classified as `planned` vs `unplanned` against IST maintenance windows.
  - `A4`: Vendor-normalized mean `prb_util` (`0–100%`).
  - `A5`: Sleeping-cell suspects (Day 2 `avail_sec > 0` with zero/near-zero traffic where Day 1 had normal traffic).
  - `A6`–`A7`: Post-change verification outputs (run metrics / throughput & handover summary).
- **Console Views (Single-Page App)**:
  - **Incidents Explorer**: Filterable table/list of site incidents (`planned`/`unplanned`, duration, affected cells, maintenance ticket).
  - **480×576 Cell-Time Heatmap**: Interactive HTML5 `<canvas>` grid (480 cells × 576 5-min intervals across 48h) with hover tooltip & click drill-down drawer.
  - **Sleeping-Cell Suspects**: Ranked suspect list with Day 1 vs Day 2 hourly traffic evidence.
