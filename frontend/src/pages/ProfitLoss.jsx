import { useEffect, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell, ReferenceLine } from "recharts";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, StatCard, Modal } from "../components/UI";
import { UploadModal } from "./Tasks";

const LEVELS = ["hq", "team", "state", "zone"];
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

          <LevelView level={level} label={data.level_labels[level]} rows={data.levels[level]} full={data.full} />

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
          hint="Excel (.xlsx) with one row per HQ: Month, HQ, BM/ABM, State, AGM Zone, CTC, Expenses, Sales, Collection. Company overheads go in Admin CTC, Admin Expenses and Marketing Expenses columns (the template has a “Company Overheads” sheet); they count towards the company total only. If there is no Month column, name the sheet by month (e.g. “Sep 2026”). Several rows for the same HQ are added up. Re-uploading a month replaces it."
          onClose={() => setShowUpload(false)}
          onDone={() => load(month)}
        />
      )}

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
  const [saving, setSaving] = useState(false);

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
    <Modal title={`Company overheads · ${monthLabel(month)}`} onClose={onClose} width={420}>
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
              value={vals[o]}
              onChange={(e) => setVals({ ...vals, [o]: e.target.value })}
            />
          </div>
        ))}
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
          <button className="btn btn-outline btn-sm" onClick={onEditOverheads}>Edit Admin &amp; Marketing Costs</button>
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
    </div>
  );
}

// full = false: profit/loss amount only (no company total, margin, salaries or sales)
function LevelView({ level, label, rows, full }) {
  if (!rows || rows.length === 0) return <EmptyState text="No data for this month." />;
  const chartRows = rows.slice(0, 25).map((r) => ({ name: r.name, profit: Math.round(r.profit) }));
  const losses = rows.filter((r) => r.profit < 0).length;
  // Show where each group sits in the hierarchy (e.g. an HQ's team, state and zone)
  const context = ["team", "state", "zone"].filter((f) => f !== level && rows.some((r) => r[f]));
  const contextLabels = { team: "BM / ABM", state: "State", zone: "AGM Zone" };

  return (
    <div className="card card-pad">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Profit / Loss by {label}</h3>
        <span style={{ fontSize: 12.5, color: losses ? "var(--danger)" : "var(--ink-500)" }}>
          {losses ? `${losses} of ${rows.length} in loss` : `All ${rows.length} in profit`}
        </span>
      </div>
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
      <div className="scroll-x" style={{ marginTop: 12 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>{label}</th>
              {context.map((f) => <th key={f}>{contextLabels[f]}</th>)}
              {level !== "hq" && <th>HQs</th>}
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
              <tr key={r.name}>
                <td style={{ fontWeight: 600 }}>{r.name}</td>
                {context.map((f) => <td key={f}>{r[f] || "—"}</td>)}
                {level !== "hq" && <td>{r.hq_count}</td>}
                {full && <td>{rupees(r.collection)}</td>}
                {full && <td>{rupees(r.expenditure)}</td>}
                <td style={{ fontWeight: 700, color: profitColor(r.profit) }}>{rupees(r.profit)}</td>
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
    </div>
  );
}
