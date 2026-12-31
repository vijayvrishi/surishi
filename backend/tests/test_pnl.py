"""Profit & Loss module.
- Sheet parsing: flexible headers, month from column / sheet name, HQ rows added up
- P&L maths: COGS = 40% of sales, profit = collection - (CTC + expenses + COGS)
- Names on each HQ: KAM, BM/ABM, AGM, General Manager; admin office staff list by department
- Company overheads (admin CTC, admin expenses, marketing expenses): from the sheet or
  typed in, added to the company total's expenditure only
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
        ("State", "state"), ("AGM Zone", "zone"), ("Zone", "zone"),
        ("AGM", "agm"), ("AGM Name", "agm"), ("Asst. General Manager", "agm"),
        ("KAM", "kam"), ("KAM Name", "kam"), ("Key Account Manager", "kam"),
        ("GM", "gm"), ("General Manager", "gm"), ("General Manager (Sales)", "gm"), ("GM Name", "gm"),
        ("CTC", "ctc"), ("CTC (Salary)", "ctc"), ("Salary", "ctc"),
        ("Expenses", "expenses"), ("Field Expense", "expenses"),
        ("Sales", "sales"), ("Net Sales (₹)", "sales"),
        ("Collection", "collection"), ("Sales Collection", "collection"),
        ("Month", "month"),
        ("Admin CTC", "admin_ctc"), ("Admin Salary", "admin_ctc"), ("Admin CTC (₹)", "admin_ctc"),
        ("Admin Expenses", "admin_expenses"), ("Admin Exp.", "admin_expenses"),
        ("Administrative Expenses", "admin_expenses"),
        ("Marketing Expenses", "marketing_expenses"), ("Marketing Exp", "marketing_expenses"),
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
        entries, skipped, _ = server.parse_pnl_sheet(ws, None)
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
        entries, _, _ = server.parse_pnl_sheet(ws, server.parse_sheet_month("Oct 2026"))
        assert {e["month"] for e in entries} == {"2026-10"}

    def test_no_month_anywhere_is_reported(self):
        rows = [r[1:] for r in ROWS[:1]]
        _, ws = make_sheet(rows, headers=HEADERS[1:])
        entries, skipped, _ = server.parse_pnl_sheet(ws, None)
        assert entries == []
        assert skipped and "month" in skipped[0]["reason"].lower()

    def test_rows_for_same_hq_are_added_up(self):
        # One row per employee in the HQ
        rows = [
            ["2026-09", "Indore", "Rahul (BM)", "Madhya Pradesh", "Central", 30000, 5000, None, None],
            ["2026-09", "indore", None, None, None, 25000, 4000, 500000, 420000],
        ]
        _, ws = make_sheet(rows)
        entries, _, _ = server.parse_pnl_sheet(ws, None)
        assert len(entries) == 1
        e = entries[0]
        assert (e["ctc"], e["expenses"], e["sales"], e["collection"]) == (55000, 9000, 500000, 420000)
        assert e["team"] == "Rahul (BM)"

    def test_total_rows_and_blank_rows_skipped(self):
        rows = ROWS[:2] + [[None] * 9, ["2026-09", "Total", None, None, None, 110000, 25000, 700000, 520000]]
        _, ws = make_sheet(rows)
        entries, _, _ = server.parse_pnl_sheet(ws, None)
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
        assert server.parse_pnl_sheet(ws, "2026-09") == ([], [], {})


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
        assert {lvl: len(rows) for lvl, rows in data["levels"].items()} == {"hq": 4, "team": 3, "state": 2, "zone": 2, "employee": 0}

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
        assert set(data["levels"]) == {"hq", "team", "state", "zone", "employee"}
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

    def test_in_feature_access_matrix_for_its_roles_only(self, api):
        perms = api.get("/api/admin/permissions", headers=api.add_user("chairman")).json()
        assert "pnl" in perms["features"]
        assert perms["allowed_roles"]["pnl"] == ["ceo", "general_manager", "marketing_head"]

    def test_template_downloads(self, api):
        r = api.get("/api/pnl/template", headers=api.add_user("chairman"))
        assert r.status_code == 200
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(r.content))
        entries, _, _ = server.parse_pnl_sheet(wb.active, None)
        assert len(entries) == 1  # the template's own example row parses


# =========================================================
# Company overheads: admin CTC, admin expenses, marketing expenses
# =========================================================
OH_HEADERS = ["Month", "Admin CTC", "Admin Expenses", "Marketing Expenses"]


class TestOverheadParsing:
    def test_overhead_only_sheet(self):
        _, ws = make_sheet([["2026-09", 250000, 80000, 150000]], headers=OH_HEADERS)
        entries, skipped, oh = server.parse_pnl_sheet(ws, None)
        assert entries == [] and skipped == []
        assert oh == {"2026-09": {"admin_ctc": 250000, "admin_expenses": 80000, "marketing_expenses": 150000}}

    def test_overhead_columns_beside_hq_rows_are_not_hq_costs(self):
        headers = HEADERS + ["Admin CTC", "Marketing Expenses"]
        rows = [ROWS[0] + [100000, None], ROWS[1] + [None, 40000], ["2026-09", "Head Office"] + [None] * 7 + [5000, 0]]
        _, ws = make_sheet(rows, headers=headers)
        entries, _, oh = server.parse_pnl_sheet(ws, None)
        # "Head Office" has only overheads, so it is not an HQ
        assert {e["hq"] for e in entries} == {"Indore", "Bhopal"}
        indore = next(e for e in entries if e["hq"] == "Indore")
        assert (indore["ctc"], indore["expenses"]) == (60000, 15000)
        assert oh["2026-09"] == {"admin_ctc": 105000, "admin_expenses": 0, "marketing_expenses": 40000}

    def test_total_row_overheads_not_double_counted(self):
        rows = [["2026-09", 100, 10, 1], ["Total", 100, 10, 1]]
        _, ws = make_sheet(rows, headers=["Month", "Admin CTC", "Admin Expenses", "Marketing Expenses"])
        # "Total" sits in the Month column here, so its month is unknown -> reported, not added
        _, skipped, oh = server.parse_pnl_sheet(ws, None)
        assert oh["2026-09"]["admin_ctc"] == 100
        assert len(skipped) == 1


class TestOverheadEndpoints:
    def test_company_total_includes_overheads_from_sheet(self, api):
        head = api.add_user("chairman")
        wb, _ = make_sheet(ROWS, sheet_name="P&L")
        ws2 = wb.create_sheet("Overheads")
        ws2.append(OH_HEADERS)
        ws2.append(["2026-09", 250000, 80000, 150000])
        r = upload(api, head, wb)
        assert r.status_code == 200, r.text
        assert r.json()["overhead_months"] == ["2026-09"]

        data = api.get("/api/pnl", headers=head).json()
        c = data["company"]
        hq_profit = 1320000 - (220000 + 53000 + 640000)
        assert c["hq_profit"] == hq_profit
        assert (c["admin_ctc"], c["admin_expenses"], c["marketing_expenses"]) == (250000, 80000, 150000)
        assert c["overheads"] == 480000
        assert c["expenditure"] == 220000 + 53000 + 640000 + 480000
        assert c["profit"] == hq_profit - 480000
        assert c["margin_pct"] == round(c["profit"] / 1320000 * 100, 1)
        # HQ and the other levels are untouched: their profits still add up to the HQ profit
        for lvl in server.PNL_LEVELS:
            assert round(sum(x["profit"] for x in data["levels"][lvl]), 2) == hq_profit

    def test_typed_in_overheads_and_reupload_without_them_keeps_them(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(ROWS)[0])
        r = api.put("/api/pnl/overheads", headers=head,
                    json={"month": "2026-09", "admin_ctc": 1000, "admin_expenses": 200, "marketing_expenses": 300})
        assert r.status_code == 200, r.text
        assert api.get("/api/pnl", headers=head).json()["company"]["overheads"] == 1500
        upload(api, head, make_sheet(ROWS)[0])  # sheet without overhead columns
        assert api.get("/api/pnl", headers=head).json()["company"]["overheads"] == 1500

    def test_overheads_only_month(self, api):
        head = api.add_user("chairman")
        r = api.put("/api/pnl/overheads", headers=head, json={"month": "2026-10", "marketing_expenses": 5000})
        assert r.status_code == 200, r.text
        data = api.get("/api/pnl", headers=head).json()
        assert data["month"] == "2026-10"
        assert data["company"]["profit"] == -5000
        assert data["company"]["admin_ctc"] == 0
        # Limited roles see no company total, so the month is not listed for them
        ceo = api.add_user("ceo")
        assert api.get("/api/pnl/months", headers=ceo).json()["months"] == []

    @pytest.mark.parametrize("body", [{"month": "2026-13"}, {"month": "Sep"}, {"month": "2026-09", "admin_ctc": -1}])
    def test_bad_overheads_rejected(self, api, body):
        assert api.put("/api/pnl/overheads", headers=api.add_user("chairman"), json=body).status_code == 422

    @pytest.mark.parametrize("role", ["ceo", "general_manager", "marketing_head", "agm"])
    def test_only_chairman_sets_overheads(self, api, role):
        r = api.put("/api/pnl/overheads", headers=api.add_user(role), json={"month": "2026-09", "admin_ctc": 1})
        assert r.status_code == 403

    def test_limited_roles_unaffected(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(ROWS)[0])
        api.put("/api/pnl/overheads", headers=head, json={"month": "2026-09", "admin_ctc": 99999})
        data = api.get("/api/pnl", headers=api.add_user("ceo")).json()
        assert data["company"] is None
        assert next(x for x in data["levels"]["hq"] if x["name"] == "Indore")["profit"] == 145000

    def test_template_has_overheads_sheet(self, api):
        r = api.get("/api/pnl/template", headers=api.add_user("chairman"))
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(r.content))
        _, _, oh = server.parse_pnl_sheet(wb["Company Overheads"], None)
        assert len(oh) == 1 and sum(next(iter(oh.values())).values()) == 480000


# =========================================================
# Names: KAM, BM/ABM, AGM, General Manager; admin office staff
# =========================================================
NAME_HEADERS = ["Month", "HQ", "KAM", "BM/ABM", "AGM", "General Manager", "State", "AGM Zone",
                "CTC", "Expenses", "Sales", "Collection"]
NAME_ROWS = [
    ["2026-09", "Indore", "Kiran", "Rahul (BM)", "Vikram", "Suresh", "Madhya Pradesh", "Central", 60000, 15000, 500000, 420000],
    ["2026-09", "Bhopal", "Meena", "Rahul (BM)", "Vikram", "Suresh", "Madhya Pradesh", "Central", 50000, 10000, 200000, 100000],
    ["2026-09", "Pune", "Asha", "Sneha (BM)", "Deepak", "Suresh", "Maharashtra", "West", 70000, 20000, 600000, 550000],
]
STAFF_HEADERS = ["Month", "Employee Name", "Department", "Designation", "CTC"]
STAFF_ROWS = [
    ["2026-09", "Anil", "Accounts", "Accountant", 40000],
    ["2026-09", "Bina", "Accounts", "Clerk", 20000],
    ["2026-09", "Chetan", "HR", "HR Executive", 30000],
]


class TestNames:
    def test_names_parsed_per_hq(self):
        _, ws = make_sheet(NAME_ROWS, headers=NAME_HEADERS)
        entries, _, _ = server.parse_pnl_sheet(ws, None)
        indore = next(e for e in entries if e["hq"] == "Indore")
        assert (indore["kam"], indore["team"], indore["agm"], indore["gm"], indore["zone"]) == \
            ("Kiran", "Rahul (BM)", "Vikram", "Suresh", "Central")

    def test_several_kams_in_one_hq_are_all_kept(self):
        rows = [NAME_ROWS[0], ["2026-09", "Indore", "Ravi"] + [None] * 5 + [10000, 0, None, None],
                ["2026-09", "Indore", "kiran"] + [None] * 5 + [1, 0, None, None]]
        _, ws = make_sheet(rows, headers=NAME_HEADERS)
        entries, _, _ = server.parse_pnl_sheet(ws, None)
        assert entries[0]["kam"] == "Kiran, Ravi"
        assert entries[0]["ctc"] == 70001

    def test_report_shows_names_at_each_level(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(NAME_ROWS, headers=NAME_HEADERS)[0])
        data = api.get("/api/pnl", headers=head).json()
        indore = next(x for x in data["levels"]["hq"] if x["name"] == "Indore")
        assert (indore["kam"], indore["team"], indore["agm"], indore["gm"]) == ("Kiran", "Rahul (BM)", "Vikram", "Suresh")
        rahul = next(x for x in data["levels"]["team"] if x["name"] == "Rahul (BM)")
        assert rahul["agm"] == "Vikram" and rahul["gm"] == "Suresh"
        assert "kam" not in rahul  # two KAMs under this BM
        central = next(x for x in data["levels"]["zone"] if x["name"] == "Central")
        assert central["agm"] == "Vikram"

    def test_limited_roles_see_names(self, api):
        upload(api, api.add_user("chairman"), make_sheet(NAME_ROWS, headers=NAME_HEADERS)[0])
        data = api.get("/api/pnl", headers=api.add_user("general_manager")).json()
        indore = next(x for x in data["levels"]["hq"] if x["name"] == "Indore")
        assert indore["kam"] == "Kiran" and indore["gm"] == "Suresh"
        assert "ctc" not in indore

    def test_agm_column_without_zone_groups_zones_by_agm(self, api):
        head = api.add_user("chairman")
        headers = ["Month", "HQ", "AGM", "CTC", "Expenses", "Sales", "Collection"]
        rows = [["2026-09", "Indore", "Vikram", 1, 1, 1, 10], ["2026-09", "Pune", "Deepak", 1, 1, 1, 10]]
        upload(api, head, make_sheet(rows, headers=headers)[0])
        zones = api.get("/api/pnl", headers=head).json()["levels"]["zone"]
        assert {z["name"] for z in zones} == {"Vikram", "Deepak"}


class TestAdminStaff:
    @pytest.mark.parametrize("header,field", [
        ("Employee Name", "name"), ("Name", "name"), ("Staff Name", "name"), ("Department", "department"),
        ("Dept", "department"), ("Designation", "designation"), ("CTC", "ctc"), ("Salary (₹)", "ctc"),
        ("Month", "month"),
    ])
    def test_staff_headers(self, header, field):
        assert server.pnl_staff_field(header) == field

    def test_parse_staff_sheet(self):
        _, ws = make_sheet(STAFF_ROWS + [["2026-09", "Total", None, None, 90000]], headers=STAFF_HEADERS)
        staff, skipped = server.parse_staff_sheet(ws, None)
        assert skipped == []
        assert [(p["name"], p["department"], p["ctc"]) for p in staff["2026-09"]] == \
            [("Anil", "Accounts", 40000), ("Bina", "Accounts", 20000), ("Chetan", "HR", 30000)]

    def test_upload_staff_sets_admin_ctc(self, api):
        head = api.add_user("chairman")
        wb, _ = make_sheet(ROWS, sheet_name="P&L")
        ws = wb.create_sheet("Admin Staff")
        ws.append(STAFF_HEADERS)
        for r in STAFF_ROWS:
            ws.append(r)
        oh = wb.create_sheet("Overheads")
        oh.append(OH_HEADERS)
        oh.append(["2026-09", 999999, 80000, 150000])  # the staff list's CTCs win
        r = upload(api, head, wb)
        assert r.status_code == 200, r.text
        assert r.json()["staff_count"] == 3 and r.json()["inserted_count"] == 4
        c = api.get("/api/pnl", headers=head).json()["company"]
        assert c["admin_ctc"] == 90000 and c["admin_ctc_from_staff"] is True
        assert c["overheads"] == 90000 + 80000 + 150000
        assert [p["department"] for p in c["admin_staff"]] == ["Accounts", "Accounts", "HR"]

    def test_staff_without_ctc_keeps_typed_admin_ctc(self, api):
        head = api.add_user("chairman")
        r = api.put("/api/pnl/overheads", headers=head, json={
            "month": "2026-09", "admin_ctc": 5000,
            "admin_staff": [{"name": "Anil", "department": "Accounts"}, {"name": "  ", "department": "HR"}]})
        assert r.status_code == 200, r.text
        c = api.get("/api/pnl", headers=head).json()["company"]
        assert c["admin_ctc"] == 5000 and c["admin_ctc_from_staff"] is False
        assert [p["name"] for p in c["admin_staff"]] == ["Anil"]
        # Leaving admin_staff out keeps the saved list
        api.put("/api/pnl/overheads", headers=head, json={"month": "2026-09", "admin_ctc": 6000})
        assert len(api.get("/api/pnl", headers=head).json()["company"]["admin_staff"]) == 1

    def test_limited_roles_never_see_staff(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(ROWS)[0])
        api.put("/api/pnl/overheads", headers=head, json={
            "month": "2026-09", "admin_staff": [{"name": "Anil", "department": "Accounts", "ctc": 1}]})
        r = api.get("/api/pnl", headers=api.add_user("ceo"))
        assert "Anil" not in r.text

    def test_template_staff_sheet_parses(self, api):
        r = api.get("/api/pnl/template", headers=api.add_user("chairman"))
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(r.content))
        staff, _ = server.parse_staff_sheet(wb["Admin Staff"], None)
        people = next(iter(staff.values()))
        assert sum(p["ctc"] for p in people) == 250000
        # and the staff sheet is not mistaken for HQ rows or overheads
        assert server.parse_pnl_sheet(wb["Admin Staff"], None) == ([], [], {})
        entries, _, _ = server.parse_pnl_sheet(wb.active, None)
        assert entries[0]["kam"] == "KAM name" and entries[0]["gm"] == "GM name"


class TestEmployeePnl:
    """Employee-wise P&L, from the month's Employee Review sheet."""

    REVIEW_HEADERS = ["Month", "Employee Name", "Designation", "HQ", "Sales", "Collection", "CTC", "Expenses"]
    REVIEW_ROWS = [
        ["2026-09", "Kiran", "KAM", "Indore", 450000, 400000, 35000, 12000],  # 400000 - (35000+12000+180000)
        ["2026-09", "Ravi", "BM", "Nagpur", 60000, None, 55000, 15000],        # no collection: income = sales
    ]

    def upload_reviews(self, api, head):
        wb, ws = make_sheet(self.REVIEW_ROWS, headers=self.REVIEW_HEADERS)
        r = api.post("/api/reviews/upload", headers=head, files={"file": (
            "reviews.xlsx", xlsx_bytes(wb), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
        assert r.status_code == 200, r.text

    def test_chairman_sees_each_employee(self, api):
        head = api.add_user("chairman")
        self.upload_reviews(api, head)
        data = api.get("/api/pnl?month=2026-09", headers=head).json()
        assert data["level_labels"]["employee"] == "Employee"
        emp = data["levels"]["employee"]
        assert [e["name"] for e in emp] == ["Kiran", "Ravi"]  # most profitable first
        kiran, ravi = emp
        assert kiran["profit"] == 400000 - (35000 + 12000 + 450000 * 0.4) and kiran["income_from_sales"] is False
        assert (kiran["hq"], kiran["designation"], kiran["cogs"]) == ("Indore", "KAM", 180000)
        assert kiran["margin_pct"] == round(kiran["profit"] / 400000 * 100, 1)
        assert ravi["collection"] == 60000 and ravi["income_from_sales"] is True
        assert ravi["profit"] == 60000 - (55000 + 15000 + 24000)
        assert "2026-09" in api.get("/api/pnl/months", headers=head).json()["months"]

    def test_employee_rows_do_not_change_company_total(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_sheet(ROWS)[0])
        before = api.get("/api/pnl?month=2026-09", headers=head).json()["company"]["profit"]
        self.upload_reviews(api, head)
        after = api.get("/api/pnl?month=2026-09", headers=head).json()
        assert after["company"]["profit"] == before
        # the sheet's BM/ABM names now appear too, carrying their HQs' sales
        assert {"Kiran", "Ravi"} <= {e["name"] for e in after["levels"]["employee"]}

    @pytest.mark.parametrize("role", sorted(server.PNL_LIMITED_ROLES))
    def test_limited_roles_see_employee_profit_only(self, api, role):
        self.upload_reviews(api, api.add_user("chairman"))
        emp = api.get("/api/pnl?month=2026-09", headers=api.add_user(role)).json()["levels"]["employee"]
        assert set(emp[0]) == set(server.PNL_EMPLOYEE_LIMITED_FIELDS)
        assert {"ctc", "sales", "collection", "expenses"}.isdisjoint(emp[0])

    def test_others_refused(self, api):
        assert api.get("/api/pnl", headers=api.add_user("kam")).status_code == 403
