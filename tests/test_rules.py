"""Unit tests verifying Rules R1-R7, decommissioned filtering, and sleeping-cell detection."""

from datetime import datetime, timedelta, timezone

from src.config import IST, START_UTC
from src.pipeline import process_site_group


def _cell_meta(cell_id: str, site_id: str, vendor: str = "ALPHA", decomm_at: str | None = None) -> dict:
    return {
        "cell_id": cell_id,
        "site_id": site_id,
        "cluster": "CL-01",
        "vendor": vendor,
        "band_mhz": 1800,
        "status": "decommissioned" if decomm_at else "active",
        "decommissioned_at": decomm_at,
        "decomm_dt": datetime.fromisoformat(decomm_at.replace("Z", "+00:00")) if decomm_at else None,
    }


def test_r1_deduplicate_highest_ingest_seq_and_r2_sort():
    """R1 keeps highest ingest_seq per (cell_id, ts); R2 sorts out-of-order rows by ts."""
    cells = {"S1-1": _cell_meta("S1-1", "S1", "ALPHA")}
    rows = {
        "S1": [
            # Out-of-order second timestamp arrives first
            ("S1-1", "2026-12-07T00:05:00Z", 2, 1_500_000_000, "20.0", 300),
            # Duplicate for 00:00:00Z: seq 10 should win over seq 5
            ("S1-1", "2026-12-07T00:00:00Z", 5, 9_999_999_999, "99.0", 300),
            ("S1-1", "2026-12-07T00:00:00Z", 10, 1_000_000_000, "10.0", 300),
        ]
    }
    res = process_site_group(rows, cells, {})
    assert res["clean_rows"] == 2
    # Delta: first=0, second=1.5B - 1.0B = 0.5B bytes = 0.5 GB
    assert res["total_bytes"] == 500_000_000
    assert res["cell_matrix"][0]["total_gb"] == 0.5
    assert res["cell_matrix"][0]["mean_prb"] == 15.0


def test_r3_counter_reset_uses_current_value():
    """R3: When dl_bytes_total drops (counter restart), delta equals current."""
    cells = {"S1-1": _cell_meta("S1-1", "S1", "BRAVO")}
    rows = {
        "S1": [
            ("S1-1", "2026-12-07T00:00:00Z", 1, 5_000_000_000, "10.0", 300),
            ("S1-1", "2026-12-07T00:05:00Z", 2, 2_000_000_000, "20.0", 300),
        ]
    }
    res = process_site_group(rows, cells, {})
    assert res["total_bytes"] == 2_000_000_000


def test_r4_r5_missing_breaks_streak_and_site_overlap_merges():
    """R4/R5: Missing row breaks consecutive down streak; overlapping site runs merge."""
    cells = {
        "S1-1": _cell_meta("S1-1", "S1", "ALPHA"),
        "S1-2": _cell_meta("S1-2", "S1", "ALPHA"),
    }
    rows = {
        "S1": [
            # S1-1: down at 00:00, missing at 00:05, down at 00:10 -> NOT an incident (streak broken)
            ("S1-1", "2026-12-07T00:00:00Z", 1, 100, "0.0", 0),
            ("S1-1", "2026-12-07T00:10:00Z", 2, 100, "0.0", 0),
            # S1-1: 2 consecutive down at 01:00, 01:05
            ("S1-1", "2026-12-07T01:00:00Z", 3, 100, "0.0", 0),
            ("S1-1", "2026-12-07T01:05:00Z", 4, 100, "0.0", 0),
            # S1-2: overlapping 2 consecutive down at 01:05, 01:10 -> merges into 1 site incident
            ("S1-2", "2026-12-07T01:05:00Z", 5, 100, "0.0", 0),
            ("S1-2", "2026-12-07T01:10:00Z", 6, 100, "0.0", 0),
        ]
    }
    res = process_site_group(rows, cells, {})
    assert len(res["incidents"]) == 1
    inc = res["incidents"][0]
    assert inc["affected_cells"] == ["S1-1", "S1-2"]
    assert inc["start_ts"] == "2026-12-07T01:00:00Z"
    assert inc["end_ts"] == "2026-12-07T01:15:00Z"
    assert inc["duration_min"] == 15
    assert inc["classification"] == "unplanned"


