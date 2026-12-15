import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, StatCard } from "../components/UI";
import { UploadModal } from "../components/UploadModal";

const MONTH_LABELS = { "01": "Jan", "02": "Feb", "03": "Mar", "04": "Apr", "05": "May", "06": "Jun", "07": "Jul", "08": "Aug", "09": "Sep", "10": "Oct", "11": "Nov", "12": "Dec" };

export function monthLabel(m) {
  if (!m) return "";
  const [y, mo] = m.split("-");
  return `${MONTH_LABELS[mo] || mo} ${y}`;
}

function rupees(v) {
  if (v == null) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}₹${Math.round(Math.abs(v)).toLocaleString("en-IN")}`;
}

export function rupeesShort(v) {
  if (v == null) return "—";
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  return rupees(v);
}

export function num(v, suffix = "") {
  return v == null ? "—" : `${v.toLocaleString("en-IN")}${suffix}`;
}

const BAD = { color: "var(--danger)", fontWeight: 700 };

export default function Reviews() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [lowOnly, setLowOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [showUpload, setShowUpload] = useState(params.get("upload") === "1");

  function load(m = month) {
    setData(null);
    api.get("/reviews", { params: m ? { month: m } : {} })
      .then((res) => setData(res.data))
      .catch((e) => toast.error(apiErrorMessage(e)));
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => load(month), [month]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.employees.filter((e) =>
      (!lowOnly || e.low_performer) &&
      (!q || [e.name, e.code, e.hq, e.designation].some((v) => v && v.toLowerCase().includes(q))));
  }, [data, lowOnly, query]);

  function closeUpload() {
    setShowUpload(false);
    if (params.get("upload")) setParams({}, { replace: true });
  }

  async function downloadTemplate() {
    try {
      const res = await api.get("/reviews/template", { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = "employee_review_template.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  const canUpload = data?.can_upload;
  const t = data?.thresholds || { avg_calls: 6, avg_hours: 6 };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ margin: 0 }}>Employee Review</h1>
        {canUpload && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-outline btn-sm" onClick={downloadTemplate}>Download Template</button>
            <button className="btn btn-gold btn-sm" onClick={() => setShowUpload(true)}>Upload Review Sheet</button>
          </div>
        )}
      </div>

      {data === null ? (
        <Loader />
      ) : data.months.length === 0 ? (
        <EmptyState text={canUpload
          ? "No employee reviews uploaded yet. Download the template, fill in each employee's month, and upload it."
          : "No employee reviews uploaded yet."} />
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
            {data.show_total_sales && <StatCard label="Total Sales" value={rupeesShort(data.summary.total_sales)} sub={rupees(data.summary.total_sales)} />}
            <StatCard label="Avg Doctor Calls / Day" value={num(data.summary.avg_calls)} sub={`Minimum ${t.avg_calls}`} />
            <StatCard label="Avg Hours / Day" value={num(data.summary.avg_hours)} sub={`Minimum ${t.avg_hours}`} />
            <StatCard label="Avg TP Deviation" value={num(data.summary.avg_tp_deviation_pct, "%")} sub="of days present" />
          </div>

          <div className="card card-pad" style={{ marginBottom: 14, fontSize: 13.5 }}>
            <b>Low performer</b> = average doctor calls below {t.avg_calls} a day, <b>or</b> average hours below{" "}
            {t.avg_hours} a day, <b>or</b> sales below their own CTC + expenses. Averages are per day present.
            <div style={{ marginTop: 6, color: "var(--ink-500)" }}>
              This month: {data.summary.reason_counts.calls} below the calls minimum ·{" "}
              {data.summary.reason_counts.hours} below the hours minimum ·{" "}
              {data.summary.reason_counts.sales} with sales below CTC + expenses
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <button className={`chip ${!lowOnly ? "active" : ""}`} onClick={() => setLowOnly(false)}>
              All ({data.employees.length})
            </button>
            <button className={`chip ${lowOnly ? "active" : ""}`} onClick={() => setLowOnly(true)}>
              Low performers ({data.summary.low_performers})
            </button>
            <input
              className="input"
              style={{ maxWidth: 260, marginLeft: "auto" }}
              placeholder="Search name, HQ or designation"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {rows.length === 0 ? (
            <EmptyState text={lowOnly ? "No low performers this month." : "No employees match your search."} />
          ) : (
            <div className="card card-pad">
              <div className="scroll-x">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Review</th>
                      {data.show_meeting_notes && <th>Meeting Notes (AI)</th>}
                      <th>HQ</th>
                      <th>Sales</th>
                      <th>CTC + Expenses</th>
                      <th>Days Present</th>
                      <th>Hours (Month)</th>
                      <th>Avg Hours / Day</th>
                      <th>Avg Calls / Day</th>
                      <th>TP Deviated Days</th>
                      <th>TP Deviation %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((e) => {
                      const lowSales = e.sales != null && e.cost != null && e.sales < e.cost;
                      return (
                        <tr key={e.id} style={e.low_performer ? { background: "rgba(220, 38, 38, 0.05)" } : undefined}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{e.name}</div>
                            {(e.designation || e.code) && (
                              <div style={{ fontSize: 12, color: "var(--ink-500)" }}>
                                {[e.designation, e.code].filter(Boolean).join(" · ")}
                              </div>
                            )}
                          </td>
                          <td style={{ minWidth: 190 }}>
                            {e.low_performer ? (
                              <>
                                <span className="badge" style={{ background: "#fee2e2", color: "#b91c1c" }}>Low performer</span>
                                <ul style={{ margin: "4px 0 0", paddingLeft: 16, fontSize: 12, color: "var(--ink-700)" }}>
                                  {e.reasons.map((r) => <li key={r}>{r}</li>)}
                                </ul>
                              </>
                            ) : (
                              <span className="badge" style={{ background: "#dcfce7", color: "#15803d" }}>Meets criteria</span>
                            )}
                          </td>
                          {data.show_meeting_notes && <td style={{ minWidth: 260 }}><MeetingNotes notes={e.meeting_notes} /></td>}
                          <td>{e.hq || "—"}</td>
                          <td style={lowSales ? BAD : undefined}>{rupees(e.sales)}</td>
                          <td title={e.cost != null ? `CTC ${rupees(e.ctc)} + expenses ${rupees(e.expenses)}` : undefined}>
                            {rupees(e.cost)}
                          </td>
                          <td>{num(e.days_present)}</td>
                          <td>{num(e.hours)}</td>
                          <td style={e.avg_hours != null && e.avg_hours < t.avg_hours ? BAD : undefined}>{num(e.avg_hours)}</td>
                          <td style={e.avg_calls != null && e.avg_calls < t.avg_calls ? BAD : undefined}>{num(e.avg_calls)}</td>
                          <td>{num(e.tp_deviated_days)}</td>
                          <td>{num(e.tp_deviation_pct, "%")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {showUpload && (
        <UploadModal
          endpoint="/reviews/upload"
          title="Upload Employee Review Sheet"
          hint="Excel (.xlsx) with one row per employee: Month, Employee Name, Designation, HQ, Sales, CTC, Expenses, Days Present, Hours Worked, Doctor Calls, TP Deviated Days. Average columns (Avg Hours, Avg Calls) can be given instead of totals. If there is no Month column, name the sheet by month (e.g. “Sep 2026”). Re-uploading a month replaces it."
          onClose={closeUpload}
          onDone={() => load(month)}
        />
      )}
    </div>
  );
}

const SENTIMENT_STYLE = {
  positive: { background: "#dcfce7", color: "#15803d", label: "Positive" },
  neutral: { background: "#e2e8f0", color: "#334155", label: "Neutral" },
  concern: { background: "#fee2e2", color: "#b91c1c", label: "Concern" },
};

// What the month's review meetings said about one employee, as picked out by the AI
export function MeetingNotes({ notes }) {
  if (!notes || notes.length === 0) return <span style={{ color: "var(--ink-500)", fontSize: 12 }}>—</span>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {notes.map((n, i) => {
        const st = SENTIMENT_STYLE[n.sentiment] || SENTIMENT_STYLE.neutral;
        return (
          <div key={i} style={{ fontSize: 12, lineHeight: 1.45 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <span className="badge" style={{ background: st.background, color: st.color }}>{st.label}</span>
              <span style={{ color: "var(--ink-500)" }}>{n.meeting}{n.meeting_date ? ` · ${n.meeting_date}` : ""}</span>
            </div>
            {n.summary && <div style={{ marginTop: 2 }}>{n.summary}</div>}
            {n.action_items?.length > 0 && (
              <div style={{ marginTop: 2 }}><b>Action:</b> {n.action_items.join("; ")}</div>
            )}
            {n.concerns?.length > 0 && (
              <div style={{ marginTop: 2, color: "#b91c1c" }}><b>Concern:</b> {n.concerns.join("; ")}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
