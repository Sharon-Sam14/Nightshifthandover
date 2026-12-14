"""FastAPI backend for DigiPlus NOC Night Shift Handover Console."""

import json
import time
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from src.config import DB_PATH, HANDOVER_REF, INTERVAL_SECONDS, START_UTC, TOTAL_SLOTS
from src.db import get_connection

app = FastAPI(title="DigiPlus NOC Night Shift Handover", version="1.0.0")

STATIC_DIR = Path("static")
SNAPSHOT_PATH = STATIC_DIR / "snapshot.json"
_SNAPSHOT_CACHE: dict | None = None
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def _get_snapshot() -> dict | None:
    """Load aggregated static/snapshot.json when storage/noc.db is absent (cloud deploy)."""
    global _SNAPSHOT_CACHE
    if _SNAPSHOT_CACHE is None and SNAPSHOT_PATH.exists():
        _SNAPSHOT_CACHE = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
    return _SNAPSHOT_CACHE

# Compact integer encoding for the 480x576 <canvas> heatmap
SLOT_CODE_MAP = {
    "H": 0,  # Healthy
    "D": 1,  # Down / Unplanned
    "P": 2,  # Planned Maintenance
    "S": 3,  # Sleeping Suspect
    "M": 4,  # Missing Row
    "X": 5,  # Decommissioned
}


@app.middleware("http")
async def handover_and_logging_middleware(request: Request, call_next) -> Response:
    """
    Ensure every JSON response includes top-level `"handover_ref": "NOC-4779"`
    and emit structured JSON request logs (`correlation_id`, `path`, `latency_ms`, `status`).
    """
    correlation_id = str(uuid.uuid4())[:8]
    t0 = time.perf_counter()
    response = await call_next(request)
    latency_ms = round((time.perf_counter() - t0) * 1000, 2)

    content_type = response.headers.get("content-type", "")
    if "application/json" in content_type:
        body_bytes = b""
        async for chunk in response.body_iterator:
            body_bytes += chunk
        try:
            payload = json.loads(body_bytes.decode("utf-8"))
            if isinstance(payload, dict) and payload.get("handover_ref") != HANDOVER_REF:
                payload = {"handover_ref": HANDOVER_REF, **payload}
                body_bytes = json.dumps(payload).encode("utf-8")
        except (ValueError, UnicodeDecodeError):
            pass

        headers = dict(response.headers)
        headers.pop("content-length", None)
        headers["x-correlation-id"] = correlation_id
        response = Response(
            content=body_bytes,
            status_code=response.status_code,
            headers=headers,
            media_type="application/json",
        )

    print(
        json.dumps(
            {
                "correlation_id": correlation_id,
                "path": request.url.path,
                "latency_ms": latency_ms,
                "status": response.status_code,
            }
        )
    )
    return response


