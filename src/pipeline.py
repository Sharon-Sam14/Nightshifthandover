"""Streaming, site-partitioned multiprocessing pipeline for DigiPlus NOC Handover."""

import argparse
import csv
import json
import multiprocessing as mp
import time
import uuid
import zlib
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from pathlib import Path

from src.config import (
    DATA_DIR,
    DAY2_START_SLOT,
    GB_DIVISOR,
    HANDOVER_REF,
    INTERVAL_SECONDS,
    IST,
    START_UTC,
    TOTAL_SLOTS,
    VENDOR_PRB_SCALE,
)
from src.db import get_connection, init_db, save_change_request_results, save_results


def parse_utc_iso(ts_str: str) -> datetime:
    """Parse ISO-8601 UTC timestamp ending in 'Z'."""
    return datetime.fromisoformat(ts_str.replace("Z", "+00:00"))


def ts_to_slot(dt: datetime) -> int:
    """Convert UTC datetime to 0..575 5-minute slot index."""
    return int((dt - START_UTC).total_seconds() // INTERVAL_SECONDS)


def slot_to_iso(slot: int) -> str:
    """Convert 5-minute slot index back to ISO-8601 UTC string."""
    dt = START_UTC + timedelta(seconds=slot * INTERVAL_SECONDS)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def load_cells() -> dict[str, dict]:
    """Load cells.csv metadata (480 cells)."""
    cells = {}
    with (DATA_DIR / "cells.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            decomm_dt = parse_utc_iso(row["decommissioned_at"]) if row["decommissioned_at"] else None
            cells[row["cell_id"]] = {
                "cell_id": row["cell_id"],
                "site_id": row["site_id"],
                "cluster": row["cluster"],
                "vendor": row["vendor"],
                "band_mhz": int(row["band_mhz"]),
                "status": row["status"],
                "decommissioned_at": row["decommissioned_at"] or None,
                "decomm_dt": decomm_dt,
            }
    return cells


def load_maintenance() -> dict[str, list[dict]]:
    """Load maintenance.csv and convert IST (UTC+05:30) windows to UTC (Rule R6)."""
    windows: dict[str, list[dict]] = defaultdict(list)
    with (DATA_DIR / "maintenance.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            start_utc = datetime.strptime(row["start_ist"], "%Y-%m-%d %H:%M").replace(tzinfo=IST).astimezone(timezone.utc)
            end_utc = datetime.strptime(row["end_ist"], "%Y-%m-%d %H:%M").replace(tzinfo=IST).astimezone(timezone.utc)
            windows[row["site_id"]].append(
                {
                    "ticket": row["ticket"],
                    "activity": row["activity"],
                    "start_utc": start_utc,
                    "end_utc": end_utc,
                }
            )
    return dict(windows)


def process_site_group(
    site_rows: dict[str, list[tuple]],
    cells_meta: dict[str, dict],
    maint_windows: dict[str, list[dict]],
    min_down_intervals: int = 2,
) -> dict:
    """
    Process all cells belonging to a subset of sites independently.
    Implements Rules R1-R7, decommissioned filtering, and Day 2 sleeping-cell detection.
    """
    clean_rows = 0
    total_bytes = 0
    network_hourly_bytes = [0] * 48
    prb_sum = 0.0
    prb_count = 0
    incidents_out = []
    sleeping_out = []
    cell_matrix_out = []
    clean_readings_out = []

    # Group cell metadata by site_id so we also account for cells with missing intervals
    site_to_cells: dict[str, list[dict]] = defaultdict(list)
    for c in cells_meta.values():
        if c["site_id"] in site_rows:
            site_to_cells[c["site_id"]].append(c)

    for site_id, site_cells in site_to_cells.items():
        # Index raw rows by cell_id for this site
        raw_by_cell: dict[str, list[tuple]] = defaultdict(list)
        for item in site_rows[site_id]:
            raw_by_cell[item[0]].append(item)

        site_cell_runs = []  # (start_slot, end_slot_excl, cell_id)
        site_cluster = site_cells[0]["cluster"]
        site_vendor = site_cells[0]["vendor"]

        for cell in site_cells:
            cid = cell["cell_id"]
            vendor = cell["vendor"]
            prb_scale = VENDOR_PRB_SCALE[vendor]
            decomm_dt = cell["decomm_dt"]

            # Rule R1: Deduplicate (cell_id, ts) keeping highest ingest_seq
            dedup: dict[str, tuple[int, int, str, int]] = {}
            for _, ts_str, seq, dl_bytes, prb_raw, avail_sec in raw_by_cell.get(cid, []):
                prev = dedup.get(ts_str)
                if prev is None or seq > prev[0]:
                    dedup[ts_str] = (seq, dl_bytes, prb_raw, avail_sec)

            clean_rows += len(dedup)
            for ts_str, (seq, dl_bytes, prb_raw, avail_sec) in dedup.items():
                clean_readings_out.append((cid, ts_str, seq, dl_bytes, prb_raw, avail_sec))

            # Rule R2: Sort readings by UTC timestamp before computing deltas or runs
            sorted_readings = sorted(
                ((parse_utc_iso(ts_str), vals) for ts_str, vals in dedup.items()),
                key=lambda x: x[0],
            )

            # Prepare 576-slot timeline & Day 1 vs Day 2 hourly accumulators
            slots = ["M"] * TOTAL_SLOTS
            if decomm_dt is not None:
                decomm_slot = max(0, ts_to_slot(decomm_dt) + 1)
                for s in range(decomm_slot, TOTAL_SLOTS):
                    slots[s] = "X"

            hourly_bytes = [0] * 48
            hourly_avail_pos = [0] * 48
            hourly_prb_sum = [0.0] * 48
            hourly_prb_cnt = [0] * 48

            prev_dl: int | None = None
            cell_bytes = 0
            cell_prb_sum = 0.0
            cell_prb_cnt = 0
            down_slots: list[int] = []

            for dt, (_, dl_bytes, prb_raw, avail_sec) in sorted_readings:
                slot = ts_to_slot(dt)
                if not (0 <= slot < TOTAL_SLOTS):
                    continue

                # Ignore readings after decommissioned_at (UTC)
                if decomm_dt is not None and dt > decomm_dt:
                    slots[slot] = "X"
                    continue

                # Rule R3: Traffic delta (current - prev; if counter reset/drop, use current; first = 0)
                if prev_dl is None:
                    delta = 0
                elif dl_bytes < prev_dl:
                    delta = dl_bytes
                else:
                    delta = dl_bytes - prev_dl
                prev_dl = dl_bytes

                cell_bytes += delta
                total_bytes += delta

                hour_idx = slot // 12
                hourly_bytes[hour_idx] += delta
                network_hourly_bytes[hour_idx] += delta
                if avail_sec > 0:
                    hourly_avail_pos[hour_idx] += 1

                # Rule R7: Normalize prb_util to 0-100%, exclude empty/null
                if prb_raw != "":
                    prb_val = float(prb_raw) * prb_scale
                    prb_sum += prb_val
                    prb_count += 1
                    cell_prb_sum += prb_val
                    cell_prb_cnt += 1
                    hourly_prb_sum[hour_idx] += prb_val
                    hourly_prb_cnt[hour_idx] += 1

                # Rule R4: Down ONLY when avail_sec == 0 (missing != down)
                if avail_sec == 0:
                    slots[slot] = "D"
                    down_slots.append(slot)
                else:
                    slots[slot] = "H"

            # Rule R5: Identify runs of >= min_down_intervals consecutive down intervals
            if down_slots:
                run_start = down_slots[0]
                run_prev = down_slots[0]
                for s in down_slots[1:]:
                    if s == run_prev + 1:
                        run_prev = s
                    else:
                        if run_prev - run_start + 1 >= min_down_intervals:
                            site_cell_runs.append((run_start, run_prev + 1, cid))
                        run_start = s
                        run_prev = s
                if run_prev - run_start + 1 >= min_down_intervals:
                    site_cell_runs.append((run_start, run_prev + 1, cid))

            # Sleeping-cell detection (Day 2):
            # Active cell with avail_sec > 0 and near-zero traffic (<0.005 GB/hr) in hours
            # where Day 1 had normal traffic (>=0.05 GB/hr), excluding cells quiet on both days.
            is_sleeping = 0
            if decomm_dt is None:
                d1_gb = [round(hourly_bytes[h] / GB_DIVISOR, 4) for h in range(24)]
                d2_gb = [round(hourly_bytes[24 + h] / GB_DIVISOR, 4) for h in range(24)]
                d1_prb = [
                    round(hourly_prb_sum[h] / hourly_prb_cnt[h], 2) if hourly_prb_cnt[h] else 0.0
                    for h in range(24)
                ]
                d2_prb = [
                    round(hourly_prb_sum[24 + h] / hourly_prb_cnt[24 + h], 2) if hourly_prb_cnt[24 + h] else 0.0
                    for h in range(24)
                ]

                quiet_hours = [
                    h
                    for h in range(24)
                    if hourly_avail_pos[24 + h] > 0
                    and d1_gb[h] >= 0.05
                    and d2_gb[h] < 0.005
                ]
                if len(quiet_hours) >= 4:
                    is_sleeping = 1
                    for h in quiet_hours:
                        for s in range(DAY2_START_SLOT + h * 12, DAY2_START_SLOT + (h + 1) * 12):
                            if slots[s] == "H":
                                slots[s] = "S"
                    sleeping_out.append(
                        {
                            "cell_id": cid,
                            "site_id": site_id,
                            "cluster": cell["cluster"],
                            "vendor": vendor,
                            "band_mhz": cell["band_mhz"],
                            "quiet_hours_count": len(quiet_hours),
                            "day1_hourly_gb": d1_gb,
                            "day2_hourly_gb": d2_gb,
                            "day1_hourly_prb": d1_prb,
                            "day2_hourly_prb": d2_prb,
                            "day1_total_gb": round(sum(d1_gb), 2),
                            "day2_total_gb": round(sum(d2_gb), 2),
                            "evidence": (
                                f"Day 2 near-zero traffic (<0.005 GB/hr) with avail_sec>0 for "
                                f"{len(quiet_hours)}h where Day 1 averaged "
                                f"{round(sum(d1_gb[h] for h in quiet_hours) / len(quiet_hours), 3)} GB/hr"
                            ),
                        }
                    )

            cell_matrix_out.append(
                {
                    "cell_id": cid,
                    "site_id": site_id,
                    "cluster": cell["cluster"],
                    "vendor": vendor,
                    "band_mhz": cell["band_mhz"],
                    "status": cell["status"],
                    "decommissioned_at": cell["decommissioned_at"],
                    "is_sleeping": is_sleeping,
                    "total_gb": round(cell_bytes / GB_DIVISOR, 2),
                    "mean_prb": round(cell_prb_sum / cell_prb_cnt, 2) if cell_prb_cnt else 0.0,
                    "down_intervals": len(down_slots),
                    "missing_intervals": slots.count("M"),
                    "slots": "".join(slots),
                }
            )

        # Rule R5 (cont.): Merge overlapping down runs on the same site_id into 1 site incident
        if site_cell_runs:
            site_cell_runs.sort(key=lambda r: (r[0], r[1]))
            merged: list[tuple[int, int, set[str]]] = []
            cur_s, cur_e, cur_cid = site_cell_runs[0]
            cur_cells = {cur_cid}
            for s, e, cid in site_cell_runs[1:]:
                if s < cur_e:  # strictly overlapping intervals [s, e)
                    cur_e = max(cur_e, e)
                    cur_cells.add(cid)
                else:
                    merged.append((cur_s, cur_e, cur_cells))
                    cur_s, cur_e, cur_cells = s, e, {cid}
            merged.append((cur_s, cur_e, cur_cells))

            site_maint = maint_windows.get(site_id, [])
            cell_lookup = {c["cell_id"]: c for c in cell_matrix_out if c["site_id"] == site_id}

            for s_slot, e_slot, aff_cells in merged:
                inc_start = START_UTC + timedelta(seconds=s_slot * INTERVAL_SECONDS)
                inc_end = START_UTC + timedelta(seconds=e_slot * INTERVAL_SECONDS)

                # Rule R6: Incident 100% inside a maintenance window -> planned, else unplanned
                matched_maint = None
                for mw in site_maint:
                    if mw["start_utc"] <= inc_start and inc_end <= mw["end_utc"]:
                        matched_maint = mw
                        break

                classification = "planned" if matched_maint else "unplanned"
                if classification == "planned":
                    for cid in aff_cells:
                        sl = list(cell_lookup[cid]["slots"])
                        for idx in range(s_slot, e_slot):
                            if sl[idx] == "D":
                                sl[idx] = "P"
                        cell_lookup[cid]["slots"] = "".join(sl)

                incidents_out.append(
                    {
                        "site_id": site_id,
                        "cluster": site_cluster,
                        "vendor": site_vendor,
                        "start_ts": slot_to_iso(s_slot),
                        "end_ts": slot_to_iso(e_slot),
                        "duration_min": (e_slot - s_slot) * 5,
                        "affected_cells": sorted(aff_cells),
                        "cell_count": len(aff_cells),
                        "classification": classification,
                        "ticket": matched_maint["ticket"] if matched_maint else None,
                        "activity": matched_maint["activity"] if matched_maint else None,
                    }
                )

    return {
        "clean_rows": clean_rows,
        "total_bytes": total_bytes,
        "network_hourly_bytes": network_hourly_bytes,
        "prb_sum": prb_sum,
        "prb_count": prb_count,
        "incidents": incidents_out,
        "sleeping_cells": sleeping_out,
        "cell_matrix": cell_matrix_out,
        "clean_readings": clean_readings_out,
    }


def worker_loop(
    in_queue: mp.Queue,
    out_queue: mp.Queue,
    cells_meta: dict[str, dict],
    maint_windows: dict[str, list[dict]],
) -> None:
    """Worker process: receives batched site rows, processes each site independently."""
    site_rows: dict[str, list[tuple]] = defaultdict(list)
    while True:
        batch = in_queue.get()
        if batch is None:
            break
        for site_id, row_tuple in batch:
            site_rows[site_id].append(row_tuple)

    result = process_site_group(site_rows, cells_meta, maint_windows)
    out_queue.put(result)


def run_pipeline(workers: int) -> dict:
    """Stream kpi_5min.csv, partition by site_id across N workers, and persist to SQLite."""
    t0 = time.perf_counter()
    correlation_id = str(uuid.uuid4())[:8]

    cells_meta = load_cells()
    maint_windows = load_maintenance()
    cell_to_site = {cid: c["site_id"] for cid, c in cells_meta.items()}

    in_queues: list[mp.Queue] = [mp.Queue(maxsize=64) for _ in range(workers)]
    out_queue: mp.Queue = mp.Queue()
    procs = [
        mp.Process(
            target=worker_loop,
            args=(in_queues[i], out_queue, cells_meta, maint_windows),
        )
        for i in range(workers)
    ]
    for p in procs:
        p.start()

    # Stream kpi_5min.csv row-by-row via csv.DictReader (never load full file into memory)
    buffers: list[list[tuple]] = [[] for _ in range(workers)]
    batch_size = 500
    raw_rows = 0

    with (DATA_DIR / "kpi_5min.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            raw_rows += 1
            cid = row["cell_id"]
            site_id = cell_to_site[cid]
            part = zlib.crc32(site_id.encode("utf-8")) % workers
            buffers[part].append(
                (
                    site_id,
                    (
                        cid,
                        row["ts"],
                        int(row["ingest_seq"]),
                        int(row["dl_bytes_total"]),
                        row["prb_util"].strip(),
                        int(row["avail_sec"]),
                    ),
                )
            )
            if len(buffers[part]) >= batch_size:
                in_queues[part].put(buffers[part])
                buffers[part] = []

    for i in range(workers):
        if buffers[i]:
            in_queues[i].put(buffers[i])
        in_queues[i].put(None)

    # Collect results from all workers
    clean_rows = 0
    total_bytes = 0
    network_hourly_bytes = [0] * 48
    prb_sum = 0.0
    prb_count = 0
    incidents = []
    sleeping_cells = []
    cell_matrix = []
    clean_readings = []

    for _ in range(workers):
        res = out_queue.get()
        clean_rows += res["clean_rows"]
        total_bytes += res["total_bytes"]
        for h in range(48):
            network_hourly_bytes[h] += res["network_hourly_bytes"][h]
        prb_sum += res["prb_sum"]
        prb_count += res["prb_count"]
        incidents.extend(res["incidents"])
        sleeping_cells.extend(res["sleeping_cells"])
        cell_matrix.extend(res["cell_matrix"])
        clean_readings.extend(res["clean_readings"])

    for p in procs:
        p.join()

    incidents.sort(key=lambda x: (x["start_ts"], x["site_id"]))
    sleeping_cells.sort(key=lambda x: (-x["quiet_hours_count"], x["cell_id"]))
    cell_matrix.sort(key=lambda x: x["cell_id"])

    elapsed = round(time.perf_counter() - t0, 3)
    rows_per_sec = round(raw_rows / elapsed, 1) if elapsed > 0 else 0.0

    planned_count = sum(1 for i in incidents if i["classification"] == "planned")
    unplanned_count = len(incidents) - planned_count

    summary_row = {
        "handover_ref": HANDOVER_REF,
        "raw_rows": raw_rows,
        "clean_rows": clean_rows,
        "duplicate_rows": raw_rows - clean_rows,
        "total_traffic_gb": round(total_bytes / GB_DIVISOR, 2),
        "total_incidents": len(incidents),
        "planned_incidents": planned_count,
        "unplanned_incidents": unplanned_count,
        "mean_prb_util": round(prb_sum / prb_count, 2) if prb_count else 0.0,
        "sleeping_cells_count": len(sleeping_cells),
        "workers": workers,
        "elapsed_sec": elapsed,
        "rows_per_sec": rows_per_sec,
        "hourly_traffic_gb": json.dumps([round(b / GB_DIVISOR, 2) for b in network_hourly_bytes]),
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

    conn = get_connection()
    init_db(conn)
    save_results(conn, summary_row, incidents, sleeping_cells, cell_matrix, clean_readings)
    conn.close()

    log_payload = {
        "correlation_id": correlation_id,
        "workers": workers,
        "elapsed_sec": elapsed,
        "rows_per_sec": rows_per_sec,
        "A1_clean_rows": clean_rows,
        "A1_duplicate_rows": raw_rows - clean_rows,
        "A2_total_traffic_gb": summary_row["total_traffic_gb"],
        "A3_total_incidents": summary_row["total_incidents"],
        "A3_planned": planned_count,
        "A3_unplanned": unplanned_count,
        "A4_mean_prb_util": summary_row["mean_prb_util"],
        "A5_sleeping_cells": summary_row["sleeping_cells_count"],
    }
    print(json.dumps(log_payload, indent=2))
    return summary_row


def apply_late_feed(late_csv_path: str, min_down_intervals: int = 3) -> dict:
    """
    Incremental Change Request mode:
    Stream ONLY `late_csv_path` (never re-read kpi_5min.csv), upsert into `clean_readings`
    keeping highest `ingest_seq` (R1), then recompute A6 (traffic GB) and A7 (unplanned
    incidents with `min_down_intervals = 3`) from persisted clean_readings in SQLite.
    """
    t0 = time.perf_counter()
    correlation_id = str(uuid.uuid4())[:8]
    late_path = Path(late_csv_path)

    cells_meta = load_cells()
    maint_windows = load_maintenance()
    cell_to_site = {cid: c["site_id"] for cid, c in cells_meta.items()}

    conn = get_connection()
    summary_before = dict(conn.execute("SELECT * FROM summary WHERE id = 1").fetchone())

    # Stream ONLY kpi_late.csv row-by-row via csv.DictReader
    late_rows_processed = 0
    late_rows_applied = 0
    with conn:
        with late_path.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                late_rows_processed += 1
                cid = row["cell_id"]
                ts_str = row["ts"]
                seq = int(row["ingest_seq"])
                dl_bytes = int(row["dl_bytes_total"])
                prb_raw = row["prb_util"].strip()
                avail_sec = int(row["avail_sec"])

                existing = conn.execute(
                    "SELECT ingest_seq FROM clean_readings WHERE cell_id = ? AND ts = ?",
                    (cid, ts_str),
                ).fetchone()
                if existing is None or seq > existing["ingest_seq"]:
                    conn.execute(
                        """
                        INSERT INTO clean_readings (
                            cell_id, ts, ingest_seq, dl_bytes_total, prb_util, avail_sec
                        ) VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT(cell_id, ts) DO UPDATE SET
                            ingest_seq = excluded.ingest_seq,
                            dl_bytes_total = excluded.dl_bytes_total,
                            prb_util = excluded.prb_util,
                            avail_sec = excluded.avail_sec
                        """,
                        (cid, ts_str, seq, dl_bytes, prb_raw, avail_sec),
                    )
                    late_rows_applied += 1

    # Load merged clean_readings from SQLite (no kpi_5min.csv re-read) and recompute A6 & A7
    site_rows: dict[str, list[tuple]] = defaultdict(list)
    for r in conn.execute("SELECT cell_id, ts, ingest_seq, dl_bytes_total, prb_util, avail_sec FROM clean_readings"):
        cid = r["cell_id"]
        site_id = cell_to_site[cid]
        site_rows[site_id].append(
            (cid, r["ts"], r["ingest_seq"], r["dl_bytes_total"], r["prb_util"], r["avail_sec"])
        )

    res = process_site_group(site_rows, cells_meta, maint_windows, min_down_intervals=min_down_intervals)
    incidents_after = sorted(res["incidents"], key=lambda x: (x["start_ts"], x["site_id"]))
    after_traffic_gb = round(res["total_bytes"] / GB_DIVISOR, 2)
    after_planned = sum(1 for i in incidents_after if i["classification"] == "planned")
    after_unplanned = len(incidents_after) - after_planned

    cr_row = {
        "applied": 1,
        "late_file": str(late_path),
        "late_rows_processed": late_rows_processed,
        "late_rows_applied": late_rows_applied,
        "min_down_intervals": min_down_intervals,
        "before_traffic_gb": summary_before["total_traffic_gb"],
        "before_unplanned_incidents": summary_before["unplanned_incidents"],
        "after_traffic_gb": after_traffic_gb,
        "after_total_incidents": len(incidents_after),
        "after_planned_incidents": after_planned,
        "after_unplanned_incidents": after_unplanned,
        "applied_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    save_change_request_results(conn, cr_row, incidents_after)
    conn.close()

    elapsed = round(time.perf_counter() - t0, 3)
    log_payload = {
        "correlation_id": correlation_id,
        "mode": "apply_late",
        "late_file": str(late_path),
        "elapsed_sec": elapsed,
        "late_rows_processed": late_rows_processed,
        "late_rows_applied": late_rows_applied,
        "min_down_intervals": min_down_intervals,
        "before_A2_traffic_gb": summary_before["total_traffic_gb"],
        "before_A3_unplanned": summary_before["unplanned_incidents"],
        "A6_after_traffic_gb": after_traffic_gb,
        "A7_after_unplanned": after_unplanned,
        "after_total_incidents": len(incidents_after),
        "after_planned": after_planned,
    }
    print(json.dumps(log_payload, indent=2))
    return cr_row


def export_snapshot(snapshot_path: str = "static/snapshot.json") -> Path:
    """
    Export ONLY aggregated dashboard results (overview, incidents, sleeping_cells,
    compact 480x576 cell_matrix slots — NO raw CSV rows) to `snapshot_path` (<500 KB)
    so the FastAPI app can run on Render free tier without `storage/noc.db`.
    """
    conn = get_connection()
    try:
        summary = dict(conn.execute("SELECT * FROM summary WHERE id = 1").fetchone())
        summary["hourly_traffic_gb"] = json.loads(summary.get("hourly_traffic_gb", "[]"))
        cr_row = conn.execute("SELECT * FROM change_request WHERE id = 1").fetchone()
        change_request = dict(cr_row) if cr_row else {"applied": 0}

        vendor_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT vendor, COUNT(*) AS cell_count, ROUND(SUM(total_gb), 2) AS total_gb,
                       ROUND(AVG(mean_prb), 2) AS mean_prb, SUM(is_sleeping) AS sleeping_count
                FROM cell_matrix GROUP BY vendor ORDER BY vendor
                """
            ).fetchall()
        ]

        def _fetch_incidents(table: str) -> list[dict]:
            rows = conn.execute(f"SELECT * FROM {table} ORDER BY start_ts ASC, site_id ASC").fetchall()
            return [
                {
                    "incident_id": r["id"],
                    "site_id": r["site_id"],
                    "cluster": r["cluster"],
                    "vendor": r["vendor"],
                    "affected_cells": json.loads(r["affected_cells"]),
                    "cell_count": r["cell_count"],
                    "start_utc": r["start_ts"],
                    "end_utc": r["end_ts"],
                    "duration_mins": r["duration_min"],
                    "classification": r["classification"],
                    "ticket": r["ticket"],
                    "activity": r["activity"],
                }
                for r in rows
            ]

        sleeping_rows = [
            {
                "cell_id": r["cell_id"],
                "site_id": r["site_id"],
                "cluster": r["cluster"],
                "vendor": r["vendor"],
                "band_mhz": r["band_mhz"],
                "quiet_hours_count": r["quiet_hours_count"],
                "day1_total_gb": r["day1_total_gb"],
                "day2_total_gb": r["day2_total_gb"],
                "day1_hourly_gb": json.loads(r["day1_hourly_gb"]),
                "day2_hourly_gb": json.loads(r["day2_hourly_gb"]),
                "day1_hourly_prb": json.loads(r["day1_hourly_prb"]),
                "day2_hourly_prb": json.loads(r["day2_hourly_prb"]),
                "evidence": r["evidence"],
            }
            for r in conn.execute(
                "SELECT * FROM sleeping_cells ORDER BY quiet_hours_count DESC, cell_id ASC"
            ).fetchall()
        ]

        cell_rows = [
            {
                "cell_id": r["cell_id"],
                "site_id": r["site_id"],
                "cluster": r["cluster"],
                "vendor": r["vendor"],
                "band_mhz": r["band_mhz"],
                "status": r["status"],
                "decommissioned_at": r["decommissioned_at"],
                "is_sleeping": bool(r["is_sleeping"]),
                "total_gb": r["total_gb"],
                "mean_prb": r["mean_prb"],
                "down_intervals": r["down_intervals"],
                "missing_intervals": r["missing_intervals"],
                "slots": r["slots"],
            }
            for r in conn.execute(
                """
                SELECT cell_id, site_id, cluster, vendor, band_mhz, status,
                       decommissioned_at, is_sleeping, total_gb, mean_prb,
                       down_intervals, missing_intervals, slots
                FROM cell_matrix ORDER BY cell_id ASC
                """
            ).fetchall()
        ]
        incidents_before = _fetch_incidents("incidents")
        incidents_after = _fetch_incidents("incidents_after")
    finally:
        conn.close()

    payload = {
        "handover_ref": HANDOVER_REF,
        "overview": {
            "summary": summary,
            "change_request": change_request,
            "vendor_breakdown": vendor_rows,
        },
        "incidents_before": incidents_before,
        "incidents_after": incidents_after,
        "sleeping_cells": sleeping_rows,
        "cell_matrix": cell_rows,
    }

    out = Path(snapshot_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    size_kb = round(out.stat().st_size / 1024, 1)
    print(json.dumps({"snapshot_path": str(out), "size_kb": size_kb}))
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="DigiPlus NOC Night Shift Handover Pipeline")
    parser.add_argument("--workers", type=int, default=4, help="Number of site-partitioned worker processes")
    parser.add_argument("--apply-late", type=str, default=None, help="Path to late CSV feed for incremental Change Request")
    parser.add_argument("--min-down", type=int, default=3, help="Min consecutive down intervals for --apply-late (default 3)")
    parser.add_argument("--export-snapshot", type=str, default=None, help="Export aggregated JSON snapshot (e.g. static/snapshot.json)")
    args = parser.parse_args()
    if args.apply_late:
        apply_late_feed(args.apply_late, min_down_intervals=max(1, args.min_down))
    elif not args.export_snapshot:
        run_pipeline(max(1, args.workers))
    if args.export_snapshot:
        export_snapshot(args.export_snapshot)


if __name__ == "__main__":
    main()
