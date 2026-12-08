"""Profit & Loss module.
- Sheet parsing: flexible headers, month from column / sheet name, HQ rows added up
- P&L maths: COGS = 40% of sales, profit = collection - (CTC + expenses + COGS)
- Roll-ups by HQ, BM/ABM team, state, AGM zone and company
- Endpoints (in-memory Mongo): upload, report, territory sales fallback, chairman full access, CEO/GM/marketing head profit amount only

Runs on its own — no live server or MongoDB needed:
    cd backend && pytest tests/test_pnl.py
"""
import asyncio
import io
import os
import sys
from pathlib import Path

import pytest
from openpyxl import Workbook

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-pnl-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

HEADERS = ["Month", "HQ", "BM/ABM", "State", "AGM Zone", "CTC", "Expenses", "Sales", "Collection"]
ROWS = [
    ["2026-09", "Indore", "Rahul (BM)", "Madhya Pradesh", "Central", 60000, 15000, 500000, 420000],
    ["2026-09", "Bhopal", "Rahul (BM)", "Madhya Pradesh", "Central", 50000, 10000, 200000, 100000],
    ["2026-09", "Nagpur", "Amit (ABM)", "Maharashtra", "Central", 40000, 8000, 300000, 250000],
    ["2026-09", "Pune", "Sneha (BM)", "Maharashtra", "West", 70000, 20000, 600000, 550000],
]


def make_sheet(rows, headers=HEADERS, title=None, sheet_name="Sheet1"):
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name
    if title:
        ws.append([title])
    ws.append(headers)
    for r in rows:
        ws.append(r)
    return wb, ws


def xlsx_bytes(wb):
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# =========================================================
# Parsing
# =========================================================
class TestHeaders:
    @pytest.mark.parametrize("header,field", [
        ("HQ", "hq"), ("HQ Name", "hq"), ("H.Q.", "hq"), ("Headquarter", "hq"),
        ("BM/ABM", "team"), ("BM / ABM Name", "team"), ("ABM", "team"), ("Team", "team"),
        ("Business Manager", "team"),
        ("State", "state"), ("AGM Zone", "zone"), ("Zone", "zone"), ("AGM", "zone"),
        ("CTC", "ctc"), ("CTC (Salary)", "ctc"), ("Salary", "ctc"),
        ("Expenses", "expenses"), ("Field Expense", "expenses"),
        ("Sales", "sales"), ("Net Sales (₹)", "sales"),
        ("Collection", "collection"), ("Sales Collection", "collection"),
        ("Month", "month"),
    ])
    def test_known_headers(self, header, field):
        assert server.pnl_field(header) == field

    @pytest.mark.parametrize("header", ["Sales Target", "COGS", "Profit / Loss", "Margin %", "Total Expenditure",
                                        "Employee Name", "Designation", None, ""])
    def test_ignored_headers(self, header):
        assert server.pnl_field(header) is None


class TestParseSheet:
    def test_basic_rows_with_title_row(self):
        _, ws = make_sheet(ROWS, title="Surishi P&L September 2026")
        entries, skipped = server.parse_pnl_sheet(ws, None)
        assert skipped == []
        assert len(entries) == 4
        indore = next(e for e in entries if e["hq"] == "Indore")
        assert indore["month"] == "2026-09"
        assert indore["team"] == "Rahul (BM)"
        assert indore["state"] == "Madhya Pradesh"
        assert indore["zone"] == "Central"
        assert (indore["ctc"], indore["expenses"], indore["sales"], indore["collection"]) == (60000, 15000, 500000, 420000)

    def test_month_from_sheet_name_when_no_month_column(self):
        rows = [r[1:] for r in ROWS]
        _, ws = make_sheet(rows, headers=HEADERS[1:])
        entries, _ = server.parse_pnl_sheet(ws, server.parse_sheet_month("Oct 2026"))
        assert {e["month"] for e in entries} == {"2026-10"}

    def test_no_month_anywhere_is_reported(self):
        rows = [r[1:] for r in ROWS[:1]]
        _, ws = make_sheet(rows, headers=HEADERS[1:])
        entries, skipped = server.parse_pnl_sheet(ws, None)
        assert entries == []
        assert skipped and "month" in skipped[0]["reason"].lower()

    def test_rows_for_same_hq_are_added_up(self):
        # One row per employee in the HQ
        rows = [
            ["2026-09", "Indore", "Rahul (BM)", "Madhya Pradesh", "Central", 30000, 5000, None, None],
            ["2026-09", "indore", None, None, None, 25000, 4000, 500000, 420000],
        ]
        _, ws = make_sheet(rows)
        entries, _ = server.parse_pnl_sheet(ws, None)
        assert len(entries) == 1
        e = entries[0]
        assert (e["ctc"], e["expenses"], e["sales"], e["collection"]) == (55000, 9000, 500000, 420000)
        assert e["team"] == "Rahul (BM)"

    def test_total_rows_and_blank_rows_skipped(self):
        rows = ROWS[:2] + [[None] * 9, ["2026-09", "Total", None, None, None, 110000, 25000, 700000, 520000]]
        _, ws = make_sheet(rows)
        entries, _ = server.parse_pnl_sheet(ws, None)
        assert {e["hq"] for e in entries} == {"Indore", "Bhopal"}

    def test_month_cell_formats(self):
        from datetime import datetime
        assert server.pnl_row_month(datetime(2026, 9, 1), None) == "2026-09"
        assert server.pnl_row_month("2026-9", None) == "2026-09"
        assert server.pnl_row_month("Sep 2026", None) == "2026-09"
        assert server.pnl_row_month("Sep-26", None) == "2026-09"
        assert server.pnl_row_month(None, "2026-08") == "2026-08"

    def test_sheet_without_hq_column_is_not_a_pnl_sheet(self):
        _, ws = make_sheet([["x", 1]], headers=["Brand", "Sales"])
        assert server.parse_pnl_sheet(ws, "2026-09") == ([], [])


