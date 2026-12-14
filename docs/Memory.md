# Memory — Verified State

- **Files**:
  - `src/config.py`, `src/db.py`, `src/pipeline.py`, `src/inspect_data.py`, `src/api.py`
  - `tests/test_api.py`, `static/index.html`, `storage/noc.db` (gitignored)
- **SQLite Tables (`storage/noc.db`)**:
  - `summary`: `handover_ref` (`NOC-4779`), `raw_rows`, `clean_rows`, `duplicate_rows`, `total_traffic_gb`, `total_incidents`, `planned_incidents`, `unplanned_incidents`, `mean_prb_util`, `sleeping_cells_count`, `workers`, `elapsed_sec`, `rows_per_sec`, `generated_at`.
  - `incidents` (31), `sleeping_cells` (1), `cell_matrix` (480 × 576-char `slots`).
- **FastAPI Endpoints (`src/api.py`, all JSON include `"handover_ref": "NOC-4779"`)**:
  - `GET /` -> `static/index.html`
  - `GET /api/overview` -> `A1`–`A5`, `benchmark`, `vendor_breakdown`, `data_dictionary_note`
  - `GET /api/incidents` -> filterable (`classification`, `site_id`, `vendor`, `search`)
  - `GET /api/heatmap` -> `480 × 576` int matrix + `cells` + `intervals`
  - `GET /api/sleeping-cells` -> Day 1 vs Day 2 hourly GB & PRB evidence
- **Verified Outputs (`A1`–`A5`)**:
  - `A1`: `273,118` clean (`5,367` dupes) | `A2`: `68,561.35` GB | `A3`: `31` (`6` planned, `25` unplanned) | `A4`: `42.08%` | `A5`: `1` (`MH6502-1`)
  - `python -m pytest -q`: `5 passed`
