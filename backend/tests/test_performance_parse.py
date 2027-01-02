"""Performance sheets: parsing the Territory / Brand / Management formats and
the month-on-month overview the Performance page is built on.
- month taken from the dates in the sheet, over a stale title or tab name
- territory regions from headings and footers, "Total" rows never a region
- KAM name / HQ swapped columns put back the newest month's way round
- one brand across renames
- overview: totals worked out from the rows, a running month compared with
  the previous month at the same week

Runs on its own — no live server or MongoDB needed:
    cd backend && pytest tests/test_performance_parse.py
"""
import asyncio
import io
import os
import sys
from datetime import datetime
from pathlib import Path

import pytest
from openpyxl import Workbook

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-performance-tests-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

TERR_HEAD = ["H.Q", "BE/KAM", "DOJ", "Target", "Sec till 7th", "till 14th", "till 21st", "till 30th"]


def rows_sheet(rows):
    return server._RowsSheet([tuple(r) for r in rows])


def regions(docs):
    return {d["hq"]: d["region"] for d in docs}


# ---------------- month resolution ----------------

def test_dates_in_header_win_over_stale_title():
    ws = rows_sheet([
        ["Nov Sec Status"],
        TERR_HEAD[:4] + [datetime(2026, 12, 7), datetime(2026, 12, 14), datetime(2026, 12, 21), datetime(2026, 12, 31)],
        ["Indore", "Kiran", None, 2, 0.5],
    ])
    assert server.resolve_sheet_month(ws, "Nov", "Territory Performance.xlsx") == "2026-12"


def test_without_dates_title_month_is_used():
    ws = rows_sheet([["Brand Performance-Sep 2026"], ["Brand", "Target"]])
    assert server.resolve_sheet_month(ws, "Aug 2026", "x.xlsx") == "2026-09"


# ---------------- territory regions ----------------

def test_heading_labels_name_the_rows_below_and_totals_are_not_regions():
    docs = server.parse_territory_sheet(rows_sheet([
        TERR_HEAD,
        ["Lucknow Region"],
        ["Lucknow 1", "Rishabh", None, 1, 0.2],
        ["Kanpur 1", "Prince", None, 1, 0.1],
        ["Total", None, None, 2, 0.3],
        ["Ayodhya", "Amit", None, 5, 0.16],   # after the Total, no label of its own
        ["Meerut Region"],
        ["Meerut 1", "Gaurav", None, 2, 0.05],
        ["Total", None, None, 2, 0.05],
    ]), "2026-12")
    assert regions(docs) == {"Lucknow 1": "Lucknow Region", "Kanpur 1": "Lucknow Region",
                             "Ayodhya": "Lucknow Region", "Meerut 1": "Meerut Region"}
    assert all(d["region"] != "Total" for d in docs)


def test_footer_labels_name_the_rows_above():
    docs = server.parse_territory_sheet(rows_sheet([
        TERR_HEAD,
        ["West Zone"],
        ["Pune-1", "Sachin", None, 2, 0.05],
        ["Total", None, None, 2, 0.05],
        ["Indore", "Hemant", None, 1.6, 0.52],
        ["Gwalior", "Navneet", None, 1.5, 0.06],
        ["Indore Region", None, None, 3.1, 0.58],   # names an HQ above it -> footer
        ["Hyderabad", "Ramesh", None, 1.15, 0.45],
        ["Warangal", "Vijay", None, 0.5, 0.15],
        ["South Zone", None, None, 1.65, 0.6],      # last label, figures -> footer
        ["All India", None, None, 6.75, 1.23],
    ]), "2026-12")
    assert regions(docs) == {"Pune-1": "West Zone", "Indore": "Indore Region", "Gwalior": "Indore Region",
                             "Hyderabad": "South Zone", "Warangal": "South Zone"}


def test_zone_subtotal_after_a_total_names_nothing():
    # April / May layout: " North Zone" with figures after a Total is the sum of all above
    docs = server.parse_territory_sheet(rows_sheet([
        TERR_HEAD,
        ["Delhi Region"],
        ["South Delhi 1", "Amandeep", None, 2.5, 0.8],
        ["Total", None, None, 2.5, 0.8],
        [" North Zone", None, None, 2.5, 0.8],
        ["East Zone"],
        ["Patna", "Akshat", None, 3, 0.75],
    ]), "2026-04")
    assert regions(docs) == {"South Delhi 1": "Delhi Region", "Patna": "East Zone"}