# =========================================================
# P&L maths and roll-ups
# =========================================================
class TestFigures:
    def test_profit_formula(self):
        f = server.pnl_figures(ctc=60000, expenses=15000, sales=500000, collection=420000)
        assert f["cogs"] == 200000  # 40% of sales
        assert f["expenditure"] == 275000
        assert f["profit"] == 145000
        assert f["margin_pct"] == round(145000 / 420000 * 100, 1)

    def test_loss_and_zero_collection(self):
        f = server.pnl_figures(ctc=50000, expenses=10000, sales=0, collection=0)
        assert f["profit"] == -60000
        assert f["margin_pct"] is None


class TestRollup:
    def entries(self):
        _, ws = make_sheet(ROWS)
        return server.parse_pnl_sheet(ws, None)[0]

    def test_company_total(self):
        company = server.pnl_rollup(self.entries(), None)[0]
        assert company["hq_count"] == 4
        assert company["collection"] == 1320000
        assert company["ctc"] == 220000
        assert company["expenses"] == 53000
        assert company["cogs"] == 640000
        assert company["profit"] == 1320000 - (220000 + 53000 + 640000)

    def test_by_team(self):
        teams = {r["name"]: r for r in server.pnl_rollup(self.entries(), "team")}
        assert set(teams) == {"Rahul (BM)", "Amit (ABM)", "Sneha (BM)"}
        rahul = teams["Rahul (BM)"]
        assert rahul["hq_count"] == 2
        assert rahul["profit"] == (420000 + 100000) - (110000 + 25000 + 0.4 * 700000)
        assert rahul["state"] == "Madhya Pradesh" and rahul["zone"] == "Central"

    def test_by_state_and_zone(self):
        states = {r["name"]: r for r in server.pnl_rollup(self.entries(), "state")}
        assert states["Maharashtra"]["hq_count"] == 2
        assert "zone" not in states["Maharashtra"]  # spans two zones
        zones = {r["name"]: r for r in server.pnl_rollup(self.entries(), "zone")}
        assert zones["Central"]["hq_count"] == 3 and zones["West"]["hq_count"] == 1

    def test_levels_add_up_to_company(self):
        entries = self.entries()
        company = server.pnl_rollup(entries, None)[0]
        for level in server.PNL_LEVELS:
            rows = server.pnl_rollup(entries, level)
            assert round(sum(r["profit"] for r in rows), 2) == company["profit"]

    def test_blank_team_is_unassigned(self):
        entries = self.entries()
        entries[0]["team"] = None
        names = {r["name"] for r in server.pnl_rollup(entries, "team")}
        assert "Unassigned" in names

    def test_sorted_most_profitable_first(self):
        rows = server.pnl_rollup(self.entries(), "hq")
        assert [r["profit"] for r in rows] == sorted((r["profit"] for r in rows), reverse=True)


# =========================================================
# Endpoints (in-memory Mongo)
# =========================================================
@pytest.fixture
def api(monkeypatch):
    mongomock_motor = pytest.importorskip("mongomock_motor")
    from fastapi.testclient import TestClient

    db = mongomock_motor.AsyncMongoMockClient()["surishi_test"]
    monkeypatch.setattr(server, "db", db)
    # Skip startup seeding (demo users, task sheet) — not needed here
    monkeypatch.setattr(server.app.router, "on_startup", [])

    def add_user(role):
        user = {"id": f"u-{role}", "name": role, "email": f"{role}@test.local", "role": role}
        asyncio.run(db.users.insert_one(dict(user)))
        return {"Authorization": f"Bearer {server.create_token(user)}"}

    with TestClient(server.app) as client:
        client.db = db
        client.add_user = add_user
        yield client