def test_r6_planned_maintenance_ist_to_utc():
    """R6: Incident 100% inside IST maintenance window is planned; partial overlap is unplanned."""
    cells = {"S1-1": _cell_meta("S1-1", "S1", "ALPHA")}
    # 06:30 IST .. 07:30 IST == 01:00 UTC .. 02:00 UTC
    maint = {
        "S1": [
            {
                "ticket": "CHG-100",
                "activity": "Upgrade",
                "start_utc": datetime(2026, 12, 7, 6, 30, tzinfo=IST).astimezone(timezone.utc),
                "end_utc": datetime(2026, 12, 7, 7, 30, tzinfo=IST).astimezone(timezone.utc),
            }
        ]
    }
    rows = {
        "S1": [
            # Inside window: 01:00..01:10 UTC
            ("S1-1", "2026-12-07T01:00:00Z", 1, 100, "0", 0),
            ("S1-1", "2026-12-07T01:05:00Z", 2, 100, "0", 0),
            # Partially outside window: 01:55..02:05 UTC -> unplanned
            ("S1-1", "2026-12-07T01:55:00Z", 3, 100, "0", 0),
            ("S1-1", "2026-12-07T02:00:00Z", 4, 100, "0", 0),
        ]
    }
    res = process_site_group(rows, cells, maint)
    assert len(res["incidents"]) == 2
    assert res["incidents"][0]["classification"] == "planned"
    assert res["incidents"][0]["ticket"] == "CHG-100"
    assert res["incidents"][1]["classification"] == "unplanned"


def test_r7_vendor_prb_normalization_and_empty_exclusion():
    """R7: CHARLIE 0-1 ratio is scaled x100; empty prb_util is excluded from mean."""
    cells = {
        "A-1": _cell_meta("A-1", "SA", "ALPHA"),
        "C-1": _cell_meta("C-1", "SC", "CHARLIE"),
    }
    res_a = process_site_group(
        {"SA": [("A-1", "2026-12-07T00:00:00Z", 1, 100, "40.0", 300), ("A-1", "2026-12-07T00:05:00Z", 2, 100, "", 300)]},
        cells,
        {},
    )
    res_c = process_site_group(
        {"SC": [("C-1", "2026-12-07T00:00:00Z", 1, 100, "0.40", 300), ("C-1", "2026-12-07T00:05:00Z", 2, 100, "", 300)]},
        cells,
        {},
    )
    assert res_a["cell_matrix"][0]["mean_prb"] == 40.0
    assert res_c["cell_matrix"][0]["mean_prb"] == 40.0


def test_decommissioned_and_sleeping_cells():
    """Decommissioned cells are ignored after decommissioned_at; Day 2 sleeping cell is flagged."""
    cells = {
        "DEC-1": _cell_meta("DEC-1", "SDEC", "ALPHA", decomm_at="2026-12-07T00:05:00Z"),
        "SLP-1": _cell_meta("SLP-1", "SSLP", "ALPHA"),
    }
    # Decommissioned cell sends avail_sec=0 after decomm_at -> ignored, no incident
    res_dec = process_site_group(
        {
            "SDEC": [
                ("DEC-1", "2026-12-07T00:00:00Z", 1, 100, "10.0", 300),
                ("DEC-1", "2026-12-07T00:10:00Z", 2, 100, "0.0", 0),
                ("DEC-1", "2026-12-07T00:15:00Z", 3, 100, "0.0", 0),
            ]
        },
        cells,
        {},
    )
    assert len(res_dec["incidents"]) == 0
    assert res_dec["cell_matrix"][0]["slots"][3] == "X"

    # Sleeping cell: 5 hours on Day 1 with 1.0 GB/hr, Day 2 same 5 hours with 0 GB/hr and avail_sec=300
    slp_rows = []
    seq = 1
    dl = 1_000_000_000
    for day_offset in (0, 24):
        for h in range(5):
            for m in (0, 5):
                ts = (START_UTC + timedelta(hours=day_offset + h, minutes=m)).strftime("%Y-%m-%dT%H:%M:%SZ")
                if day_offset == 0:
                    dl += 500_000_000
                slp_rows.append(("SLP-1", ts, seq, dl, "15.0" if day_offset == 0 else "0.0", 300))
                seq += 1

    res_slp = process_site_group({"SSLP": slp_rows}, cells, {})
    assert len(res_slp["sleeping_cells"]) == 1
    assert res_slp["sleeping_cells"][0]["cell_id"] == "SLP-1"
    assert res_slp["sleeping_cells"][0]["quiet_hours_count"] == 5
