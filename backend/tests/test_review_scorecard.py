"""Employee Review scorecard:
- territory target and achievement joined from the Performance sheet, with a
  "below target" low-performer rule once the month is complete
- minimums per designation, set by the chairman
- score out of 100, ranks, last months and repeat low performers
- managers' remarks
- AI follow-up of last month's action items and an AI summary (AI mocked)
- My Scorecard: field staff see only their own review

Runs on its own — no live server or MongoDB needed:
    cd backend && pytest tests/test_review_scorecard.py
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
os.environ.setdefault("JWT_SECRET", "test-secret-for-scorecard-tests-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

HEAD = ["Month", "Employee Name", "Designation", "HQ", "Sales", "Collection", "CTC", "Expenses",
        "Days Present", "Hours Worked", "Doctor Calls", "TP Deviated Days"]
# Kiran: 8 calls, 8 h, no TP deviation, sales well above cost
# Meena: 5 calls/day (low)
# Ravi (BM): 4.5 calls/day, 7 h
OCT = [["2026-10", "Kiran", "KAM", "Indore", 450000, 0, 35000, 12000, 24, 192, 192, 0],
       ["2026-10", "Meena", "KAM", "Bhopal", 300000, 0, 30000, 10000, 20, 160, 100, 0],
       ["2026-10", "Ravi", "BM", "Nagpur", 300000, 0, 55000, 15000, 20, 140, 90, 2]]
SEP = [["2026-09", "Meena", "KAM", "Bhopal", 300000, 0, 30000, 10000, 20, 160, 100, 0],
       ["2026-09", "Kiran", "KAM", "Indore", 450000, 0, 35000, 12000, 24, 192, 192, 0]]


def wb_bytes(sheets):
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(list(r))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def review_file(rows, name="Reviews"):
    return wb_bytes({name: [HEAD] + rows})


TERR_HEAD = ["H.Q", "BE/KAM", "DOJ", "Target"]


def territory_file(month_rows):
    """{(y, m): rows} -> territory workbook with week-date headers."""
    sheets = {}
    for (y, m), rows in month_rows.items():
        dates = [datetime(y, m, d) for d in (7, 14, 21, 28)]
        sheets[f"{y}-{m:02d}"] = [["Sec Status"], TERR_HEAD + dates, ["West Zone"]] + rows
    return wb_bytes(sheets)


@pytest.fixture
def api(monkeypatch):
    mongomock_motor = pytest.importorskip("mongomock_motor")
    from fastapi.testclient import TestClient

    db = mongomock_motor.AsyncMongoMockClient()["surishi_test"]
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server.app.router, "on_startup", [])
    client = TestClient(server.app)

    def add_user(role, name=None, hq=None):
        user = {"id": f"u-{role}-{name or ''}", "name": name or role, "email": f"{role}{name or ''}@test.local",
                "role": role, "hq": hq}
        asyncio.run(db.users.insert_one(dict(user)))
        return {"Authorization": f"Bearer {server.create_token(user)}"}

    client.add_user = add_user
    client.db = db
    client.chair = add_user("chairman")
    return client


def upload_reviews(api, rows):
    r = api.post("/api/reviews/upload", headers=api.chair, files={"file": ("r.xlsx", review_file(rows))})
    assert r.status_code == 200, r.text


def upload_territory(api, month_rows):
    r = api.post("/api/performance/upload", headers=api.chair, files={"file": ("t.xlsx", territory_file(month_rows))})
    assert r.status_code == 200, r.text


def by_name(data):
    return {e["name"]: e for e in data["employees"]}


# ---------------- pure helpers ----------------

def test_score_weights_and_missing_parts():
    rule = dict(server.REVIEW_RULES_DEFAULT)
    full = {"achievement_pct": 50, "perf_complete": True, "avg_calls": 6, "avg_hours": 3,
            "tp_deviation_pct": 10, "sales": 50, "cost": 100}
    score, parts = server.review_score(full, rule)
    assert parts == {"achievement": 50, "calls": 100, "hours": 50, "tp": 90, "cost": 50}
    w = server.REVIEW_SCORE_WEIGHTS

    def expect(p):
        return round(sum(w[k] * v for k, v in p.items()) / sum(w[k] for k in p))
    assert score == expect(parts)  # no meeting notes: that part is left out
    # achievement of a month still running is left out and the rest re-weighted
    score2, parts2 = server.review_score({**full, "perf_complete": False}, rule)
    assert "achievement" not in parts2 and score2 == expect(parts2)
    score3, parts3 = server.review_score({**full, "meeting_score": 20}, rule)
    assert parts3["meeting"] == 20 and score3 == expect(parts3) < score
    assert server.review_score({}, rule) == (None, {})
    assert [server.score_grade(s) for s in (90, 75, 55, 10, None)] == ["A", "B", "C", "D", None]


def test_designation_rules_override_default():
    rules = {"default": dict(server.REVIEW_RULES_DEFAULT), "by_designation": {"BM": {"avg_calls": 4}}}
    assert server.rules_for("B.M.", rules)["avg_calls"] == 4
    assert server.rules_for("KAM", rules)["avg_calls"] == 6
    m = server.review_metrics({"designation": "BM", "days_present": 20, "calls": 90, "hours": 140}, rules)
    assert m["low_performer"] is False  # 4.5 calls meets the BM minimum of 4


# ---------------- target join ----------------

def test_target_from_territory_sheet_and_rule_once_month_is_complete(api):
    upload_reviews(api, OCT)
    upload_territory(api, {(2026, 10): [
        ["Indore", "Kiran", None, 4, 1, 2, 3, 4.2],
        ["Bhopal", "Meena", None, 4, 0.5, 1, 1.5, 2],       # 50% < 60%
        ["Nagpur", "Vacant", None, 2],
    ]})
    e = by_name(api.get("/api/reviews", headers=api.chair).json())
    assert (e["Kiran"]["target"], e["Kiran"]["secondary_sales"], e["Kiran"]["achievement_pct"]) == (4, 4.2, 105.0)
    assert e["Kiran"]["perf_complete"] is True and e["Kiran"]["region"] == "West Zone"
    assert "Target achievement 50% (below 60%)" in e["Meena"]["reasons"]
    assert e["Ravi"]["target"] is None  # not in the territory sheet


def test_running_month_shows_achievement_but_does_not_flag(api):
    upload_reviews(api, OCT)
    upload_territory(api, {(2026, 10): [["Bhopal", "Meena", None, 4, 0.5]]})
    meena = by_name(api.get("/api/reviews", headers=api.chair).json())["Meena"]
    assert meena["achievement_pct"] == 12.5 and meena["perf_week"] == 1 and meena["perf_complete"] is False
    assert not any(r.startswith("Target") for r in meena["reasons"])


# ---------------- rules API ----------------

def test_chairman_sets_minimums_per_designation(api):
    upload_reviews(api, OCT)
    assert "Avg doctor calls 4.5/day (below 6)" in by_name(api.get("/api/reviews", headers=api.chair).json())["Ravi"]["reasons"]
    r = api.put("/api/reviews/rules", headers=api.chair,
                json={"default": {"avg_calls": 6, "avg_hours": 6, "achievement": 70},
                      "by_designation": {"bm": {"avg_calls": 4}}})
    assert r.status_code == 200, r.text
    assert r.json()["by_designation"] == {"BM": {"avg_calls": 4.0}}
    data = api.get("/api/reviews", headers=api.chair).json()
    assert by_name(data)["Ravi"]["low_performer"] is False
    assert data["thresholds"]["achievement"] == 70
    rules = api.get("/api/reviews/rules", headers=api.chair).json()
    assert {d["key"] for d in rules["designations"]} == {"KAM", "BM"} and rules["can_edit"] is True


def test_rules_are_validated_and_chairman_only(api):
    bad = api.put("/api/reviews/rules", headers=api.chair, json={"default": {"avg_calls": 99}})
    assert bad.status_code == 400
    head = api.add_user("marketing_head")
    assert api.put("/api/reviews/rules", headers=head, json={"default": {}}).status_code == 403


# ---------------- score, ranks, history ----------------

def test_ranks_history_and_repeat_low_performers(api):
    upload_reviews(api, SEP)
    upload_reviews(api, OCT)
    data = api.get("/api/reviews", headers=api.chair).json()
    e = by_name(data)
    assert e["Kiran"]["score"] == 100 and e["Kiran"]["grade"] == "A"
    assert e["Kiran"]["rank"]["overall"] == [1, 3] and e["Kiran"]["rank"]["designation"] == [1, 2]
    assert e["Meena"]["rank"]["hq"] == [1, 1]
    assert e["Meena"]["score"] >= 85 and e["Meena"]["grade"] == "C"  # low performers are graded C at best
    assert [h["month"] for h in e["Meena"]["history"]] == ["2026-09", "2026-10"]
    assert e["Meena"]["low_streak"] == 2 and e["Meena"]["repeat_low"] is True
    assert e["Ravi"]["low_streak"] == 1 and e["Ravi"]["repeat_low"] is False
    assert data["employees"][0]["name"] == "Meena"  # repeat low performers first
    assert data["summary"]["repeat_low"] == 1 and data["summary"]["avg_score"] is not None


# ---------------- remarks ----------------

def test_managers_remarks_and_who_can_delete(api):
    upload_reviews(api, OCT)
    ravi = by_name(api.get("/api/reviews", headers=api.chair).json())["Ravi"]
    gm = api.add_user("general_manager")
    perms = api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]
    perms["general_manager"] = perms["general_manager"] + ["reviews"]
    api.put("/api/admin/permissions", headers=api.chair, json={"permissions": perms})
    r = api.post("/api/reviews/comments", headers=gm, json={
        "month": "2026-10", "key": ravi["key"], "name": "Ravi", "remark": "Spoke to him", "plan": "Joint calls weekly"})
    assert r.status_code == 200, r.text
    cid = r.json()["id"]
    data = api.get("/api/reviews", headers=api.chair).json()
    assert by_name(data)["Ravi"]["comments"][0]["plan"] == "Joint calls weekly"
    assert data["summary"]["low_addressed"] == 1
    head = api.add_user("marketing_head")
    perms["marketing_head"] = perms["marketing_head"] + ["reviews"]
    api.put("/api/admin/permissions", headers=api.chair, json={"permissions": perms})
    assert api.delete(f"/api/reviews/comments/{cid}", headers=head).status_code == 403
    assert api.delete(f"/api/reviews/comments/{cid}", headers=gm).status_code == 200


# ---------------- AI ----------------

def test_ai_followups_and_summary(api, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    calls = []

    async def fake_ai(system, schema, payload):
        calls.append(payload)
        if system == server.FOLLOWUP_SYSTEM:
            return [{"key": p["key"], "items": [{"action": a, "status": "not_met", "evidence": "4.5 calls/day"}
                                                for a in p["last_month_action_items"]]} for p in payload]
        return [{"key": p["key"], "summary": f"{p['name']} summary", "strengths": ["Hours"], "gaps": ["Calls"],
                 "focus": ["8 calls a day"]} for p in payload]

    monkeypatch.setattr(server, "ask_review_ai", fake_ai)
    asyncio.run(api.db.review_meetings.insert_one({
        "id": "m1", "month": "2026-09", "level": "hq", "name": "Nagpur", "ai_status": "done",
        "ai_points": [{"employee": "Ravi", "hq": "Nagpur", "summary": "", "action_items": ["Reach 6 calls a day"],
                       "concerns": [], "sentiment": "concern"}]}))
    upload_reviews(api, OCT)  # upload starts the follow-up check on its own
    ravi = by_name(api.get("/api/reviews", headers=api.chair).json())["Ravi"]
    assert ravi["followups"] == [{"action": "Reach 6 calls a day", "status": "not_met", "evidence": "4.5 calls/day"}]
    assert len(calls[0]) == 1  # only employees with action items are sent

    r = api.post("/api/reviews/ai", params={"month": "2026-10", "kind": "summaries"}, headers=api.chair)
    assert r.status_code == 200
    data = api.get("/api/reviews", headers=api.chair).json()
    assert by_name(data)["Kiran"]["ai_summary"]["focus"] == ["8 calls a day"]
    assert data["ai"]["summaries"]["status"] == "done" and data["ai"]["summaries"]["count"] == 3
    assert next(p for p in calls[-1] if p["name"] == "Ravi")["last_month_actions"][0]["status"] == "not_met"


def test_ai_is_for_meeting_roles_only(api):
    upload_reviews(api, OCT)
    head = api.add_user("marketing_head")
    assert api.post("/api/reviews/ai", params={"month": "2026-10", "kind": "summaries"}, headers=head).status_code == 403
    perms = api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]
    perms["marketing_head"] = perms["marketing_head"] + ["reviews"]
    api.put("/api/admin/permissions", headers=api.chair, json={"permissions": perms})
    e = api.get("/api/reviews", headers=head).json()["employees"][0]
    assert "ai_summary" not in e and "followups" not in e and "meeting_notes" not in e


# ---------------- My Scorecard ----------------

def test_field_staff_see_only_their_own_review(api):
    upload_reviews(api, SEP)
    upload_reviews(api, OCT)
    meena = api.add_user("kam", name="Meena", hq="Bhopal")
    r = api.get("/api/reviews/me", headers=meena)
    assert r.status_code == 200
    d = r.json()
    assert d["matched"] is True and d["months"] == ["2026-10", "2026-09"] and d["month"] == "2026-10"
    me = d["employee"]
    assert me["name"] == "Meena" and me["low_streak"] == 2 and "overall" not in me["rank"]
    assert me["rank"]["designation"] == [2, 2]
    assert "Kiran" not in r.text  # nobody else's figures
    assert api.get("/api/reviews", headers=meena).status_code == 403  # the team list stays closed


def test_my_scorecard_unmatched_and_not_for_office_roles(api):
    upload_reviews(api, OCT)
    other = api.add_user("kam", name="Someone Else")
    assert api.get("/api/reviews/me", headers=other).json() == {"matched": False, "months": [], "name": "Someone Else"}
    hr = api.add_user("hr")
    assert api.get("/api/reviews/me", headers=hr).status_code == 403


# ---------------- score weightage ----------------

def test_score_uses_given_weights_and_zero_leaves_a_part_out():
    rule = dict(server.REVIEW_RULES_DEFAULT)
    m = {"avg_calls": 3, "avg_hours": 6, "tp_deviation_pct": 0}
    score, parts = server.review_score(m, rule, {"achievement": 0, "calls": 80, "hours": 20, "tp": 0, "cost": 0})
    assert parts == {"calls": 50, "hours": 100} and score == round(0.8 * 50 + 0.2 * 100)


def test_chairman_sets_weightage(api):
    upload_reviews(api, OCT)
    before = by_name(api.get("/api/reviews", headers=api.chair).json())["Meena"]["score"]
    w = {"achievement": 0, "calls": 100, "hours": 0, "tp": 0, "cost": 0}
    r = api.put("/api/reviews/rules", headers=api.chair, json={"default": {}, "weights": w})
    assert r.status_code == 200, r.text
    assert r.json()["weights"] == {**{k: float(v) for k, v in w.items()}, "meeting": 0.0}
    data = api.get("/api/reviews", headers=api.chair).json()
    meena = by_name(data)["Meena"]
    assert meena["score"] == round(5 / 6 * 100) != before and meena["score_parts"] == {"calls": 83}
    assert data["score_weights"]["calls"] == 100
    # saving minimums without weights keeps the saved weightage
    api.put("/api/reviews/rules", headers=api.chair, json={"default": {"avg_calls": 6}})
    assert api.get("/api/reviews/rules", headers=api.chair).json()["weights"]["calls"] == 100


def test_weightage_must_add_up_to_100_and_is_chairman_only(api):
    bad = api.put("/api/reviews/rules", headers=api.chair,
                  json={"default": {}, "weights": {"achievement": 50, "calls": 20}})
    assert bad.status_code == 400 and "add up to 100" in bad.json()["detail"]
    head = api.add_user("marketing_head")
    assert api.put("/api/reviews/rules", headers=head,
                   json={"default": {}, "weights": dict(server.REVIEW_SCORE_WEIGHTS)}).status_code == 403


# ---------------- review meeting criterion ----------------

def test_meeting_score_from_sentiment_and_followups():
    assert server.meeting_score(None, None) is None
    assert server.meeting_score([{"sentiment": "positive"}, {"sentiment": "concern"}], None) == 60
    assert server.meeting_score(None, [{"status": "met"}, {"status": "not_met"}, {"status": "unclear"}]) == 50
    assert server.meeting_score([{"sentiment": "neutral"}], [{"status": "partly"}]) == 55


def test_meetings_count_in_the_score(api):
    upload_reviews(api, OCT)
    before = by_name(api.get("/api/reviews", headers=api.chair).json())["Kiran"]
    assert "meeting" not in before["score_parts"]
    asyncio.run(api.db.review_meetings.insert_one({
        "id": "m9", "month": "2026-10", "level": "hq", "name": "Indore", "ai_status": "done",
        "ai_points": [{"employee": "Kiran", "hq": "Indore", "summary": "", "action_items": [], "concerns": ["x"],
                       "sentiment": "concern"}]}))
    kiran = by_name(api.get("/api/reviews", headers=api.chair).json())["Kiran"]
    assert kiran["score_parts"]["meeting"] == 20 and kiran["score"] < before["score"]
    # the number shows to anyone with Employee Review; the minutes themselves do not
    head = api.add_user("marketing_head")
    perms = api.get("/api/admin/permissions", headers=api.chair).json()["permissions"]
    perms["marketing_head"] = perms["marketing_head"] + ["reviews"]
    api.put("/api/admin/permissions", headers=api.chair, json={"permissions": perms})
    k2 = by_name(api.get("/api/reviews", headers=head).json())["Kiran"]
    assert k2["score"] == kiran["score"] and "meeting_notes" not in k2


def test_saved_weightage_from_before_gives_meetings_zero(api):
    old = {"achievement": 40, "calls": 20, "hours": 15, "tp": 15, "cost": 10}
    asyncio.run(api.db.app_meta.insert_one({"key": "review_rules", "value": {"weights": old}}))
    assert api.get("/api/reviews/rules", headers=api.chair).json()["weights"] == {**old, "meeting": 0}
