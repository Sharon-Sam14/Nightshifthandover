"""SQLite schema and persistence helpers for DigiPlus NOC Handover."""

import json
import sqlite3
from pathlib import Path

from src.config import DB_PATH


def get_connection(db_path: Path = DB_PATH) -> sqlite3.Connection:
    """Open a SQLite connection with row_factory enabled."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    """Create fresh tables for summary, incidents, sleeping_cells, and cell_matrix."""
    conn.executescript(
        """
        DROP TABLE IF EXISTS summary;
        DROP TABLE IF EXISTS incidents;
        DROP TABLE IF EXISTS sleeping_cells;
        DROP TABLE IF EXISTS cell_matrix;

        CREATE TABLE summary (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            handover_ref TEXT NOT NULL,
            raw_rows INTEGER NOT NULL,
            clean_rows INTEGER NOT NULL,
            duplicate_rows INTEGER NOT NULL,
            total_traffic_gb REAL NOT NULL,
            total_incidents INTEGER NOT NULL,
            planned_incidents INTEGER NOT NULL,
            unplanned_incidents INTEGER NOT NULL,
            mean_prb_util REAL NOT NULL,
            sleeping_cells_count INTEGER NOT NULL,
            workers INTEGER NOT NULL,
            elapsed_sec REAL NOT NULL,
            rows_per_sec REAL NOT NULL,
            generated_at TEXT NOT NULL
        );

        CREATE TABLE incidents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT NOT NULL,
            cluster TEXT NOT NULL,
            vendor TEXT NOT NULL,
            start_ts TEXT NOT NULL,
            end_ts TEXT NOT NULL,
            duration_min INTEGER NOT NULL,
            affected_cells TEXT NOT NULL,
            cell_count INTEGER NOT NULL,
            classification TEXT NOT NULL,
            ticket TEXT,
            activity TEXT
        );

        CREATE TABLE sleeping_cells (
            cell_id TEXT PRIMARY KEY,
            site_id TEXT NOT NULL,
            cluster TEXT NOT NULL,
            vendor TEXT NOT NULL,
            band_mhz INTEGER NOT NULL,
            quiet_hours_count INTEGER NOT NULL,
            day1_hourly_gb TEXT NOT NULL,
            day2_hourly_gb TEXT NOT NULL,
            day1_hourly_prb TEXT NOT NULL,
            day2_hourly_prb TEXT NOT NULL,
            day1_total_gb REAL NOT NULL,
            day2_total_gb REAL NOT NULL,
            evidence TEXT NOT NULL
        );

        CREATE TABLE cell_matrix (
            cell_id TEXT PRIMARY KEY,
            site_id TEXT NOT NULL,
            cluster TEXT NOT NULL,
            vendor TEXT NOT NULL,
            band_mhz INTEGER NOT NULL,
            status TEXT NOT NULL,
            decommissioned_at TEXT,
            is_sleeping INTEGER NOT NULL,
            total_gb REAL NOT NULL,
            mean_prb REAL NOT NULL,
            down_intervals INTEGER NOT NULL,
            missing_intervals INTEGER NOT NULL,
            slots TEXT NOT NULL
        );

        CREATE INDEX idx_incidents_site ON incidents(site_id);
        CREATE INDEX idx_incidents_class ON incidents(classification);
        CREATE INDEX idx_cell_matrix_site ON cell_matrix(site_id);
        """
    )
    conn.commit()


def save_results(
    conn: sqlite3.Connection,
    summary_row: dict,
    incidents: list[dict],
    sleeping_cells: list[dict],
    cell_matrix: list[dict],
) -> None:
    """Persist all pipeline outputs inside a single SQLite transaction."""
    with conn:
        conn.execute(
            """
            INSERT INTO summary (
                id, handover_ref, raw_rows, clean_rows, duplicate_rows,
                total_traffic_gb, total_incidents, planned_incidents, unplanned_incidents,
                mean_prb_util, sleeping_cells_count, workers, elapsed_sec, rows_per_sec, generated_at
            ) VALUES (
                1, :handover_ref, :raw_rows, :clean_rows, :duplicate_rows,
                :total_traffic_gb, :total_incidents, :planned_incidents, :unplanned_incidents,
                :mean_prb_util, :sleeping_cells_count, :workers, :elapsed_sec, :rows_per_sec, :generated_at
            )
            """,
            summary_row,
        )

        conn.executemany(
            """
            INSERT INTO incidents (
                site_id, cluster, vendor, start_ts, end_ts, duration_min,
                affected_cells, cell_count, classification, ticket, activity
            ) VALUES (
                :site_id, :cluster, :vendor, :start_ts, :end_ts, :duration_min,
                :affected_cells, :cell_count, :classification, :ticket, :activity
            )
            """,
            [
                {**inc, "affected_cells": json.dumps(inc["affected_cells"])}
                for inc in incidents
            ],
        )

        conn.executemany(
            """
            INSERT INTO sleeping_cells (
                cell_id, site_id, cluster, vendor, band_mhz, quiet_hours_count,
                day1_hourly_gb, day2_hourly_gb, day1_hourly_prb, day2_hourly_prb,
                day1_total_gb, day2_total_gb, evidence
            ) VALUES (
                :cell_id, :site_id, :cluster, :vendor, :band_mhz, :quiet_hours_count,
                :day1_hourly_gb, :day2_hourly_gb, :day1_hourly_prb, :day2_hourly_prb,
                :day1_total_gb, :day2_total_gb, :evidence
            )
            """,
            [
                {
                    **sc,
                    "day1_hourly_gb": json.dumps(sc["day1_hourly_gb"]),
                    "day2_hourly_gb": json.dumps(sc["day2_hourly_gb"]),
                    "day1_hourly_prb": json.dumps(sc["day1_hourly_prb"]),
                    "day2_hourly_prb": json.dumps(sc["day2_hourly_prb"]),
                }
                for sc in sleeping_cells
            ],
        )

        conn.executemany(
            """
            INSERT INTO cell_matrix (
                cell_id, site_id, cluster, vendor, band_mhz, status,
                decommissioned_at, is_sleeping, total_gb, mean_prb,
                down_intervals, missing_intervals, slots
            ) VALUES (
                :cell_id, :site_id, :cluster, :vendor, :band_mhz, :status,
                :decommissioned_at, :is_sleeping, :total_gb, :mean_prb,
                :down_intervals, :missing_intervals, :slots
            )
            """,
            cell_matrix,
        )
