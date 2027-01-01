"""Organogram and hierarchy P&L.
- Organogram sheet: HQ, KAM, ABM / BM, BM / Sr BM, AGM, GM columns; managers in
  merged cells (an empty merged block = nobody at that level), "Vacant" posts,
  a second "AGM" column read as GM, untidy spacing in names
- Matching people to Employee Review rows: KAM by HQ, then by name (exact first,
  then initials / start of name, then near spelling)
- Roll-up: a manager's CTC and expenses = own + everyone under them; sales and
  collection = every HQ under them; a vacant KAM's HQ takes territory / P&L sales
- Endpoints: upload (chairman only), employee-wise P&L along the hierarchy,
  limited roles see profit only, P&L HQ rows get names from the organogram

    cd backend && pytest tests/test_org_pnl.py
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

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def org_workbook(merge=True):
    """Like the chairman's sheet: title row, header row, managers merged down
    their team's rows. GM Mishra > AGM Vicky > BM Ajay > ABM Indresh > KAMs."""
    wb = Workbook()
    ws = wb.active
    ws.title = "orgenogram"
    ws.append(["Orgenogram"])
    ws.append(["S N", "Name of HQ ", "Name of KAM", "ABM/BM", "BM/Sr BM", "AGM ", "AGM "])
    data = [
        [1, "Lucknow 1", "vipin  Chauratia", "Vacant", "Ajay Srivastva", "Vicky Kapoor", "S B Mishra"],
        [2, "Lucknow 2", "Akash Singh", None, None, None, None],
        [3, "Varanasi 1", "Shubham", "Indresh Pandey", None, None, None],
        [4, "Varanasi 2", "Vacant ", None, None, None, None],
        [5, "Meerut 1", "Gaurav", None, None, None, None],     # no ABM, no BM: reports to the AGM
    ]
    for r in data:
        ws.append(r)
    if merge:
        # rows 3-4: ABM vacant; 5-6: Indresh; 7: nobody. BM Ajay rows 3-6, row 7 none.
        for rng in ("D3:D4", "D5:D6", "E3:E6", "F3:F7", "G3:G7"):
            ws.merge_cells(rng)
    else:
        ws["D7"] = None
    return wb


def xlsx_bytes(wb):
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


REVIEWS = [
    {"name": "Vipin Chaurasia", "designation": "KAM", "hq": "Lucknow-1", "ctc": 30000, "expenses": 10000,
     "sales": 500000, "collection": 400000},
    {"name": "Akash Singh", "designation": "KAM", "hq": "Lucknow 2", "ctc": 30000, "expenses": 5000,
     "sales": 300000, "collection": None},
    {"name": "Shubham Rai", "designation": "KAM", "hq": "Varanasi 1", "ctc": 25000, "expenses": 5000,
     "sales": 200000, "collection": 150000},
    {"name": "Gaurav", "designation": "KAM", "hq": "Meerut 1", "ctc": 20000, "expenses": 4000,
     "sales": 100000, "collection": 90000},
    {"name": "Indresh Pandey", "designation": "ABM", "hq": "Varanasi", "ctc": 50000, "expenses": 10000,
     "sales": 999999, "collection": 999999},  # a manager's own sales are not counted again
    {"name": "Ajay Srivastava", "designation": "BM", "ctc": 80000, "expenses": 20000},
    {"name": "Vicky Kapoor", "designation": "AGM", "ctc": 150000, "expenses": 30000},
    {"name": "Office Person", "designation": "Admin", "hq": "HO", "ctc": 10000, "expenses": 0},
]


def by_name(rows):
    return {r["name"]: r for r in rows}


