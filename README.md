DGP1.eyJ2IjoxLCJyIjoiMjMyMTg1IiwibiI6IlNoYXJvbiBTYW0iLCJzIjoxNzk3MjI3OTI1NTY4LCJhIjp7ImExIjoiMjczMTE4IiwiYTIiOiI2ODU2MS4zNSIsImEzIjoiMjUiLCJhNCI6IjQyLjA4IiwiYTUiOiJNSDY1MDItMSIsImE2IjoiNjg1NjcuMzkiLCJhNyI6IjIxIn0sInQiOnsiYTEiOls4Njg0MTQ4LDg2ODQxNDhdLCJhMiI6Wzg2OTU4ODQsODY5NTg4NF0sImEzIjpbODcwNjc5NCw4NzA2Nzk0XSwiYTQiOls4NzE0MDE0LDg3MTQwMTRdLCJhNSI6Wzg3MjQzNjQsODcyNDM2NF0sImE2IjpbODczNDA1NSw4NzM0MDU1XSwiYTciOls4NzM5NjU0LDg3Mzk2NTRdfSwiY3IiOjM5MDMwNzksImciOjg3NDQwNDV9.1dtpqrt

# DigiPlus NOC — Night Shift Handover

- **Run Inspection**:
  - `python src/inspect_data.py`
- **Run Pipeline**:
  - `python -m src.pipeline --workers 1`
  - `python -m src.pipeline --workers 4`
  - `python -m src.pipeline --apply-late data/kpi_late.csv` (incremental Change Request -> `A6`, `A7`)
- **Run Web Console**:
  - `uvicorn src.api:app --host 127.0.0.1 --port 8000`
- **Run Tests** (`pyproject.toml` sets `pythonpath = ["."]`):
  - `pytest -q` (or `python -m pytest -q`)

- **Data Dictionary Discrepancy**:
  - **Wrong Dictionary Line**: Claims `ALPHA` & `CHARLIE` send `prb_util` in `0–100%`, while `BRAVO` sends `0–1` ratio.
  - **Actual Data**: `ALPHA` (`0.0–99.5%`) and `BRAVO` (`0.0–99.5%`) send `0–100%`, while `CHARLIE` (`0.0–0.995`) sends `0–1` ratio (opposite of what the dictionary claimed about `BRAVO` vs `CHARLIE`).

- **Multiprocessing Benchmark (`rows/sec`)**:
  - `1 worker`: `77,876.1` rows/sec (`3.576s`)
  - `4 workers`: `87,026.6` rows/sec (`3.200s`)

- **Change Request (Late Feed + Incident Threshold)**:
  - Streams only `data/kpi_late.csv` (`89` rows applied) into SQLite `clean_readings` via `R1` max `ingest_seq` without re-reading `kpi_5min.csv`, then raises min down streak from `2` to `3` intervals:
  - `A6` (Traffic After CR): `68567.39 GB` (up from `A2 = 68561.35 GB`)
  - `A7` (Unplanned Incidents After CR): `21` (down from `A3 = 25`; `27` total, `6` planned)

- **Scope Cuts (Intentional)**:
  - No authentication / login screen (direct NOC handover console).
  - Read-only handover snapshot from `storage/noc.db` (no live streaming ingestion daemon or ticket write-back).
  - Single-host SQLite storage rather than distributed TSDB.
