# Memory — Verified State

- **Files**:
  - `src/`: `config.py`, `db.py`, `pipeline.py`, `inspect_data.py`, `api.py`
  - `static/`: `index.html`, `app.js` (Tailwind + Lucide + `<canvas>` heatmap)
  - `tests/test_api.py`, `storage/noc.db` (gitignored)
- **SQLite Tables (`storage/noc.db`)**:
  - `summary`, `incidents` (31), `sleeping_cells` (1), `cell_matrix` (480 × 576-char `slots`).
- **FastAPI Endpoints (`src/api.py`, all JSON include `"handover_ref": "NOC-4779"`)**:
  - `GET /`, `GET /api/overview`, `GET /api/incidents`, `GET /api/heatmap`, `GET /api/sleeping-cells`
- **UI Views (`static/index.html` + `static/app.js`)**:
  - Header (`handover_ref: NOC-4779` + Copy Answers modal), 5 KPI cards, 480×576 `<canvas>` heatmap (filters, `1x`/`2x`/`4x` zoom, crosshair tooltip, row pin), Incidents Explorer, Sleeping-Cell Suspects (24h Day 1 vs Day 2 bar comparison).
- **Verified Outputs (`A1`–`A5`)**:
  - `A1`: `273,118` clean (`5,367` dupes) | `A2`: `68,561.35` GB | `A3`: `31` (`6` planned, `25` unplanned) | `A4`: `42.08%` | `A5`: `1` (`MH6502-1`)
  - `python -m pytest -q`: `5 passed`