class TestParse:
    @pytest.mark.parametrize("header,field", [
        ("Name of HQ ", "hq"), ("HQ", "hq"), ("Name of KAM", "kam"), ("ABM/BM", "abm"), ("ABM", "abm"),
        ("BM/Sr BM", "bm"), ("Sr. BM", "bm"), ("AGM ", "agm"), ("GM", "gm"), ("General Manager", "gm"),
        ("Area Business Manager", "abm"), ("S N", None), (None, None),
    ])
    def test_headers(self, header, field):
        assert server.org_field(header) == field

    def test_merged_cells_and_second_agm_column(self):
        rows = server.parse_org_sheet(org_workbook().active)
        assert len(rows) == 5
        assert rows[0] == {"hq": "Lucknow 1", "kam": "vipin Chauratia", "abm": "Vacant", "bm": "Ajay Srivastva",
                           "agm": "Vicky Kapoor", "gm": "S B Mishra"}
        assert rows[1]["abm"] == "Vacant" and rows[1]["bm"] == "Ajay Srivastva" and rows[1]["gm"] == "S B Mishra"
        assert rows[3]["abm"] == "Indresh Pandey" and rows[3]["kam"] == "Vacant"
        assert rows[4]["abm"] is None and rows[4]["bm"] is None and rows[4]["agm"] == "Vicky Kapoor"

    def test_unmerged_sheet_repeats_managers_down(self):
        rows = server.parse_org_sheet(org_workbook(merge=False).active)
        assert rows[1]["bm"] == "Ajay Srivastva" and rows[3]["abm"] == "Indresh Pandey"

    def test_not_an_organogram(self):
        wb = Workbook()
        wb.active.append(["Employee Name", "Sales"])
        assert server.parse_org_sheet(wb.active) == []


class TestMatching:
    @pytest.mark.parametrize("org,review,score", [
        ("Amit Verma", "Amit     Verma", 3), ("Sunil Y", "Sunil Yadav", 2), ("Amit", "Amit Kumar", 2),
        ("Ajay Srivastva", "Ajay Srivastava", 1), ("Akash Singh", "Akash Srivastva", 0), ("Ravi", "Kiran", 0),
        ("S B Mishra", "SATYA BRAT MISHRA", 2), ("G srinivas", "SRINIVASA G", 2), ("Laxmi Prasad", "KUSI LAXMI PRASAD", 2),
        ("Dnyaneshwar Kalyane", "DNYANESHWAR SHRIRANGRAO KALYANE", 2), ("Vishwajeet Chaoudhury", "VISHWAJEET RAMESHWAR CHAUDHARY", 1), ("Viksa Goswami", "VIKAS GOSWAMI", 1), ("Lokesh", "YELLA LOKESH KUMAR", 1),
    ])
    def test_name_score(self, org, review, score):
        assert server.org_name_score(org, review) == score

    def test_short_name_does_not_take_a_longer_exact_match(self):
        org = [{"hq": "Ayodhya", "kam": "Amit", "abm": None, "bm": None, "agm": None, "gm": None},
               {"hq": "Kanpur 1", "kam": "Rishabh", "abm": "Amit Verma", "bm": None, "agm": None, "gm": None}]
        reviews = [{"name": "Amit Verma", "hq": "Kanpur"}, {"name": "Amit Kumar", "hq": "Faizabad"}]
        m = server.org_match_reviews(org, reviews)
        assert m[server.org_person_id("abm", "Amit Verma")] == 0
        assert m[server.org_person_id("kam", "Amit", "Ayodhya")] == 1

    def test_same_hq_twice_told_apart_by_name(self):
        org = [{"hq": "Patna", "kam": "Bipin"}, {"hq": "Patna", "kam": "Akshat"}]
        reviews = [{"name": "Akshat Raj", "hq": "Patna"}, {"name": "Bipin Kumar", "hq": "Patna"}]
        m = server.org_match_reviews(org, reviews)
        assert m[server.org_person_id("kam", "Bipin", "Patna")] == 1
        assert m[server.org_person_id("kam", "Akshat", "Patna")] == 0


