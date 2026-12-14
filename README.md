DGP1.<PASTE_RECEIPT_CODE_HERE>

# DigiPlus NOC — Night Shift Handover

- **Run Inspection**:
  - `python src/inspect_data.py`
- **Run Pipeline** (Phase 1):
  - `python src/pipeline.py --workers 4`
- **Run Web Console** (Phase 2):
  - `uvicorn src.api:app --host 127.0.0.1 --port 8000`
- **Run Tests** (`pyproject.toml` sets `pythonpath = ["."]`):
  - `pytest -q` (or `python -m pytest -q`)

- **Data Dictionary Discrepancy**:
  - **Wrong Dictionary Line**: Claims `ALPHA` & `CHARLIE` send `prb_util` in `0–100%`, while `BRAVO` sends `0–1` ratio.
  - **Actual Data**: `ALPHA` (`0.0–99.5%`) and `BRAVO` (`0.0–99.5%`) send `0–100%`, while `CHARLIE` (`0.0–0.995`) sends `0–1` ratio.

- **Multiprocessing Benchmark (`rows/sec`)**:
  - `1 worker`: `101,859.9` rows/sec (`2.734s`)
  - `4 workers`: `102,875.9` rows/sec (`2.707s`)

- **Scope Cuts (Intentional)**:
  - No authentication / login screen (direct NOC handover console).
  - Read-only handover snapshot from `storage/noc.db` (no live streaming ingestion daemon or ticket write-back).
  - Single-host SQLite storage rather than distributed TSDB.
