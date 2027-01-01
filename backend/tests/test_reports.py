"""Reports (built from Employee Review) and the wider Feature Access matrix.
- Reports: month summary, HQ / designation tables, low performers, trend,
  employee P&L and review-meeting concerns for those allowed; PDF and Excel
- Feature Access now also covers Profit & Loss, Review Meetings and About
  Surishi, with P&L and meetings limited to the roles that may have them

Runs on its own — no live server or MongoDB needed:
    cd backend && pytest tests/test_reports.py
"""
import asyncio
import io
import os
import sys
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-report-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

HEADERS = ["Month", "Employee Name", "Designation", "HQ", "Sales", "Collection", "CTC", "Expenses",
           "Days Present", "Hours Worked", "Doctor Calls", "TP Deviated Days"]
SEPT = [
    ["2026-09", "Kiran", "KAM", "Indore", 450000, 400000, 35000, 12000, 24, 192, 192, 2],
    ["2026-09", "Meena", "KAM", "Bhopal", 300000, 250000, 30000, 10000, 20, 160, 100, 0],
    ["2026-09", "Ravi", "BM", "Indore", 60000, 40000, 55000, 15000, 22, 121, 176, 11],
]
AUG = [["2026-08", "Kiran", "KAM", "Indore", 400000, 350000, 35000, 12000, 24, 192, 192, 0]]


def sheet(rows):
    wb = Workbook()
    ws = wb.active
    ws.append(HEADERS)
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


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
        client.db, client.add_user = db, add_user
        client.chair = add_user("chairman")
        yield client


def upload(api, rows):
    r = api.post("/api/reviews/upload", headers=api.chair, files={"file": (
        "r.xlsx", sheet(rows), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert r.status_code == 200, r.text


def set_perms(api, perms):
    r = api.put("/api/admin/permissions", headers=api.chair, json={"permissions": perms})
    assert r.status_code == 200, r.text
    return r.json()["permissions"]


def add_meeting(api, points):
    asyncio.run(api.db.review_meetings.insert_one({
        "id": "m1", "month": "2026-09", "level": "hq", "name": "Indore", "meeting_date": "2026-09-30",
        "minutes": "x" * 20, "ai_status": "done", "ai_points": points}))


# =========================================================
# Feature Access
# =========================================================
class TestFeatureAccess:
    def test_matrix_covers_every_page(self, api):
        data = api.get("/api/admin/permissions", headers=api.chair).json()
        assert data["features"] == ["dashboard", "reviews", "my_review", "performance", "reports", "pnl", "meetings",
                                    "company"]
        assert data["labels"]["meetings"] == "Review Meetings" and data["labels"]["company"] == "About Surishi"
        assert data["allowed_roles"]["meetings"] == ["ceo", "hr"]
        assert data["allowed_roles"]["company"] is None

    def test_defaults_match_the_old_fixed_rules(self, api):
        perms = api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]
        assert {"pnl", "meetings", "company"} <= set(perms["ceo"])
        assert "pnl" in perms["general_manager"] and "meetings" not in perms["general_manager"]
        assert "meetings" in perms["hr"] and "pnl" not in perms["hr"]
        assert perms["kam"] == ["dashboard", "my_review", "performance", "reports", "company"]

    def test_a_matrix_saved_before_keeps_new_pages_at_default(self, api):
        asyncio.run(api.db.app_meta.insert_one({"key": "feature_permissions",
                                                "value": {"ceo": ["dashboard"], "kam": ["performance"]}}))
        perms = api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]
        assert perms["ceo"] == ["dashboard", "pnl", "meetings", "company"]
        assert perms["kam"] == ["my_review", "performance", "company"]

    def test_limited_pages_cannot_be_given_to_other_roles(self, api):
        perms = set_perms(api, {"kam": ["dashboard", "pnl", "meetings"], "hr": ["pnl", "meetings"]})
        assert perms["kam"] == ["dashboard"] and perms["hr"] == ["meetings"]
        assert api.get("/api/pnl", headers=api.add_user("kam")).status_code == 403

    def test_switching_off_pnl_meetings_and_company(self, api):
        ceo, hr, kam = api.add_user("ceo"), api.add_user("hr"), api.add_user("kam")
        assert api.get("/api/pnl", headers=ceo).status_code == 200
        assert api.get("/api/meetings", headers=hr).status_code == 200
        assert api.get("/api/company", headers=kam).status_code == 200
        set_perms(api, {"ceo": ["dashboard", "meetings"], "hr": ["dashboard"], "kam": ["dashboard"]})
        assert api.get("/api/pnl", headers=ceo).status_code == 403
        assert api.get("/api/meetings", headers=ceo).status_code == 200
        assert api.get("/api/meetings", headers=hr).status_code == 403
        assert api.get("/api/company", headers=kam).status_code == 403
        assert "pnl" not in api.get("/api/me/features", headers=ceo).json()["features"]

    def test_saving_with_everything_off_sticks(self, api):
        set_perms(api, {"ceo": []})
        assert api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]["ceo"] == []

    def test_meeting_notes_follow_the_meetings_switch(self, api):
        upload(api, SEPT)
        add_meeting(api, [{"employee": "Ravi", "hq": "Indore", "summary": "s", "action_items": [],
                           "concerns": ["late"], "sentiment": "concern"}])
        set_perms(api, {"ceo": ["reviews", "meetings"]})
        ceo = api.add_user("ceo")
        assert api.get("/api/reviews", headers=ceo).json().get("show_meeting_notes") is True
        set_perms(api, {"ceo": ["reviews"]})
        assert "show_meeting_notes" not in api.get("/api/reviews", headers=ceo).json()

    def test_chairman_always_has_everything(self, api):
        assert api.get("/api/me/features", headers=api.chair).json()["features"] == server.FEATURES