def test_month_to_date_uses_current_week_and_blank_counts_as_zero():
    docs = server.parse_territory_sheet(rows_sheet([
        TERR_HEAD,
        ["Delhi Region"],
        ["A", "One", None, 2, 0.5, 1.0],
        ["B", "Two", None, 2, 0.4, None],     # blank in week 2 -> 0 so far
        ["C", "Three", None, 2],              # no figures at all
    ]), "2026-12")
    by = {d["hq"]: d for d in docs}
    assert by["A"]["sales_total"] == 1.0 and by["A"]["achievement_pct"] == 50.0
    assert by["B"]["sales_total"] == 0.0
    assert by["C"]["sales_total"] is None


# ---------------- swapped name / HQ columns ----------------

def test_swapped_columns_follow_the_newest_month():
    docs = [
        {"month": "2026-09", "hq": "Abhishek", "be_name": "Muzaffarpur"},
        {"month": "2026-10", "hq": "Abhishek", "be_name": "Muzaffarpur"},
        {"month": "2026-12", "hq": "Muzaffarpur", "be_name": "Abhishek"},
        {"month": "2026-09", "hq": "Bhagalpur", "be_name": "Nitesh"},  # never seen otherwise: left alone
        {"month": "2026-09", "hq": "Kanpur 2", "be_name": "Vacant"},
    ]
    assert server.fix_swapped_territory_columns(docs) == 2
    assert [(d["hq"], d["be_name"]) for d in docs[:3]] == [("Muzaffarpur", "Abhishek")] * 3
    assert (docs[3]["hq"], docs[3]["be_name"]) == ("Bhagalpur", "Nitesh")


def test_swap_checks_against_rows_already_stored():
    docs = [{"month": "2026-09", "hq": "Siwan", "be_name": "Abhijit"}]
    known = [{"month": "2026-12", "hq": "Abhijit", "be_name": "Siwan"}]
    assert server.fix_swapped_territory_columns(docs, known) == 1
    assert docs[0]["hq"] == "Abhijit"


# ---------------- brands ----------------

def test_brand_key_joins_renamed_brands():
    assert server.brand_key("CAL-MET D3 NANO SHOT") == server.brand_key("CAL-MET D3(FEMISUN - D)")
    assert server.brand_key("FERO-XT") == server.brand_key("FERO-XT (RICHFER)")
    assert server.brand_key("SU-PREG-200") != server.brand_key("SU-PREG-300 SR")


def test_value_at_week():
    doc = {"w1": 1.0, "w2": 2.0, "w3": None, "w4": 4.0, "sales_total": 4.0}
    assert server.value_at_week(doc, 0) == 1.0
    assert server.value_at_week(doc, 2) == 2.0
    assert server.value_at_week(doc, 3) == 4.0
    assert server.value_at_week({"w1": None, "w2": 3.0}, 0) == 0.0
    assert server.value_at_week({}, 1) is None


# ---------------- upload + overview ----------------

def xlsx(sheets):
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(list(r))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def terr_month(y, m, rows):
    dates = [datetime(y, m, d) for d in (7, 14, 21, 28)]
    return [["Sec Status"], TERR_HEAD[:4] + dates] + rows


TERRITORY = xlsx({
    "Nov": terr_month(2026, 11, [
        ["Delhi Region"],
        ["South Delhi 1", "Amandeep", None, 2, 0.5, 1.0, 1.5, 2.2],
        ["Gurgaon", "Pankaj", None, 3, 0.4, 0.8, 1.2, 1.5],
        ["Total"],                    # blank total: worked out from the rows
        ["East Zone"],
        ["Patna", "Akshat", None, 3, 0.3, 0.9, 1.8, 2.4],
        ["Ranchi", "Vacant", None, 1],
    ]),
    "Dec": terr_month(2026, 12, [
        ["Delhi Region"],
        ["South Delhi 1", "Amandeep", None, 2, 0.8],
        ["Gurgaon", "Pankaj", None, 3, 0.2],
        ["East Zone"],
        ["Patna", "Akshat", None, 3, 0.75],
        ["Ranchi", "Vacant", None, 1],
    ]),
})

BRAND_HEAD = ["Brand", "Target", "W1", "W2", "W3", "W4", "Growth", "Top territory", "Low territory"]
BRAND = xlsx({
    "Nov 2026": [["Brand Performance-Nov 2026"], BRAND_HEAD,
                 ["MITOV", 600, 100, 250, 400, 520, None, "Varanasi", "Patna"],
                 ["FERO-XT", 1000, 50, 300, 800, 1174, None, "Indore", None]],
    "Dec 2026": [["Brand Performance-Dec 2026"], BRAND_HEAD,
                 ["MITOV", 600, 130, None, None, None, None, "Varanasi", "Patna"],
                 ["FERO-XT (RICHFER)", 1000, 30, None, None, None, None, "Indore", None]],
})


