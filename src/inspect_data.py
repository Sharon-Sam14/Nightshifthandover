import csv
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA_DIR = Path("data")
IST = timezone(timedelta(hours=5, minutes=30))


def inspect_cells():
    cells = {}
    decomm = []
    vendors = defaultdict(int)
    with (DATA_DIR / "cells.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            cells[row["cell_id"]] = row
            vendors[row["vendor"]] += 1
            if row["decommissioned_at"]:
                decomm.append((row["cell_id"], row["site_id"], row["status"], row["decommissioned_at"]))
    print(f"=== CELLS ({len(cells)} total) ===")
    print("Vendors:", dict(vendors))
    print(f"Decommissioned ({len(decomm)}):", decomm[:5], "..." if len(decomm) > 5 else "")
    return cells


def inspect_maintenance():
    rows = []
    with (DATA_DIR / "maintenance.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            s_ist = datetime.strptime(row["start_ist"], "%Y-%m-%d %H:%M").replace(tzinfo=IST)
            e_ist = datetime.strptime(row["end_ist"], "%Y-%m-%d %H:%M").replace(tzinfo=IST)
            rows.append((row["ticket"], row["site_id"], s_ist.astimezone(timezone.utc).isoformat(), e_ist.astimezone(timezone.utc).isoformat()))
    print(f"\n=== MAINTENANCE ({len(rows)} windows, IST -> UTC) ===")
    for r in rows[:5]:
        print(" ", r)


def inspect_kpi(cells):
    total = 0
    empty_prb = defaultdict(int)
    prb_stats = defaultdict(lambda: {"min": float("inf"), "max": float("-inf"), "count": 0, "samples": [], "gt_1": 0, "le_1": 0})
    avail_min, avail_max = float("inf"), float("-inf")
    avail_zero = 0
    avail_other = set()
    last_dl = {}
    counter_drops = 0
    seen_keys = set()
    dupes = 0

    with (DATA_DIR / "kpi_5min.csv").open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            total += 1
            cid = row["cell_id"]
            vendor = cells[cid]["vendor"] if cid in cells else "UNKNOWN"

            key = (cid, row["ts"])
            if key in seen_keys:
                dupes += 1
            else:
                seen_keys.add(key)

            prb_raw = row["prb_util"].strip()
            if prb_raw == "":
                empty_prb[vendor] += 1
            else:
                val = float(prb_raw)
                st = prb_stats[vendor]
                st["count"] += 1
                if val < st["min"]:
                    st["min"] = val
                if val > st["max"]:
                    st["max"] = val
                if val > 1.0:
                    st["gt_1"] += 1
                else:
                    st["le_1"] += 1
                if len(st["samples"]) < 5:
                    st["samples"].append(val)

            av = int(row["avail_sec"])
            avail_min = min(avail_min, av)
            avail_max = max(avail_max, av)
            if av == 0:
                avail_zero += 1
            elif av != 300 and len(avail_other) < 10:
                avail_other.add(av)

            dl = int(row["dl_bytes_total"])
            if cid in last_dl and dl < last_dl[cid]:
                counter_drops += 1
            last_dl[cid] = dl

    print(f"\n=== KPI STREAM ({total} rows, {dupes} duplicate (cell_id, ts) keys) ===")
    print(f"avail_sec range: [{avail_min}, {avail_max}], zero_count={avail_zero}, sample_partial={sorted(avail_other)[:5]}")
    print(f"dl_bytes_total counter drops (raw stream order): {counter_drops}")
    print("\nprb_util by vendor:")
    for v in sorted(prb_stats):
        st = prb_stats[v]
        print(f"  {v}: count={st['count']}, empty={empty_prb[v]}, min={st['min']}, max={st['max']}, <=1.0={st['le_1']}, >1.0={st['gt_1']}, samples={st['samples']}")

    print("\n=== DATA DICTIONARY DISCREPANCY ===")
    print("Dictionary claims: ALPHA & CHARLIE send prb_util in 0-100%, while BRAVO sends 0-1 ratio.")
    for v in sorted(prb_stats):
        st = prb_stats[v]
        scale = "0-1 ratio" if st["max"] <= 1.0 else "0-100 %"
        print(f"Actual {v}: {scale} (min={st['min']}, max={st['max']})")


if __name__ == "__main__":
    c = inspect_cells()
    inspect_maintenance()
    inspect_kpi(c)
