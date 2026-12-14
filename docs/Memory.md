# Memory — Phase 1 Verified State

- **Files**:
  - `src/config.py`, `src/db.py`, `src/pipeline.py`, `src/inspect_data.py`
  - `storage/noc.db` (SQLite, gitignored)
- **SQLite Schema (`storage/noc.db`)**:
  - `summary`: `id`, `handover_ref` (`NOC-4779`), `raw_rows`, `clean_rows`, `duplicate_rows`, `total_traffic_gb`, `total_incidents`, `planned_incidents`, `unplanned_incidents`, `mean_prb_util`, `sleeping_cells_count`, `workers`, `elapsed_sec`, `rows_per_sec`, `generated_at`.
  - `incidents`: `id`, `site_id`, `cluster`, `vendor`, `start_ts`, `end_ts`, `duration_min`, `affected_cells` (JSON), `cell_count`, `classification`, `ticket`, `activity`.
  - `sleeping_cells`: `cell_id`, `site_id`, `cluster`, `vendor`, `band_mhz`, `quiet_hours_count`, `day1_hourly_gb` (JSON), `day2_hourly_gb` (JSON), `day1_hourly_prb` (JSON), `day2_hourly_prb` (JSON), `day1_total_gb`, `day2_total_gb`, `evidence`.
  - `cell_matrix`: `cell_id`, `site_id`, `cluster`, `vendor`, `band_mhz`, `status`, `decommissioned_at`, `is_sleeping`, `total_gb`, `mean_prb`, `down_intervals`, `missing_intervals`, `slots` (576-char string).
- **Verified Outputs (`A1`–`A5`)**:
  - `A1`: `273,118` clean rows (`5,367` duplicates removed from `278,485` raw)
  - `A2`: `68,561.35` GB total downlink traffic
  - `A3`: `31` site incidents (`6` planned, `25` unplanned)
  - `A4`: `42.08%` mean `prb_util` (`ALPHA`/`BRAVO` ×1, `CHARLIE` ×100)
  - `A5`: `1` sleeping cell (`MH6502-1`, 4 quiet hours on Day 2)
