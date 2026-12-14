# Memory — Verified State

- **Files**:
  - `src/`: `config.py`, `db.py`, `pipeline.py`, `inspect_data.py`, `api.py`
  - `docs/`: `PRD.md`, `Architecture.md`, `Rules.md`, `Phases.md`, `Design.md`, `ChangeRequest.md`, `Memory.md`
  - `static/`: `index.html`, `app.js` (Left-sidebar 5-tab SPA, Dark/Light theme toggle, theme-aware `<canvas>`) | `tests/`: `test_rules.py`, `test_api.py` | `storage/noc.db`
- **SQLite Tables (`storage/noc.db`)**:
  - `summary`, `incidents` (31), `incidents_after` (27), `sleeping_cells` (1), `cell_matrix` (480), `clean_readings` (273,167+), `change_request` (1).
- **FastAPI Endpoints (`src/api.py`, all JSON include `"handover_ref": "NOC-4779"`)**:
  - `GET /`, `GET /api/overview` (includes `change_request`), `GET /api/incidents?mode=before|after`, `GET /api/heatmap`, `GET /api/sleeping-cells`
- **Verified Outputs**:
  - **Before (`A1`–`A5`)**: `A1`: `273,118` clean (`5,367` dupes) | `A2`: `68,561.35` GB | `A3`: `25` unplanned (`31` total, `6` planned) | `A4`: `42.08%` | `A5`: `1` (`MH6502-1`)
  - **After Change Request (`A6`–`A7`)**: `89` late rows applied from `data/kpi_late.csv`, `min_down=3` | `A6`: `68,567.39` GB | `A7`: `21` unplanned (`27` total, `6` planned)
  - `python -m pytest`: `11 passed`
