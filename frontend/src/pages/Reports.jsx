import { useEffect, useState } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from "recharts";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, StatCard } from "../components/UI";
import { monthLabel, rupeesShort, num } from "./Reviews";

const BAD = { color: "var(--danger)", fontWeight: 700 };

export default function Reports() {
  const toast = useToast();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [downloading, setDownloading] = useState(null);

  useEffect(() => {
    setData(null);
    api.get("/reports", { params: month ? { month } : {} })
      .then((res) => setData(res.data))
      .catch((e) => {
        toast.error(apiErrorMessage(e));
        setData({ error: apiErrorMessage(e) });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  async function download(kind) {
    setDownloading(kind);
    try {
      const res = await api.get(`/reports/${kind}`, { params: data?.month ? { month: data.month } : {}, responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `surishi_report_${data?.month || "empty"}.${kind === "pdf" ? "pdf" : "xlsx"}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setDownloading(null);
    }
  }

  const money = data?.show_money;
  const t = data?.thresholds || { avg_calls: 6, avg_hours: 6 };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h1 style={{ margin: 0 }}>Reports</h1>
          <div style={{ fontSize: 13, color: "var(--ink-500)" }}>Employee Review report{data?.month ? ` · ${monthLabel(data.month)}` : ""}</div>
        </div>
        {data && !data.error && data.month && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-outline btn-sm" onClick={() => download("excel")} disabled={!!downloading}>
              {downloading === "excel" ? "Preparing…" : "Excel"}
            </button>
            <button className="btn btn-gold btn-sm" onClick={() => download("pdf")} disabled={!!downloading}>
              {downloading === "pdf" ? "Preparing…" : "PDF"}
            </button>
          </div>
        )}
      </div>

      {data === null ? (
        <Loader label="Loading report…" />
      ) : data.error ? (
        <EmptyState text={data.error} />
      ) : !data.month ? (
        <EmptyState text="No Employee Review sheet has been uploaded yet. Reports are built from it." />
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            {data.months.map((m) => (
              <button key={m} className={`chip ${data.month === m ? "active" : ""}`} onClick={() => setMonth(m)}>
                {monthLabel(m)}
              </button>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
            <StatCard label="Employees" value={data.summary.employees} />
            <StatCard
              label="Low Performers"
              value={data.summary.low_performers}
              accent={data.summary.low_performers ? "var(--danger)" : "var(--success)"}
              sub={data.summary.employees ? `${Math.round((data.summary.low_performers / data.summary.employees) * 100)}% of employees` : ""}
            />
            {money && <StatCard label="Total Sales" value={rupeesShort(data.summary.total_sales)} />}
            <StatCard label="Avg Doctor Calls / Day" value={num(data.summary.avg_calls)} sub={`Minimum ${t.avg_calls}`} />
            <StatCard label="Avg Hours / Day" value={num(data.summary.avg_hours)} sub={`Minimum ${t.avg_hours}`} />
            <StatCard label="Avg TP Deviation" value={num(data.summary.avg_tp_deviation_pct, "%")} sub="of days present" />
          </div>

          {data.trend.length > 1 && <TrendCard trend={data.trend} money={money} />}

          <GroupTable title="HQ-wise" label="HQ" rows={data.by_hq} money={money} t={t}
                      note="Each person at their own HQ, on their own sales and CTC + expenses." />
          <GroupTable title="Designation-wise" label="Designation" rows={data.by_designation} money={money} t={t}
                      note="Managers count with their team's sales and CTC + expenses, as in P&L; nobody is counted twice." />

          {data.low_performers.length > 0 && (
            <div className="card card-pad" style={{ marginBottom: 16 }}>
              <h3>Low Performers ({data.low_performers.length})</h3>
              <div className="scroll-x">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th><th>Designation</th><th>HQ</th>
                      {money && <><th>Sales</th><th>CTC + Expenses</th></>}
                      <th title="Sales as a percentage of CTC + expenses; for a manager, the team's">Sales % of Cost</th>
                      <th>Avg Calls</th><th>Avg Hours</th><th>TP Dev %</th><th>Why</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.low_performers.map((e, i) => (
                      <tr key={`${e.name}-${i}`}>
                        <td style={{ fontWeight: 600 }}>
                          {e.name}
                          {e.team_size ? <div style={{ fontSize: 11, color: "var(--ink-500)", fontWeight: 400 }}>team of {e.team_size}</div> : null}
                        </td>
                        <td>{e.designation || "—"}</td>
                        <td>{e.hq || "—"}</td>
                        {money && <><td>{rupeesShort(e.sales)}</td><td>{rupeesShort(e.cost)}</td></>}
                        <td style={e.sales_to_cost_pct != null && e.sales_to_cost_pct < 100 ? BAD : undefined}>{num(e.sales_to_cost_pct, "%")}</td>
                        <td style={e.avg_calls != null && e.avg_calls < t.avg_calls ? BAD : undefined}>{num(e.avg_calls)}</td>
                        <td style={e.avg_hours != null && e.avg_hours < t.avg_hours ? BAD : undefined}>{num(e.avg_hours)}</td>
                        <td>{num(e.tp_deviation_pct, "%")}</td>
                        <td style={{ fontSize: 12.5 }}>{e.reasons.join(" · ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data.pnl && data.pnl.employees > 0 && <PnlCard pnl={data.pnl} />}
          {data.meetings && <MeetingsCard meetings={data.meetings} />}
        </>
      )}
    </div>
  );
}

function TrendCard({ trend, money }) {
  const rows = trend.map((r) => ({ ...r, label: monthLabel(r.month) }));
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h3>Month-on-month</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
        <div style={{ height: 220 }}>
          <ResponsiveContainer>
            <LineChart data={rows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" fontSize={12} />
              <YAxis fontSize={12} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="avg_calls" name="Avg calls/day" stroke="#0055A4" strokeWidth={2} />
              <Line type="monotone" dataKey="avg_hours" name="Avg hours/day" stroke="#C98F12" strokeWidth={2} />
              <Line type="monotone" dataKey="low_performers" name="Low performers" stroke="#dc2626" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="scroll-x">
          <table className="data-table">
            <thead>
              <tr><th>Month</th><th>Employees</th><th>Low</th>{money && <th>Sales</th>}<th>Sales % of Cost</th><th>TP Dev %</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month}>
                  <td>{r.label}</td>
                  <td>{r.employees}</td>
                  <td>{r.low_performers}</td>
                  {money && <td>{rupeesShort(r.sales)}</td>}
                  <td>{num(r.sales_to_cost_pct, "%")}</td>
                  <td>{num(r.avg_tp_deviation_pct, "%")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function GroupTable({ title, label, rows, money, t, note }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h3>{title}</h3>
      {note && <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 8 }}>{note}</div>}
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr>
              <th>{label}</th><th>Employees</th><th>Low Performers</th>
              {money && <><th>Sales</th><th>CTC + Expenses</th></>}
              <th title="Sales as a percentage of CTC + expenses">Sales % of Cost</th>
              <th>Avg Calls</th><th>Avg Hours</th><th>TP Dev %</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td style={{ fontWeight: 600 }}>{r.name}</td>
                <td>{r.employees}</td>
                <td style={r.low_performers ? BAD : undefined}>{r.low_performers}</td>
                {money && <><td>{rupeesShort(r.sales)}</td><td>{rupeesShort(r.cost)}</td></>}
                <td style={r.sales_to_cost_pct != null && r.sales_to_cost_pct < 100 ? BAD : undefined}>{num(r.sales_to_cost_pct, "%")}</td>
                <td style={r.avg_calls != null && r.avg_calls < t.avg_calls ? BAD : undefined}>{num(r.avg_calls)}</td>
                <td style={r.avg_hours != null && r.avg_hours < t.avg_hours ? BAD : undefined}>{num(r.avg_hours)}</td>
                <td>{num(r.avg_tp_deviation_pct, "%")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PnlCard({ pnl }) {
  const full = pnl.full;
  const table = (rows) => (
    <table className="data-table">
      <thead>
        <tr><th>Employee</th><th>Designation</th><th>HQ</th>{full && <><th>Collection</th><th>Expenditure</th></>}<th>Profit / Loss</th></tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.name}-${i}`}>
            <td style={{ fontWeight: 600 }}>{r.name}</td>
            <td>{r.designation || "—"}</td>
            <td>{r.hq || "—"}</td>
            {full && <><td>{rupeesShort(r.collection)}</td><td>{rupeesShort(r.expenditure)}</td></>}
            <td style={{ fontWeight: 700, color: r.profit < 0 ? "var(--danger)" : "var(--success)" }}>{rupeesShort(r.profit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h3>Employee P&amp;L</h3>
      <div style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 10 }}>
        {pnl.in_profit} in profit · <span style={pnl.in_loss ? BAD : undefined}>{pnl.in_loss} in loss</span> · collection − (CTC + expenses + 40% COGS on sales). Full detail on the Profit &amp; Loss page.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        <div className="scroll-x">
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Most profitable</div>
          {table(pnl.top)}
        </div>
        {pnl.bottom.length > 0 && (
          <div className="scroll-x">
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, color: "var(--danger)" }}>Biggest losses</div>
            {table(pnl.bottom)}
          </div>
        )}
      </div>
    </div>
  );
}

function MeetingsCard({ meetings }) {
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <h3>Review Meetings</h3>
      {meetings.count === 0 ? (
        <div style={{ fontSize: 13, color: "var(--ink-500)" }}>No meeting minutes posted for this month.</div>
      ) : (
        <>
          <div style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 10 }}>
            {meetings.count} meeting{meetings.count === 1 ? "" : "s"} ({meetings.by_level.hq || 0} HQ, {meetings.by_level.team || 0} BM / ABM) ·{" "}
            {meetings.employees_discussed} employees discussed · {meetings.sentiments.positive} positive ·{" "}
            {meetings.sentiments.neutral} neutral · <span style={meetings.sentiments.concern ? BAD : undefined}>{meetings.sentiments.concern} concern</span>
          </div>
          {meetings.concerns.length > 0 && (
            <div className="scroll-x">
              <table className="data-table">
                <thead><tr><th>Employee</th><th>Meeting</th><th>Concerns (AI)</th><th>Action items</th></tr></thead>
                <tbody>
                  {meetings.concerns.map((c, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{c.employee}{c.hq ? <div style={{ fontSize: 11.5, color: "var(--ink-500)", fontWeight: 400 }}>{c.hq}</div> : null}</td>
                      <td style={{ fontSize: 12.5 }}>{c.meeting}{c.meeting_date ? ` · ${c.meeting_date}` : ""}</td>
                      <td style={{ fontSize: 12.5 }}>{(c.concerns || []).join("; ") || c.summary}</td>
                      <td style={{ fontSize: 12.5 }}>{(c.action_items || []).join("; ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
