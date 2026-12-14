# Change Request — Late Feed Recovery & Incident Threshold Update

## 1. Scenario
- An offline collector recovered and delivered `data/kpi_late.csv` containing delayed KPI readings (>2 hours late).
- Simultaneously, NOC policy tightened outage sensitivity: a cell outage run now requires **3 consecutive down intervals** (`avail_sec == 0`) instead of 2.

## 2. Before the Change (Baseline `A1`–`A5`)
- Streamed `data/kpi_5min.csv` (`278,485` raw rows -> `273,118` clean readings after `R1` max `ingest_seq` deduplication).
- Computed cumulative `dl_bytes_total` counter deltas (`R3`): **`A2 = 68561.35 GB`**.
- Detected incidents using **>= 2 consecutive down intervals** (`R4`–`R6`), merging overlapping same-site runs: `31` total incidents (`6` planned, **`A3 = 25` unplanned**).
- Normalized `CHARLIE` `prb_util` (`0–1` -> `0–100%`, fixing the Data Dictionary error): **`A4 = 42.08%`**, and identified sleeping cell **`A5 = MH6502-1`**.

## 3. After the Change (Incremental Delta & `A6`–`A7`)
- **Incremental Ingestion (No Full Feed Re-read)**: Stream ONLY `data/kpi_late.csv` row-by-row and merge against persisted `clean_readings` in `storage/noc.db`, applying `R1` (keep highest `ingest_seq` per `(cell_id, ts)` so late rows fill missing intervals or supersede older readings).
- **Re-sort & Recompute Traffic (`A6`)**: Re-sort affected cells chronologically by `ts` (`R2`) and recompute `dl_bytes_total` deltas (`R3`, including counter restarts) to produce **`A6` (Total traffic after the change, GB, 2 decimals)**.
- **Re-run Incident Detection (`A7`)**: Raise minimum consecutive down streak threshold from `2` to **`3` intervals**, merge overlapping same-site runs (`R5`), classify against UTC-converted maintenance windows (`R6`), and output **`A7` (Unplanned incidents after the change)** while preserving `A1`–`A5` and `"handover_ref": "NOC-4779"` on every JSON endpoint.