def upload(client, headers, wb, filename="pnl.xlsx"):
    return client.post("/api/pnl/upload", headers=headers,
                       files={"file": (filename, xlsx_bytes(wb),
                                       "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})


class TestEndpoints:
    def test_upload_and_report(self, api):
        head = api.add_user("chairman")
        r = upload(api, head, make_sheet(ROWS)[0])
        assert r.status_code == 200, r.text
        assert r.json()["months"] == ["2026-09"] and r.json()["inserted_count"] == 4

        r = api.get("/api/pnl", headers=head)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["month"] == "2026-09"
        assert data["cogs_rate"] == 0.4
        assert data["company"]["profit"] == 1320000 - (220000 + 53000 + 640000)
        assert {lvl: len(rows) for lvl, rows in data["levels"].items()} == {"hq": 4, "team": 3, "state": 2, "zone": 2}

    def test_reupload_replaces_month(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(ROWS)[0])
        upload(api, head, make_sheet(ROWS[:1])[0])
        data = api.get("/api/pnl", params={"month": "2026-09"}, headers=head).json()
        assert len(data["levels"]["hq"]) == 1

    def test_sales_fallback_from_territory_sheet(self, api):
        head = api.add_user("chairman")
        asyncio.run(api.db.territory_performance.insert_many([
            {"month": "2026-09", "hq": "Indore", "sales_total": 300000},
        ]))
        rows = [["2026-09", "Indore", "Rahul (BM)", "MP", "Central", 60000, 15000, None, 420000]]
        upload(api, head, make_sheet(rows)[0])
        data = api.get("/api/pnl", headers=head).json()
        assert data["sales_from_territory"] == ["Indore"]
        assert data["company"]["cogs"] == 120000

    def test_bad_file_rejected(self, api):
        head = api.add_user("chairman")
        r = upload(api, head, make_sheet([["x", 1]], headers=["Brand", "Sales"])[0])
        assert r.status_code == 400

    @pytest.mark.parametrize("role", sorted(set(server.ROLES) - {"chairman"} - server.PNL_LIMITED_ROLES))
    def test_other_roles_refused(self, api, role):
        hdr = api.add_user(role)
        assert api.get("/api/pnl", headers=hdr).status_code == 403
        assert api.get("/api/pnl/months", headers=hdr).status_code == 403
        assert api.get("/api/pnl/template", headers=hdr).status_code == 403
        assert upload(api, hdr, make_sheet(ROWS)[0]).status_code == 403

    @pytest.mark.parametrize("role", ["ceo", "general_manager", "marketing_head"])
    def test_limited_roles_see_profit_only(self, api, role):
        upload(api, api.add_user("chairman"), make_sheet(ROWS)[0])
        hdr = api.add_user(role)
        r = api.get("/api/pnl", headers=hdr)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["full"] is False
        assert data["company"] is None
        assert set(data["levels"]) == {"hq", "team", "state", "zone"}
        indore = next(x for x in data["levels"]["hq"] if x["name"] == "Indore")
        assert indore["profit"] == 145000
        assert indore["team"] == "Rahul (BM)"
        # No margin, salary, expense, sales or collection amounts at any level
        hidden = {"margin_pct", "ctc", "expenses", "sales", "cogs", "expenditure", "collection"}
        for rows in data["levels"].values():
            for row in rows:
                assert not hidden & set(row), row
        assert api.get("/api/pnl/months", headers=hdr).json()["months"] == ["2026-09"]
        # Upload and the template stay chairman-only
        assert api.get("/api/pnl/template", headers=hdr).status_code == 403
        assert upload(api, hdr, make_sheet(ROWS)[0]).status_code == 403

    def test_chairman_sees_everything(self, api):
        hdr = api.add_user("chairman")
        upload(api, hdr, make_sheet(ROWS)[0])
        data = api.get("/api/pnl", headers=hdr).json()
        assert data["full"] is True and data["company"]["ctc"] == 220000
        assert data["levels"]["hq"][0]["ctc"] is not None

    def test_not_in_feature_access_matrix(self, api):
        perms = api.get("/api/admin/permissions", headers=api.add_user("chairman")).json()
        assert "pnl" not in perms["features"]

    def test_template_downloads(self, api):
        r = api.get("/api/pnl/template", headers=api.add_user("chairman"))
        assert r.status_code == 200
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(r.content))
        entries, _ = server.parse_pnl_sheet(wb.active, None)
        assert len(entries) == 1  # the template's own example row parses
