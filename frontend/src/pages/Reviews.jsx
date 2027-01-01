import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, StatCard, Modal } from "../components/UI";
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
const GRADE_STYLE = {
  A: { background: "#dcfce7", color: "#15803d" },
  B: { background: "#dbeafe", color: "#1d4ed8" },
  C: { background: "#fef3c7", color: "#92400e" },
  D: { background: "#fee2e2", color: "#b91c1c" },
};
const SORTS = { review: "Low performers first", score_low: "Score: lowest first", score_high: "Score: highest first", name: "Name" };

export function ScoreBadge({ score, grade, big = false }) {
  if (score == null) return <span style={{ color: "var(--ink-500)" }}>—</span>;
  const st = GRADE_STYLE[grade] || GRADE_STYLE.C;
  return (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6 }}>
      <span style={{ fontSize: big ? 34 : 18, fontWeight: 800, color: "var(--ink-900)" }}>{score}</span>
      <span className="badge" style={{ ...st, fontWeight: 700 }}>Grade {grade}</span>
    </span>
  );
}

function rankText(r) {
  return r ? `#${r[0]} of ${r[1]}` : "—";
}

// Score over the last months: a small line, red dots on low-performer months
export function Sparkline({ history, width = 96, height = 28 }) {
  const pts = (history || []).filter((h) => h.score != null);
  if (pts.length === 0) return <span style={{ color: "var(--ink-500)", fontSize: 12 }}>—</span>;
  const n = history.length;
  const x = (i) => (n === 1 ? width / 2 : 4 + (i * (width - 8)) / (n - 1));
  const y = (s) => height - 4 - (s / 100) * (height - 8);
  const coords = history.map((h, i) => (h.score == null ? null : [x(i), y(h.score), h]));
  const path = coords.filter(Boolean).map((c, i) => `${i ? "L" : "M"}${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(" ");
  const label = history.map((h) => `${monthLabel(h.month)}: ${h.score ?? "—"}${h.low_performer ? " (low)" : ""}`).join(", ");
  return (
    <svg width={width} height={height} role="img" aria-label={`Score by month. ${label}`}>
      <title>{label}</title>
      <line x1="0" x2={width} y1={y(50)} y2={y(50)} stroke="#e2e8f0" strokeDasharray="3 3" />
      <path d={path} fill="none" stroke="#257de0" strokeWidth="2" />
      {coords.filter(Boolean).map(([cx, cy, h], i) => (
        <circle key={i} cx={cx} cy={cy} r="3.5" fill={h.low_performer ? "#dc2626" : "#257de0"} stroke="#fff" strokeWidth="1.5" />
      ))}
    </svg>
  );
}

export function ScoreParts({ parts, weights, labels }) {
  const keys = Object.keys(weights || {}).filter((k) => parts?.[k] != null);
  if (keys.length === 0) return <div style={{ color: "var(--ink-500)", fontSize: 13 }}>Not enough figures for a score.</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {keys.map((k) => (
        <div key={k} style={{ display: "grid", gridTemplateColumns: "150px 1fr 40px", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <span>{labels[k]} <span style={{ color: "var(--ink-500)" }}>({weights[k]}%)</span></span>
          <div style={{ height: 8, background: "var(--ink-100)", borderRadius: 4, overflow: "hidden" }}>
            <div style={{ width: `${parts[k]}%`, height: "100%", borderRadius: 4, background: parts[k] >= 100 ? "var(--success)" : "#257de0" }} />
          </div>
          <b style={{ textAlign: "right" }}>{parts[k]}</b>
        </div>
      ))}
    </div>
  );
}

export function TargetCell({ e }) {
  if (e.achievement_pct == null) return <span style={{ color: "var(--ink-500)" }}>—</span>;
  const low = e.perf_complete && e.minimums && e.achievement_pct < e.minimums.achievement;
  return (
    <div title={`Secondary sales ₹${e.secondary_sales} L of target ₹${e.target} L`}>
      <span style={low ? BAD : { fontWeight: 600 }}>{e.achievement_pct}%</span>
      <div style={{ fontSize: 11.5, color: "var(--ink-500)" }}>
        ₹{e.secondary_sales ?? "—"} / {e.target ?? "—"} L{e.perf_complete ? "" : ` · to wk ${e.perf_week}`}
      </div>
    </div>
  );
}

export default function Reviews() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("review");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(null);
  const [showUpload, setShowUpload] = useState(params.get("upload") === "1");
  const poll = useRef(null);

  function load(m = month, quiet = false) {
    if (!quiet) setData(null);
    return api.get("/reviews", { params: m ? { month: m } : {} })
      .then((res) => setData(res.data))
      .catch((e) => toast.error(apiErrorMessage(e)));
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(month); }, [month]);

  // While an AI job runs, refresh quietly every few seconds
  const aiPending = data?.ai && Object.values(data.ai).some((v) => v?.status === "pending");
  useEffect(() => {
    clearInterval(poll.current);
    if (aiPending) poll.current = setInterval(() => load(data.month, true), 4000);
    return () => clearInterval(poll.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiPending, data?.month]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const out = data.employees.filter((e) =>
      (filter !== "low" || e.low_performer) &&
      (filter !== "repeat" || e.repeat_low) &&
      (filter !== "unaddressed" || (e.low_performer && e.comments.length === 0)) &&
      (!q || [e.name, e.code, e.hq, e.designation, e.region].some((v) => v && v.toLowerCase().includes(q))));
    const sc = (e, dflt) => (e.score == null ? dflt : e.score);
    if (sort === "score_low") out.sort((a, b) => sc(a, 999) - sc(b, 999));
    if (sort === "score_high") out.sort((a, b) => sc(b, -1) - sc(a, -1));
    if (sort === "name") out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return out;
  }, [data, filter, sort, query]);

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

  async function runAi(kind) {
    try {
      await api.post("/reviews/ai", null, { params: { month: data.month, kind } });
      load(data.month, true);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  const canUpload = data?.can_upload;
  const t = data?.thresholds || { avg_calls: 6, avg_hours: 6, achievement: 60 };
  const s = data?.summary;
  const custom = data?.rules && Object.keys(data.rules.by_designation || {}).length > 0;
  const openEmp = data?.employees.find((x) => x.key === open);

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
              <button key={m} className={`chip ${data.month === m ? "active" : ""}`} onClick={() => { setOpen(null); setMonth(m); }}>
                {monthLabel(m)}
              </button>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
            <StatCard label="Employees" value={s.employees} sub={s.avg_score != null ? `Average score ${s.avg_score}` : ""} />
            <StatCard
              label="Low Performers"
              value={s.low_performers}
              accent={s.low_performers ? "var(--danger)" : "var(--success)"}
              sub={s.employees ? `${Math.round((s.low_performers / s.employees) * 100)}% of employees` : ""}
            />
            <StatCard label="Low 2+ Months Running" value={s.repeat_low} accent={s.repeat_low ? "var(--danger)" : undefined} sub="repeat low performers" />
            <StatCard label="Low Performers Addressed" value={`${s.low_addressed} / ${s.low_performers}`} sub="with a manager's remark" />
            <StatCard label="Avg Target Achieved" value={num(s.avg_achievement_pct, "%")} sub={`${s.with_target} matched to the territory sheet`} />
            {data.show_total_sales && <StatCard label="Total Sales" value={rupeesShort(s.total_sales)} sub={rupees(s.total_sales)} />}
            <StatCard label="Avg Calls · Hours / Day" value={`${num(s.avg_calls)} · ${num(s.avg_hours)}`} sub={`Minimums ${t.avg_calls} · ${t.avg_hours}`} />
            <StatCard label="Avg TP Deviation" value={num(s.avg_tp_deviation_pct, "%")} sub="of days present" />
          </div>

          <div className="card card-pad" style={{ marginBottom: 14, fontSize: 13.5 }}>
            <b>Low performer</b> = average doctor calls below {t.avg_calls} a day, <b>or</b> average hours below{" "}
            {t.avg_hours} a day, <b>or</b> sales below their own CTC + expenses (for a manager, the team&apos;s sales and costs), <b>or</b> secondary sales below{" "}
            {t.achievement}% of territory target (once the month's territory sheet is complete).
            {custom && <> Some designations have their own minimums (set by the chairman on Users &amp; Access).</>}
            <div style={{ marginTop: 6, color: "var(--ink-500)" }}>
              This month: {s.reason_counts.calls} below the calls minimum · {s.reason_counts.hours} below the hours minimum ·{" "}
              {s.reason_counts.sales} with sales below CTC + expenses · {s.reason_counts.target} below target
            </div>
            <div style={{ marginTop: 6, color: "var(--ink-500)" }}>
              <b>Score</b> (out of 100): {Object.entries(data.score_weights).filter(([, w]) => w > 0).map(([k, w]) => `${data.score_labels[k]} ${w}%`).join(" · ")}.
              Review meeting = what the month's meetings said (positive / neutral / concern) and whether last month's action items were met.
              Weightage is set by the chairman on Users &amp; Access; parts with no figures are left out. Grade A 85+, B 70+, C 50+, D below 50; a low performer is graded C at best.
            </div>
          </div>

          {data.show_meeting_notes && <AiPanel data={data} onRun={runAi} />}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            {[["all", `All (${data.employees.length})`], ["low", `Low performers (${s.low_performers})`],
              ["repeat", `Low 2+ months (${s.repeat_low})`], ["unaddressed", `Not yet addressed (${s.low_performers - s.low_addressed})`]].map(([k, l]) => (
              <button key={k} className={`chip ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>{l}</button>
            ))}
            <select className="select" style={{ maxWidth: 210, marginLeft: "auto" }} value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <input className="input" style={{ maxWidth: 240 }} placeholder="Search name, HQ, region…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>

          {rows.length === 0 ? (
            <EmptyState text={filter !== "all" ? "No one in this list this month." : "No employees match your search."} />
          ) : (
            <div className="card card-pad">
              <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 8 }}>Click an employee for the score breakdown, months, remarks{data.show_meeting_notes ? ", meeting notes and AI summary" : ""}.</div>
              <div className="scroll-x">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Score</th>
                      <th>Last months</th>
                      <th>Review</th>
                      {data.show_meeting_notes && <th>Last month's actions</th>}
                      <th>Target achieved</th>
                      <th>Avg Calls / Day</th>
                      <th>Avg Hours / Day</th>
                      <th>TP Deviation</th>
                      <th>Sales</th>
                      <th>CTC + Expenses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((e) => {
                      const lowSales = e.sales != null && e.cost != null && e.sales < e.cost;
                      const m = e.minimums || t;
                      const isOpen = open === e.key;
                      return (
                        <Fragment key={e.key}>
                          <tr onClick={() => setOpen(isOpen ? null : e.key)}
                            style={{ cursor: "pointer", background: isOpen ? "var(--ink-100)" : e.low_performer ? "rgba(220, 38, 38, 0.05)" : undefined }}>
                            <td>
                              <div style={{ fontWeight: 600, color: "var(--brand-700)" }}>{e.name} ›</div>
                              <div style={{ fontSize: 12, color: "var(--ink-500)" }}>
                                {[e.designation, e.hq, e.region].filter(Boolean).join(" · ")}
                              </div>
                            </td>
                            <td style={{ minWidth: 150 }}>
                              <ScoreBadge score={e.score} grade={e.grade} />
                              <div style={{ fontSize: 11.5, color: "var(--ink-500)" }}>
                                {rankText(e.rank?.overall)} overall{e.rank?.designation ? ` · ${rankText(e.rank.designation)} ${e.designation || ""}` : ""}
                              </div>
                            </td>
                            <td>
                              <Sparkline history={e.history} />
                              {e.repeat_low && (
                                <div><span className="badge" style={{ background: "#fee2e2", color: "#b91c1c" }}>⚠ Low {e.low_streak} months running</span></div>
                              )}
                            </td>
                            <td style={{ minWidth: 190 }}>
                              {e.low_performer ? (
                                <>
                                  <span className="badge" style={{ background: "#fee2e2", color: "#b91c1c" }}>▼ Low performer</span>
                                  <ul style={{ margin: "4px 0 0", paddingLeft: 16, fontSize: 12, color: "var(--ink-700)" }}>
                                    {e.reasons.map((r) => <li key={r}>{r}</li>)}
                                  </ul>
                                </>
                              ) : (
                                <span className="badge" style={{ background: "#dcfce7", color: "#15803d" }}>✓ Meets criteria</span>
                              )}
                              {e.comments.length > 0 && <div style={{ fontSize: 11.5, color: "var(--ink-500)", marginTop: 3 }}>💬 {e.comments.length} remark{e.comments.length > 1 ? "s" : ""}</div>}
                            </td>
                            {data.show_meeting_notes && <td style={{ minWidth: 180 }}><FollowupSummary items={e.followups} /></td>}
                            <td><TargetCell e={e} /></td>
                            <td style={e.avg_calls != null && e.avg_calls < m.avg_calls ? BAD : undefined}>{num(e.avg_calls)}</td>
                            <td style={e.avg_hours != null && e.avg_hours < m.avg_hours ? BAD : undefined}>{num(e.avg_hours)}</td>
                            <td>{num(e.tp_deviation_pct, "%")}</td>
                            <td style={lowSales ? BAD : undefined}
                                title={e.team_size ? `Team total: sales of the ${e.team_size} people under them` : undefined}>
                              {rupees(e.sales)}
                              {e.team_size ? <div style={{ fontSize: 11, color: "var(--ink-500)" }}>team of {e.team_size}</div> : null}
                            </td>
                            <td title={e.cost == null ? undefined : e.team_size ? `Own and team CTC ${rupees(e.ctc)} + expenses ${rupees(e.expenses)} (own ${rupees(e.own_cost)})`
                                       : `CTC ${rupees(e.ctc)} + expenses ${rupees(e.expenses)}`}>{e.cost == null ? "" : rupees(e.cost)}</td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {openEmp && (
        <Modal title={`${openEmp.name} · ${[openEmp.designation, openEmp.hq].filter(Boolean).join(" · ")} · ${monthLabel(data.month)}`}
          onClose={() => setOpen(null)} width={1100}>
          <EmployeeDetail e={openEmp} data={data} onChanged={() => load(data.month, true)} />
        </Modal>
      )}

      {showUpload && (
        <UploadModal
          endpoint="/reviews/upload"
          title="Upload Employee Review Sheet"
          hint="Excel (.xlsx) with one row per employee: Month, Employee Name, Designation, HQ, Sales, CTC, Expenses, Days Present, Hours Worked, Doctor Calls, TP Deviated Days. Average columns (Avg Hours, Avg Calls) can be given instead of totals. If there is no Month column, name the sheet by month (e.g. “Sep 2026”). Re-uploading a month replaces it. Targets come from the Performance territory sheet."
          onClose={closeUpload}
          onDone={() => load(month)}
        />
      )}
    </div>
  );
}

const AI_STATUS = { pending: "Working…", done: "Done", failed: "Failed", not_configured: "AI not set up" };

function AiPanel({ data, onRun }) {
  const ai = data.ai || {};
  const line = (kind, label, button, note) => {
    const st = ai[kind] || {};
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "6px 0" }}>
        <div style={{ flex: "1 1 280px" }}>
          <b>{label}</b>
          <div style={{ fontSize: 12.5, color: "var(--ink-500)" }}>{note}</div>
        </div>
        <span style={{ fontSize: 12.5, color: st.status === "failed" ? "var(--danger)" : "var(--ink-500)" }}>
          {st.status ? `${AI_STATUS[st.status] || st.status}${st.status === "done" && st.count != null ? ` · ${st.count} employee${st.count === 1 ? "" : "s"}` : ""}` : "Not run yet"}
          {st.error ? ` — ${st.error}` : ""}
        </span>
        <button className="btn btn-outline btn-sm" disabled={!ai.configured || st.status === "pending"} onClick={() => onRun(kind)}>
          {st.status === "pending" ? "Working…" : button}
        </button>
      </div>
    );
  };
  return (
    <div className="card card-pad" style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-500)", textTransform: "uppercase", marginBottom: 4 }}>AI · chairman, CEO and HR only</div>
      {line("followups", `Were ${monthLabel(ai.followup_from)}'s action items met?`, "Check now",
        `Checks the action items set in ${monthLabel(ai.followup_from)}'s review meetings against ${monthLabel(data.month)}'s figures. Runs by itself when a review sheet is uploaded.`)}
      {line("summaries", "Summary for each employee", "Write summaries",
        "A short note per employee: strengths, gaps and 1–2 focus actions for next month, from all their figures, meeting notes and remarks.")}
      {!ai.configured && <div style={{ fontSize: 12.5, color: "var(--danger)" }}>AI is not set up on the server (no API key).</div>}
    </div>
  );
}

