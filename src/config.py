"""Configuration constants and verified data-dictionary overrides for the NOC pipeline."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA_DIR = Path("data")
STORAGE_DIR = Path("storage")
DB_PATH = STORAGE_DIR / "noc.db"

HANDOVER_REF = "NOC-4779"

# 48-hour handover window: 2026-12-07T00:00:00Z .. 2026-12-08T23:55:00Z (576 x 5-min slots)
START_UTC = datetime(2026, 12, 7, 0, 0, 0, tzinfo=timezone.utc)
INTERVAL_SECONDS = 300
TOTAL_SLOTS = 576
DAY2_START_SLOT = 288  # 2026-12-08T00:00:00Z

# Rule R3: 1 GB = 1,000,000,000 bytes (decimal SI)
GB_DIVISOR = 1_000_000_000

# Rule R6: maintenance.csv timestamps are IST (UTC+05:30)
IST = timezone(timedelta(hours=5, minutes=30))

# Rule R7: Override wrong Data Dictionary line based on inspect_data.py verification:
# ALPHA & BRAVO report 0-100%; CHARLIE reports 0-1 ratio (multiply by 100.0).
VENDOR_PRB_SCALE = {
    "ALPHA": 1.0,
    "BRAVO": 1.0,
    "CHARLIE": 100.0,
}