def mgmt_rows(primary, secondary, doctors):
    return [["Management Dashboard"], ["Metric", "W1", "W2", "W3", "W4", "TOTAL"],
            ["Total Primary Sales"] + primary, ["Total Secondary Sales"] + secondary,
            ["Active Doctors"] + doctors, ["Top Brand", "MITOV"]]


MGMT = xlsx({
    "Nov 2026": mgmt_rows([2, 4, 6, 8, None], [1.2, 2.7, 4.5, 6.1, None], [100, 110, 120, 130, None]),
    "Dec 2026": mgmt_rows([1.5, None, None, None, None], [1.8, None, None, None, None], [140, None, None, None, None]),
})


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

    client = TestClient(server.app)
    client.add_user = add_user
    return client


def upload_all(client, h):
    for name, body in (("territory.xlsx", TERRITORY), ("brand.xlsx", BRAND), ("mgmt.xlsx", MGMT)):
        r = client.post("/api/performance/upload", headers=h, files={"file": (name, body)})
        assert r.status_code == 200, r.text
        assert r.json()["months"] == ["2026-11", "2026-12"]


def test_overview_needs_login(api):
    assert api.get("/api/performance/overview").status_code in (401, 403)


def test_overview_running_month_compares_at_same_week(api):
    h = api.add_user("chairman")
    upload_all(api, h)
    o = api.get("/api/performance/overview", headers=h).json()
    assert o["months"] == ["2026-12", "2026-11"] and o["month"] == "2026-12" and o["prev_month"] == "2026-11"
    c = o["company"]
    assert c["week"] == 1 and c["complete"] is False
    assert c["secondary_sales"] == 1.8 and c["compare"]["secondary_sales"]["prev"] == 1.2
    assert c["compare"]["secondary_sales"]["change_pct"] == 50.0
    assert c["target"] == 9  # worked out from the HQ rows, vacant HQ included
    assert c["achievement_pct"] == 20.0

    b = o["brands"]
    fero = next(r for r in b["rows"] if r["key"] == server.brand_key("FERO-XT"))
    assert fero["brand"] == "FERO-XT (RICHFER)" and fero["sales"] == 30 and fero["prev"] == 50
    assert b["total"] == {"sales": 160, "prev": 150, "change_pct": 6.7}
    assert len(b["trend"]) == 2  # renamed brand is one line, not two

    e = o["employees"]
    assert [r["name"] for r in e["rows"]] == ["Amandeep", "Akshat", "Pankaj"]  # vacant left out, best first
    aman = e["rows"][0]
    assert aman["achievement_pct"] == 40.0 and aman["prev"] == 0.5 and aman["change_pct"] == 60.0
    assert e["total"]["vacant"] == 1 and e["total"]["employees"] == 3
    assert e["total"]["sales"] == 1.75 and e["total"]["prev"] == 1.2
    delhi = next(r for r in e["regions"] if r["region"] == "Delhi Region")
    assert delhi["target"] == 5 and delhi["sales"] == 1.0 and delhi["achievement_pct"] == 20.0
    assert [s["month"] for s in e["trend"][aman["key"]]] == ["2026-11", "2026-12"]


def test_overview_complete_month_compares_whole_months(api):
    h = api.add_user("chairman")
    upload_all(api, h)
    o = api.get("/api/performance/overview", params={"month": "2026-11"}, headers=h).json()
    assert o["month"] == "2026-11" and o["prev_month"] is None
    assert o["company"]["complete"] is True
    assert o["company"]["secondary_sales"] == 6.1
    e = o["employees"]
    assert e["total"]["sales"] == 6.1 and e["total"]["target"] == 9
    assert e["total"]["achievement_pct"] == 67.8
    assert o["brands"]["total"]["sales"] == 1694


def test_only_admins_may_upload(api):
    h = api.add_user("kam")
    r = api.post("/api/performance/upload", headers=h, files={"file": ("t.xlsx", TERRITORY)})
    assert r.status_code == 403


class TestSheetMonthYear:
    def test_year_from_file_name_or_last_year(self, monkeypatch):
        import datetime as dt
        monkeypatch.setattr(server, "utc_today", lambda: dt.date(2027, 1, 2))
        f = server.sheet_month_with_year
        assert f("Brand Performance -Dec", "Brand_performance_Dec_2026.xlsx") == "2026-12"
        assert f("Brand Performance-March", "Brand_performance_Dec_2026.xlsx") == "2026-03"
        assert f("Territory Performance-April 26", "x.xlsx") == "2026-04"
        assert f("Managemnent dashboard -Dec", "dashboard.xlsx") == "2026-12"  # no year anywhere: last year's Dec
        assert f("Jan", "dashboard.xlsx") == "2027-01"
        assert f("Sheet1", "Brand_performance_Dec_2026.xlsx") == "2026-12"
        assert f("Sheet1", "book.xlsx") is None