class TestRollup:
    def rollup(self, fallback=None):
        org = server.parse_org_sheet(org_workbook().active)
        rows, used, unmatched = server.org_pnl(org, REVIEWS, fallback)
        return by_name(rows), used, unmatched

    def test_kam_is_own_figures(self):
        rows, _, _ = self.rollup()
        v = rows["vipin Chauratia"]
        assert (v["level"], v["reports_to"], v["team_size"], v["hq"]) == ("KAM", "Ajay Srivastva", 0, "Lucknow 1")
        assert v["profit"] == 400000 - (30000 + 10000 + 500000 * 0.4)
        assert rows["Gaurav"]["reports_to"] == "Vicky Kapoor"  # no ABM / BM over Meerut

    def test_abm_adds_team_costs_and_hq_sales(self):
        rows, _, _ = self.rollup()
        i = rows["Indresh Pandey"]
        # Varanasi 1 (Shubham) + Varanasi 2 (vacant, no figures)
        assert (i["ctc"], i["expenses"], i["sales"], i["collection"]) == (75000, 15000, 200000, 150000)
        assert (i["own_ctc"], i["team_size"], i["hq_count"], i["reports_to"]) == (50000, 1, 2, "Ajay Srivastva")
        assert [t["name"] for t in i["team"]] == ["Shubham"]

    def test_bm_and_agm_include_everyone_below(self):
        rows, _, _ = self.rollup()
        a = rows["Ajay Srivastva"]
        assert a["matched"] is True and a["own_ctc"] == 80000
        assert a["ctc"] == 80000 + 30000 + 30000 + 25000 + 50000
        assert a["sales"] == 500000 + 300000 + 200000
        assert a["collection"] == 400000 + 300000 + 150000  # Akash had no collection: his sales stand in
        assert a["income_from_sales"] is True
        v = rows["Vicky Kapoor"]
        assert v["ctc"] == 150000 + a["ctc"] + 20000 and v["expenses"] == 30000 + a["expenses"] + 4000
        assert v["sales"] == a["sales"] + 100000 and v["hq_count"] == 5
        assert v["profit"] == round(v["collection"] - (v["ctc"] + v["expenses"] + v["sales"] * 0.4), 2)
        g = rows["S B Mishra"]
        assert g["matched"] is False and g["ctc"] == v["ctc"] and g["team_size"] == 7

    def test_vacant_hq_takes_fallback_sales(self):
        rows, _, _ = self.rollup({"varanasi2": {"sales": 50000, "collection": None}})
        assert rows["Indresh Pandey"]["sales"] == 250000 and rows["Indresh Pandey"]["collection"] == 200000

    def test_used_and_unmatched(self):
        rows, used, unmatched = self.rollup()
        assert 7 not in used and len(used) == 7  # the admin person is not on the chart
        assert [u["name"] for u in unmatched] == ["S B Mishra"]


@pytest.fixture
def api(monkeypatch):
    mongomock_motor = pytest.importorskip("mongomock_motor")
    from fastapi.testclient import TestClient

    db = mongomock_motor.AsyncMongoMockClient()["surishi_test"]
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server.app.router, "on_startup", [])

    def add_user(role):
        user = {"id": f"u-{role}", "name": role, "email": f"{role}@test.local", "role": role}
        asyncio.run(db.users.insert_one(dict(user)))
        return {"Authorization": f"Bearer {server.create_token(user)}"}

    with TestClient(server.app) as client:
        client.db = db
        client.add_user = add_user
        yield client


def post_file(api, url, head, wb, name="f.xlsx"):
    return api.post(url, headers=head, files={"file": (name, xlsx_bytes(wb), XLSX)})


def seed_reviews(api):
    asyncio.run(api.db.employee_reviews.insert_many([{**r, "month": "2026-12"} for r in REVIEWS]))


