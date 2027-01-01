import { useEffect, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell, ReferenceLine } from "recharts";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, StatCard, Modal } from "../components/UI";
import { UploadModal } from "../components/UploadModal";

const LEVELS = ["hq", "team", "state", "zone", "employee"];
// People and places named on each HQ row, in the order the tables show them
const NAME_FIELDS = ["kam", "team", "agm", "gm", "state", "zone"];
const contextLabels = { kam: "KAM", team: "BM / ABM", agm: "AGM", gm: "General Manager", state: "State", zone: "AGM Zone",
  designation: "Designation", hq: "HQ", level: "Level", reports_to: "Reports to" };

function teamLabel(r) {
  if (!r.in_org) return "—";
  if (!r.team_size) return "Self";
  return `${r.team_size} ${r.team_size === 1 ? "person" : "people"} · ${r.hq_count} HQ${r.hq_count === 1 ? "" : "s"}`;
}
const EMPLOYEE_FIELDS = ["designation", "hq"];
// With an organogram: each person's level, HQ (KAMs) and who they report to
const ORG_EMPLOYEE_FIELDS = ["level", "hq", "reports_to"];
const ORG_LEVEL_ORDER = ["KAM", "ABM / BM", "BM / Sr BM", "AGM", "General Manager"];
const MONTH_LABELS = { "01": "Jan", "02": "Feb", "03": "Mar", "04": "Apr", "05": "May", "06": "Jun", "07": "Jul", "08": "Aug", "09": "Sep", "10": "Oct", "11": "Nov", "12": "Dec" };

function monthLabel(m) {
  if (!m) return "";
  const [y, mo] = m.split("-");
  return `${MONTH_LABELS[mo] || mo} ${y}`;
}