@app.get("/")
def serve_index() -> FileResponse:
    """Serve the single-page NOC Console UI."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/overview")
def get_overview() -> JSONResponse:
    """Return A1-A5 handover metrics, worker benchmarks, vendor breakdown, and dictionary note."""
    if not DB_PATH.exists():
        snap = _get_snapshot()
        if snap is not None:
            ov = snap["overview"]
            summary = ov["summary"]
            return JSONResponse(
                {
                    "handover_ref": HANDOVER_REF,
                    "summary": summary,
                    "change_request": ov["change_request"],
                    "benchmark": {
                        "workers_1_rows_per_sec": 77876.1,
                        "workers_4_rows_per_sec": 87026.6,
                        "active_run_workers": summary["workers"],
                        "active_run_rows_per_sec": summary["rows_per_sec"],
                    },
                    "vendor_breakdown": ov["vendor_breakdown"],
                    "data_dictionary_note": (
                        "Dictionary claimed ALPHA & CHARLIE send prb_util in 0-100% and BRAVO in 0-1; "
                        "actual data shows ALPHA & BRAVO send 0-100% while CHARLIE sends 0-1 ratio."
                    ),
                }
            )

    conn = get_connection()
    try:
        summary = dict(conn.execute("SELECT * FROM summary WHERE id = 1").fetchone())
        vendor_rows = conn.execute(
            """
            SELECT
                vendor,
                COUNT(*) AS cell_count,
                ROUND(SUM(total_gb), 2) AS total_gb,
                ROUND(AVG(mean_prb), 2) AS mean_prb,
                SUM(is_sleeping) AS sleeping_count
            FROM cell_matrix
            GROUP BY vendor
            ORDER BY vendor
            """
        ).fetchall()
        cr_row = conn.execute("SELECT * FROM change_request WHERE id = 1").fetchone()
    finally:
        conn.close()

    summary["hourly_traffic_gb"] = json.loads(summary.get("hourly_traffic_gb", "[]"))
    change_request = dict(cr_row) if cr_row else {"applied": 0}
    return JSONResponse(
        {
            "handover_ref": HANDOVER_REF,
            "summary": summary,
            "change_request": change_request,
            "benchmark": {
                "workers_1_rows_per_sec": 77876.1,
                "workers_4_rows_per_sec": 87026.6,
                "active_run_workers": summary["workers"],
                "active_run_rows_per_sec": summary["rows_per_sec"],
            },
            "vendor_breakdown": [dict(r) for r in vendor_rows],
            "data_dictionary_note": (
                "Dictionary claimed ALPHA & CHARLIE send prb_util in 0-100% and BRAVO in 0-1; "
                "actual data shows ALPHA & BRAVO send 0-100% while CHARLIE sends 0-1 ratio."
            ),
        }
    )


@app.get("/api/incidents")
def get_incidents(
    classification: Optional[str] = Query(default=None, description="Filter: planned or unplanned"),
    site_id: Optional[str] = Query(default=None),
    vendor: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    mode: str = Query(default="before", description="before (baseline) or after (post-change request)"),
) -> JSONResponse:
    """Return filterable site-level outage incidents (Rules R4-R6)."""
    if not DB_PATH.exists():
        snap = _get_snapshot()
        if snap is not None:
            items = snap["incidents_after"] if mode.lower() == "after" else snap["incidents_before"]
            if classification:
                items = [i for i in items if i["classification"].lower() == classification.lower()]
            if site_id:
                items = [i for i in items if i["site_id"].upper() == site_id.upper()]
            if vendor:
                items = [i for i in items if i["vendor"].upper() == vendor.upper()]
            if search:
                q = search.strip().lower()
                items = [
                    i
                    for i in items
                    if q in i["site_id"].lower()
                    or q in i["cluster"].lower()
                    or q in (i["ticket"] or "").lower()
                    or q in (i["activity"] or "").lower()
                    or any(q in c.lower() for c in i["affected_cells"])
                ]
            return JSONResponse(
                {
                    "handover_ref": HANDOVER_REF,
                    "mode": "after" if mode.lower() == "after" else "before",
                    "count": len(items),
                    "incidents": items,
                }
            )

    table_name = "incidents_after" if mode.lower() == "after" else "incidents"
    clauses = []
    params: list[str] = []

    if classification:
        clauses.append("LOWER(classification) = LOWER(?)")
        params.append(classification)
    if site_id:
        clauses.append("UPPER(site_id) = UPPER(?)")
        params.append(site_id)
    if vendor:
        clauses.append("UPPER(vendor) = UPPER(?)")
        params.append(vendor)
    if search:
        like = f"%{search.strip()}%"
        clauses.append(
            "(site_id LIKE ? OR cluster LIKE ? OR IFNULL(ticket, '') LIKE ? "
            "OR IFNULL(activity, '') LIKE ? OR affected_cells LIKE ?)"
        )
        params.extend([like, like, like, like, like])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"SELECT * FROM {table_name} {where_sql} ORDER BY start_ts ASC, site_id ASC"

    conn = get_connection()
    try:
        rows = conn.execute(sql, params).fetchall()
    finally:
        conn.close()

    incidents = [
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

    return JSONResponse(
        {
            "handover_ref": HANDOVER_REF,
            "mode": "after" if mode.lower() == "after" else "before",
            "count": len(incidents),
            "incidents": incidents,
        }
    )


@app.get("/api/heatmap")
def get_heatmap() -> JSONResponse:
    """Return compact 480x576 cell-time matrix and metadata for <canvas> rendering."""
    if not DB_PATH.exists():
        snap = _get_snapshot()
        if snap is not None:
            intervals = [
                (START_UTC + timedelta(seconds=i * INTERVAL_SECONDS)).strftime("%Y-%m-%dT%H:%M:%SZ")
                for i in range(TOTAL_SLOTS)
            ]
            cells = []
            matrix = []
            for r in snap["cell_matrix"]:
                cells.append({k: v for k, v in r.items() if k != "slots"})
                matrix.append([SLOT_CODE_MAP.get(ch, 4) for ch in r["slots"]])
            return JSONResponse(
                {
                    "handover_ref": HANDOVER_REF,
                    "rows": len(cells),
                    "cols": TOTAL_SLOTS,
                    "start_utc": intervals[0],
                    "interval_sec": INTERVAL_SECONDS,
                    "intervals": intervals,
                    "legend": {
                        "0": "Healthy",
                        "1": "Down (Unplanned)",
                        "2": "Planned Maintenance",
                        "3": "Sleeping Suspect",
                        "4": "Missing",
                        "5": "Decommissioned",
                    },
                    "cells": cells,
                    "matrix": matrix,
                }
            )

    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT cell_id, site_id, cluster, vendor, band_mhz, status,
                   decommissioned_at, is_sleeping, total_gb, mean_prb,
                   down_intervals, missing_intervals, slots
            FROM cell_matrix
            ORDER BY cell_id ASC
            """
        ).fetchall()
    finally:
        conn.close()

    intervals = [
        (START_UTC + timedelta(seconds=i * INTERVAL_SECONDS)).strftime("%Y-%m-%dT%H:%M:%SZ")
        for i in range(TOTAL_SLOTS)
    ]

    cells = []
    matrix = []
    for r in rows:
        cells.append(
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
            }
        )
        matrix.append([SLOT_CODE_MAP.get(ch, 4) for ch in r["slots"]])

    return JSONResponse(
        {
            "handover_ref": HANDOVER_REF,
            "rows": len(cells),
            "cols": TOTAL_SLOTS,
            "start_utc": intervals[0],
            "interval_sec": INTERVAL_SECONDS,
            "intervals": intervals,
            "legend": {
                "0": "Healthy",
                "1": "Down (Unplanned)",
                "2": "Planned Maintenance",
                "3": "Sleeping Suspect",
                "4": "Missing",
                "5": "Decommissioned",
            },
            "cells": cells,
            "matrix": matrix,
        }
    )


@app.get("/api/sleeping-cells")
def get_sleeping_cells() -> JSONResponse:
    """Return suspected Day 2 sleeping cells with Day 1 vs Day 2 hourly evidence."""
    if not DB_PATH.exists():
        snap = _get_snapshot()
        if snap is not None:
            items = snap["sleeping_cells"]
            return JSONResponse(
                {
                    "handover_ref": HANDOVER_REF,
                    "count": len(items),
                    "sleeping_cells": items,
                }
            )

    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM sleeping_cells ORDER BY quiet_hours_count DESC, cell_id ASC"
        ).fetchall()
    finally:
        conn.close()

    items = [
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
        for r in rows
    ]

    return JSONResponse(
        {
            "handover_ref": HANDOVER_REF,
            "count": len(items),
            "sleeping_cells": items,
        }
    )
