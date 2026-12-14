# Rules — Strict AI & Math Boundaries

- **Memory Constraint**: Never load `kpi_5min.csv` entirely into memory; stream via `csv.DictReader` only.
- **R1 (Duplicates -> A1)**: Deduplicate `(cell_id, ts)` keeping highest `ingest_seq`.
- **R2 (Late Rows)**: Sort each cell's readings by `ts` (UTC) before computing deltas or outage runs.
- **R3 (Traffic -> A2)**: `dl_bytes_total` delta = `current - prev` (if `current < prev`, use `current`; first reading = `0`; `1 GB = 1_000_000_000` bytes; round to 2 decimals).
- **R4 (Down)**: `avail_sec == 0` ONLY (missing row != down, and missing rows break consecutive down streaks).
- **R5 (Incident)**: 2+ consecutive down intervals per cell (`slot_idx == prev + 1`); overlapping down runs on the same `site_id` merge into 1 site incident.
- **R6 (Planned -> A3)**: Convert `maintenance.csv` `start_ist`/`end_ist` (`UTC+05:30`) to UTC; incident 100% inside window = `planned`, else `unplanned`.
- **R7 (PRB -> A4)**: Normalize `prb_util` to `0–100%` based on actual vendor data (overriding wrong dictionary line), exclude empty/null values, mean over clean readings (2 decimals).
- **Decommissioned & Sleeping Cells (-> A5)**: Ignore silence after `decommissioned_at` (UTC); flag Day 2 cells with `avail_sec > 0` and zero/near-zero traffic during hours where Day 1 had normal traffic (excluding cells quiet at those hours on both days).
- **Code Readability**: Add concise comments and docstrings explaining each rule (`R1`–`R7`) and non-obvious logic so engineers can easily understand and explain the codebase.
