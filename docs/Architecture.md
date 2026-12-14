# Architecture — DigiPlus NOC Handover

- **Directory Tree**:
  - `data/`: Input CSVs (`kpi_5min.csv`, `cells.csv`, `maintenance.csv`) — gitignored.
  - `docs/`: `PRD.md`, `Architecture.md`, `Rules.md`, `Phases.md`, `Design.md`.
  - `src/`: `inspect_data.py`, `pipeline.py`, `db.py`, `api.py`.
  - `static/`: `index.html`, `app.js` (Tailwind + Lucide + HTML5 `<canvas>`).
  - `storage/`: `noc.db` (SQLite) — gitignored.
  - `tests/`: Unit & API contract tests.
- **Pipeline Flow**:
  - Stream `data/kpi_5min.csv` line-by-line via `csv.DictReader` (never load full file into memory).
  - Partition rows by `hash(site_id) % workers` across `--workers N` (`1` vs `4`) using `multiprocessing`.
  - Each worker deduplicates, sorts by `ts` (UTC), computes deltas, runs, incidents, PRB stats, and sleeping-cell metrics.
  - Persist aggregated results & compact cell-time status matrix to `storage/noc.db`.
- **FastAPI & Mandatory API Contract**:
  - Serve `static/index.html` at `/` and JSON endpoints (`/api/summary`, `/api/incidents`, `/api/heatmap`, `/api/sleeping`, `/api/cell/{cell_id}`).
  - **CRITICAL**: Every JSON response MUST include top-level `"handover_ref": "NOC-4779"`.
