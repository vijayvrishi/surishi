import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ComposedChart, BarChart, Bar, Line, LineChart, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
  Legend, ReferenceLine, LabelList,
} from "recharts";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState } from "../components/UI";
import { UploadModal } from "../components/UploadModal";

// Validated categorical slots (blue, orange, aqua) - one meaning each across every chart:
// blue = this month / sales, orange = previous month, aqua = primary sales. Target is a dashed neutral line.
const C_CUR = "#257de0";
const C_PREV = "#f47230";
const C_PRIMARY = "#00b894";
const C_TARGET = "#64748b";
const GRID = "#e2e8f0";
const TABS = ["Company", "Brands", "Employees", "Regions"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(m, short = false) {
  if (!m) return "";
  const [y, mo] = m.split("-");
  return short ? `${MONTHS[+mo - 1]} ${y.slice(2)}` : `${MONTHS[+mo - 1]} ${y}`;
}
const lakhs = (v) => (v == null ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })} L`);
const num = (v, d = 0) => (v == null ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: d }));
const pct = (v) => (v == null ? "—" : `${num(v, 1)}%`);

function Change({ value, suffix = "" }) {
  if (value == null) return <span style={{ color: "var(--ink-500)" }}>—</span>;
  const up = value >= 0;
  return (
    <span style={{ color: up ? "var(--success)" : "var(--danger)", fontWeight: 700, whiteSpace: "nowrap" }}>
      {up ? "▲" : "▼"} {num(Math.abs(value), 1)}%{suffix}
    </span>
  );
}

function AchBar({ value }) {
  if (value == null) return <span style={{ color: "var(--ink-500)" }}>—</span>;
  const good = value >= 100;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 120 }}>
      <div style={{ flex: 1, height: 8, background: "var(--ink-100)", borderRadius: 4, overflow: "hidden" }}>
        <div style={{ width: `${Math.min(value, 100)}%`, height: "100%", background: good ? "var(--success)" : C_CUR, borderRadius: 4 }} />
      </div>
      <span style={{ fontWeight: 700, fontSize: 12.5, color: good ? "var(--success)" : "var(--ink-900)", minWidth: 44, textAlign: "right" }}>{pct(value)}</span>
    </div>
  );
}

function Tile({ label, value, sub, change, changeLabel }) {
  return (
    <div className="card card-pad" style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-500)", textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color: "var(--ink-900)", marginTop: 6 }}>{value}</div>
      {sub && <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 2 }}>{sub}</div>}
      {changeLabel && (
        <div style={{ fontSize: 12.5, marginTop: 6 }}>
          <Change value={change} /> <span style={{ color: "var(--ink-500)" }}>{changeLabel}</span>
        </div>
      )}
    </div>
  );
}

function Card({ title, note, children, right }) {
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {right}
      </div>
      {note && <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 4 }}>{note}</div>}
      <div style={{ marginTop: 12 }}>{children}</div>
    </div>
  );
}

function TableToggle({ children, label = "Show table" }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginTop: 8 }}>
      <button className="btn btn-outline btn-sm" onClick={() => setOpen((o) => !o)}>{open ? "Hide table" : label}</button>
      {open && <div className="scroll-x" style={{ marginTop: 10 }}>{children}</div>}
    </div>
  );
}

const tooltipStyle = { contentStyle: { borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12.5 } };

export default function Performance() {
  const toast = useToast();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(undefined);
  const [tab, setTab] = useState("Company");
  const [showUpload, setShowUpload] = useState(false);
  const [showTargets, setShowTargets] = useState(false);

  async function downloadTargetsTemplate() {
    try {
      const res = await api.get("/performance/targets/template", { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = "employee_targets_template.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  function load(m = month) {
    api.get("/performance/overview", { params: m ? { month: m } : {} })
      .then((res) => setData(res.data))
      .catch((e) => { toast.error(apiErrorMessage(e)); setData(null); });
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(month), [month]);

  const running = data?.company && !data.company.complete;
  const compareLabel = data?.prev_month
    ? `vs ${monthLabel(data.prev_month)}${running ? ` (same week)` : ""}`
    : null;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ margin: 0 }}>Performance</h1>
        {data?.can_upload && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-outline btn-sm" onClick={downloadTargetsTemplate}>Targets Template</button>
            <button className="btn btn-outline btn-sm" onClick={() => setShowTargets(true)}>Upload Targets</button>
            <button className="btn btn-gold btn-sm" onClick={() => setShowUpload(true)}>Upload Performance Sheet</button>
          </div>
        )}
      </div>

      {data === undefined ? (
        <Loader />
      ) : !data || data.months.length === 0 ? (
        <EmptyState text="No performance data uploaded yet. Upload the Brand Performance, Territory Performance and Management Dashboard sheets." />
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {data.months.map((m) => (
              <button key={m} className={`chip ${data.month === m ? "active" : ""}`} onClick={() => setMonth(m)}>{monthLabel(m)}</button>
            ))}
          </div>
          {running && (
            <div className="card card-pad" style={{ marginBottom: 12, fontSize: 13.5, borderLeft: "4px solid var(--gold-600)" }}>
              <b>{monthLabel(data.month)} is still running</b> — figures are up to week {data.company.week}, and
              changes compare with {monthLabel(data.prev_month)} at the same week.
            </div>
          )}
          <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
            {TABS.map((t) => (
              <button key={t} className={`chip ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>{t}</button>
            ))}
          </div>
          {tab === "Company" && <CompanyView data={data} compareLabel={compareLabel} />}
          {tab === "Brands" && <BrandsView data={data} compareLabel={compareLabel} />}
          {tab === "Employees" && <EmployeesView data={data} compareLabel={compareLabel} />}
          {tab === "Regions" && <RegionsView data={data} compareLabel={compareLabel} />}
        </>
      )}

      {showTargets && (
        <UploadModal
          endpoint="/performance/targets/upload"
          title="Upload Employee Targets"
          hint="Excel (.xlsx): H.Q, BE/KAM Name, CSA, brand columns and, last, the Total target in ₹ lakhs. Only the Total (last) column is taken as the target; brand columns are kept for reference. A blank or “Vacant” name is the HQ's vacant post. Manager, team, zone and All India subtotal rows are left out automatically. The month is read from the sheet or file name (e.g. “Janury_27” = January 2027) or a Month column. This is the target for the whole month, replacing the performance sheet's. Re-uploading a month replaces it."
          onClose={() => setShowTargets(false)}
          onDone={() => load(month)}
        />
      )}
      {showUpload && (
        <UploadModal
          endpoint="/performance/upload"
          title="Upload Performance Sheet"
          hint="Excel (.xlsx) or PowerPoint (.pptx). Brand Performance, Territory Performance or Management Dashboard — every month tab in the file is read, and a month uploaded again is replaced. Blank totals are worked out from the rows."
          accept=".xlsx,.xlsm,.pptx"
          onClose={() => setShowUpload(false)}
          onDone={() => load(month)}
        />
      )}
    </div>
  );
}

