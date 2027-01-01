# Surishi Pharmaceuticals — Employee Review Management App: Specification

Live at **https://app.surishi.in** · Repo: `vijayvrishi/surishi` · API spec: `backend/openapi.json` (Swagger UI at `/docs`)

## 1. Overview

Web application for Surishi Pharmaceuticals (surishi.in) that replaces a monthly
Excel-driven process for marketing execution: task assignment and tracking,
sales collection vs targets, brand/territory/management performance analytics,
and periodic reporting with PDF export.

## 2. Users & Roles

Ten roles, JWT email+password auth. All demo accounts seeded on backend startup
(see `memory/test_credentials.md`).

| Role | Admin* | User management |
|---|---|---|
| chairman | ✅ | ✅ (exclusive) |
| marketing_head | ✅ | — |
| marketing_deputy_head | ✅ | — |
| product_executive, general_manager, ceo, agm, business_manager, kam, hr | — | — |

*Admin = upload Excel sheets, create/delete tasks. The **CEO** can also create
tasks and upload task sheets (not delete tasks or upload performance sheets).

- **Seniority / task visibility**: chairman > CEO > GM > marketing head = AGM >
  marketing deputy head = HR > business manager > product executive > KAM
  (`ROLE_RANK` in `server.py`). A task assigned to a role (its Role/Assignee
  text, e.g. "GM", "AGM / BM") is hidden from users junior to that role — in
  the task list, task detail, dashboard, reports and filters. Tasks with no
  recognisable role (people, HQs, blank) are visible to everyone; the chairman
  and a task's creator always see it.
- Any user: view visible tasks and performance data, update task status, enter
  collected amounts, attach photos, change own password.
- Chairman only: change any user's role/name/HQ, reset passwords, delete users
  (self-delete blocked), approve/reject new registrations.

### 2.1 Registration approval

New self-service sign-ups no longer auto-activate. `POST /api/auth/register`
creates the account with `status: "pending"` and the requested role, but
returns only a confirmation message — no token. Login is blocked with 403
("pending Admin approval") while `status == "pending"`, and pending accounts
are excluded from `GET /api/users`. The chairman reviews requests on the
Users & Access screen (`GET /api/admin/pending-users`) and either:
- **Approves** (`POST /api/admin/pending-users/{id}/approve`, body
  `{role, hq}`) — the chairman confirms or overrides the requested
  designation before the account is set to `status: "approved"` and can log
  in; or
- **Rejects** (`DELETE /api/admin/pending-users/{id}`) — the pending account
  is deleted outright.

Only the chairman can assign or change a user's designation, either at
approval time or later via the existing `PATCH /api/admin/users/{id}`.
Accounts created before this feature shipped have no `status` field and are
treated as already-approved — the chairman may need to manually correct any
that were self-registered with an unauthorized role, since this system only
prevents that from happening going forward.

## 3. Functional Modules

### 3.1 Authentication
- Register (name, email, password ≥6 chars, role picker, optional HQ) and login.
- JWT (HS256, 7-day expiry) returned as `access_token` with public user object.
- Change own password; chairman can reset any password.
- Forgot password (admin-mediated): "Forgot password?" on the login screen files
  a reset request (same generic response whether or not the email exists, to
  avoid leaking accounts). Chairman sees pending requests at the top of the
  Users screen and resets from there; completing a reset auto-clears the
  request. No email service is involved.

### 3.2 Tasks
> **The Tasks page has been replaced by Employee Review (§3.9).** Task
> records, the task API and task uploads remain, and the Dashboard and
> Reports still show tasks; a task opened from either (`/tasks/:id`) is
> visible to roles that see the Dashboard or Reports. `/tasks` now redirects
> to `/reviews`.

Fields: title, description, assignee, role, HQ, frequency (bucket:
`daily|weekly|monthly|quarterly|yearly|ongoing|scheduled|other` plus the
original free-text `frequency_label`, e.g. "Per CME schedule"),
`activity_category` (free-text functional grouping, e.g. "CME planning",
"Collections"), category (`task|sales_collection|target`, auto-derived from
the activity grouping), activity head (`company|scientific_inputs|engagement`),
start/due/reporting-due dates, target amount, collected amount, status
(`pending|in_progress|completed`), photos (≤10, base64 ≤4 MB each), derived
`month` from due date.

Recurring tasks with no explicit date are anchored to the first day of the
concerned period (monthly → 1st of month, quarterly → 1st of quarter, etc.)
so they appear in period-scoped dashboards and reports; non-periodic
frequencies (ongoing / as-scheduled) stay undated.

- List with filters: frequency, status, HQ, category, head, assignee, role,
  period (`week|month|quarter`), free-text title search.
- Detail view: all fields, status chips, collected-amount entry for sales
  items, photo gallery (upload/fullscreen/delete).
