"""API contract and endpoint tests for DigiPlus NOC Handover."""

from pathlib import Path

from fastapi.testclient import TestClient

import src.api as api_mod
from src.api import app

client = TestClient(app)


def test_index_serves_html():
    resp = client.get("/")
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]


def test_overview_contract():
    resp = client.get("/api/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["handover_ref"] == "NOC-4779"
    assert data["summary"]["clean_rows"] == 273118
    assert data["summary"]["total_traffic_gb"] == 68561.35
    assert data["summary"]["total_incidents"] == 31
    assert data["summary"]["mean_prb_util"] == 42.08
    assert data["summary"]["sleeping_cells_count"] == 1
    assert len(data["vendor_breakdown"]) == 3
    assert data["change_request"]["applied"] == 1
    assert data["change_request"]["after_traffic_gb"] == 68567.39
    assert data["change_request"]["after_unplanned_incidents"] == 21


def test_incidents_contract_and_filters():
    resp = client.get("/api/incidents")
    assert resp.status_code == 200
    data = resp.json()
    assert data["handover_ref"] == "NOC-4779"
    assert data["count"] == 31
    first = data["incidents"][0]
    for key in (
        "incident_id",
        "site_id",
        "affected_cells",
        "start_utc",
        "end_utc",
        "duration_mins",
        "classification",
        "ticket",
    ):
        assert key in first

    planned = client.get("/api/incidents?classification=planned").json()
    assert planned["handover_ref"] == "NOC-4779"
    assert planned["count"] == 6

    unplanned = client.get("/api/incidents?classification=unplanned").json()
    assert unplanned["handover_ref"] == "NOC-4779"
    assert unplanned["count"] == 25

    after_unplanned = client.get("/api/incidents?mode=after&classification=unplanned").json()
    assert after_unplanned["handover_ref"] == "NOC-4779"
    assert after_unplanned["mode"] == "after"
    assert after_unplanned["count"] == 21


def test_heatmap_contract():
    resp = client.get("/api/heatmap")
    assert resp.status_code == 200
    data = resp.json()
    assert data["handover_ref"] == "NOC-4779"
    assert data["rows"] == 480
    assert data["cols"] == 576
    assert len(data["cells"]) == 480
    assert len(data["matrix"]) == 480
    assert len(data["matrix"][0]) == 576
    assert len(data["intervals"]) == 576


def test_sleeping_cells_contract():
    resp = client.get("/api/sleeping-cells")
    assert resp.status_code == 200
    data = resp.json()
    assert data["handover_ref"] == "NOC-4779"
    assert data["count"] == 1
    sc = data["sleeping_cells"][0]
    assert sc["cell_id"] == "MH6502-1"
    assert len(sc["day1_hourly_gb"]) == 24
    assert len(sc["day2_hourly_gb"]) == 24


def test_snapshot_fallback_when_db_missing(monkeypatch):
    monkeypatch.setattr(api_mod, "DB_PATH", Path("storage/nonexistent_cloud.db"))
    for path in (
        "/api/overview",
        "/api/incidents",
        "/api/incidents?mode=after&classification=planned",
        "/api/heatmap",
        "/api/sleeping-cells",
    ):
        resp = client.get(path)
        assert resp.status_code == 200
        assert resp.json()["handover_ref"] == "NOC-4779"