function rupees(v) {
  if (v == null) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`;
}

// Short form for the summary cards: ₹24.90 L, ₹1.25 Cr
function rupeesShort(v) {
  if (v == null) return "—";
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  return rupees(v);
}

function profitColor(v) {
  return v < 0 ? "var(--danger)" : "var(--success)";
}

export default function ProfitLoss() {
  const { isUserManager } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(null);
  const [level, setLevel] = useState("hq");
  const [data, setData] = useState(null);
  const [showUpload, setShowUpload] = useState(false);
  const [showOverheads, setShowOverheads] = useState(false);
  const [showOrgUpload, setShowOrgUpload] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const [showOrg, setShowOrg] = useState(false);
  const [person, setPerson] = useState(null);

  // month null = the latest uploaded month
  function load(m = month) {
    setData(null);
    api.get("/pnl", { params: m ? { month: m } : {} })
      .then((res) => setData(res.data))
      .catch((e) => toast.error(apiErrorMessage(e)));
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(month), [month]);

  async function downloadTemplate() {
    try {
      const res = await api.get("/pnl/template", { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = "pnl_template.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ margin: 0 }}>Profit &amp; Loss</h1>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {isUserManager && (
            <>
              <button className="btn btn-outline btn-sm" onClick={downloadTemplate}>Download Template</button>
              <button className="btn btn-outline btn-sm" onClick={() => setShowOrgUpload(true)}>Upload Organogram</button>
              <button className="btn btn-outline btn-sm" onClick={() => setShowChanges(true)}>Upload Staff Changes</button>
              <button className="btn btn-gold btn-sm" onClick={() => setShowUpload(true)}>Upload P&amp;L Sheet</button>
            </>
          )}
        </div>
      </div>

      {data === null ? (
        <Loader />
      ) : data.months.length === 0 ? (
        <EmptyState text={isUserManager
          ? "No P&L data uploaded yet. Download the template, fill in each HQ's CTC, expenses, sales and collection (and the company's admin CTC, admin expenses and marketing expenses), and upload it."
          : "No P&L data uploaded yet."} />
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            {data.months.map((m) => (
              <button key={m} className={`chip ${data.month === m ? "active" : ""}`} onClick={() => setMonth(m)}>
                {monthLabel(m)}
              </button>
            ))}
          </div>

          {data.company && (
            <CompanySummary
              company={data.company}
              cogsRate={data.cogs_rate}
              onEditOverheads={isUserManager ? () => setShowOverheads(true) : null}
            />
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "18px 0 12px" }}>
            {LEVELS.map((l) => (
              <button key={l} className={`chip ${level === l ? "active" : ""}`} onClick={() => setLevel(l)}>
                {data.level_labels[l]}
              </button>
            ))}
          </div>

          {level === "employee" && data.org && <OrgNote org={data.org} onView={() => setShowOrg(true)} />}

          <LevelView level={level} label={data.level_labels[level]} rows={data.levels[level]} full={data.full}
            onSelect={setPerson} />

          {data.sales_from_territory.length > 0 && (
            <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 12 }}>
              Sales for {data.sales_from_territory.join(", ")} were taken from this month's Territory Performance
              sheet, because the P&amp;L sheet had no Sales figure for them.
            </div>
          )}
        </>
      )}

      {showUpload && (
        <UploadModal
          endpoint="/pnl/upload"
          title="Upload P&L Sheet"
          hint="Excel (.xlsx) with one row per HQ: Month, HQ, KAM, BM/ABM, AGM, General Manager, State, AGM Zone, CTC, Expenses, Sales, Collection. Admin office employees go on an “Admin Staff” sheet (Month, Employee Name, Department, Designation, CTC). Company overheads go in Admin CTC, Admin Expenses and Marketing Expenses columns (the template has a “Company Overheads” sheet); they count towards the company total only. If there is no Month column, name the sheet by month (e.g. “Sep 2026”). Several rows for the same HQ are added up. Re-uploading a month replaces it."
          onClose={() => setShowUpload(false)}
          onDone={() => load(month)}
        />
      )}

      {showOrgUpload && (
        <UploadModal
          endpoint="/org/upload"
          title="Upload Organogram"
          hint="Excel (.xlsx) with one row per HQ: Name of HQ, Name of KAM, ABM/BM, BM/Sr BM, AGM and GM (a second “AGM” column is read as GM). A manager can sit in one merged cell across their team's rows; an empty merged cell means nobody at that level, and “Vacant” marks an open post. In Employee-wise P&L each manager then carries their own CTC and expenses plus those of everyone under them, against the sales and collection of every HQ under them. Re-uploading replaces the organogram."
          onClose={() => setShowOrgUpload(false)}
          onDone={() => load(month)}
        />
      )}

      {showChanges && (
        <UploadModal
          endpoint="/org/changes"
          title="Upload Staff Changes (salary sheet)"
          hint="The salary sheet with new joiners and replacements: Employee Name, HQ, Designation (KAM / BE, ABM, BM, Sr BM, AGM, GM) and a Type or Remarks column (New, Replacement, Left) or a column naming whom they replace (“Replacement of Rohit” in remarks also works). Only the person in each post changes: HQs, posts and who reports to whom stay as on the organogram. A new ABM / BM in a vacant post takes that post's HQs. Changes count from the sheet's month (from the sheet or file name, e.g. “Jan 2027”); earlier months keep the people they had. Without a Type or Replaces column, every row is compared with the organogram."
          onClose={() => setShowChanges(false)}
          onDone={() => load(month)}
        />
      )}

      {showOrg && <OrgChartModal onClose={() => setShowOrg(false)} />}

      {person && <PersonModal person={person} onClose={() => setPerson(null)} />}

      {showOverheads && data?.company && (
        <OverheadsModal
          month={data.month}
          company={data.company}
          labels={data.overhead_labels}
          onClose={() => setShowOverheads(false)}
          onSaved={() => { setShowOverheads(false); load(month); }}
        />
      )}
    </div>
  );
}

const OVERHEADS = ["admin_ctc", "admin_expenses", "marketing_expenses"];

function OverheadsModal({ month, company, labels, onClose, onSaved }) {
  const toast = useToast();
  const [vals, setVals] = useState(() => Object.fromEntries(OVERHEADS.map((o) => [o, String(company[o] || 0)])));
  const [staff, setStaff] = useState(() => (company.admin_staff || []).map((p) => ({
    name: p.name, department: p.department === "Unassigned" ? "" : p.department || "",
    designation: p.designation || "", ctc: p.ctc != null ? String(p.ctc) : "",
  })));
  const [saving, setSaving] = useState(false);
  const staffCtc = staff.filter((p) => p.name.trim() && p.ctc !== "");
  const ctcFromStaff = staffCtc.length > 0;
  const staffTotal = staffCtc.reduce((t, p) => t + (Number(p.ctc) || 0), 0);

  function setPerson(i, field, value) {
    setStaff(staff.map((p, j) => (j === i ? { ...p, [field]: value } : p)));
  }

  async function save(e) {
    e.preventDefault();
    const body = { month };
    for (const o of OVERHEADS) {
      const n = Number(vals[o] || 0);
      if (!Number.isFinite(n) || n < 0) {
        toast.error(`${labels[o]} must be a number of 0 or more`);
        return;
      }
      body[o] = n;
    }
    body.admin_staff = [];
    for (const p of staff) {
      if (!p.name.trim()) continue;
      const ctc = p.ctc === "" ? null : Number(p.ctc);
      if (ctc != null && (!Number.isFinite(ctc) || ctc < 0)) {
        toast.error(`CTC for ${p.name} must be a number of 0 or more`);
        return;
      }
      body.admin_staff.push({ name: p.name.trim(), department: p.department.trim(), designation: p.designation.trim() || null, ctc });
    }
    setSaving(true);
    try {
      await api.put("/pnl/overheads", body);
      toast.success("Company overheads saved");
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Company overheads · ${monthLabel(month)}`} onClose={onClose} width={720}>
      <form onSubmit={save}>
        <p style={{ fontSize: 13, color: "var(--ink-500)", marginTop: 0 }}>
          Added to the company total's expenditure only — not to any HQ, team, state or zone.
        </p>
        {OVERHEADS.map((o) => (
          <div key={o} className="field">
            <label className="field-label">{labels[o]} (₹)</label>
            <input
              className="input"
              type="number"
              min="0"
              step="any"
              value={o === "admin_ctc" && ctcFromStaff ? String(staffTotal) : vals[o]}
              disabled={o === "admin_ctc" && ctcFromStaff}
              onChange={(e) => setVals({ ...vals, [o]: e.target.value })}
            />
            {o === "admin_ctc" && ctcFromStaff && (
              <div style={{ fontSize: 12, color: "var(--ink-500)", marginTop: 4 }}>
                Worked out from the admin office staff CTCs below.
              </div>
            )}
          </div>
        ))}

        <div className="field">
          <label className="field-label">Admin office staff</label>
          {staff.length === 0 && (
            <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 6 }}>
              No employees listed. Add each admin office employee with their department.
            </div>
          )}
          {staff.map((p, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "1.3fr 1.1fr 1.1fr 0.9fr auto", gap: 6, marginBottom: 6 }}>
              <input className="input" placeholder="Employee name" value={p.name} onChange={(e) => setPerson(i, "name", e.target.value)} />
              <input className="input" placeholder="Department" value={p.department} onChange={(e) => setPerson(i, "department", e.target.value)} />
              <input className="input" placeholder="Designation" value={p.designation} onChange={(e) => setPerson(i, "designation", e.target.value)} />
              <input className="input" placeholder="CTC (₹)" type="number" min="0" step="any" value={p.ctc} onChange={(e) => setPerson(i, "ctc", e.target.value)} />
              <button type="button" className="btn btn-outline btn-sm" aria-label={`Remove ${p.name || "employee"}`}
                onClick={() => setStaff(staff.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="btn btn-outline btn-sm"
            onClick={() => setStaff([...staff, { name: "", department: "", designation: "", ctc: "" }])}>+ Add employee</button>
        </div>
        <button className="btn btn-gold" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </form>
    </Modal>
  );
}

function CompanySummary({ company, cogsRate, onEditOverheads }) {
  return (
    <div className="card card-pad">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 8 }}>
        <h3 style={{ margin: 0 }}>Company</h3>
        {onEditOverheads && (
          <button className="btn btn-outline btn-sm" onClick={onEditOverheads}>Edit Admin Staff &amp; Costs</button>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <StatCard label="Income (Collection)" value={rupeesShort(company.collection)} sub={rupees(company.collection)} />
        <StatCard label="CTC Salary" value={rupeesShort(company.ctc)} sub={rupees(company.ctc)} />
        <StatCard label="Expenses" value={rupeesShort(company.expenses)} sub={rupees(company.expenses)} />
        <StatCard label={`COGS (${Math.round(cogsRate * 100)}% of sales)`} value={rupeesShort(company.cogs)} sub={`${rupees(company.cogs)} · Sales ${rupeesShort(company.sales)}`} />
        <StatCard label="Admin CTC" value={rupeesShort(company.admin_ctc)} sub={rupees(company.admin_ctc)} />
        <StatCard label="Admin Expenses" value={rupeesShort(company.admin_expenses)} sub={rupees(company.admin_expenses)} />
        <StatCard label="Marketing Expenses" value={rupeesShort(company.marketing_expenses)} sub={rupees(company.marketing_expenses)} />
        <StatCard
          label="Total Expenditure"
          value={rupeesShort(company.expenditure)}
          sub={`${rupees(company.expenditure)} · incl. ${rupeesShort(company.overheads)} admin & marketing`}
        />
        <StatCard
          label={company.profit < 0 ? "Loss" : "Profit"}
          value={rupeesShort(company.profit)}
          accent={profitColor(company.profit)}
          sub={`${rupees(company.profit)}${company.margin_pct != null ? ` · ${company.margin_pct}% of collection` : ""} · ${company.hq_count} HQs`}
        />
        {company.overheads > 0 && (
          <StatCard
            label="HQ Profit (before admin & marketing)"
            value={rupeesShort(company.hq_profit)}
            accent={profitColor(company.hq_profit)}
            sub={rupees(company.hq_profit)}
          />
        )}
      </div>
      {company.admin_staff?.length > 0 && <AdminStaff staff={company.admin_staff} fromStaff={company.admin_ctc_from_staff} />}
    </div>
  );
}

// Admin office employees grouped by department, with each department's CTC
function AdminStaff({ staff, fromStaff }) {
  const depts = {};
  for (const p of staff) (depts[p.department || "Unassigned"] ||= []).push(p);
  const names = Object.keys(depts).sort((a, b) => a.localeCompare(b));
  const anyCtc = staff.some((p) => p.ctc != null);
  return (
    <div style={{ marginTop: 16 }}>
      <h4 style={{ margin: "0 0 8px" }}>
        Admin Office Staff · {staff.length} {staff.length === 1 ? "employee" : "employees"} in {names.length}{" "}
        {names.length === 1 ? "department" : "departments"}
      </h4>
      {fromStaff && (
        <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 8 }}>
          Admin CTC above is these employees' CTCs added up.
        </div>
      )}
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr>
              <th>Department</th>
              <th>Employee</th>
              <th>Designation</th>
              {anyCtc && <th>CTC</th>}
            </tr>
          </thead>
          <tbody>
            {names.map((d) => {
              const people = depts[d];
              const total = people.reduce((t, p) => t + (p.ctc || 0), 0);
              return [
                ...people.map((p, i) => (
                  <tr key={`${d}-${i}`}>
                    <td style={{ fontWeight: 600 }}>{i === 0 ? d : ""}</td>
                    <td>{p.name}</td>
                    <td>{p.designation || "—"}</td>
                    {anyCtc && <td>{rupees(p.ctc)}</td>}
                  </tr>
                )),
                anyCtc && people.length > 1 && (
                  <tr key={`${d}-total`} style={{ background: "var(--ink-50, #f8fafc)" }}>
                    <td />
                    <td colSpan={2} style={{ fontStyle: "italic" }}>{d} total</td>
                    <td style={{ fontWeight: 700 }}>{rupees(total)}</td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// full = false: profit/loss amount only (no company total, margin, salaries or sales)
function LevelView({ level, label, rows: allRows, full, onSelect }) {
  const isEmployee = level === "employee";
  const [orgLevel, setOrgLevel] = useState("all");
  const orgLevels = isEmployee ? ORG_LEVEL_ORDER.filter((l) => (allRows || []).some((r) => r.level === l)) : [];
  const rows = isEmployee && orgLevel !== "all" ? (allRows || []).filter((r) => r.level === orgLevel) : allRows;
  const hierarchy = orgLevels.length > 0;
  if (!allRows || allRows.length === 0)
    return <EmptyState text={isEmployee
      ? "No employee figures for this month. Upload the Employee Review sheet with each employee's Sales, Collection, CTC and Expenses to see their P&L."
      : "No data for this month."} />;
  const chartRows = rows.slice(0, 25).map((r) => ({ name: r.name, profit: Math.round(r.profit) }));
  const losses = rows.filter((r) => r.profit < 0).length;
  // Show where each group sits in the hierarchy (e.g. an HQ's team, state and zone)
  const context = (isEmployee ? (hierarchy ? ORG_EMPLOYEE_FIELDS : EMPLOYEE_FIELDS) : NAME_FIELDS)
    .filter((f) => f !== level && rows.some((r) => r[f]));
  const fromSales = isEmployee ? rows.filter((r) => r.income_from_sales).length : 0;

  return (
    <div className="card card-pad">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Profit / Loss by {label}</h3>
        {hierarchy && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["all", ...orgLevels].map((l) => (
              <button key={l} className={`chip ${orgLevel === l ? "active" : ""}`} onClick={() => setOrgLevel(l)}>
                {l === "all" ? "Everyone" : l}
              </button>
            ))}
          </div>
        )}
        {full && (
          <span style={{ fontSize: 12.5, color: losses ? "var(--danger)" : "var(--ink-500)" }}>
            {losses ? `${losses} of ${rows.length} in loss` : `All ${rows.length} in profit`}
          </span>
        )}
      </div>
      {!full && (
        <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 8 }}>
          Profit / loss figures, and the sales, CTC and expenses behind them, are shown to the Chairman only.
        </div>
      )}
      {full && <>
      <div style={{ height: Math.max(180, chartRows.length * 26) }}>
        <ResponsiveContainer>
          <BarChart data={chartRows} layout="vertical" margin={{ left: 10, right: 20 }}>
            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => `${(v / 100000).toFixed(1)}L`} />
            <YAxis type="category" dataKey="name" width={120} interval={0} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(v) => rupees(v)} />
            <ReferenceLine x={0} stroke="var(--ink-300)" />
            <Bar dataKey="profit" name="Profit / Loss" radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {chartRows.map((r, i) => (
                <Cell key={i} fill={r.profit < 0 ? "#dc2626" : "#16a34a"} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {rows.length > chartRows.length && (
        <div style={{ fontSize: 12, color: "var(--ink-500)" }}>Chart shows the top {chartRows.length}; the table lists all.</div>
      )}
      </>}
      <div className="scroll-x" style={{ marginTop: 12 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>{label}</th>
              {context.map((f) => <th key={f}>{contextLabels[f]}</th>)}
              {level !== "hq" && !isEmployee && <th>HQs</th>}
              {hierarchy && <th>Team</th>}
              {full && <th>Collection</th>}
              {full && <th>Expenditure</th>}
              <th>Profit / Loss</th>
              {full && <th>Margin</th>}
              {full && (
                <>
                  <th>CTC</th>
                  <th>Expenses</th>
                  <th>Sales</th>
                  <th>COGS</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.name}|${r.hq || ""}|${r.level || ""}`}
                onClick={full && r.team ? () => onSelect(r) : undefined}
                style={full && r.team ? { cursor: "pointer" } : undefined}>
                <td style={{ fontWeight: 600 }}>
                  {full && r.team ? <span style={{ color: "var(--brand-700)", textDecoration: "underline dotted" }}>{r.name}</span> : r.name}
                  {full && r.in_org && r.matched === false && (
                    <span title="Not found in this month's Employee Review sheet, so their own CTC and expenses count as 0"
                      style={{ marginLeft: 6, fontSize: 11, color: "var(--warn)" }}>not in review sheet</span>
                  )}
                </td>
                {context.map((f) => <td key={f}>{r[f] || "—"}</td>)}
                {level !== "hq" && !isEmployee && <td>{r.hq_count}</td>}
                {hierarchy && <td>{teamLabel(r)}</td>}
                {full && <td>{rupees(r.collection)}{r.income_from_sales ? " *" : ""}</td>}
                {full && <td>{rupees(r.expenditure)}</td>}
                <td style={{ fontWeight: 700, color: profitColor(r.profit) }}>{full ? rupees(r.profit) : ""}</td>
                {full && <td>{r.margin_pct != null ? `${r.margin_pct}%` : "—"}</td>}
                {full && (
                  <>
                    <td>{rupees(r.ctc)}</td>
                    <td>{rupees(r.expenses)}</td>
                    <td>{rupees(r.sales)}</td>
                    <td>{rupees(r.cogs)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isEmployee && (
        <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 10 }}>
          From this month's Employee Review sheet: collection − (CTC + expenses + COGS on sales).
          {hierarchy && " A manager's CTC and expenses are their own plus everyone under them; their sales and collection are those of every HQ under them."}
          {hierarchy && full && " Click a manager to see their team."}
          {full && fromSales > 0 && " * No collection figure given, so sales is used as income."}
        </div>
      )}
    </div>
  );
}

// Organogram status above Employee-wise P&L (chairman only)
function OrgNote({ org, onView }) {
  const [open, setOpen] = useState(false);
  const [openPlaced, setOpenPlaced] = useState(false);
  const missing = org.unmatched || [];
  const placed = org.placed || [];
  return (
    <div className="card card-pad" style={{ marginBottom: 12, fontSize: 13 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {org.source === "pnl_sheet" ? (
          <span>
            <b>Reporting line</b> · from the P&amp;L sheet's KAM, BM/ABM, AGM and GM columns ({org.hq_count} HQs).
            Upload an organogram to add the BM / Sr BM level.
          </span>
        ) : (
          <span>
            <b>Organogram</b> · {org.hq_count} HQs{org.filename ? ` · ${org.filename}` : ""}
            {org.uploaded_at ? ` · uploaded ${new Date(org.uploaded_at).toLocaleDateString("en-IN")}` : ""}
          </span>
        )}
        {org.source !== "pnl_sheet" && <button className="btn btn-outline btn-sm" onClick={onView}>View Organogram</button>}
      </div>
      {org.review_rows === 0 && (
        <div style={{ marginTop: 6, color: "var(--ink-500)" }}>
          No Employee Review sheet for this month yet, so there are no figures to roll up.
        </div>
      )}
      {placed.length > 0 && (
        <div style={{ marginTop: 6, color: "var(--ink-700)" }}>
          {placed.length} {placed.length === 1 ? "person" : "people"} on this month's Employee Review sheet but not on
          the organogram {placed.length === 1 ? "was" : "were"} placed under their HQ's managers.{" "}
          <button className="btn btn-outline btn-sm" style={{ padding: "1px 8px" }} onClick={() => setOpenPlaced(!openPlaced)}>
            {openPlaced ? "Hide" : "Show"}
          </button>
          {openPlaced && (
            <div style={{ marginTop: 6 }}>
              {placed.map((m) => `${m.name} (${m.hq}${m.under ? ` → ${m.under}` : ""}${m.from === "pnl_sheet" ? ", from P&L sheet" : ""})`).join(" · ")}
            </div>
          )}
        </div>
      )}
      {missing.length > 0 && (
        <div style={{ marginTop: 6, color: "var(--warn)" }}>
          {missing.length} {missing.length === 1 ? "person" : "people"} in the reporting line not found in this month's
          Employee Review sheet; their own CTC and expenses count as 0.{" "}
          <button className="btn btn-outline btn-sm" style={{ padding: "1px 8px" }} onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </button>
          {open && (
            <div style={{ marginTop: 6, color: "var(--ink-700)" }}>
              {missing.map((m) => `${m.name} (${m.level}${m.hq ? `, ${m.hq}` : ""})`).join(" · ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OrgChartModal({ onClose }) {
  const toast = useToast();
  const [org, setOrg] = useState(null);
  useEffect(() => {
    api.get("/org").then((res) => setOrg(res.data)).catch((e) => toast.error(apiErrorMessage(e)));
  }, [toast]);
  return (
    <Modal title="Organogram" onClose={onClose} width={1000}>
      {org === null ? <Loader /> : org.rows.length === 0 ? <EmptyState text="No organogram uploaded yet." /> : (
        <>
        {org.changes?.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <h3 style={{ margin: "0 0 6px" }}>Staff changes</h3>
            <table className="data-table">
              <thead><tr><th>From</th><th>Post</th><th>New</th><th>In place of</th><th>HQs</th></tr></thead>
              <tbody>
                {org.changes.map((c) => (
                  <tr key={c.id}>
                    <td>{c.month}</td>
                    <td>{org.level_labels[c.level] || c.level}</td>
                    <td style={{ fontWeight: 600 }}>{c.new}</td>
                    <td>{c.was || "—"}</td>
                    <td style={{ fontSize: 12 }}>{(c.hqs || []).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr>
                <th>HQ</th>
                {org.levels.map((l) => <th key={l}>{org.level_labels[l]}</th>)}
              </tr>
            </thead>
            <tbody>
              {org.rows.map((r, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 600 }}>{r.hq}</td>
                  {org.levels.map((l) => (
                    <td key={l} style={/^vacant$/i.test(r[l] || "") ? { color: "var(--warn)" } : undefined}>{r[l] || "—"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </Modal>
  );
}

// A manager's P&L broken down: own cost, the team's cost, and the HQs' sales
function PersonModal({ person: p, onClose }) {
  const teamCtc = p.ctc - p.own_ctc;
  const teamExp = p.expenses - p.own_expenses;
  return (
    <Modal title={`${p.name} · ${p.level}`} onClose={onClose} width={1000}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
        <StatCard label="Profit / Loss" value={rupeesShort(p.profit)} />
        <StatCard label="Collection" value={rupeesShort(p.collection)} />
        <StatCard label="Sales" value={rupeesShort(p.sales)} />
        <StatCard label="Expenditure" value={rupeesShort(p.expenditure)} />
      </div>
      <table className="data-table" style={{ marginBottom: 16 }}>
        <thead>
          <tr><th></th><th>CTC</th><th>Expenses</th></tr>
        </thead>
        <tbody>
          <tr><td>Own</td><td>{rupees(p.own_ctc)}</td><td>{rupees(p.own_expenses)}</td></tr>
          <tr><td>Team ({p.team_size})</td><td>{rupees(teamCtc)}</td><td>{rupees(teamExp)}</td></tr>
          <tr style={{ fontWeight: 700 }}><td>Total</td><td>{rupees(p.ctc)}</td><td>{rupees(p.expenses)}</td></tr>
        </tbody>
      </table>
      <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 14 }}>
        COGS {rupees(p.cogs)} (on sales) is added to CTC and expenses to give expenditure.
        {p.reports_to ? ` Reports to ${p.reports_to}.` : ""}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))", gap: 16 }}>
        <div>
          <h3 style={{ marginTop: 0 }}>Team</h3>
          <div className="scroll-x">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Level</th><th>HQ</th><th>CTC</th><th>Expenses</th></tr></thead>
              <tbody>
                {p.team.map((t, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 600 }}>
                      {t.name}
                      {!t.matched && <span style={{ marginLeft: 6, fontSize: 11, color: "var(--warn)" }}>not in review sheet</span>}
                    </td>
                    <td>{t.level}</td>
                    <td>{t.hq || "—"}</td>
                    <td>{rupees(t.ctc)}</td>
                    <td>{rupees(t.expenses)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <h3 style={{ marginTop: 0 }}>HQs ({p.hqs.length})</h3>
          <div className="scroll-x">
            <table className="data-table">
              <thead><tr><th>HQ</th><th>KAM</th><th>Sales</th><th>Collection</th></tr></thead>
              <tbody>
                {p.hqs.map((h, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 600 }}>{h.hq}</td>
                    <td style={/^vacant$/i.test(h.kam || "") ? { color: "var(--warn)" } : undefined}>{h.kam || "—"}</td>
                    <td>{rupees(h.sales)}</td>
                    <td>{rupees(h.collection)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}