// Month labels on month-on-month charts; a month still running is marked "(wk N)"
function trendLabel(t) {
  return `${monthLabel(t.month, true)}${t.complete === false && t.week ? ` (wk ${t.week})` : ""}`;
}

/* ------------------------------ Company ------------------------------ */
function CompanyView({ data, compareLabel }) {
  const c = data.company;
  const cmp = c.compare || {};
  const trend = data.company_trend.map((t) => ({ ...t, label: trendLabel(t) }));
  const weekly = ["W1", "W2", "W3", "W4"].map((w, i) => ({
    week: w,
    current: c.weekly.current?.[i] ?? null,
    previous: c.weekly.previous?.[i] ?? null,
  }));
  const hasWeekly = weekly.some((w) => w.current != null || w.previous != null);

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10, marginBottom: 14 }}>
        <Tile label="Secondary sales" value={lakhs(c.secondary_sales)}
          sub={c.target ? `Management dashboard. Target ${lakhs(c.target)} · ${pct(c.achievement_pct)} achieved` : "Management dashboard"}
          change={cmp.secondary_sales?.change_pct} changeLabel={compareLabel} />
        <Tile label="Primary sales" value={lakhs(c.primary_sales)} change={cmp.primary_sales?.change_pct} changeLabel={compareLabel} />
        <Tile label="Active doctors" value={num(c.active_doctors)} change={cmp.active_doctors?.change_pct} changeLabel={compareLabel} />
        <Tile label="New prescribers" value={num(c.new_prescribers)} change={cmp.new_prescribers?.change_pct} changeLabel={compareLabel} />
        <Tile label="Field force" value={num(c.employees)} sub={`${num(c.hqs)} HQs`} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10, marginBottom: 16 }}>
        {[["Top brand", c.highlights.top_brand], ["Lowest brand", c.highlights.lowest_brand],
          ["Strong territory", c.highlights.strong_territory], ["Weak territory", c.highlights.weak_territory]].map(([l, v]) => (
          <div key={l} className="card card-pad" style={{ padding: "10px 14px" }}>
            <div style={{ fontSize: 11.5, color: "var(--ink-500)", fontWeight: 600, textTransform: "uppercase" }}>{l}</div>
            <div style={{ fontWeight: 700, marginTop: 3 }}>{v || "—"}</div>
          </div>
        ))}
      </div>

      {hasWeekly && (
        <Card title={`${monthLabel(data.month)}: secondary sales week by week`}
          note={`Month-to-date, ₹ lakhs. ${data.prev_month ? `Orange is ${monthLabel(data.prev_month)} at the same weeks.` : ""} Dashed line: this month's target.`}>
          <div style={{ height: 260 }}>
            <ResponsiveContainer>
              <LineChart data={weekly} margin={{ top: 10, right: 24, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="week" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} width={44} domain={[0, (max) => Math.max(max, c.target || 0)]} />
                <Tooltip {...tooltipStyle} formatter={(v) => lakhs(v)} />
                <Legend />
                {c.target && <ReferenceLine y={c.target} stroke={C_TARGET} strokeDasharray="6 4" label={{ value: `Target ${lakhs(c.target)}`, position: "insideTopRight", fontSize: 11, fill: "#475569" }} />}
                {data.prev_month && <Line type="monotone" dataKey="previous" name={monthLabel(data.prev_month)} stroke={C_PREV} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />}
                <Line type="monotone" dataKey="current" name={monthLabel(data.month)} stroke={C_CUR} strokeWidth={3} dot={{ r: 5 }} connectNulls isAnimationActive={false}>
                  <LabelList dataKey="current" position="top" formatter={(v) => (v == null ? "" : num(v, 2))} style={{ fontSize: 11, fill: "#0f172a" }} />
                </Line>
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <Card title="Month on month: sales against target" note="₹ lakhs. Bars are each month's sales; the dashed line is the territory target (worked out from the HQ rows).">
        <div style={{ height: 300 }}>
          <ResponsiveContainer>
            <ComposedChart data={trend} margin={{ top: 16, right: 16, left: 0, bottom: 0 }} barGap={2}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11.5 }} interval={0} />
              <YAxis tick={{ fontSize: 12 }} width={44} />
              <Tooltip {...tooltipStyle} formatter={(v, n) => [lakhs(v), n]} />
              <Legend />
              <Bar dataKey="secondary_sales" name="Secondary sales" fill={C_CUR} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="achievement_pct" position="top" formatter={(v) => (v == null ? "" : `${Math.round(v)}%`)} style={{ fontSize: 10.5, fill: "#334155" }} />
              </Bar>
              <Bar dataKey="primary_sales" name="Primary sales" fill={C_PRIMARY} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Line type="linear" dataKey="target" name="Target" stroke={C_TARGET} strokeDasharray="6 4" strokeWidth={2} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div style={{ fontSize: 12, color: "var(--ink-500)" }}>Numbers above the bars: secondary sales as a % of target.</div>
        <TableToggle>
          <table className="data-table">
            <thead><tr><th>Month</th><th>Secondary</th><th>Target</th><th>Achieved</th><th>Primary</th><th>Active doctors</th><th>New prescribers</th><th>Brand sales</th></tr></thead>
            <tbody>
              {[...trend].reverse().map((t) => (
                <tr key={t.month}>
                  <td>{t.label}</td><td>{lakhs(t.secondary_sales)}</td><td>{lakhs(t.target)}</td><td>{pct(t.achievement_pct)}</td>
                  <td>{lakhs(t.primary_sales)}</td><td>{num(t.active_doctors)}</td><td>{num(t.new_prescribers)}</td><td>{num(t.brand_sales)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableToggle>
      </Card>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        <SingleTrend title="Active doctors" data={trend} dataKey="active_doctors" />
        <SingleTrend title="New prescribers" data={trend} dataKey="new_prescribers" />
      </div>
    </>
  );
}

function SingleTrend({ title, data, dataKey }) {
  if (!data.some((d) => d[dataKey] != null)) return null;
  return (
    <Card title={`${title}, month on month`}>
      <div style={{ height: 200 }}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} padding={{ left: 16, right: 16 }} />
            <YAxis tick={{ fontSize: 12 }} width={44} />
            <Tooltip {...tooltipStyle} formatter={(v) => num(v)} />
            <Line type="monotone" dataKey={dataKey} name={title} stroke={C_CUR} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false}>
              <LabelList dataKey={dataKey} position="top" formatter={(v) => (v == null ? "" : num(v))} style={{ fontSize: 10.5, fill: "#334155" }} />
            </Line>
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

/* ------------------------------ Brands ------------------------------ */
function BrandsView({ data, compareLabel }) {
  const b = data.brands;
  const [selected, setSelected] = useState(null);
  const rows = b.rows;
  const sel = selected || rows[0]?.key || b.trend[0]?.key;
  const selTrend = b.trend.find((t) => t.key === sel);
  const monthsMeta = Object.fromEntries(data.company_trend.map((t) => [t.month, t]));
  const selData = (selTrend?.series || []).map((s) => ({ ...s, label: trendLabel(monthsMeta[s.month] || { month: s.month }) }));
  const gainer = [...rows].filter((r) => r.change_pct != null).sort((a, z) => z.change_pct - a.change_pct)[0];

  if (rows.length === 0 && b.trend.length === 0) return <EmptyState text="No brand sheet uploaded yet." />;
  const chart = rows.map((r) => ({ brand: r.brand, current: r.sales, previous: r.prev }));
  const hasTarget = rows.some((r) => r.target != null);

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10, marginBottom: 14 }}>
        <Tile label="All brands" value={num(b.total.sales)} sub={b.complete ? "Month total (worked out)" : `To week ${b.week} (worked out)`}
          change={b.total.change_pct} changeLabel={compareLabel} />
        <Tile label="Top brand" value={rows[0]?.brand || "—"} sub={rows[0] ? `${num(rows[0].sales)} · ${pct(rows[0].share_pct)} of all` : null} />
        <Tile label="Biggest rise" value={gainer?.brand || "—"} change={gainer?.change_pct} changeLabel={gainer ? compareLabel : null} />
        <Tile label="Brands" value={rows.length} />
      </div>

      {rows.length > 0 && (
        <Card title={`${monthLabel(data.month)}: sales by brand`}
          note={data.prev_month ? `Blue: ${monthLabel(data.month)}. Orange: ${monthLabel(data.prev_month)}${b.complete ? "" : " at the same week"}.` : null}>
          <div style={{ height: Math.max(220, rows.length * 44 + 40) }}>
            <ResponsiveContainer>
              <BarChart data={chart} layout="vertical" margin={{ top: 0, right: 56, left: 8, bottom: 0 }} barGap={2} barCategoryGap="22%">
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 12 }} />
                <YAxis type="category" dataKey="brand" width={170} tick={{ fontSize: 12 }} interval={0} />
                <Tooltip {...tooltipStyle} formatter={(v) => num(v)} />
                <Legend />
                <Bar dataKey="current" name={monthLabel(data.month)} fill={C_CUR} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                  <LabelList dataKey="current" position="right" formatter={(v) => (v == null ? "" : num(v))} style={{ fontSize: 11, fill: "#0f172a" }} />
                </Bar>
                {data.prev_month && <Bar dataKey="previous" name={monthLabel(data.prev_month)} fill={C_PREV} radius={[0, 4, 4, 0]} isAnimationActive={false} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="scroll-x" style={{ marginTop: 10 }}>
            <table className="data-table">
              <thead>
                <tr><th>Brand</th><th>{monthLabel(data.month)}</th>{data.prev_month && <><th>{monthLabel(data.prev_month)}{b.complete ? "" : " (same wk)"}</th><th>Change</th></>}<th>Share</th>{hasTarget && <><th>Target</th><th>Achieved</th></>}<th>Top territory</th><th>Low territory</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} onClick={() => setSelected(r.key)} style={{ cursor: "pointer", background: r.key === sel ? "var(--ink-100)" : undefined }}>
                    <td style={{ fontWeight: 600 }}>{r.brand}</td><td>{num(r.sales)}</td>
                    {data.prev_month && <><td>{num(r.prev)}</td><td><Change value={r.change_pct} /></td></>}
                    <td>{pct(r.share_pct)}</td>{hasTarget && <><td>{num(r.target)}</td><td>{pct(r.achievement_pct)}</td></>}
                    <td style={{ fontSize: 12.5 }}>{r.top_territory || "—"}</td><td style={{ fontSize: 12.5 }}>{r.low_territory || "—"}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700, background: "var(--ink-100)" }}>
                  <td>Total</td><td>{num(b.total.sales)}</td>
                  {data.prev_month && <><td>{num(b.total.prev)}</td><td><Change value={b.total.change_pct} /></td></>}
                  <td>100%</td><td colSpan={hasTarget ? 4 : 2} />
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="Month on month, by brand" note="Pick a brand (or click its row above). A month still running is marked with its week.">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {b.trend.map((t) => (
            <button key={t.key} className={`chip ${t.key === sel ? "active" : ""}`} onClick={() => setSelected(t.key)}>{t.brand}</button>
          ))}
        </div>
        <div style={{ height: 260 }}>
          <ResponsiveContainer>
            <BarChart data={selData} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11.5 }} interval={0} />
              <YAxis tick={{ fontSize: 12 }} width={44} />
              <Tooltip {...tooltipStyle} formatter={(v) => num(v)} />
              <Bar dataKey="sales" name={selTrend?.brand || "Sales"} fill={C_CUR} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="sales" position="top" formatter={(v) => (v == null ? "" : num(v))} style={{ fontSize: 11, fill: "#0f172a" }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <TableToggle label="Show all brands by month">
          <table className="data-table">
            <thead><tr><th>Brand</th>{data.company_trend.map((t) => <th key={t.month}>{trendLabel(t)}</th>)}</tr></thead>
            <tbody>
              {b.trend.map((t) => (
                <tr key={t.key}><td style={{ fontWeight: 600 }}>{t.brand}</td>{t.series.map((s) => <td key={s.month}>{num(s.sales)}</td>)}</tr>
              ))}
              <tr style={{ fontWeight: 700, background: "var(--ink-100)" }}>
                <td>Total</td>{b.totals_by_month.map((s) => <td key={s.month}>{num(s.sales)}</td>)}
              </tr>
            </tbody>
          </table>
        </TableToggle>
      </Card>
    </>
  );
}