# =========================================================
# Reports
# =========================================================
class TestReport:
    def test_chairman_report(self, api):
        upload(api, AUG + SEPT)
        d = api.get("/api/reports", headers=api.chair).json()
        assert d["month"] == "2026-09" and d["months"] == ["2026-09", "2026-08"] and d["show_money"] is True
        assert (d["summary"]["employees"], d["summary"]["low_performers"]) == (3, 2)
        indore = d["by_hq"][0]
        assert (indore["name"], indore["employees"], indore["low_performers"]) == ("Indore", 2, 1)
        assert (indore["sales"], indore["cost"]) == (510000, 117000)
        assert indore["sales_to_cost_pct"] == 435.9
        assert [r["name"] for r in d["by_designation"]] == ["KAM", "BM"]
        assert [e["name"] for e in d["low_performers"]] == ["Ravi", "Meena"]  # lowest score first
        assert [t["month"] for t in d["trend"]] == ["2026-08", "2026-09"]
        assert d["trend"][0]["sales"] == 400000
        # Employee P&L: collection - (CTC + expenses + 40% of sales)
        assert d["pnl"]["full"] is True and d["pnl"]["in_loss"] == 1
        assert d["pnl"]["bottom"][0]["name"] == "Ravi" and d["pnl"]["bottom"][0]["profit"] == -54000
        assert d["meetings"]["count"] == 0

    def test_earlier_month(self, api):
        upload(api, AUG + SEPT)
        d = api.get("/api/reports", params={"month": "2026-08"}, headers=api.chair).json()
        assert d["month"] == "2026-08" and d["summary"]["employees"] == 1

    def test_needs_employee_review_access_too(self, api):
        upload(api, SEPT)
        agm = api.add_user("agm")
        r = api.get("/api/reports", headers=agm)
        assert r.status_code == 403 and "Employee Review" in r.json()["detail"]
        set_perms(api, {"agm": ["reviews"]})  # Reports switched off
        assert api.get("/api/reports", headers=agm).status_code == 403

    def test_others_get_no_money_totals_pnl_or_meetings(self, api):
        upload(api, SEPT)
        set_perms(api, {"agm": ["reports", "reviews"]})
        d = api.get("/api/reports", headers=api.add_user("agm")).json()
        assert d["show_money"] is False and d["summary"]["total_sales"] is None
        assert all(r["sales"] is None and r["cost"] is None for r in d["by_hq"] + d["by_designation"])
        assert all(t["sales"] is None for t in d["trend"])
        assert all(r["sales_to_cost_pct"] is None for r in d["by_hq"] + d["by_designation"] + d["trend"])
        assert all(x["sales_to_cost_pct"] is None and x["cost"] is None for x in d["low_performers"])
        assert d["pnl"] is None and d["meetings"] is None

    def test_ceo_sees_no_profit_but_meeting_concerns(self, api):
        upload(api, SEPT)
        add_meeting(api, [
            {"employee": "Ravi", "hq": "Indore", "summary": "Missed plan", "action_items": ["Daily call report"],
             "concerns": ["TP deviation"], "sentiment": "concern"},
            {"employee": "Kiran", "hq": "Indore", "summary": "Good month", "action_items": [], "concerns": [],
             "sentiment": "positive"}])
        set_perms(api, {"ceo": ["reports", "reviews", "pnl", "meetings"]})
        d = api.get("/api/reports", headers=api.add_user("ceo")).json()
        assert d["pnl"] is None  # profit is the chairman's only
        chair = api.get("/api/reports", headers=api.chair).json()
        assert chair["pnl"]["full"] is True and chair["by_hq"][0]["sales_to_cost_pct"] == 435.9
        m = d["meetings"]
        assert (m["count"], m["by_level"]["hq"], m["employees_discussed"]) == (1, 1, 2)
        assert m["sentiments"] == {"positive": 1, "neutral": 0, "concern": 1}
        assert [c["employee"] for c in m["concerns"]] == ["Ravi"]
        assert m["concerns"][0]["meeting"] == "HQ: Indore"

    def test_no_data_yet(self, api):
        d = api.get("/api/reports", headers=api.chair).json()
        assert d["month"] is None and d["by_hq"] == [] and d["trend"] == [] and d["pnl"] is None
        assert api.get("/api/reports/pdf", headers=api.chair).status_code == 200
        assert api.get("/api/reports/excel", headers=api.chair).status_code == 200


