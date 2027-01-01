"""Employee targets upload: brand-wise and total monthly targets per employee."""
import asyncio
import os
import sys
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import Workbook

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-pnl-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402
from test_org_pnl import api, post_file  # noqa: E402,F401


def sheet(rows, title="Targets"):
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for r in rows:
        ws.append(r)
    return wb


class TestParse:
    def test_only_total_column_counts(self):
        ws = sheet([["Month", "Employee Name", "HQ", "Brand A Target", "Brand B (in Lakhs)", "Region", "Total Target"],
                    ["2026-12", "Vipin Chaurasia", "Lucknow-1", 20, 30, "UP", 6],
                    ["Dec 2026", "Shubham Rai", "Varanasi 1", 15, 25, "UP", None],
                    ["Total", None, None, 35, 55, None, 6]]).active
        docs, skipped = server.parse_target_sheet(ws, None)
        assert [d["name"] for d in docs] == ["Vipin Chaurasia"]  # no total: not a target row
        assert docs[0]["brands"] == {"Brand A": 20, "Brand B": 30} and docs[0]["total"] == 6

    def test_chairman_sheet_layout(self):
        """Title row, brand totals row, H.Q / BE/KAM Name / CSA / brands / a date
        heading over the total; manager, team, zone and All India subtotals between."""
        import datetime as dt
        rows = [["Target for the third Quarter - Janury 2026"], [None, None, None, 100, 50, None],
                ["H.Q", "BE/KAM Name", "CSA", "Mitov", "Sulac", dt.datetime(2026, 11, 26)],
                ["Lucknow 1", "Vacant", "Raj Pharma", 18, 40, 0.5], ["Sultanpur", "Prince soni", "Raj Pharma", 33, 50, 1.0],
                ["Ashish Tiwari", None, None, 51, 90, 1.5],  # manager subtotal
                ["Kanpur 1", "Rishab", "Raj Pharma", 30, 50, 0.75], ["Kanpur 2", "Sobhit", "Raj Pharma", 30, 50, 0.75],
                ["Jhansi", "Vcant", "Raj Pharma", 0, 0, 0],
                ["Vacant", None, None, 60, 100, 1.5],  # a vacant ABM's subtotal
                [" Team", None, None, 111, 190, 3.0],
                ["Agra", "Deepak", None, 0, 0, 0], ["Aligarh", "Vacant", None, 21, 5, 0.57],
                ["Gurgaon", "Pankaj", "Delhi HO", 1, 1, 2.43],
                ["West Mumbai", "Vacant", None, 1, 1, 3.0],  # subtotal with "Vacant" as the manager
                ["Ranchi", None, "H T Pharma", 9, 1, 0.28],
                ["Nagpur-1", None, None, None, None, None],
                ["Zone Total", "Vicky Kapoor", None, 0, 0, 6.28],
                [None], ["All India", "Surishi Pharma", None, 0, 0, 6.28]]
        docs, _ = server.parse_target_sheet(sheet(rows, "Janury").active, "2027-01")
        got = [(d["hq"], d["name"], d["total"]) for d in docs]
        assert got == [("Lucknow 1", "Vacant", 0.5), ("Sultanpur", "Prince soni", 1.0), ("Kanpur 1", "Rishab", 0.75),
                       ("Kanpur 2", "Sobhit", 0.75), ("Jhansi", "Vacant", 0), ("Agra", "Deepak", 0),
                       ("Aligarh", "Vacant", 0.57), ("Gurgaon", "Pankaj", 2.43), ("Ranchi", "Vacant", 0.28)]
        assert docs[0]["brands"] == {"Mitov": 18, "Sulac": 40}

    def test_month_from_sheet_name(self):
        ws = sheet([["Employee", "HQ", "Total"], ["Gaurav", "Meerut", 5]], title="Jan 2027").active
        docs, _ = server.parse_target_sheet(ws, server.parse_sheet_month("Jan 2027"))
        assert docs[0]["month"] == "2027-01" and docs[0]["total"] == 5


class TestEndpoints:
    def test_upload_replaces_sheet_target_everywhere(self, api):
        head = api.add_user("chairman")
        asyncio.run(api.db.territory_performance.insert_many([
            {"id": "t1", "month": "2026-12", "region": "UP", "hq": "Lucknow-1", "be_name": "Vipin Chaurasia",
             "target": 9.0, "w1": 1.0, "w2": 2.0, "w3": None, "w4": None, "sales_total": 3.0, "achievement_pct": 33.3},
        ]))
        wb = sheet([["Month", "Employee Name", "HQ", "Brand A", "Brand B", "Total Target"],
                    ["2026-12", "VIPIN CHAURASIA", "Lucknow 1", 2, 4, 6],
                    ["2026-12", "New Joiner", "Kanpur", 1, 1, 2]])
        r = post_file(api, "/api/performance/targets/upload", head, wb, "targets.xlsx")
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["inserted_count"] == 2 and body["brands"] == ["Brand A", "Brand B"]
        assert body["not_on_performance_sheet"] == ["New Joiner"]
        e = api.get("/api/performance/overview?month=2026-12", headers=head).json()["employees"]
        rows = {x["name"]: x for x in e["rows"]}
        v = rows["Vipin Chaurasia"]
        assert v["target"] == 6 and v["sheet_target"] == 9.0 and v["achievement_pct"] == 50.0
        assert v["brand_targets"] == {"Brand A": 2, "Brand B": 4} and v["target_uploaded"]
        assert rows["New Joiner"]["not_on_sheet"] and rows["New Joiner"]["target"] == 2
        assert e["total"]["target"] == 8
        # re-upload replaces the month
        post_file(api, "/api/performance/targets/upload", head,
                  sheet([["Month", "Employee Name", "HQ", "Total"], ["2026-12", "Vipin Chaurasia", "Lucknow", 10]]))
        e = api.get("/api/performance/overview?month=2026-12", headers=head).json()["employees"]
        assert [x["target"] for x in e["rows"]] == [10]

    def test_targets_alone_show_the_month(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/performance/targets/upload", head,
                  sheet([["Month", "Employee Name", "HQ", "Total"], ["2027-01", "Gaurav", "Meerut", 5]]))
        data = api.get("/api/performance/overview", headers=head).json()
        assert data["month"] == "2027-01" and data["employees"]["rows"][0]["target"] == 5

    @pytest.mark.parametrize("role", ["kam", "general_manager"])
    def test_only_admins_upload(self, api, role):
        r = post_file(api, "/api/performance/targets/upload", api.add_user(role),
                      sheet([["Employee Name", "Total"], ["A", 1]]))
        assert r.status_code == 403

    def test_template_has_brands(self, api):
        head = api.add_user("chairman")
        asyncio.run(api.db.brand_performance.insert_many([{"month": "2026-12", "brand": "Zeta"},
                                                          {"month": "2026-12", "brand": "Alpha"}]))
        r = api.get("/api/performance/targets/template", headers=head)
        from openpyxl import load_workbook
        ws = load_workbook(BytesIO(r.content)).active
        assert [c.value for c in ws[1]] == ["H.Q", "BE/KAM Name", "CSA", "Alpha", "Zeta", "Total (₹ lakhs)"]