- **Per-assignee completion**: a task can list multiple participants
  (`units` — e.g. the BM/GM of each HQ). Each participant marks their own
  status via `PATCH /tasks/{id}/completion`; the overall task status is
  **derived** and only becomes "completed" when every participant has
  completed it. The detail page shows a completion donut/progress graph and a
  per-assignee breakdown; the task list shows an "X/N" completion count.
  Tasks with no `units` keep the simple single-status behaviour. Participants
  can be entered on the create form or via an "Assignees"/"HQ List" Excel
  column.
- Admin: manual create, delete.
- **Excel bulk upload** (admin): `.xlsx/.xlsm`; the header row is auto-located
  (a title/banner row above the headers is fine), and columns are matched
  flexibly (e.g. "Task Name"/"Activity" → title, "Start / Due Date"/"Deadline"
  /"Timeline" → due date, "Category"/"Activity Area" → activity_category); rows
  missing a task name are reported back as skipped with row numbers. Verified
  against the production task sheet (Assignee, Task Name, Description, Frequency,
  Start / Due Date, Category, Reporting Due Date).
- **Monthly activity plan upload — the standard task sheet format** (e.g.
  `oct_plan_1.xlsx`): sheets "DAILY COMMUNICATION FOR <MON><YY>" (Date / Brand /
  WhatsApp Communication), "ACTIVITY PLANNER <MON><YY>" (WEEK N blocks of
  label/value rows; extra columns = variants) and "REQUIREMENT" (input →
  allocation per MR). Uploads through the same endpoint and becomes tasks: one
  per day's doctor WhatsApp message (dated), one per weekly activity drive
  (Week N → days 1–7, 8–14, …; the last week runs to month end; non-week blocks
  like "Extra for Supreg" span the month; full playbook in the description),
  and one "Arrange inputs" task per requirement section. The month comes from
  the daily sheet's dates. Plan tasks carry `plan_month`; re-uploading a
  month's plan replaces only that month's plan tasks, carrying over status,
  per-assignee completion, collected amount and photos for tasks with the same
  title + due date.
- **Replace Task Sheet**: every task carries a `source` (`manual` — created
  in-app — or `sheet` — from an Excel upload or the initial seed). Uploading
  with `POST /api/tasks/upload?replace=true` deletes all existing
  `source: "sheet"` tasks before inserting the new file's rows, so re-uploading
  an updated sheet replaces it instead of appending duplicates; tasks created
  manually in-app (and their status/photos) are never touched. Guarded so a
  file with zero valid rows is rejected with 400 rather than wiping existing
  data. Response includes `replaced_count`. The upload modal on the Tasks
  screen exposes this as a "Replace existing task sheet" checkbox.

### 3.3 Dashboard
Header with the company name and tagline (from the company profile) and a
link to About Surishi. For users with the Employee Review feature: the latest
review month's summary (employees, low performers, total sales (chairman only), average doctor
calls and hours per day against the minimums, average TP deviation) and up to
5 low performers with their reasons, linking to `/reviews`. Below that, when
any tasks exist: current-month task KPIs, sales collected vs target, today's
focus list and the 5 most recent tasks.

### 3.4 Reports
Built from the **Employee Review** sheet (the task-based report was retired
with the Tasks page). Month chips pick the review month (latest by default).
- Summary cards: employees, low performers, total sales (chairman only),
  average calls and hours per day against the minimums, average TP deviation.
- Month-on-month trend (up to 6 months): line chart of average calls, hours
  and low performers, plus a table with sales (chairman only), sales as % of
  CTC + expenses and TP deviation.
- **HQ-wise** and **designation-wise** tables: employees, low performers,
  sales and CTC + expenses (chairman only), sales % of cost, average calls,
  hours and TP deviation. Weak figures are shown in red.
- Low performers with their reasons.
- **Employee P&L** (only for those who can see Profit & Loss): counts in
  profit / loss, the most profitable 5 and the biggest 5 losses; CEO, GM and
  Marketing Head see the profit figure only, as on the P&L page.
- **Review meetings** (only for those who can see Review Meetings): meetings
  posted that month by level, employees discussed, sentiment counts and the
  concerns and action items the AI picked out.
- **PDF** (`reportlab`) and **Excel** downloads of the same sections, with the
  same hiding rules; the PDF ends with the latest Performance data (brand
  table, MoM growth, territory regions, management KPIs).

