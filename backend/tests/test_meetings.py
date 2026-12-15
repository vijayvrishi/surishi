"""Review meeting minutes (MoM): chairman, CEO and HR post the minutes of
HQ-wise and BM/ABM-wise monthly reviews; the AI's per-employee points show in
Employee Review. The AI call is replaced by a fake here.

    cd backend && pytest tests/test_meetings.py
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
os.environ.setdefault("JWT_SECRET", "test-secret-for-meeting-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402

MINUTES = "Indore HQ review. Kiran met 8 doctors a day, good work. Meena must improve calls to 8 per day."
MEETING = {"month": "2026-09", "level": "hq", "name": "Indore", "meeting_date": "2026-10-02",
           "attendees": "AGM, BM, KAMs", "minutes": MINUTES}
AI_POINTS = [
    {"employee": "Kiran", "hq": "Indore", "summary": "Strong call average.", "action_items": [],
     "concerns": [], "sentiment": "positive"},
    {"employee": "meena ", "hq": "Indore", "summary": "Calls below target.",
     "action_items": ["Raise calls to 8 a day"], "concerns": ["Low calls"], "sentiment": "concern"},
    {"employee": "  ", "hq": "", "summary": "no name", "action_items": [], "concerns": [], "sentiment": "neutral"},
]


@pytest.fixture
def api(monkeypatch):
    mongomock_motor = pytest.importorskip("mongomock_motor")
    from fastapi.testclient import TestClient

    db = mongomock_motor.AsyncMongoMockClient()["surishi_test"]
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server.app.router, "on_startup", [])
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    calls = []

    async def fake_ai(meeting, roster):
        calls.append((meeting, roster))
        return AI_POINTS
    monkeypatch.setattr(server, "ai_extract_meeting", fake_ai)

    def add_user(role, uid=None):
        user = {"id": uid or f"u-{role}", "name": role, "email": f"{uid or role}@test.local", "role": role}
        asyncio.run(db.users.insert_one(dict(user)))
        return {"Authorization": f"Bearer {server.create_token(user)}"}

    def grant(role, feats):
        asyncio.run(db.app_meta.update_one({"key": "feature_permissions"},
                                           {"$set": {"key": "feature_permissions", "value": {role: feats}}},
                                           upsert=True))

    with TestClient(server.app) as client:
        client.db, client.add_user, client.grant, client.ai_calls = db, add_user, grant, calls
        yield client


def upload_reviews(api, head):
    wb = Workbook()
    ws = wb.active
    ws.append(["Month", "Employee Name", "Designation", "HQ", "Sales", "CTC", "Expenses",
               "Days Present", "Hours Worked", "Doctor Calls"])
    ws.append(["2026-09", "Kiran", "KAM", "Indore", 450000, 35000, 12000, 24, 192, 192])
    ws.append(["2026-09", "Meena", "KAM", "Indore", 300000, 30000, 10000, 20, 160, 100])
    buf = io.BytesIO()
    wb.save(buf)
    r = api.post("/api/reviews/upload", headers=head, files={"file": (
        "r.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert r.status_code == 200, r.text


def test_post_runs_ai_and_stores_points(api):
    head = api.add_user("chairman")
    upload_reviews(api, head)
    r = api.post("/api/meetings", headers=head, json=MEETING)
    assert r.status_code == 200, r.text
    data = api.get("/api/meetings?month=2026-09", headers=head).json()
    m = data["meetings"][0]
    assert m["ai_status"] == "done" and m["can_delete"] is True
    assert [p["employee"] for p in m["ai_points"]] == ["Kiran", "meena"]  # blank name dropped
    meeting, roster = api.ai_calls[0]
    assert meeting["minutes"] == MINUTES and {x["name"] for x in roster} == {"Kiran", "Meena"}
    assert data["ai_configured"] is True and "Indore" in data["options"]["hq"]


def test_points_show_in_employee_review(api):
    head = api.add_user("chairman")
    upload_reviews(api, head)
    api.post("/api/meetings", headers=head, json=MEETING)
    emps = {e["name"]: e for e in api.get("/api/reviews", headers=head).json()["employees"]}
    assert emps["Meena"]["meeting_notes"][0]["action_items"] == ["Raise calls to 8 a day"]
    assert emps["Meena"]["meeting_notes"][0]["meeting"] == "HQ: Indore"
    assert emps["Kiran"]["meeting_notes"][0]["sentiment"] == "positive"


@pytest.mark.parametrize("role", ["ceo", "hr"])
def test_ceo_and_hr_can_post_and_see(api, role):
    upload_reviews(api, api.add_user("chairman"))
    api.grant(role, ["reviews"])
    hdr = api.add_user(role)
    assert api.post("/api/meetings", headers=hdr, json={**MEETING, "level": "team", "name": "Rahul (BM)"}).status_code == 200
    data = api.get("/api/meetings?month=2026-09", headers=hdr).json()
    assert data["meetings"][0]["level"] == "team"
    reviews = api.get("/api/reviews", headers=hdr).json()
    assert reviews["show_meeting_notes"] is True
    assert any(e["meeting_notes"] for e in reviews["employees"])


@pytest.mark.parametrize("role", sorted(set(server.ROLES) - server.MEETING_ROLES))
def test_everyone_else_refused(api, role):
    hdr = api.add_user(role)
    assert api.get("/api/meetings", headers=hdr).status_code == 403
    assert api.post("/api/meetings", headers=hdr, json=MEETING).status_code == 403


def test_others_see_no_notes_in_review(api):
    head = api.add_user("chairman")
    upload_reviews(api, head)
    api.post("/api/meetings", headers=head, json=MEETING)
    api.grant("marketing_head", ["reviews"])
    data = api.get("/api/reviews", headers=api.add_user("marketing_head")).json()
    assert "show_meeting_notes" not in data
    assert all("meeting_notes" not in e for e in data["employees"])


def test_hr_is_a_role(api):
    assert "hr" in server.ROLES
    assert api.get("/api/meetings").status_code in (401, 403)


def test_delete_rules(api):
    hr = api.add_user("hr", "hr-1")
    ceo = api.add_user("ceo", "ceo-1")
    mid = api.post("/api/meetings", headers=hr, json=MEETING).json()["id"]
    assert api.delete(f"/api/meetings/{mid}", headers=ceo).status_code == 403  # not theirs
    assert api.delete(f"/api/meetings/{mid}", headers=hr).status_code == 200
    mid = api.post("/api/meetings", headers=hr, json=MEETING).json()["id"]
    assert api.delete(f"/api/meetings/{mid}", headers=api.add_user("chairman")).status_code == 200


def test_bad_input(api):
    head = api.add_user("chairman")
    assert api.post("/api/meetings", headers=head, json={**MEETING, "level": "zone"}).status_code == 422
    assert api.post("/api/meetings", headers=head, json={**MEETING, "month": "Sep"}).status_code == 422
    assert api.post("/api/meetings", headers=head, json={**MEETING, "minutes": "short"}).status_code == 422


def test_ai_failure_keeps_minutes(api, monkeypatch):
    async def broken(meeting, roster):
        raise RuntimeError("AI down")
    monkeypatch.setattr(server, "ai_extract_meeting", broken)
    head = api.add_user("chairman")
    api.post("/api/meetings", headers=head, json=MEETING)
    m = api.get("/api/meetings?month=2026-09", headers=head).json()["meetings"][0]
    assert m["ai_status"] == "failed" and m["ai_error"] == "AI down" and m["minutes"] == MINUTES
    # Re-run once it works again
    monkeypatch.setattr(server, "ai_extract_meeting", lambda *a: _ok())
    assert api.post(f"/api/meetings/{m['id']}/analyse", headers=head).status_code == 200
    assert api.get("/api/meetings?month=2026-09", headers=head).json()["meetings"][0]["ai_status"] == "done"


async def _ok():
    return AI_POINTS[:1]


def test_no_api_key(api, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    head = api.add_user("chairman")
    api.post("/api/meetings", headers=head, json=MEETING)
    data = api.get("/api/meetings?month=2026-09", headers=head).json()
    assert data["ai_configured"] is False and data["meetings"][0]["ai_status"] == "not_configured"


def test_ai_request_shape(monkeypatch):
    """The real ai_extract_meeting sends the minutes with a JSON schema and reads the reply."""
    import json
    import anthropic
    sent = {}

    class Block:
        type = "text"
        text = json.dumps({"employees": AI_POINTS[:1]})

    class Resp:
        stop_reason = "end_turn"
        content = [Block()]

    class FakeMessages:
        async def create(self, **kw):
            sent.update(kw)
            return Resp()

    class FakeClient:
        def __init__(self, *a, **k):
            self.beta = type("B", (), {"messages": FakeMessages()})()

    monkeypatch.setattr(anthropic, "AsyncAnthropic", FakeClient)
    out = asyncio.run(server.ai_extract_meeting(
        {**MEETING, "minutes": MINUTES}, [{"name": "Kiran", "designation": "KAM", "hq": "Indore"}]))
    assert out == AI_POINTS[:1]
    assert sent["model"] == "claude-opus-5-5"
    assert sent["output_config"]["format"]["type"] == "json_schema"
    assert "<minutes>" in sent["messages"][0]["content"] and "Kiran (KAM, HQ: Indore)" in sent["messages"][0]["content"]
