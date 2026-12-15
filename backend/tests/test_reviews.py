"""Employee Review module.
- Sheet parsing: flexible headers, month from column / sheet name, totals skipped
- Maths: averages per day present, TP deviation %, low-performer rule
  (avg calls < 6 OR avg hours < 6 OR sales < CTC + expenses)
- Access: Feature Access matrix ("reviews", off by default), admins upload
- Tasks page replaced: task API now follows Dashboard / Reports access

Runs on its own — no live server or MongoDB needed:
    cd backend && pytest tests/test_reviews.py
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
os.environ.setdefault("JWT_SECRET", "test-secret-for-review-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

HEADERS = ["Month", "Employee Name", "Designation", "HQ", "Sales", "CTC", "Expenses",
           "Days Present", "Hours Worked", "Doctor Calls", "TP Deviated Days"]
ROWS = [
    # good on every count: 8 calls/day, 8 h/day, sales 4.5L vs cost 47k
    ["2026-09", "Kiran", "KAM", "Indore", 450000, 35000, 12000, 24, 192, 192, 2],
    # low: 5 calls/day
    ["2026-09", "Meena", "KAM", "Bhopal", 300000, 30000, 10000, 20, 160, 100, 0],
    # low: 5.5 h/day AND sales below cost
    ["2026-09", "Ravi", "BM", "Nagpur", 60000, 55000, 15000, 22, 121, 176, 11],
]


def make_wb(rows, headers=HEADERS, sheet_name="Sheet1", title=None):
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name
    if title:
        ws.append([title])
    ws.append(headers)
    for r in rows:
        ws.append(r)
    return wb


def xlsx(wb):
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


class TestHeaders:
    @pytest.mark.parametrize("header,field", [
        ("Employee Name", "name"), ("Name", "name"), ("Emp Name", "name"), ("Employee Code", "code"),
        ("Emp ID", "code"), ("Designation", "designation"), ("HQ", "hq"),
        ("Sales", "sales"), ("Net Sales (₹)", "sales"), ("CTC", "ctc"), ("Salary", "ctc"),
        ("Expenses", "expenses"), ("Days Present", "days_present"), ("No. of Days Present", "days_present"),
        ("Attendance", "days_present"), ("Hours Worked", "hours"), ("Total Hrs", "hours"),
        ("No. of hours per month", "hours"), ("Avg Hours", "avg_hours"), ("Average Hours / Day", "avg_hours"),
        ("Doctor Calls", "calls"), ("No. of Dr. Calls", "calls"), ("Avg Doctor Calls", "avg_calls"),
        ("Average Calls per day", "avg_calls"), ("TP Deviated Days", "tp_deviated_days"),
        ("No. of days TP deviated", "tp_deviated_days"), ("Tour Plan Deviation Days", "tp_deviated_days"),
        ("Month", "month"),
    ])
    def test_known(self, header, field):
        assert server.review_field(header) == field

    @pytest.mark.parametrize("header", ["TP Deviation %", "TP Deviation Percentage", "Sales Target",
                                        "Achievement %", "Remarks", None, ""])
    def test_ignored(self, header):
        assert server.review_field(header) is None


class TestParse:
    def test_rows_with_title_row(self):
        wb = make_wb(ROWS, title="Employee review September 2026")
        entries, skipped = server.parse_review_sheet(wb.active, None)
        assert skipped == [] and len(entries) == 3
        k = next(e for e in entries if e["name"] == "Kiran")
        assert (k["month"], k["hq"], k["designation"], k["sales"], k["days_present"], k["calls"]) == \
            ("2026-09", "Indore", "KAM", 450000, 24, 192)

    def test_month_from_sheet_name_and_totals_skipped(self):
        rows = [r[1:] for r in ROWS] + [["Total", None, None, 810000, None, None, None, None, None, None]]
        wb = make_wb(rows, headers=HEADERS[1:], sheet_name="Oct 2026")
        entries, _ = server.parse_review_sheet(wb.active, server.parse_sheet_month("Oct 2026"))
        assert {e["month"] for e in entries} == {"2026-10"} and len(entries) == 3

    def test_no_month_reported(self):
        wb = make_wb([r[1:] for r in ROWS[:1]], headers=HEADERS[1:])
        entries, skipped = server.parse_review_sheet(wb.active, None)
        assert entries == [] and "month" in skipped[0]["reason"].lower()

    def test_not_a_review_sheet(self):
        wb = make_wb([["Indore", 1]], headers=["HQ", "Sales"])
        assert server.parse_review_sheet(wb.active, "2026-09") == ([], [])


class TestMetrics:
    def test_good_employee(self):
        m = server.review_metrics({"days_present": 24, "hours": 192, "calls": 192, "tp_deviated_days": 2,
                                   "sales": 450000, "ctc": 35000, "expenses": 12000})
        assert (m["avg_hours"], m["avg_calls"], m["tp_deviation_pct"], m["cost"]) == (8.0, 8.0, 8.3, 47000)
        assert m["low_performer"] is False and m["reasons"] == []

    def test_each_rule_alone(self):
        base = {"days_present": 20, "hours": 160, "calls": 160, "sales": 100, "ctc": 50, "expenses": 10}
        assert server.review_metrics({**base, "calls": 119})["reasons"] == ["Avg doctor calls 6.0/day (below 6)"]
        assert server.review_metrics({**base, "calls": 120})["low_performer"] is False  # exactly 6 is fine
        assert server.review_metrics({**base, "hours": 110})["reasons"] == ["Avg hours 5.5/day (below 6)"]
        assert server.review_metrics({**base, "sales": 59})["reasons"] == ["Sales below CTC + expenses"]
        assert server.review_metrics({**base, "sales": 60})["low_performer"] is False

    def test_given_averages_used_and_totals_derived(self):
        m = server.review_metrics({"days_present": 10, "avg_hours": 7, "avg_calls": 5})
        assert (m["hours"], m["calls"], m["low_performer"]) == (70, 50, True)

    def test_missing_figures_do_not_flag(self):
        m = server.review_metrics({"sales": 100})
        assert m["low_performer"] is False and m["avg_calls"] is None and m["tp_deviation_pct"] is None


# =========================================================
# Endpoints (in-memory Mongo)
# =========================================================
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

    def grant(role, feats):
        asyncio.run(db.app_meta.update_one({"key": "feature_permissions"},
                                           {"$set": {"key": "feature_permissions", "value": {role: feats}}},
                                           upsert=True))

    with TestClient(server.app) as client:
        client.db, client.add_user, client.grant = db, add_user, grant
        yield client


def upload(client, headers, wb, endpoint="/api/reviews/upload"):
    return client.post(endpoint, headers=headers, files={"file": (
        "reviews.xlsx", xlsx(wb), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})


class TestEndpoints:
    def test_upload_and_report(self, api):
        head = api.add_user("chairman")
        r = upload(api, head, make_wb(ROWS))
        assert r.status_code == 200, r.text
        assert r.json()["inserted_count"] == 3
        data = api.get("/api/reviews", headers=head).json()
        assert data["month"] == "2026-09" and data["can_upload"] is True
        assert [e["name"] for e in data["employees"]] == ["Ravi", "Meena", "Kiran"]  # low performers first, lowest score first
        ravi = next(e for e in data["employees"] if e["name"] == "Ravi")
        assert ravi["reasons"] == ["Avg hours 5.5/day (below 6)", "Sales below CTC + expenses"]
        assert ravi["tp_deviation_pct"] == 50.0
        s = data["summary"]
        assert (s["employees"], s["low_performers"], s["total_sales"]) == (3, 2, 810000)
        assert s["reason_counts"] == {"calls": 1, "hours": 1, "sales": 1, "target": 0}

    def test_reupload_replaces_month(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_wb(ROWS))
        upload(api, head, make_wb(ROWS[:1]))
        assert len(api.get("/api/reviews", headers=head).json()["employees"]) == 1

    def test_bad_file_rejected(self, api):
        assert upload(api, api.add_user("chairman"), make_wb([["x", 1]], headers=["Brand", "Units"])).status_code == 400

    @pytest.mark.parametrize("role", sorted(set(server.ROLES) - {"chairman"}))
    def test_off_by_default_for_every_other_role(self, api, role):
        hdr = api.add_user(role)
        assert api.get("/api/reviews", headers=hdr).status_code == 403
        assert "reviews" not in api.get("/api/me/features", headers=hdr).json()["features"]

    def test_feature_access_turns_it_on(self, api):
        upload(api, api.add_user("chairman"), make_wb(ROWS))
        api.grant("agm", ["reviews"])
        hdr = api.add_user("agm")
        r = api.get("/api/reviews", headers=hdr)
        assert r.status_code == 200 and r.json()["can_upload"] is False
        assert upload(api, hdr, make_wb(ROWS)).status_code == 403  # viewing only
        assert api.get("/api/reviews/template", headers=hdr).status_code == 403

    def test_admin_with_access_uploads(self, api):
        api.grant("marketing_head", ["reviews"])
        hdr = api.add_user("marketing_head")
        assert upload(api, hdr, make_wb(ROWS)).status_code == 200
        assert api.get("/api/reviews/template", headers=hdr).status_code == 200

    def test_admin_without_access_refused(self, api):
        api.grant("marketing_head", ["dashboard"])
        assert upload(api, api.add_user("marketing_head"), make_wb(ROWS)).status_code == 403

    def test_matrix_lists_reviews_not_tasks(self, api):
        perms = api.get("/api/admin/permissions", headers=api.add_user("chairman")).json()
        assert "reviews" in perms["features"] and "tasks" not in perms["features"]
        assert perms["labels"]["reviews"] == "Employee Review"
        assert "reviews" not in perms["permissions"]["ceo"]

    def test_template_parses(self, api):
        r = api.get("/api/reviews/template", headers=api.add_user("chairman"))
        from openpyxl import load_workbook
        entries, _ = server.parse_review_sheet(load_workbook(io.BytesIO(r.content)).active, None)
        assert len(entries) == 2
        flags = [server.review_metrics(e)["low_performer"] for e in entries]
        assert flags == [False, True]

    def test_task_api_follows_dashboard_and_reports(self, api):
        api.grant("kam", ["performance"])
        assert api.get("/api/tasks", headers=api.add_user("kam")).status_code == 403
        api.grant("agm", ["reports"])
        assert api.get("/api/tasks", headers=api.add_user("agm")).status_code == 200


class TestDashboard:
    def test_dashboard_shows_latest_review_month(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_wb(ROWS))
        d = api.get("/api/dashboard", headers=head).json()
        assert d["company"]["name"] == "Surishi Pharmaceuticals"
        rv = d["reviews"]
        assert rv["month"] == "2026-09" and rv["summary"]["low_performers"] == 2
        assert [e["name"] for e in rv["low_performers"]] == ["Ravi", "Meena"]
        assert "kpis" in d and "recent_tasks" in d  # task cards still there

    def test_no_review_access_no_review_data(self, api):
        upload(api, api.add_user("chairman"), make_wb(ROWS))
        api.grant("agm", ["dashboard"])
        d = api.get("/api/dashboard", headers=api.add_user("agm")).json()
        assert d["reviews"] is None and d["company"]["tagline"]

    def test_review_access_on_dashboard(self, api):
        upload(api, api.add_user("chairman"), make_wb(ROWS))
        api.grant("agm", ["dashboard", "reviews"])
        d = api.get("/api/dashboard", headers=api.add_user("agm")).json()
        assert d["reviews"]["summary"]["employees"] == 3

    def test_no_reviews_uploaded_yet(self, api):
        d = api.get("/api/dashboard", headers=api.add_user("chairman")).json()
        assert d["reviews"]["month"] is None and d["reviews"]["low_performers"] == []


class TestTotalSalesChairmanOnly:
    def test_chairman_sees_total(self, api):
        head = api.add_user("chairman")
        upload(api, head, make_wb(ROWS))
        r = api.get("/api/reviews", headers=head).json()
        assert r["show_total_sales"] is True and r["summary"]["total_sales"] == 810000
        d = api.get("/api/dashboard", headers=head).json()["reviews"]
        assert d["show_total_sales"] is True and d["summary"]["total_sales"] == 810000

    @pytest.mark.parametrize("role", ["marketing_head", "ceo", "agm"])
    def test_others_do_not(self, api, role):
        upload(api, api.add_user("chairman"), make_wb(ROWS))
        api.grant(role, ["dashboard", "reviews"])
        hdr = api.add_user(role)
        r = api.get("/api/reviews", headers=hdr).json()
        assert r["show_total_sales"] is False and r["summary"]["total_sales"] is None
        assert r["summary"]["employees"] == 3  # the rest of the summary is still there
        d = api.get("/api/dashboard", headers=hdr).json()["reviews"]
        assert d["show_total_sales"] is False and d["summary"]["total_sales"] is None