const FOLLOW_STYLE = {
  met: { icon: "✓", label: "Met", color: "#15803d", background: "#dcfce7" },
  partly: { icon: "◐", label: "Partly", color: "#92400e", background: "#fef3c7" },
  not_met: { icon: "✗", label: "Not met", color: "#b91c1c", background: "#fee2e2" },
  unclear: { icon: "?", label: "Can't tell", color: "#334155", background: "#e2e8f0" },
};

function FollowupSummary({ items }) {
  if (!items || items.length === 0) return <span style={{ color: "var(--ink-500)", fontSize: 12 }}>—</span>;
  const counts = {};
  items.forEach((i) => { counts[i.status] = (counts[i.status] || 0) + 1; });
  return (
    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
      {Object.entries(counts).map(([st, n]) => {
        const f = FOLLOW_STYLE[st] || FOLLOW_STYLE.unclear;
        return <span key={st} className="badge" style={{ background: f.background, color: f.color }}>{f.icon} {n} {f.label.toLowerCase()}</span>;
      })}
    </div>
  );
}

function Followups({ items }) {
  if (!items || items.length === 0) return <div style={{ color: "var(--ink-500)", fontSize: 13 }}>No action items from last month's meetings.</div>;
  return (
    <ul style={{ margin: 0, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((i, n) => {
        const f = FOLLOW_STYLE[i.status] || FOLLOW_STYLE.unclear;
        return (
          <li key={n} style={{ fontSize: 13 }}>
            <span className="badge" style={{ background: f.background, color: f.color, marginRight: 6 }}>{f.icon} {f.label}</span>
            {i.action}
            {i.evidence && <div style={{ fontSize: 12, color: "var(--ink-500)", marginLeft: 4 }}>{i.evidence}</div>}
          </li>
        );
      })}
    </ul>
  );
}

function Section({ title, children }) {
  return (
    <div style={{ background: "#fff", border: "1px solid var(--ink-100)", borderRadius: 10, padding: 12 }}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );
}

function EmployeeDetail({ e, data, onChanged }) {
  const toast = useToast();
  const [remark, setRemark] = useState("");
  const [plan, setPlan] = useState("");
  const [busy, setBusy] = useState(false);
  const sum = e.ai_summary;

  async function addRemark(ev) {
    ev.preventDefault();
    if (!remark.trim()) return;
    setBusy(true);
    try {
      await api.post("/reviews/comments", { month: data.month, key: e.key, name: e.name, remark, plan });
      setRemark(""); setPlan("");
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function del(id) {
    try { await api.delete(`/reviews/comments/${id}`); onChanged(); } catch (err) { toast.error(apiErrorMessage(err)); }
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12 }}>
      <Section title={`Score ${e.score ?? "—"} — how it is made up`}>
        <ScoreParts parts={e.score_parts} weights={data.score_weights} labels={data.score_labels} />
        <div style={{ fontSize: 12, color: "var(--ink-500)", marginTop: 8 }}>
          Rank {rankText(e.rank?.overall)} overall · {rankText(e.rank?.designation)} among {e.designation || "same designation"} · {rankText(e.rank?.hq)} in {e.hq || "HQ"}.
          Minimums for {e.designation || "this designation"}: {e.minimums.avg_calls} calls, {e.minimums.avg_hours} h a day, {e.minimums.achievement}% of target.
        </div>
      </Section>

      <Section title="Last months">
        <table className="data-table" style={{ fontSize: 12.5 }}>
          <thead><tr><th>Month</th><th>Score</th><th>Target achieved</th><th>Review</th></tr></thead>
          <tbody>
            {[...(e.history || [])].reverse().map((h) => (
              <tr key={h.month}>
                <td>{monthLabel(h.month)}</td><td>{h.score ?? "—"}</td><td>{num(h.achievement_pct, "%")}</td>
                <td>{h.low_performer == null ? "—" : h.low_performer ? <span style={BAD}>▼ Low</span> : <span style={{ color: "var(--success)" }}>✓ OK</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {data.show_meeting_notes && (
        <Section title="AI summary">
          {sum ? (
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>
              <div>{sum.summary}</div>
              {sum.strengths?.length > 0 && <div style={{ marginTop: 6 }}><b style={{ color: "#15803d" }}>Strengths:</b> {sum.strengths.join("; ")}</div>}
              {sum.gaps?.length > 0 && <div style={{ marginTop: 4 }}><b style={{ color: "#b91c1c" }}>Gaps:</b> {sum.gaps.join("; ")}</div>}
              {sum.focus?.length > 0 && <div style={{ marginTop: 4 }}><b>Focus next month:</b> {sum.focus.join("; ")}</div>}
            </div>
          ) : <div style={{ color: "var(--ink-500)", fontSize: 13 }}>Not written yet — use "Write summaries" above.</div>}
        </Section>
      )}

      {data.show_meeting_notes && (
        <Section title={`${monthLabel(data.ai?.followup_from)} action items — met?`}>
          <Followups items={e.followups} />
        </Section>
      )}

      {data.show_meeting_notes && (
        <Section title={`What ${monthLabel(data.month)}'s meetings said`}>
          <MeetingNotes notes={e.meeting_notes} />
        </Section>
      )}

      <Section title="Managers' remarks">
        {e.comments.length === 0 && <div style={{ color: "var(--ink-500)", fontSize: 13, marginBottom: 8 }}>No remarks yet.</div>}
        {e.comments.map((c) => (
          <div key={c.id} style={{ fontSize: 13, borderBottom: "1px solid var(--ink-100)", padding: "6px 0" }}>
            <div>{c.remark}</div>
            {c.plan && <div style={{ marginTop: 2 }}><b>Plan:</b> {c.plan}</div>}
            <div style={{ fontSize: 11.5, color: "var(--ink-500)", marginTop: 2 }}>
              {c.author} ({(c.author_role || "").replace(/_/g, " ")}) · {new Date(c.created_at).toLocaleDateString("en-IN")}
              {c.can_delete && <button className="btn btn-outline btn-sm" style={{ marginLeft: 8, padding: "1px 8px" }} onClick={() => del(c.id)}>Delete</button>}
            </div>
          </div>
        ))}
        {data.can_comment && (
          <form onSubmit={addRemark} style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
            <textarea className="textarea" rows={2} placeholder="Remark (what was discussed)" value={remark} onChange={(ev) => setRemark(ev.target.value)} maxLength={2000} />
            <textarea className="textarea" rows={2} placeholder="Improvement plan (optional)" value={plan} onChange={(ev) => setPlan(ev.target.value)} maxLength={2000} />
            <button className="btn btn-primary btn-sm" disabled={busy || !remark.trim()} style={{ alignSelf: "flex-start" }}>{busy ? "Saving…" : "Add remark"}</button>
          </form>
        )}
      </Section>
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
