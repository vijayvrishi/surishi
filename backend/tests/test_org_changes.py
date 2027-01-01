"""Staff changes (salary sheet): new joiners and replacements update only the
person in a post; HQs, posts and the reporting line stay; earlier months keep
who held the post then."""
import asyncio
import os
import sys
from pathlib import Path

from openpyxl import Workbook

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "surishi_test")
os.environ.setdefault("JWT_SECRET", "test-secret-for-pnl-tests-only-0123456789")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402
from test_org_pnl import api, post_file  # noqa: E402,F401

ORG = [  # hq, kam, abm, bm, agm, gm
    ("Kanpur 1", "Rishabh", "Vacant", "Indresh Pandey", "Vicky Kapoor", "S B Mishra"),
    ("Kanpur 2", "Shobhit", "Vacant", "Indresh Pandey", "Vicky Kapoor", "S B Mishra"),
    ("Etawah", "Vacant", "Vacant", "Indresh Pandey", "Vicky Kapoor", "S B Mishra"),
    ("Varanasi 1", "Shubham", "Ashish Tiwari", "Indresh Pandey", "Vicky Kapoor", "S B Mishra"),
    ("Varanasi 2", "Vacant", "Ashish Tiwari", "Indresh Pandey", "Vicky Kapoor", "S B Mishra"),
    ("Jaipur 1", "Dheeraj", "Vacant", "Sumit Kapoor", "Vicky Kapoor", "S B Mishra"),
]


def sheet(rows, title="Jan 2027"):
    wb = Workbook()
    ws = wb.active
    ws.title = title
    for r in rows:
        ws.append(list(r))
    return wb


def seed(api):
    head = api.add_user("chairman")
    wb = sheet([("Name of HQ", "Name of KAM", "ABM/BM", "BM/Sr BM", "AGM", "GM")] + ORG, "Org")
    assert post_file(api, "/api/org/upload", head, wb).status_code == 200
    return head


class TestParse:
    def test_levels(self):
        lv = server.org_level_of
        assert [lv(x) for x in ("BE", "KAM", "ABM", "Area Business Manager", "Sr. BM", "Senior Business Manager",
                                "BM", "AGM", "GM", "General Manager", "Accountant")] == \
            ["kam", "kam", "abm", "abm", "bm", "bm", "bm?", "agm", "gm", "gm", None]

    def test_only_marked_rows_and_replaces_in_remarks(self):
        ws = sheet([("S.No", "Employee Name", "Designation", "HQ", "Salary", "Remarks"),
                    (1, "Rishabh", "BE", "Kanpur 1", 20000, None),
                    (2, "Vivek", "BE", "Etawah", 18000, "New Joining"),
                    (3, "Arun", "BE", "Kanpur 2", 18000, "Replacement of Shobhit"),
                    (4, "Shubham", "BE", "Varanasi 1", 18000, "Left")]).active
        got, markers = server.parse_org_changes_sheet(ws, "2027-01")
        assert markers
        assert [(c["name"], c["kind"], c["replaces"]) for c in got] == \
            [("Vivek", "new", None), ("Arun", "replacement", "Shobhit"), ("Shubham", "left", None)]


class TestUpload:
    def test_changes_keep_structure_and_history(self, api):
        head = seed(api)
        wb = sheet([("Employee Name", "Designation", "HQ", "Type", "In place of"),
                    ("Vivek", "BE", "Etawah", "New", None),
                    ("Arun", "BE", "Kanpur 2", "Replacement", "Shobhit"),
                    ("Rakesh Verma", "ABM", "Kanpur 1", "New", None),          # fills the vacant ABM post
                    ("Manoj Singh", "Sr BM", "Lucknow", "Replacement", "Indresh Pandey"),
                    ("Shubham", "BE", "Varanasi 1", "Left", None),
                    ("Dheeraj", "BE", "Jaipur 1", "New", None),                 # already there
                    ("Someone", "BE", "Nowhere", "New", None)])
        r = post_file(api, "/api/org/changes", head, wb, "Salary Jan 2027.xlsx")
        assert r.status_code == 200, r.text
        body = r.json()
        assert len(body["applied"]) == 5 and len(body["unchanged"]) == 1 and len(body["skipped"]) == 1
        rows = {x["hq"]: x for x in api.get("/api/org", headers=head).json()["rows"]}
        assert rows["Etawah"]["kam"] == "Vivek" and rows["Kanpur 2"]["kam"] == "Arun"
        assert rows["Varanasi 1"]["kam"] == "Vacant"
        # the vacant ABM post covered Kanpur 1, Kanpur 2 and Etawah (same seniors); Jaipur's stays vacant
        assert [rows[h]["abm"] for h in ("Kanpur 1", "Kanpur 2", "Etawah", "Varanasi 1", "Jaipur 1")] == \
            ["Rakesh Verma", "Rakesh Verma", "Rakesh Verma", "Ashish Tiwari", "Vacant"]
        assert {rows[h]["bm"] for h in rows if h != "Jaipur 1"} == {"Manoj Singh"}
        assert all(rows[h]["agm"] == "Vicky Kapoor" and rows[h]["gm"] == "S B Mishra" for h in rows)
        # December still has the old people; January on has the new
        dec = {x["hq"]: x for x in asyncio.run(server.org_rows_for("2026-12"))}
        assert dec["Kanpur 2"]["kam"] == "Shobhit" and dec["Etawah"]["abm"] == "Vacant"
        assert dec["Varanasi 2"]["bm"] == "Indresh Pandey" and dec["Varanasi 1"]["kam"] == "Shubham"
        jan = {x["hq"]: x for x in asyncio.run(server.org_rows_for("2027-01"))}
        assert jan["Kanpur 2"]["kam"] == "Arun"
        # uploading again changes nothing
        again = post_file(api, "/api/org/changes", head, wb, "Salary Jan 2027.xlsx").json()
        assert len(again["applied"]) == 0

    def test_full_salary_list_without_markers(self, api):
        head = seed(api)
        wb = sheet([("Employee Name", "Designation", "HQ", "Salary"),
                    ("Rishab", "BE", "Kanpur 1", 1), ("Arun", "BE", "Kanpur 2", 1), ("Dheeraj", "BE", "Jaipur 1", 1)])
        body = post_file(api, "/api/org/changes", head, wb).json()
        assert [(a["new"], a["was"]) for a in body["applied"]] == [("Arun", "Shobhit")]  # "Rishab" ~ Rishabh

    def test_only_user_managers(self, api):
        seed(api)
        kam = api.add_user("kam")
        assert post_file(api, "/api/org/changes", kam, sheet([("Employee Name", "HQ")])).status_code == 403
