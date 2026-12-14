# Phases — Gated 30-Min Delivery Plan

- **Phase 0 / Gate 1 (Setup & Inspection) — DONE**:
  - Created `.gitignore` (`data/*.csv`, `storage/*.db`), `requirements.txt`, `src/__init__.py`, and folder layout.
  - Moved `kpi_5min.csv`, `cells.csv`, `maintenance.csv` to `data/` and verified `git init; git status` ignores CSVs.
  - Built & ran `src/inspect_data.py`: found `BRAVO` (`0–100%`) and `CHARLIE` (`0–1`) are swapped vs Data Dictionary.
  - Created `PRD.md`, `Architecture.md`, `Rules.md`, `Phases.md`, `Design.md`, and `README.md`.
- **Phase 1 / Gate 2 (Streaming Pipeline & SQLite) — DONE**:
  - Updated `Rules.md` with code-readability comments rule; created `Memory.md` with schema & `A1`–`A5`.
  - Built `src/config.py`, `src/db.py` (`summary`, `incidents`, `sleeping_cells`, `cell_matrix`), and `src/pipeline.py`.
  - Implemented `csv.DictReader` streaming, `zlib.crc32(site_id)` partitioning, `R1`–`R7`, decommissioned & sleeping-cell detection.
  - Benchmarked `--workers 1` (`86,191.6 rows/sec`, `3.231s`) vs `--workers 4` (`90,241.4 rows/sec`, `3.086s`); verified `A1`–`A5`.
- **Phase 2 / Gate 3 (FastAPI Backend) — DONE**:
  - Built `src/api.py` serving `/` + `/static/*` and `/api/overview`, `/api/incidents`, `/api/heatmap`, `/api/sleeping-cells`.
  - Added middleware enforcing `"handover_ref": "NOC-4779"` on every JSON response + structured JSON request logs.
  - Added `tests/test_api.py` (`TestClient`); `python -m pytest -q` passed (`5 passed`).
- **Phase 3 / Gate 4 (NOC Console UI & Polish) — DONE**:
  - Built `static/index.html` + `static/app.js` (header + Copy Answers modal, 5 KPI cards, 480×576 `<canvas>` heatmap with zoom/filters/tooltip/pinning, Incidents Explorer, Sleeping-Cell Suspects with 24h Day 1 vs Day 2 chart).
  - Updated `Memory.md`; verified `python -m pytest -q` (`5 passed`).