/* ------------------------------ Employees ------------------------------ */
const SORTS = { achievement: "Achievement %", sales: "Sales till date", change: "Change", name: "Name" };

const WEEKS = ["Till wk 1", "Till wk 2", "Till wk 3", "Till wk 4"];

function ManagersView({ e, month }) {
  const [open, setOpen] = useState(null);
  const managers = e.managers || [];
  if (managers.length === 0) {
    return (
      <Card title={`${monthLabel(month)}: manager-wise`}>
        <div style={{ color: "var(--ink-500)" }}>
          No reporting line for this month: it needs this month's Employee Review sheet (and the P&amp;L sheet or organogram).
        </div>
      </Card>
    );
  }
  return (
    <Card title={`${monthLabel(month)}: manager-wise`}
      note={`Each manager's team total from the territory sheet: everyone under them, as in P&L${managers[0].line_month !== month ? ` (reporting line from ${monthLabel(managers[0].line_month)}'s Employee Review sheet, the latest uploaded)` : ""}. Sales are till each week (running total). Click a manager for their team. ₹ lakhs.`}>
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr><th>Manager</th><th>Level</th><th>Reports to</th><th>Team</th><th>Target</th>
              {WEEKS.map((w) => <th key={w}>{w}</th>)}<th>{e.complete ? "Sales (month)" : `Sales till date (to wk ${e.week})`}</th><th>Achieved</th></tr>
          </thead>
          <tbody>
            {managers.map((m) => (
              <Fragment key={m.name + m.level}>
                <tr onClick={() => setOpen(open === m.name ? null : m.name)} style={{ cursor: "pointer", background: open === m.name ? "var(--ink-100)" : undefined }}>
                  <td style={{ fontWeight: 600 }}>{m.name}</td><td style={{ fontSize: 12.5 }}>{m.level}</td>
                  <td style={{ fontSize: 12.5 }}>{m.reports_to || "—"}</td>
                  <td>{m.team_size}{m.territories !== m.team_size ? <span style={{ color: "var(--ink-500)", fontSize: 11.5 }}> · {m.territories} on sheet</span> : null}</td>
                  <td>{num(m.target, 2)}</td>
                  {m.weeks.map((w, i) => <td key={i}>{num(w, 2)}</td>)}
                  <td style={{ fontWeight: 600 }}>{num(m.sales, 2)}</td><td><AchBar value={m.achievement_pct} /></td>
                </tr>
                {open === m.name && (
                  <tr><td colSpan={11} style={{ background: "var(--ink-50, #f8fafc)" }}>
                    <table className="data-table" style={{ margin: 0 }}>
                      <thead><tr><th>BE / KAM</th><th>HQ</th><th>Target</th><th>Sales</th><th>Achieved</th></tr></thead>
                      <tbody>{m.members.map((x, i) => (
                        <tr key={i}><td>{x.name}</td><td>{x.hq}</td><td>{num(x.target, 2)}</td><td>{num(x.sales, 2)}</td><td><AchBar value={x.achievement_pct} /></td></tr>
                      ))}</tbody>
                    </table>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function EmployeesView({ data, compareLabel }) {
  const e = data.employees;
  const [who, setWho] = useState("kam");
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("");
  const [sort, setSort] = useState("achievement");
  const [selected, setSelected] = useState(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = e.rows.filter((r) => (!region || r.region === region) &&
      (!q || [r.name, r.hq, r.region].some((v) => v && v.toLowerCase().includes(q))));
    const val = (r) => ({ achievement: r.achievement_pct, sales: r.sales, change: r.change_pct, name: null }[sort]);
    return sort === "name" ? out.sort((a, z) => a.name.localeCompare(z.name))
      : out.sort((a, z) => (val(z) ?? -Infinity) - (val(a) ?? -Infinity));
  }, [e.rows, query, region, sort]);

  if (e.rows.length === 0) return <EmptyState text="No territory sheet for this month." />;
  const sel = e.rows.find((r) => r.key === selected);
  const monthsMeta = Object.fromEntries(data.company_trend.map((t) => [t.month, t]));
  const selTrend = sel ? (e.trend[sel.key] || []).map((s) => ({ ...s, label: trendLabel(monthsMeta[s.month] || { month: s.month }) })) : [];
  const above = e.rows.filter((r) => r.achievement_pct != null && r.achievement_pct >= 100).length;

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10, marginBottom: 14 }}>
        <Tile label="All India sales" value={lakhs(e.total.sales)} sub={`Sum of the territory sheet rows. Target ${lakhs(e.total.target)}`} change={e.total.change_pct} changeLabel={compareLabel} />
        <Tile label="Achieved" value={pct(e.total.achievement_pct)} sub={e.complete ? "of target" : `of the month's target, to week ${e.week}`} />
        <Tile label="BE / KAMs" value={num(e.total.employees)} sub={`${num(e.total.hqs)} HQs · ${num(e.total.vacant)} vacant`} />
        <Tile label="At or above target" value={num(above)} sub={`of ${num(e.rows.length)}`} />
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        <button className={`chip ${who === "kam" ? "active" : ""}`} onClick={() => setWho("kam")}>BE / KAMs</button>
        <button className={`chip ${who === "managers" ? "active" : ""}`} onClick={() => setWho("managers")}>Managers (team total)</button>
      </div>
      {who === "managers" && <ManagersView e={e} month={data.month} />}

      {who === "kam" && sel && (
        <Card title={`${sel.name} · ${sel.hq}`} note={`${sel.region}. ₹ lakhs: bars are sales, dashed line is target.`}
          right={<button className="btn btn-outline btn-sm" onClick={() => setSelected(null)}>Close</button>}>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <ComposedChart data={selTrend} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11.5 }} interval={0} />
                <YAxis tick={{ fontSize: 12 }} width={44} />
                <Tooltip {...tooltipStyle} formatter={(v, n) => [lakhs(v), n]} />
                <Legend />
                <Bar dataKey="sales" name="Sales" fill={C_CUR} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  <LabelList dataKey="achievement_pct" position="top" formatter={(v) => (v == null ? "" : `${Math.round(v)}%`)} style={{ fontSize: 10.5, fill: "#334155" }} />
                </Bar>
                <Line type="linear" dataKey="target" name="Target" stroke={C_TARGET} strokeDasharray="6 4" strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div style={{ fontSize: 12, color: "var(--ink-500)" }}>Numbers above the bars: % of target achieved.</div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "10px 0 4px" }}>
            {WEEKS.map((w, i) => (
              <div key={w} className="chip" style={{ cursor: "default" }}>{monthLabel(data.month)} {w}: <b style={{ marginLeft: 4 }}>{num(sel.weeks?.[i], 2)}</b></div>
            ))}
            <div className="chip" style={{ cursor: "default" }}>Month to date: <b style={{ marginLeft: 4 }}>{num(sel.sales, 2)}</b></div>
          </div>
          {sel.target_uploaded && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                {monthLabel(data.month)} target: {num(sel.target, 2)} (uploaded)
                {sel.sheet_target != null && sel.sheet_target !== sel.target && (
                  <span style={{ fontWeight: 400, color: "var(--ink-500)" }}> · performance sheet said {num(sel.sheet_target, 2)}</span>
                )}
              </div>
              {Object.keys(sel.brand_targets || {}).length > 0 && (
                <table className="data-table">
                  <thead><tr><th>Brand</th><th title="As on the uploaded target sheet">Brand target (qty, as on the sheet)</th></tr></thead>
                  <tbody>
                    {Object.entries(sel.brand_targets).map(([b, v]) => (
                      <tr key={b}><td>{b}</td><td>{num(v, 2)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          <TableToggle>
            <table className="data-table">
              <thead><tr><th>Month</th><th>Target</th><th>Sales</th><th>Achieved</th></tr></thead>
              <tbody>{[...selTrend].reverse().map((s) => <tr key={s.month}><td>{s.label}</td><td>{lakhs(s.target)}</td><td>{lakhs(s.sales)}</td><td>{pct(s.achievement_pct)}</td></tr>)}</tbody>
            </table>
          </TableToggle>
        </Card>
      )}

      {who === "kam" && <Card title={`${monthLabel(data.month)}: employee-wise`} note={`Sales till each week (running total, as on the performance sheet) and the month's sales till date${e.complete ? "" : ` (weeks 1 to ${e.week} so far)`}. ● = target uploaded for the whole month. Click an employee for their brand-wise target and month-on-month progress. ₹ lakhs.`}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input className="input" style={{ maxWidth: 240 }} placeholder="Search name, HQ or region" value={query} onChange={(ev) => setQuery(ev.target.value)} />
          <select className="select" style={{ maxWidth: 220 }} value={region} onChange={(ev) => setRegion(ev.target.value)}>
            <option value="">All regions</option>
            {e.regions.map((r) => <option key={r.region} value={r.region}>{r.region}</option>)}
          </select>
          <select className="select" style={{ maxWidth: 200 }} value={sort} onChange={(ev) => setSort(ev.target.value)}>
            {Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>Sort: {l}</option>)}
          </select>
        </div>
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr><th>BE / KAM</th><th>HQ</th><th>Region</th><th>Target</th>{WEEKS.map((w) => <th key={w}>{w}</th>)}<th>{e.complete ? "Sales (month)" : `Sales till date (to wk ${e.week})`}</th><th>Achieved</th>{data.prev_month && <><th>{monthLabel(data.prev_month)}{e.complete ? "" : " (same wk)"}</th><th>Change</th></>}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key + r.hq} onClick={() => setSelected(r.key)} style={{ cursor: "pointer", background: r.key === selected ? "var(--ink-100)" : undefined }}>
                  <td style={{ fontWeight: 600, color: r.vacant ? "var(--ink-500)" : undefined }}>{r.vacant ? <i>Vacant</i> : r.name}{r.target_set_for ? <div style={{ fontSize: 11, color: "var(--ink-500)", fontWeight: 400 }}>HQ target set for {r.target_set_for}</div> : r.vacant ? <div style={{ fontSize: 11, color: "var(--ink-500)", fontWeight: 400 }}>HQ-wise target for the vacant post</div> : null}{!r.vacant && r.not_on_sheet ? <div style={{ fontSize: 11, color: "var(--ink-500)", fontWeight: 400 }}>target only, not on the sales sheet</div> : null}</td><td>{r.hq}</td><td style={{ fontSize: 12.5 }}>{r.region}</td>
                  <td title={r.target_uploaded ? "Uploaded monthly target" : "Target from the performance sheet"}>
                    {num(r.target, 2)}{r.target_uploaded ? <span style={{ color: "var(--gold-600, #b7791f)", fontSize: 11 }}> ●</span> : null}
                  </td>
                  {(r.weeks || [null, null, null, null]).map((w, i) => <td key={i} style={{ color: w == null ? "var(--ink-400)" : undefined }}>{num(w, 2)}</td>)}
                  <td style={{ fontWeight: 600 }}>{num(r.sales, 2)}</td><td><AchBar value={r.achievement_pct} /></td>
                  {data.prev_month && <><td>{num(r.prev, 2)}</td><td><Change value={r.change_pct} /></td></>}
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={12} style={{ color: "var(--ink-500)" }}>No one matches.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>}
    </>
  );
}

/* ------------------------------ Regions ------------------------------ */
function RegionsView({ data, compareLabel }) {
  const e = data.employees;
  const [selected, setSelected] = useState(null);
  if (e.regions.length === 0) return <EmptyState text="No territory sheet for this month." />;
  const regions = [...e.regions].sort((a, z) => (z.achievement_pct ?? -1) - (a.achievement_pct ?? -1));
  const sel = selected || regions[0].region;
  const monthsMeta = Object.fromEntries(data.company_trend.map((t) => [t.month, t]));
  const selTrend = (e.region_trend.find((r) => r.region === sel)?.series || [])
    .map((s) => ({ ...s, label: trendLabel(monthsMeta[s.month] || { month: s.month }) }));

  return (
    <>
      <Card title={`${monthLabel(data.month)}: % of target achieved, by region`}
        note={`Totals worked out from the HQ rows. Dashed line: 100%${e.complete ? "" : ` (the month is at week ${e.week})`}.`}>
        <div style={{ height: Math.max(220, regions.length * 34 + 40) }}>
          <ResponsiveContainer>
            <BarChart data={regions} layout="vertical" margin={{ top: 0, right: 56, left: 8, bottom: 0 }}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 12 }} domain={[0, (max) => Math.max(100, Math.ceil(max / 10) * 10)]} unit="%" />
              <YAxis type="category" dataKey="region" width={140} tick={{ fontSize: 12 }} interval={0} />
              <Tooltip {...tooltipStyle} formatter={(v) => pct(v)} />
              <ReferenceLine x={100} stroke={C_TARGET} strokeDasharray="6 4" />
              <Bar dataKey="achievement_pct" name="Achieved" fill={C_CUR} radius={[0, 4, 4, 0]} isAnimationActive={false}
                onClick={(d) => setSelected(d.region)} style={{ cursor: "pointer" }}>
                <LabelList dataKey="achievement_pct" position="right" formatter={(v) => (v == null ? "" : `${num(v, 1)}%`)} style={{ fontSize: 11, fill: "#0f172a" }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="scroll-x" style={{ marginTop: 10 }}>
          <table className="data-table">
            <thead><tr><th>Region</th><th>HQs</th><th>BE / KAMs</th><th>Target</th><th>Sales</th><th>Achieved</th>{data.prev_month && <><th>{monthLabel(data.prev_month)}{e.complete ? "" : " (same wk)"}</th><th>Change</th></>}</tr></thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.region} onClick={() => setSelected(r.region)} style={{ cursor: "pointer", background: r.region === sel ? "var(--ink-100)" : undefined }}>
                  <td style={{ fontWeight: 600 }}>{r.region}</td><td>{r.hqs}</td><td>{r.employees}</td>
                  <td>{lakhs(r.target)}</td><td>{lakhs(r.sales)}</td><td><AchBar value={r.achievement_pct} /></td>
                  {data.prev_month && <><td>{lakhs(r.prev)}</td><td><Change value={r.change_pct} /></td></>}
                </tr>
              ))}
              <tr style={{ fontWeight: 700, background: "var(--ink-100)" }}>
                <td>All India</td><td>{e.total.hqs}</td><td>{e.total.employees}</td><td>{lakhs(e.total.target)}</td><td>{lakhs(e.total.sales)}</td>
                <td><AchBar value={e.total.achievement_pct} /></td>
                {data.prev_month && <><td>{lakhs(e.total.prev)}</td><td><Change value={e.total.change_pct} /></td></>}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`${sel}: month on month`} note="₹ lakhs. Bars are sales, dashed line is target; numbers above bars are % achieved. Pick a region above.">
        <div style={{ height: 260 }}>
          <ResponsiveContainer>
            <ComposedChart data={selTrend} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11.5 }} interval={0} />
              <YAxis tick={{ fontSize: 12 }} width={44} />
              <Tooltip {...tooltipStyle} formatter={(v, n) => [lakhs(v), n]} />
              <Legend />
              <Bar dataKey="sales" name="Sales" fill={C_CUR} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="achievement_pct" position="top" formatter={(v) => (v == null ? "" : `${Math.round(v)}%`)} style={{ fontSize: 10.5, fill: "#334155" }} />
              </Bar>
              <Line type="linear" dataKey="target" name="Target" stroke={C_TARGET} strokeDasharray="6 4" strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </>
  );
}
