"""About Surishi (company profile) page: every signed-in user reads it,
only the chairman edits it.

    cd backend && pytest tests/test_company.py
"""
import asyncio
import os
import sys
from pathlib import Path

import pytest

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-company-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402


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
        client.add_user = add_user
        yield client


PROFILE = {
    "name": "Surishi Pharmaceuticals", "tagline": "Caring for health", "about": "About text",
    "mission": "Mission text", "vision": "Vision text", "founded": "2015",
    "address": "Indore, MP", "phone": "+91 00000 00000", "email": "info@example.com",
    "website": "https://surishi.in", "brands": ["Brand A", " Brand B ", "", "Brand A"],
    "leadership": [{"name": "A. Person", "title": "Chairman"}, {"name": "  ", "title": "x"}],
}


def test_default_profile_for_any_user(api):
    data = api.get("/api/company", headers=api.add_user("kam")).json()
    assert data["name"] == "Surishi Pharmaceuticals" and data["website"] == "https://surishi.in"
    assert data["tagline"] == "Rooted in Research, Powered by Patents" and "MITOV" in data["brands"]
    assert data["leadership"][0]["title"] == "Founder" and data["can_edit"] is False


def test_needs_login(api):
    assert api.get("/api/company").status_code in (401, 403)


def test_chairman_edits_everyone_sees(api):
    head = api.add_user("chairman")
    r = api.put("/api/company", headers=head, json=PROFILE)
    assert r.status_code == 200, r.text
    assert r.json()["brands"] == ["Brand A", "Brand B"]
    assert r.json()["leadership"] == [{"name": "A. Person", "title": "Chairman"}]
    data = api.get("/api/company", headers=api.add_user("business_manager")).json()
    assert data["tagline"] == "Caring for health" and data["founded"] == "2015"
    assert data["updated_by"] == "chairman" and data["can_edit"] is False
    assert api.get("/api/company", headers=head).json()["can_edit"] is True


@pytest.mark.parametrize("role", sorted(set(server.ROLES) - {"chairman"}))
def test_only_chairman_edits(api, role):
    assert api.put("/api/company", headers=api.add_user(role), json=PROFILE).status_code == 403


@pytest.mark.parametrize("body", [{**PROFILE, "name": ""}, {**PROFILE, "name": "   "}, {**PROFILE, "about": "x" * 5001}])
def test_bad_profile_rejected(api, body):
    assert api.put("/api/company", headers=api.add_user("chairman"), json=body).status_code == 422


PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def up(api, hdr, content, name="Surishi Profile.pdf"):
    return api.post("/api/company/brochure", headers=hdr, files={"file": (name, content, "application/pdf")})


def test_brochure_upload_view_delete(api):
    head = api.add_user("chairman")
    assert api.get("/api/company", headers=head).json()["brochure"] is None
    r = up(api, head, PDF)
    assert r.status_code == 200, r.text
    assert r.json()["filename"] == "Surishi Profile.pdf" and r.json()["size"] == len(PDF)
    kam = api.add_user("kam")
    info = api.get("/api/company", headers=kam).json()["brochure"]
    assert info["filename"] == "Surishi Profile.pdf" and "data" not in info
    r = api.get("/api/company/brochure", headers=kam)
    assert r.status_code == 200 and r.content == PDF and r.headers["content-type"] == "application/pdf"
    assert api.delete("/api/company/brochure", headers=kam).status_code == 403
    assert api.delete("/api/company/brochure", headers=head).status_code == 200
    assert api.get("/api/company/brochure", headers=kam).status_code == 404


def test_brochure_replaced_by_new_upload(api):
    head = api.add_user("chairman")
    up(api, head, PDF, "old.pdf")
    up(api, head, PDF + b"x", "new.pdf")
    assert api.get("/api/company", headers=head).json()["brochure"]["filename"] == "new.pdf"


def test_brochure_rules(api):
    head = api.add_user("chairman")
    assert up(api, head, b"not a pdf", "x.pdf").status_code == 400
    assert up(api, head, PDF + b"0" * server.BROCHURE_MAX_BYTES).status_code == 413
    assert up(api, api.add_user("ceo"), PDF).status_code == 403
    assert api.get("/api/company/brochure").status_code in (401, 403)