Access: the Reports feature **and** the Employee Review feature (the report
shows employee figures, so it follows Employee Review's access too).

### 3.5 Performance Module
Separate Excel upload (admin) that auto-detects one of three sheet formats and
parses **all month-named tabs** in the workbook (re-upload replaces that
month's data — idempotent). The month comes from, in order: the dates heading
the sheet's week columns (e.g. 05-12-2026), a month named in the title row
("Brand Performance-Sep"), the tab name — so a title left over from last
month's copy ("Nov Sec Status" on the December sheet) does not misfile it.

**Weekly columns are cumulative month-to-date** ("Sec till 7th", "till 14th",
…). Sales for the month = the sheet's current week (the last week column with
any figures); a row blank in that week counts as 0 there. Achievement % =
that ÷ target — matching the sheets' own Achievement % column. Management
metrics with a blank TOTAL use the latest week.

1. **Brand Performance** — brand, target, W1–W4 sales, computed achievement %,
   top/lowest territory. A brand keeps one line across renames: bracketed new
   names and the old "Nano Shot" pack name are ignored when matching
   ("FERO-XT" = "FERO-XT (RICHFER)"); the newest name is shown.
2. **Territory Performance** — region → HQ rows with BE/KAM name, DOJ, target,
   weekly secondary sales, achievement %. Region / zone labels are read both
   ways: a label heads the rows below it, except that it names the rows
   **above** it when it is one of their HQs ("Indore Region" after Indore), or
   when it is the last label / carries subtotal figures and those rows have no
   heading of their own. Rows after a "Total" with no label stay in the region
   before (Ayodhya after the Lucknow total). "Total", "All India" and a zone
   subtotal straight after a Total are never territories or regions.
   Months where the KAM name and HQ columns are swapped are put back the
   newest month's way round (checked against months already stored too).
3. **Management Dashboard** — primary/secondary sales, run rate, active
   doctors, new prescribers (weekly + total), weekly top/lowest brand and
   strong/weak territory.

**Totals are always worked out from the rows** (territory target / sales by
region and All India, brand total and share), never read from the sheet's
Total rows, so sheets that leave totals blank still add up.

**Comparisons.** Each month is compared with the previous month. While a month
is still running (its current week is before week 4), the comparison is with
the previous month **at the same week**, so "Dec to week 1" is set against
"Nov to week 1", not the whole of November. Employees are matched across
months by name + region (HQ spellings drift); vacant HQs count towards target
but are left out of the employee list.

**Page** (`GET /api/performance/overview?month=`): month chips, a note when the
month is still running, and four tabs —
- **Company**: secondary sales vs target with achievement, primary sales,
  active doctors, new prescribers (each with ▲/▼ change), field force,
  highlights; this month's cumulative secondary sales week by week against the
  previous month and the target line; month-on-month secondary + primary bars
  with the target line and % achieved over each bar (with a table view);
  active doctors and new prescribers month on month.
- **Brands**: total, top brand, biggest rise; this month vs previous month
  (same week) bars per brand; table with change, share, top / low territory and
  a total row; any brand month on month; brand × month table with totals.
- **Employees**: All-India sales / target / achievement, BE/KAM count, HQs,
  vacancies, number at or above target; searchable, region-filtered, sortable
  table with achievement bars and change; clicking a person shows their
  month-on-month sales against target.
- **Regions**: % of target achieved by region (100% reference line); table
  with an All-India total row; any region month on month against target.

Charts use one colour per meaning (blue = this month / sales, orange = previous
month, green = primary sales, grey dashed = target), one y-axis each, a legend
and value labels, and every change is shown with ▲/▼ as well as colour.

### 3.6 Profile & User Management
Profile: user info, admin shortcuts, change password, logout.
Users & Access screen (chairman): edit role/name/HQ, reset password, delete;
plus **Feature Access** and a Danger Zone (clear all data).

### 3.7 Feature Access (chairman-controlled RBAC)
The chairman decides, per role, which pages (Dashboard, Employee Review,
Performance, Reports, Profit & Loss, Review Meetings, About Surishi) each role can see, via a role × feature checkbox matrix on the Users &
Access screen (`GET/PUT /api/admin/permissions`). Profile is always visible;
Users & Access is chairman-only; the chairman always has full access. Access is
enforced on the **backend** — the relevant endpoints are gated with a
`require_feature(...)` dependency returning 403 — and reflected in the UI: the
sidebar hides disallowed features and direct navigation to a hidden route
redirects to the user's first allowed screen. Each client reads its own allowed
set from `GET /api/me/features`. Defaults to all-on for every role except
**Employee Review, which is off for every role until the chairman turns it
on** (`FEATURES_DEFAULT_OFF`), because it shows each employee's sales and CTC.

Some pages can only ever go to certain roles (`FEATURE_ROLE_LIMITS`): Profit &
Loss to the CEO, General Manager and Marketing Head; Review Meetings to the
CEO and HR. Other roles show "—" in the matrix and the server drops those
pages if sent. Within those roles they start switched on, matching the
earlier fixed rules, and the chairman can switch them off. A saved matrix
records the pages it covered (`features_known`); a page added later starts at
its default for every role instead of being off.

**Profit is the chairman's only.** Profit / loss, margin, collection, expenditure, COGS, CTC and expenses — the figures profit is worked out from — are shown to the chairman only, everywhere: the P&L page (other P&L roles see the HQ, team, state, zone and employee names in name order with the figure cells blank, no chart or loss count), the report and dashboard (no Employee P&L section, no Sales % of Cost), Employee Review (CTC + expenses blank), My Scorecard (sales only) and the AI review notes (no cost given to the AI). Sales from the performance sheets stay visible as before.

### 3.8 Profit & Loss
Monthly P&L for every **HQ**, rolled up by **BM / ABM team**, **state**,
**AGM zone** and the **company** as a whole.

- **Income** = collection.
- **Expenditure** = CTC (salary) + expenses + **COGS**, where COGS is a flat
  **40% of sales** (`COGS_RATE` in `server.py`).
- **Company overheads** — **admin CTC**, **admin expenses** and **marketing
  expenses** — belong to no HQ, so they are added to the **company total's**
  expenditure only; HQ, team, state and zone figures leave them out. The
  company card also shows the HQ profit before these overheads.
- **Profit / loss** = income − expenditure; **margin** = profit ÷ collection.

Data comes from a P&L Excel upload (chairman) — one row per HQ with columns
Month, HQ, KAM, BM/ABM, AGM, General Manager, State, AGM Zone, CTC, Expenses,
Sales, Collection
(`GET /api/pnl/template` downloads a blank sheet). Headers are matched
flexibly ("CTC (Salary)", "BM / ABM Name", "Zone", "Net Sales (₹)" …);
columns the app computes itself (COGS, profit, margin, targets) are ignored.
With no Month column the month comes from the sheet or file name. Several
rows for the same HQ and month (e.g. one per employee) are added up, and
"Total" rows are skipped. Re-uploading a month replaces it. An HQ with no
Sales figure takes its secondary sales from that month's Territory
Performance sheet, and the screen says which HQs that applied to.

**Names.** Each HQ row carries its KAM, BM/ABM, AGM and General Manager
names. An HQ with several KAMs (several rows) keeps them all. Every level
shows the names that are the same for the whole group (e.g. a BM/ABM team's
AGM and GM), and CEO / GM / Marketing Head see these names too. A sheet with
an AGM column but no AGM Zone column groups the AGM Zone tab by AGM.

**Admin office staff.** Employee name, department, designation and CTC per
month — from an "Admin Staff" sheet in the upload (Month, Employee Name,
Department, Designation, CTC; a sheet with no HQ column) or typed in on the
screen. Shown to the chairman only, grouped by department with department
CTC totals. When any listed employee has a CTC, **Admin CTC is their CTCs
added up**; otherwise the Admin CTC figure given on its own is used. An
upload replaces a month's staff list only if it has one.

Company overheads come from Admin CTC / Admin Expenses / Marketing Expenses
columns anywhere in the upload (the template has a "Company Overheads" sheet:
Month, Admin CTC, Admin Expenses, Marketing Expenses), summed per month, or
are typed in by the chairman on the screen ("Edit Admin Staff & Costs",
`PUT /api/pnl/overheads`, which also takes `admin_staff`). They are stored
per month, with the staff list, in `pnl_overheads`. An
upload replaces a month's overheads only if it has those columns.

**Employee P&L.** The Employee tab works out each employee's P&L from that
month's Employee Review sheet (§3.9), the same way as an HQ's: collection −
(CTC + expenses + COGS at 40% of sales). An employee with no Collection
figure is measured on sales instead, and the screen marks it (*). Employees
with no sales, collection, CTC or expense figures are left out. These rows
are separate from the HQ sheet, so they do not change the company total. A
month with only an Employee Review sheet still appears in the P&L month list.

**Organogram and team P&L.** The chairman uploads the organogram from the P&L
screen ("Upload Organogram", `POST /api/org/upload`): one row per HQ with
Name of HQ, Name of KAM, ABM/BM, BM/Sr BM, AGM and GM columns (a second
"AGM" column is read as GM). A manager may sit in one merged cell across
their team's rows; an empty merged block means nobody at that level (the
team reports to the next level up) and "Vacant" marks an open post. A sheet
without merged cells repeats each manager down the rows until the next name.
The organogram is not month-wise; each upload replaces it (collection
`org_chart`, upload details in `app_meta` key `org_chart`; `GET /api/org`
returns it for the "View Organogram" table).