class TestEndpoints:
    def test_upload_and_hierarchy_pnl(self, api):
        head = api.add_user("chairman")
        r = post_file(api, "/api/org/upload", head, org_workbook(), "Chairman Sir Data.xlsx")
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["hq_count"] == 5 and body["people"]["kam"] == 4 and body["people"]["gm"] == 1
        assert body["vacant_rows"]["kam"] == 1
        assert api.get("/api/org", headers=head).json()["rows"][0]["kam"] == "vipin Chauratia"

        seed_reviews(api)
        data = api.get("/api/pnl?month=2026-12", headers=head).json()
        emp = by_name(data["levels"]["employee"])
        assert emp["Vicky Kapoor"]["team_size"] == 6 and emp["Office Person"]["in_org"] is False
        assert len(data["levels"]["employee"]) == 9  # 8 on the chart + the admin person
        assert data["org"]["hq_count"] == 5 and [u["name"] for u in data["org"]["unmatched"]] == ["S B Mishra"]

    def test_reupload_replaces(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/org/upload", head, org_workbook())
        post_file(api, "/api/org/upload", head, org_workbook())
        assert len(api.get("/api/org", headers=head).json()["rows"]) == 5

    @pytest.mark.parametrize("role", ["ceo", "general_manager", "kam"])
    def test_only_chairman_uploads(self, api, role):
        assert post_file(api, "/api/org/upload", api.add_user(role), org_workbook()).status_code == 403

    def test_bad_file(self, api):
        wb = Workbook()
        wb.active.append(["Employee Name", "Sales"])
        assert post_file(api, "/api/org/upload", api.add_user("chairman"), wb).status_code == 400

    def test_limited_roles_see_profit_only(self, api):
        post_file(api, "/api/org/upload", api.add_user("chairman"), org_workbook())
        seed_reviews(api)
        data = api.get("/api/pnl?month=2026-12", headers=api.add_user("ceo")).json()
        assert "org" not in data
        row = by_name(data["levels"]["employee"])["Vicky Kapoor"]
        assert set(row) == set(server.PNL_EMPLOYEE_LIMITED_FIELDS) and row["team_size"] == 6

    def test_pnl_hq_rows_get_names_from_organogram(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/org/upload", head, org_workbook())
        wb = Workbook()
        wb.active.append(["Month", "HQ", "CTC", "Expenses", "Sales", "Collection"])
        wb.active.append(["2026-12", "Varanasi-1", 1000, 100, 10000, 9000])
        assert post_file(api, "/api/pnl/upload", head, wb).status_code == 200
        hq = api.get("/api/pnl?month=2026-12", headers=head).json()["levels"]["hq"][0]
        assert (hq["kam"], hq["team"], hq["agm"], hq["gm"]) == ("Shubham", "Indresh Pandey", "Vicky Kapoor", "S B Mishra")


class TestFromPnlSheet:
    """No organogram uploaded: the P&L sheet's KAM / BM-ABM / AGM / GM columns give the line."""

    def test_rows_from_pnl(self):
        entries = [{"hq": "Lucknow 1", "kam": "vipin Chauratia", "team": "Ajay Srivastva", "agm": "Vicky Kapoor",
                    "gm": "S B Mishra"}]
        assert server.org_rows_from_pnl(entries) == [{"hq": "Lucknow 1", "kam": "vipin Chauratia",
                                                       "abm": "Ajay Srivastva", "bm": None, "agm": "Vicky Kapoor",
                                                       "gm": "S B Mishra"}]
        assert server.org_rows_from_pnl([{"hq": "X", "kam": "Y"}]) == []

    def test_senior_totals_juniors_without_organogram(self, api):
        head = api.add_user("chairman")
        wb = Workbook()
        wb.active.append(["Month", "HQ", "KAM", "BM/ABM", "AGM", "General Manager", "CTC", "Expenses", "Sales", "Collection"])
        wb.active.append(["2026-12", "Lucknow-1", "Vipin", "Ajay Srivastva", "Vicky Kapoor", "S B Mishra", 1, 1, 1, 1])
        wb.active.append(["2026-12", "Lucknow 2", "Akash Singh", "Ajay Srivastva", "Vicky Kapoor", "S B Mishra", 1, 1, 1, 1])
        wb.active.append(["2026-12", "Meerut 1", "Gaurav", None, "Vicky Kapoor", "S B Mishra", 1, 1, 1, 1])
        assert post_file(api, "/api/pnl/upload", head, wb).status_code == 200
        seed_reviews(api)
        data = api.get("/api/pnl?month=2026-12", headers=head).json()
        assert data["org"]["source"] == "pnl_sheet"
        emp = by_name(data["levels"]["employee"])
        a, v = emp["Ajay Srivastva"], emp["Vicky Kapoor"]
        assert a["ctc"] == 80000 + 30000 + 30000 and a["sales"] == 500000 + 300000
        assert v["ctc"] == 150000 + a["ctc"] + 20000 and v["sales"] == a["sales"] + 100000
        assert v["expenses"] == 30000 + 20000 + 10000 + 5000 + 4000


class TestRealSheetShape:
    """The P&L sheet as uploaded: the KAM column lists everyone at the HQ
    (managers too), "N/A" for no AGM, the AGM's name in BM/ABM where there is
    no BM, office staff at Delhi; managers have 0 sales and no review row has
    a collection figure."""

    ENTRIES = [
        {"hq": "JAIPUR", "kam": "ADITYA GROVER, DHEERAJ BABBAR, SUMIT KAPOOR", "team": "SUMIT KAPOOR",
         "agm": "VICKY KAPOOR", "gm": "SATYA BRAT MISHRA", "sales": 380000.0, "collection": 343000.0},
        {"hq": "Kanpur", "kam": "RISHABH RATHORE", "team": "VICKY KAPOOR", "agm": "VICKY KAPOOR",
         "gm": "SATYA BRAT MISHRA", "sales": 0.0, "collection": 0.0},
        {"hq": "DELHI", "kam": "AMANDIP, SAGAR MOHAN, SATYA BRAT MISHRA, VICKY KAPOOR", "team": "N/A",
         "agm": "VICKY KAPOOR", "gm": "SATYA BRAT MISHRA", "sales": 150000.0, "collection": 60000.0},
        {"hq": "MUMBAI1", "kam": "VISHWAJEET CHAUDHARY", "team": "VISHAL BHATIA", "agm": "N/A",
         "gm": "SATYA BRAT MISHRA", "sales": 10000.0, "collection": 5000.0},
        {"hq": "N/A", "kam": "Vacant", "team": "N/A", "agm": "N/A", "gm": "N/A", "sales": 1.0, "collection": 1.0},
    ]
    REVIEWS = [
        {"name": "ADITYA GROVER", "designation": "KEY ACCOUNT MANAGER", "hq": "JAIPUR", "sales": 210000.0, "ctc": 40000.0, "expenses": 10000.0},
        {"name": "DHEERAJ BABBAR", "designation": "KEY ACCOUNT MANAGER", "hq": "JAIPUR", "sales": 170000.0, "ctc": 30000.0, "expenses": 8000.0},
        {"name": "SUMIT KAPOOR", "designation": "BUSINESS MANAGER", "hq": "JAIPUR", "sales": 0.0, "ctc": 70000.0, "expenses": 40000.0},
        {"name": "RISHABH RATHORE", "designation": "KEY ACCOUNT MANAGER", "hq": "Kanpur", "sales": 55000.0, "ctc": 26000.0, "expenses": 6000.0},
        {"name": "AMANDIP", "designation": "KEY ACCOUNT MANAGER", "hq": "DELHI", "sales": 150000.0, "ctc": 26000.0, "expenses": 6000.0},
        {"name": "SAGAR MOHAN", "designation": "ZONAL PRODUCT EXECUTIVE", "hq": "DELHI", "sales": 0.0, "ctc": 40000.0, "expenses": 700.0},
        {"name": "VICKY KAPOOR", "designation": "AGM - ASSISTANT GENERAL MANAGER", "hq": "DELHI", "sales": 0.0, "ctc": 106000.0, "expenses": 66000.0},
        {"name": "SATYA BRAT MISHRA", "designation": "GENERAL MANAGER", "hq": "DELHI", "sales": 0.0, "ctc": 89000.0, "expenses": 82000.0},
        {"name": "VISHAL BHATIA", "designation": "MARKETING MANAGER", "hq": "DELHI", "sales": 0.0, "ctc": 140000.0, "expenses": 42000.0},
        {"name": "VISHWAJEET CHAUDHARY", "designation": "SENIOR BUSINESS MANAGER", "hq": "MUMBAI1", "sales": 0.0, "ctc": 100000.0, "expenses": 11000.0},
    ]

    def rollup(self):
        org = server.org_rows_from_pnl(self.ENTRIES, self.REVIEWS)
        fb = {server.hq_key(e["hq"]): {"sales": e["sales"], "collection": e["collection"]} for e in self.ENTRIES}
        rows, used, unmatched = server.org_pnl(org, self.REVIEWS, fb)
        return org, by_name(rows), used

    def test_reporting_line(self):
        org, rows, _ = self.rollup()
        assert {(r["hq"], r["kam"]) for r in org} == {("JAIPUR", "ADITYA GROVER"), ("JAIPUR", "DHEERAJ BABBAR"),
                                                      ("Kanpur", "RISHABH RATHORE"), ("DELHI", "AMANDIP"),
                                                      ("MUMBAI1", "VISHWAJEET CHAUDHARY")}
        assert rows["RISHABH RATHORE"]["reports_to"] == "VICKY KAPOOR"  # AGM in the BM/ABM column
        assert rows["SUMIT KAPOOR"]["level"] == "ABM / BM" and rows["SUMIT KAPOOR"]["reports_to"] == "VICKY KAPOOR"
        assert "VISHAL BHATIA" not in rows and "SAGAR MOHAN" not in rows  # office staff
        # a Senior BM named only in the KAM column is a field person under the GM (no AGM)
        assert rows["VISHWAJEET CHAUDHARY"]["reports_to"] == "SATYA BRAT MISHRA"

    def test_senior_totals_juniors(self):
        _, rows, _ = self.rollup()
        s, v, g = rows["SUMIT KAPOOR"], rows["VICKY KAPOOR"], rows["SATYA BRAT MISHRA"]
        assert s["sales"] == 210000 + 170000 and s["ctc"] == 70000 + 40000 + 30000
        assert s["expenses"] == 40000 + 10000 + 8000
        # HQ collection shared by sales: Jaipur 343000 between Aditya and Dheeraj
        assert rows["ADITYA GROVER"]["collection"] == round(343000 * 210000 / 380000, 2)
        assert s["collection"] == 343000
        # each senior's collection = their juniors' collection added up
        assert v["collection"] == s["collection"] + rows["RISHABH RATHORE"]["collection"] + rows["AMANDIP"]["collection"]
        assert v["sales"] == s["sales"] + 55000 + 150000
        assert v["ctc"] == 106000 + s["ctc"] + 26000 + 26000
        assert g["collection"] == v["collection"] + rows["VISHWAJEET CHAUDHARY"]["collection"]
        assert g["ctc"] == 89000 + v["ctc"] + 100000
        assert g["sales"] == v["sales"] + 0  # Mumbai1's KAM has 0 sales on the review sheet


class TestOrganogramWithNewPeople:
    """Organogram decides the line; people missing from it are placed by HQ."""

    def test_new_kam_placed_under_hq_managers_and_counted(self):
        org = server.parse_org_sheet(org_workbook().active)
        reviews = REVIEWS + [
            # joined after the organogram: Lucknow (organogram has "Lucknow 1/2")
            {"name": "VIVEK KUMAR", "designation": "BUSINESS EXECUTIVE", "hq": "Lucknow", "ctc": 18000, "expenses": 5000,
             "sales": 2000},
            # an HQ the organogram does not have: line from the P&L sheet
            {"name": "ABHISHEK DHYANI", "designation": "BUSINESS EXECUTIVE", "hq": "DEHRADUN", "ctc": 19000,
             "expenses": 6000, "sales": 98000},
            {"name": "NITIN DIXIT", "designation": "BUSINESS MANAGER", "hq": "MEERUT", "ctc": 62000, "expenses": 30000},
        ]
        entries = [{"hq": "DEHRADUN", "kam": "ABHISHEK DHYANI", "team": "NITIN DIXIT", "agm": "VICKY KAPOOR",
                    "gm": "SATYA BRAT MISHRA"}]
        rows, placed = server.org_place_missing(org, reviews, entries)
        assert {p["name"] for p in placed} == {"VIVEK KUMAR", "ABHISHEK DHYANI"}  # Office Person stays out
        dehradun = next(r for r in rows if r["kam"] == "ABHISHEK DHYANI")
        # P&L names matched to the organogram's people: Vicky Kapoor, S B Mishra
        assert (dehradun["abm"], dehradun["agm"], dehradun["gm"]) == ("NITIN DIXIT", "Vicky Kapoor", "S B Mishra")
        vivek = next(r for r in rows if r["kam"] == "VIVEK KUMAR")
        assert vivek["bm"] == "Ajay Srivastva" and vivek["agm"] == "Vicky Kapoor"

        out, used, _ = server.org_pnl(rows, reviews, {})
        out = by_name(out)
        assert out["NITIN DIXIT"]["reports_to"] == "Vicky Kapoor" and out["NITIN DIXIT"]["sales"] == 98000
        assert out["Ajay Srivastva"]["sales"] == 500000 + 300000 + 200000 + 2000
        v = out["Vicky Kapoor"]
        assert v["sales"] == 500000 + 300000 + 200000 + 2000 + 100000 + 98000
        assert v["ctc"] == 150000 + 80000 + 30000 + 30000 + 25000 + 50000 + 20000 + 18000 + 19000 + 62000
        assert out["S B Mishra"]["matched"] is False  # "S B Mishra" ~ no GM row in these reviews

    def test_split_hq_shares_sheet_collection(self):
        org = [{"hq": "Meerut 1", "kam": "Gaurav", "abm": None, "bm": None, "agm": "Vicky Kapoor", "gm": None},
               {"hq": "Meerut 2", "kam": "Shivani", "abm": None, "bm": None, "agm": "Vicky Kapoor", "gm": None}]
        reviews = [{"name": "GAURAV BHARTI", "hq": "MEERUT", "sales": 100000.0, "ctc": 1, "expenses": 1},
                   {"name": "SHIVANI", "hq": "MEERUT", "sales": 300000.0, "ctc": 1, "expenses": 1}]
        out, _, _ = server.org_pnl(org, reviews, {"meerut": {"sales": 132000.0, "collection": 200000.0}})
        out = by_name(out)
        assert out["Gaurav"]["collection"] == 50000 and out["Shivani"]["collection"] == 150000
        assert out["Vicky Kapoor"]["collection"] == 200000 and out["Vicky Kapoor"]["sales"] == 400000


class TestTeamFiguresAcrossApp:
    """A manager's sales and cost in Employee Review and Reports are their team's."""

    def test_review_uses_team_figures_and_totals_count_once(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/org/upload", head, org_workbook())
        seed_reviews(api)
        data = api.get("/api/reviews?month=2026-12", headers=head).json()
        emp = {e["name"]: e for e in data["employees"]}
        v = emp["Vicky Kapoor"]
        assert v["team_size"] == 6 and v["sales"] == 500000 + 300000 + 200000 + 100000
        assert v["cost"] == (150000 + 80000 + 50000 + 30000 + 30000 + 25000 + 20000) + (30000 + 20000 + 10000 + 10000 + 5000 + 5000 + 4000)
        assert "Sales below CTC + expenses" not in v["reasons"]
        assert v["own_sales"] is None and emp["Gaurav"]["team_size"] is None
        own_total = sum(r.get("sales") or 0 for r in REVIEWS)
        assert data["summary"]["total_sales"] == own_total  # juniors' sales not counted twice

    def test_report_designation_wise_uses_team_figures_once(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/org/upload", head, org_workbook())
        seed_reviews(api)
        data = api.get("/api/reports?month=2026-12", headers=head).json()
        des = {r["name"]: r for r in data["by_designation"]}
        assert des["AGM"]["sales"] == 1100000 and des["AGM"]["cost"] == 469000
        # Ajay (BM) has Vipin, Akash, Shubham and Indresh under him
        assert des["BM"]["sales"] == 1000000
        # KAMs are inside the AGM's team but are a group of their own: own figures
        assert des["KAM"]["sales"] == 1100000
        hq_total = sum(r["sales"] or 0 for r in data["by_hq"])
        assert hq_total == data["summary"]["total_sales"]  # HQ-wise: each person once, own figures
        low = {e["name"]: e for e in data["low_performers"]}
        assert all("sales_to_cost_pct" in e for e in low.values())


class TestPerformanceEmployeeSales:
    def test_weeks_till_date_and_manager_team_totals(self, api):
        head = api.add_user("chairman")
        post_file(api, "/api/org/upload", head, org_workbook())
        seed_reviews(api)
        terr = [
            {"id": "t1", "month": "2026-12", "region": "UP", "hq": "Lucknow-1", "be_name": "Vipin Chaurasia",
             "target": 6.0, "w1": 1.0, "w2": 2.0, "w3": None, "w4": None, "sales_total": 3.0, "achievement_pct": 50.0},
            {"id": "t2", "month": "2026-12", "region": "UP", "hq": "Varanasi 1", "be_name": "Shubham Rai",
             "target": 4.0, "w1": 1.5, "w2": 0.5, "w3": None, "w4": None, "sales_total": 2.0, "achievement_pct": 50.0},
            {"id": "t3", "month": "2026-12", "region": "UP", "hq": "Meerut 1", "be_name": "Gaurav",
             "target": 2.0, "w1": 1.0, "w2": 1.0, "w3": None, "w4": None, "sales_total": 2.0, "achievement_pct": 100.0},
        ]
        asyncio.run(api.db.territory_performance.insert_many(terr))
        r = api.get("/api/performance/overview?month=2026-12", headers=head)
        assert r.status_code == 200, r.text
        e = r.json()["employees"]
        vipin = next(x for x in e["rows"] if x["name"] == "Vipin Chaurasia")
        assert vipin["weeks"] == [1.0, 2.0, None, None] and vipin["sales"] == 3.0
        m = {x["name"]: x for x in e["managers"]}
        assert m["Vicky Kapoor"]["sales"] == 7.0 and m["Vicky Kapoor"]["target"] == 12.0
        assert m["Vicky Kapoor"]["weeks"][:2] == [3.5, 3.5] and m["Vicky Kapoor"]["territories"] == 3
        assert m["Indresh Pandey"]["sales"] == 2.0  # only Shubham under him on the sheet
        assert e["managers"][0]["level"] == "General Manager" or e["managers"][0]["name"] == "Vicky Kapoor"


class TestTerritoryShortNames:
    def test_short_territory_name_matches_full_review_name_at_same_hq(self):
        docs = [{"id": "a", "be_name": "Amit", "hq": "Ayodhya"}, {"id": "b", "be_name": "Amit", "hq": "Kanpur 2"},
                {"id": "c", "be_name": "SUNIL YADAV", "hq": "Pryagraj"}, {"id": "d", "be_name": "Abhgyan", "hq": "Darbhanga"},
                {"id": "e", "be_name": "Sandeep", "hq": "Sangi"}, {"id": "f", "be_name": "Sandeep", "hq": "Sangli"}]
        idx = server.territory_index(docs)
        m = lambda n, h: (server.match_territory({"name": n, "hq": h}, idx) or {}).get("id")
        assert m("AMIT KUMAR MISHRA", "AYODHYA") == "a"
        assert m("SUNIL KUMAR YADAV", "PRAYAGRAJ") == "c"
        assert m("KUMAR ABHIGYAN", "DARBHANGA") == "d"
        assert m("SANDEEP MADAN KARAJGAR", "SANGLI") == "f"
        assert m("RAVI", "INDORE") is None