class TestDownloads:
    def test_pdf(self, api):
        upload(api, AUG + SEPT)
        r = api.get("/api/reports/pdf", headers=api.chair)
        assert r.status_code == 200 and r.content.startswith(b"%PDF")
        assert "surishi_report_2026-09.pdf" in r.headers["content-disposition"]

    def test_excel_has_every_section(self, api):
        upload(api, AUG + SEPT)
        r = api.get("/api/reports/excel", params={"month": "2026-09"}, headers=api.chair)
        assert r.status_code == 200
        ws = load_workbook(io.BytesIO(r.content)).active
        col_a = [c.value for c in ws["A"]]
        for title in ("Summary", "HQ-wise", "Designation-wise", "Low Performers", "Month-on-month trend"):
            assert title in col_a
        assert "Ravi" in col_a

    def test_excel_hides_money_from_others(self, api):
        upload(api, SEPT)
        set_perms(api, {"agm": ["reports", "reviews"]})
        r = api.get("/api/reports/excel", headers=api.add_user("agm"))
        values = {c.value for row in load_workbook(io.BytesIO(r.content)).active.iter_rows() for c in row}
        assert "Sales" not in values and "Total Sales" not in values and 450000 not in values
        assert "Sales % of Cost" in values

    def test_downloads_need_access(self, api):
        hdr = api.add_user("kam")
        assert api.get("/api/reports/pdf", headers=hdr).status_code == 403
        assert api.get("/api/reports/excel", headers=hdr).status_code == 403
        assert api.get("/api/reports/pdf").status_code in (401, 403)


class TestCostChairmanOnly:
    def test_reviews_and_scorecard_hide_ctc_for_others(self, api):
        upload(api, SEPT)
        set_perms(api, {"agm": ["reviews"]})
        emps = api.get("/api/reviews", headers=api.add_user("agm")).json()["employees"]
        assert emps and all(e["ctc"] is None and e["expenses"] is None and e["cost"] is None for e in emps)
        assert any(e["sales"] is not None for e in emps)  # sales (performance) stays
        chair = api.get("/api/reviews", headers=api.chair).json()["employees"]
        assert any(e["cost"] is not None for e in chair)