With an organogram, the Employee tab rolls figures up along it:
- each person is matched to their row in the month's Employee Review sheet:
  a KAM by HQ first (by name among several rows at one HQ), then by name; a
  manager by name. Exact names match first, then a first name with initials
  or the start of the name ("Sunil Y" ~ "Sunil Yadav"), then a near spelling
  ("Ajay Srivastva" ~ "Ajay Srivastava"). Each review row is used once;
- a KAM's P&L is their own figures for their HQ;
- a manager's CTC and expenses are their own plus those of everyone under
  them (every level down to the KAMs); their sales and collection are those
  of every HQ under them, taken from the KAMs' rows (a manager's own Sales
  figure is not counted again). An HQ whose KAM has no figures (or is
  vacant) takes its sales from the P&L sheet or, failing that, Territory
  Performance; with no collection figure, sales stands in as income (*);
- each row shows the person's level, HQ (KAMs) and who they report to, and
  their team size and HQ count; chips filter by level. Clicking a manager
  (chairman) opens own vs team CTC and expenses, the team list and each HQ's
  sales and collection;
- the organogram decides the whole line. Field staff on the review sheet
  who are not on it (joined since) go under their HQ's managers on the
  organogram, or, for an HQ it does not have, under the P&L sheet's managers
  for that HQ (matched to the organogram's people by name); the chairman sees
  who was placed this way. Office staff are listed on their own figures;
  people on the organogram missing from the review sheet count their own
  CTC and expenses as 0, and the chairman sees them listed above the table;
- names are matched across the sheets allowing for initials ("S B Mishra"),
  reordered or shortened names and near spellings; HQs written differently
  ("Meerut 1", "Meerut 2" vs "MEERUT"; "Vadodra" vs "VADODARA") share the
  P&L sheet's one figure.

**Performance > Employees.** Each BE / KAM's sales week by week (Wk 1-4)
from the performance (territory) sheet and the month's sales till date,
against target. A "Managers (team total)" view adds up each manager's team
from the same sheet (reporting line as in P&L; each territory row once), with
the team list on click; it needs that month's Employee Review sheet.

**Employee targets.** Admins upload each employee's target for the month
from the Performance page ("Upload Targets", `POST /api/performance/targets/upload`;
template at `GET /api/performance/targets/template` with the latest month's
brands as columns): Month, Employee Name, HQ, a column per brand and Total
Target, in ₹ lakhs; a blank total is the brands added up; re-uploading a month
replaces it (collection `employee_targets`). **Staff changes (salary sheet).** P&L → Upload Staff Changes takes the salary sheet's new joiners and replacements (Employee Name, HQ, Designation, and a Type / Remarks column — New, Replacement, Left — or a column naming whom they replace). Only the person in a post changes; HQs, posts and the reporting line stay as on the organogram. A KAM goes to the HQ's vacant post (or replaces the person named, or the HQ's one KAM); a manager replaces the person named wherever they sit at that level, or fills the vacant post at their HQ together with the run of HQs under the same seniors. Each change counts from the sheet's month: earlier months keep the people they had (P&L, reviews and team figures use the organogram as it stood that month). A new organogram upload clears the change history.

The sheet is the chairman's monthly target sheet: H.Q, BE/KAM Name, CSA, brand columns (quantities, kept for reference) and, last, the Total in ₹ lakhs, which alone is the target; manager, team, region, zone and All India subtotal rows are left out; the month comes from the sheet or file name. A target whose name is not on the sales sheet goes, failing that, to a name found at one HQ only, then to the HQ's one remaining row ("HQ target set for …"). Targets can also be HQ-wise: a row with an HQ and a blank or "Vacant" KAM name is that HQ's vacant post, and takes the HQ's vacant row on the territory sheet (one row each); it shows as "Vacant" in the Employees tab and counts in the region and All India targets, not in the BE / KAM count. The uploaded total replaces the
territory sheet's target for that employee and month: Employees tab (marked ●,
brand-wise split in the employee's detail), manager team totals, the All
India target and the Employee Review achievement %. People with a target but
not yet on the sales sheet are listed with their target, and a month with only
targets uploaded so far shows.

**Across the app.** The same team figures are used wherever a manager's
sales and cost appear: in Employee Review (the "sales below CTC + expenses"
check and the sales-vs-cost score use the team's sales against the team's
CTC + expenses, shown as "team of N"), My Scorecard, the AI review notes,
the dashboard's low performers, the report's low performers (with sales %
of cost) and Employee P&L, and the report's designation-wise table (a
manager's team figures, leaving out anyone already inside another listed
manager's team). The company total and the HQ-wise table add each person
once, at their own HQ, on their own figures, so juniors are not counted twice.

HQ rows on the P&L sheet with no KAM, BM/ABM, AGM or GM name take them from
the organogram, so the BM/ABM Team and AGM Zone tabs group correctly.

**Without an organogram** (the usual case) the reporting line comes from the
P&L sheet itself: each HQ row's BM/ABM, AGM and General Manager columns, and
its KAM column, which may list everyone at the HQ ("A, B, C"). Anyone named
as a BM/ABM, AGM or GM anywhere counts as a manager, not a KAM; office staff
(HR, admin, dispatch, marketing, sales support, product executives, by their
Employee Review designation) are left out of the line and listed on their
own figures; "N/A" means nobody at that level, and an AGM's name in the
BM/ABM column means the HQ has no BM/ABM. A senior's sales, collection,
salary and expenses are their juniors' added up, plus their own salary and
expenses. Sales are each KAM's own; collection is the KAM's own when the
review sheet has it, else the HQ's P&L collection shared among its KAMs by
sales, so juniors' collection adds up to their senior's.

Screen (`/pnl`): month chips, company KPI cards (including admin CTC, admin
expenses and marketing expenses), then HQ / BM-ABM Team /
State / AGM Zone / Employee tabs, each with a profit/loss bar chart (losses in red) and a
table of collection, expenditure, profit, margin, CTC, expenses, sales and
COGS, most profitable first.

Access (the "Profit & Loss" switch in Feature Access, which only the CEO, GM
and Marketing Head can have; on for them unless the chairman turns it off):

| Role | Sees |
|---|---|
| Chairman | Everything: company total and every figure at every level; uploads the sheet and the organogram, and downloads the template |
| CEO, General Manager (sales), Marketing Head | The profit/loss amount only (with the KAM, BM/ABM, AGM and GM names), per HQ, BM/ABM team, state, AGM zone and employee (with designation, HQ, level, reports-to and team size; a manager's amount includes their team) — no company total, no margin, and no CTC, expenses, sales, COGS or collection amounts (the API leaves them out; `full: false`) |
| Everyone else | Nothing — the menu item is hidden and the P&L API returns 403 |

### 3.9 Employee Review
Monthly review of each employee, from an uploaded Excel sheet (one row per
employee): Month, Employee Name, Designation, HQ, Sales, Collection, CTC, Expenses, Days
Present, Hours Worked, Doctor Calls, TP Deviated Days. Average columns (Avg
Hours, Avg Calls) may be given instead of totals; an Employee Code column is
optional. Headers are matched flexibly ("No. of Dr. Calls", "No. of days TP
deviated"); a TP Deviation % column is ignored because the app works it out.
With no Month column the month comes from the sheet or file name. "Total"
rows are skipped; re-uploading a month replaces it (`employee_reviews`).

Per employee the app shows sales, CTC + expenses, days present, hours worked
in the month, **average hours per day present**, **average doctor calls per
day present**, TP deviated days and **TP deviation % = TP deviated days ÷
days present**.

**Territory target.** Each employee is matched to their row in that month's
Performance territory sheet (same name, letters only; the HQ decides between
two people of one name) for their target, secondary sales, achievement % and
region. While the territory month is still running the achievement is shown
"to week N" but is not judged.

**Low performer** — any one of:
- average doctor calls below the minimum for their designation (default **6**
  a day);
- average hours below the minimum (default **6** a day);
- sales below the employee's own **CTC + expenses**;
- secondary sales below the minimum **% of territory target** (default
  **60%**), once the month's territory sheet is complete.

A rule is checked only when its figures are in the sheet. Exactly the minimum
meets it. **Minimums per designation**: the chairman sets the defaults and,
optionally, other minimums for each designation (KAM, BM, ABM, …) on Users &
Access ("Employee Review Minimums"; `GET/PUT /api/reviews/rules`, stored in
`app_meta` `review_rules`).

**Score** out of 100, weighted by criterion. Standard weightage: target
achievement 35%, doctor calls 20%, hours 15%, tour plan kept (100 − TP
deviation %) 10%, sales vs cost 10%, **review meeting** 10%. The review
meeting part averages what that month's review meetings said about the
employee (AI sentiment: positive 100, neutral 60, concern 20) and whether last
month's meeting action items were met (met 100, partly 50, not met 0; "can't
tell" not counted); an employee no meeting discussed has no meeting part. The
number shows wherever the score does; the minutes and notes themselves stay
with the chairman, CEO and HR. A weightage saved before this criterion existed
gives it 0 until the chairman changes it. The chairman can change the weightage on
Users & Access ("Employee Review Score Weightage"; it must add up to 100, and a
criterion at 0 is left out of the score but still counts towards low
performer); it is saved with the minimums (`PUT /api/reviews/rules`,
`weights`) and applies everywhere the score is shown. Each part is
0–100 (calls and hours against the minimum, capped at 100); parts with no
figures are left out and the rest re-weighted; achievement counts only once
the territory month is complete. Grade A 85+, B 70+, C 50+, D below 50; a low
performer is graded C at best. **Ranks** by score: overall, within designation
and within HQ.

**Last months**: each employee's score and low/OK for up to 6 months (a small
line in the list), and how many months in a row they have been a low
performer; **2+ months running** is flagged and sorted first.

The page (`/reviews`) lists low performers first (repeat ones first, then
lowest score), with filters All / Low performers / Low 2+ months / Not yet
addressed, sort and search; summary cards (average score, repeat low
performers, low performers addressed, average target achieved). Clicking an
employee opens their score breakdown, last months, managers' remarks and —
for the chairman, CEO and HR — meeting notes, last month's action items and
the AI summary.

**Managers' remarks**: anyone who can see Employee Review can add a remark and
an improvement plan to an employee's month (`review_comments`); the writer or
the chairman can delete it. A low performer with a remark counts as
**addressed**.

**AI (chairman, CEO and HR)**, using the same model and key as Review Meetings,
stored per employee and month in `review_ai`:
- **Were last month's action items met?** The action items the AI picked out of
  last month's review meetings are checked against this month's figures:
  met / partly / not met / can't tell, with the figure used. Runs by itself
  after a review sheet is uploaded (when last month has analysed meetings) and
  on demand (`POST /api/reviews/ai?kind=followups`).
- **Summary per employee**: a short note — summary, strengths, gaps and 1–2
  focus actions for next month — from all their figures, meeting notes,
  follow-ups and remarks (`POST /api/reviews/ai?kind=summaries`).

**My Scorecard** (`/my-review`, feature "my_review", on by default and only for
KAM, BM, AGM, PE and GM): a field employee sees their own review only —
matched by their login name (and HQ when two share a name) — with score,
grade, rank within designation and HQ, what to improve, figures against their
minimums, last months and their manager's remarks (`GET /api/reviews/me`).
Meeting notes, AI notes and other employees' figures are never shown there.

Access: the "Employee Review" feature in the Feature Access matrix (off by
default). Of those who can see it, admins (chairman, marketing head, deputy
head) upload the sheet and download the template. The total-sales figure
(page summary and dashboard) is shown to the chairman only; the API leaves it
out for everyone else.

### 3.11 Review Meetings (minutes of meeting, with AI)

The chairman, CEO and HR post the minutes of each month's review meetings,
held **HQ-wise** or **BM / ABM-wise** (`/meetings`, "Review Meetings" in the
sidebar). Each post has the review month, the HQ or BM / ABM, the meeting date,
attendees and the minutes text (pasted, or loaded from a .txt file).

When minutes are posted, Claude (`claude-opus-5-5`, Anthropic API) reads them
in the background together with that month's Employee Review list. For every
employee the minutes discuss it returns a short summary, the action items or
targets set, the concerns raised and a sentiment (positive / neutral /
concern), as structured JSON. These points show on the meeting, and in
Employee Review as a **Meeting Notes (AI)** column against each employee
(matched by name, for the same month). If the AI step fails or the server has
no API key, the minutes are still saved, and "Run AI again" retries.

Access (`MEETING_ROLES`, and the "Review Meetings" switch in Feature Access,
which only the CEO and HR can have): chairman, CEO and HR post and read
meetings, and only they get the Meeting Notes column in Employee Review (which
itself still needs the Employee Review feature for that role). Everyone else
gets 403 and no notes. Minutes can be deleted by the chairman or whoever posted
them. Stored in `review_meetings`. The API key is `ANTHROPIC_API_KEY` in the
backend's `.env` (SSM parameter `/surishi/ANTHROPIC_API_KEY`).

### 3.10 About Surishi (company profile)

Every logged-in user whose role has the "About Surishi" feature (on by default) sees `/company` ("About Surishi" in the sidebar): name,
tagline, About Us, mission, vision, brands, leadership and contact details.
The default text comes from the company's introductory brochure. The
chairman can edit every field (Edit Company Profile) and upload the company
profile PDF (max 15 MB, must be a PDF), which everyone can view inline or
download; uploading again replaces it. The profile is stored in `app_meta`
(key `company_profile`) and the PDF in `company_files` (key `brochure`).

## 4. Architecture

```
Browser ── https://app.surishi.in
              │  (GoDaddy A record → 3.6.111.165, Let's Encrypt TLS, HTTP→HTTPS)
        ┌─────▼──────────────────────────────┐
        │ EC2 t3.micro (ap-south-1, AL2023)  │
        │  nginx :443/:80                    │
        │   ├─ /            → React build    │  /opt/surishi/frontend/dist
        │   ├─ /api, /docs  → 127.0.0.1:8000 │
        │  uvicorn (systemd: surishi-backend)│  /opt/surishi/backend
        └─────┬──────────────────────────────┘
              │ mongodb+srv (TLS)
        MongoDB Atlas — cluster0.jdq552k, db "surishi"
```

- **Backend**: FastAPI + motor (async Mongo), PyJWT, pwdlib/argon2, openpyxl,
  reportlab. Single file `backend/server.py`; all routes under `/api`.
- **Frontend**: React 19 + Vite, react-router, recharts, axios. Same-origin
  `/api` calls (no CORS in production). SPA fallback via nginx `try_files`.
- **Secrets**: AWS SSM Parameter Store (`/surishi/MONGO_URL`, `/surishi/DB_NAME`,
  `/surishi/JWT_SECRET`, `/surishi/ANTHROPIC_API_KEY`; SecureString). EC2 instance role
  `surishi-ec2-role` grants read of those parameters + SSM management access.
  No SSH port is open — administration is via AWS SSM Session/Run Command.
- **TLS**: certbot (Let's Encrypt), auto-renew via `certbot-renew.timer`.
- **Data collections**: `users`, `tasks`, `brand_performance`,
  `territory_performance`, `management_dashboard`, `pnl_entries`, `pnl_overheads`, `employee_reviews`, `company_files`, `review_meetings` (all keyed by app-level
  UUID `id`; performance docs keyed by `month` = `YYYY-MM`).

## 5. API Summary

Full schema: `backend/openapi.json` / live Swagger at `/docs`.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register` (pending approval, no token), `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`, `POST /api/auth/forgot-password` |
| Users | `GET /api/users`, `GET /api/me/features`; chairman: `PATCH /api/admin/users/{id}`, `POST /api/admin/users/{id}/reset-password`, `DELETE /api/admin/users/{id}`, `GET/DELETE /api/admin/reset-requests[/{id}]`, `GET/PUT /api/admin/permissions`, `DELETE /api/admin/data`, `GET /api/admin/pending-users`, `POST /api/admin/pending-users/{id}/approve`, `DELETE /api/admin/pending-users/{id}` |
| Tasks | `GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/{id}`, `PATCH /api/tasks/{id}/completion` (per-assignee), `POST /api/tasks/upload?replace=` (replace clears prior sheet-sourced tasks), photos: `POST /api/tasks/{id}/photos`, `DELETE /api/tasks/{id}/photos/{photoId}` |
| Employee Review | with the feature: `GET /api/reviews?month=`; admins with the feature: `POST /api/reviews/upload`, `GET /api/reviews/template` |
| Review meetings | chairman, CEO, HR: `GET/POST /api/meetings`, `POST /api/meetings/{id}/analyse`, `DELETE /api/meetings/{id}` (chairman or poster) |
| Company profile | with the feature: `GET /api/company`, `GET /api/company/brochure` (PDF); chairman: `PUT /api/company`, `POST/DELETE /api/company/brochure` |
| Dashboard/Reports | `GET /api/dashboard`, `GET /api/reports?month=`, `GET /api/reports/pdf?month=`, `GET /api/reports/excel?month=` (Reports + Employee Review features), `GET /api/meta/filters` |
| Employee Review | `GET /api/reviews`, `POST /api/reviews/upload`, `GET /api/reviews/template`, `GET/PUT /api/reviews/rules`, `POST/DELETE /api/reviews/comments`, `POST /api/reviews/ai`, `GET /api/reviews/me` |
| Performance | `POST /api/performance/upload`, `GET /api/performance/overview?month=` (the Performance page), `GET /api/performance/months|brands|territories|management|growth` |
| Profit & Loss | chairman: `POST /api/pnl/upload`, `GET /api/pnl/template`, `PUT /api/pnl/overheads`, `POST /api/org/upload`, `GET /api/org`; chairman, CEO, GM, marketing head: `GET /api/pnl?month=`, `GET /api/pnl/months` |

## 6. Frontend Routes

`/login`, `/register` (public) · `/` dashboard · `/reviews` (Employee Review) · `/tasks/:id` (`/tasks` redirects to `/reviews`) ·
`/reports` · `/my-review` (My Scorecard, field staff) · `/performance` · `/company` (About Surishi) · `/meetings` (chairman, CEO, HR) · `/profile` · `/pnl` (chairman, CEO, GM, marketing head) · `/users` (chairman only).

## 7. Operations Runbook

- **Deploy an update**: push to `main`, then on the instance (via SSM):
  `cd /opt/surishi && git pull && cd frontend && npm ci && npm run build &&
  systemctl restart surishi-backend && systemctl reload nginx`
  (backend-only changes need only the git pull + service restart).
- **Backend logs**: `journalctl -u surishi-backend -f`
- **Rotate DB password**: update in Atlas → update SSM param
  `/surishi/MONGO_URL` → regenerate `/opt/surishi/backend/.env` from SSM →
  `systemctl restart surishi-backend`.
- **Local development**: see `README.md` (backend: uvicorn + `.env`;
  frontend: `npm run dev` with `VITE_BACKEND_URL`).

## 8. Known Limits / Backlog

- Photos stored as base64 inside task documents (Mongo 16 MB doc limit caps
  ~10×4 MB loosely; consider S3/GridFS if usage grows).
- t3.micro single instance — no HA; upgrade instance or add a load balancer if
  usage grows.
- Backlog from PRD: per-assignee "My Tasks" linking accounts to Excel assignee
  names, overdue reminders, monthly archive view.