class TestHqWise:
    def test_blank_or_vacant_kam_is_the_hqs_vacant_post(self, api):
        head = api.add_user("chairman")
        asyncio.run(api.db.territory_performance.insert_many([
            {"id": "t1", "month": "2026-12", "region": "UP", "hq": "Agra", "be_name": "Vacant",
             "target": 3.0, "w1": None, "w2": None, "w3": None, "w4": 0.5, "sales_total": 0.5},
            {"id": "t2", "month": "2026-12", "region": "UP", "hq": "Agra", "be_name": "Vacant",
             "target": 3.0, "w1": None, "w2": None, "w3": None, "w4": None, "sales_total": None},
            {"id": "t3", "month": "2026-12", "region": "UP", "hq": "Meerut 1", "be_name": "Gaurav",
             "target": 2.0, "w1": 1.0, "w2": None, "w3": None, "w4": None, "sales_total": 1.0},
        ]))
        wb = sheet([["Month", "Employee Name", "HQ", "Brand A", "Total Target"],
                    ["2026-12", None, "AGRA", 1, 2],
                    ["2026-12", "Vacant", "Agra", 1, 4],
                    ["2026-12", "", "Varanasi 2", 1, 1],
                    ["2026-12", "Gaurav", "Meerut", 5, 5]])
        body = post_file(api, "/api/performance/targets/upload", head, wb).json()
        assert "3 vacant HQ posts" in body["message"]
        assert body["not_on_performance_sheet"] == ["Vacant (Varanasi 2)"]
        e = api.get("/api/performance/overview?month=2026-12", headers=head).json()["employees"]
        vac = sorted((r["hq"], r["target"]) for r in e["rows"] if r.get("vacant"))
        assert vac == [("Agra", 2), ("Agra", 4), ("Varanasi 2", 1)]
        assert e["total"]["target"] == 2 + 4 + 5 + 1 and e["total"]["employees"] == 1

    def test_hq_only_sheet(self):
        ws = sheet([["Month", "HQ", "Total Target"], ["2026-12", "Agra", 3], ["2026-12", "Total", 3]]).active
        docs, _ = server.parse_target_sheet(ws, None)
        assert [(d["name"], d["hq"], d["vacant"], d["total"]) for d in docs] == [("Vacant", "Agra", True, 3)]


class TestLeftoverMatching:
    def _t(self, name, hq, total, vacant=False):
        return {"id": f"{name}|{hq}", "name": name, "hq": hq, "vacant": vacant, "total": total, "brands": {}}

    def test_name_elsewhere_and_hq_pairing(self):
        rows = [{"id": "a", "be_name": "S. Sudhakar", "hq": "Vishakhapatnam", "target": 1.0, "sales_total": 0.5},
                {"id": "b", "be_name": "Vacant", "hq": "Azamgarh", "target": 1.0, "sales_total": 0.2},
                {"id": "c", "be_name": "Hemant Kumar", "hq": "Indore", "target": 1.0, "sales_total": 0.4},
                {"id": "d", "be_name": "Sunil Yadav", "hq": "Pryagraj", "target": 1.0, "sales_total": 0.1},
                {"id": "e", "be_name": "Ramanpreet", "hq": "Jalandhar", "target": 1.0, "sales_total": 0.1},
                {"id": "f", "be_name": "Other", "hq": "Jalandhar", "target": 1.0, "sales_total": 0.1}]
        targets = [self._t("Sudhakar", "Vizac", 0.8), self._t("Anoop", "Azamgarh", 1.25),
                   self._t("Hemant Jain", "INDORE 1", 1.74), self._t("Vacant", "Pryagraj", 0.32, True),
                   self._t("Kunal Tondon", "Jalandhar", 1.26)]
        left = server.apply_uploaded_targets(rows, targets)
        by = {r["id"]: r for r in rows}
        assert by["a"]["target"] == 0.8 and "target_set_for" not in by["a"]
        assert by["b"]["target"] == 1.25 and by["b"]["target_set_for"] == "Anoop"
        assert by["c"]["target"] == 1.74 and by["d"]["target"] == 0.32
        assert [t["name"] for t in left] == ["Kunal Tondon"]  # two rows left at Jalandhar: not guessed
        assert not by["e"].get("target_uploaded") and not by["f"].get("target_uploaded")
