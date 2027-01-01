import { useEffect, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState } from "../components/UI";
import { monthLabel, num, rupeesShort, ScoreBadge, ScoreParts, Sparkline, TargetCell } from "./Reviews";

const BAD = { color: "var(--danger)", fontWeight: 700 };

function Figure({ label, value, sub, bad }) {
  return (
    <div className="card card-pad" style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-500)", textTransform: "uppercase" }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4, ...(bad ? { color: "var(--danger)" } : {}) }}>
        {bad ? "▼ " : ""}{value}
      </div>
      {sub && <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

// An employee's own monthly review: their score, how it is made up, what to
// improve, their last months and their manager's remarks. Nobody else's figures.
export default function MyScorecard() {
  const toast = useToast();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(undefined);

  useEffect(() => {
    api.get("/reviews/me", { params: month ? { month } : {} })
      .then((res) => setData(res.data))
      .catch((e) => { toast.error(apiErrorMessage(e)); setData(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  if (data === undefined) return <Loader />;
  if (!data) return <EmptyState text="Could not load your scorecard." />;
  if (!data.matched) {
    return (
      <div>
        <h1>My Scorecard</h1>
        <EmptyState text={`No monthly review found under the name “${data.name}”. Your review appears here once your name in the Employee Review sheet matches your login name — ask your manager or HR if it should be here.`} />
      </div>
    );
  }
  const e = data.employee;
  const m = e.minimums;
  const lowCalls = e.avg_calls != null && e.avg_calls < m.avg_calls;
  const lowHours = e.avg_hours != null && e.avg_hours < m.avg_hours;
  const lowSales = e.sales != null && e.cost != null && e.sales < e.cost;

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>My Scorecard</h1>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {data.months.map((mo) => (
          <button key={mo} className={`chip ${data.month === mo ? "active" : ""}`} onClick={() => setMonth(mo)}>{monthLabel(mo)}</button>
        ))}
      </div>

      <div className="card card-pad" style={{ marginBottom: 14, display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 13, color: "var(--ink-500)" }}>{e.name} · {[e.designation, e.hq, e.region].filter(Boolean).join(" · ")}</div>
          <div style={{ marginTop: 4 }}><ScoreBadge score={e.score} grade={e.grade} big /></div>
          <div style={{ fontSize: 13, color: "var(--ink-500)", marginTop: 4 }}>
            {e.rank?.designation ? `#${e.rank.designation[0]} of ${e.rank.designation[1]} ${e.designation || ""}` : ""}
            {e.rank?.hq ? ` · #${e.rank.hq[0]} of ${e.rank.hq[1]} in ${e.hq}` : ""}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12, color: "var(--ink-500)" }}>Score, last months</div>
          <Sparkline history={e.history} width={180} height={44} />
        </div>
        <div style={{ marginLeft: "auto" }}>
          {e.low_performer
            ? <span className="badge" style={{ background: "#fee2e2", color: "#b91c1c", fontSize: 13 }}>▼ Below the minimum{e.low_streak >= 2 ? ` · ${e.low_streak} months running` : ""}</span>
            : <span className="badge" style={{ background: "#dcfce7", color: "#15803d", fontSize: 13 }}>✓ Meets all minimums</span>}
        </div>
      </div>

      {e.reasons.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 14, borderLeft: "4px solid var(--danger)" }}>
          <b>What to improve</b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{e.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, marginBottom: 14 }}>
        <div className="card card-pad">
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-500)", textTransform: "uppercase" }}>Target achieved</div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}><TargetCell e={e} /></div>
          <div style={{ fontSize: 12.5, color: "var(--ink-500)" }}>Minimum {m.achievement}%</div>
        </div>
        <Figure label="Doctor calls / day" value={num(e.avg_calls)} sub={`Minimum ${m.avg_calls} · ${num(e.calls)} calls`} bad={lowCalls} />
        <Figure label="Hours / day" value={num(e.avg_hours)} sub={`Minimum ${m.avg_hours} · ${num(e.days_present)} days present`} bad={lowHours} />
        <Figure label="Tour plan deviation" value={num(e.tp_deviation_pct, "%")} sub={`${num(e.tp_deviated_days)} days`} />
        {e.cost != null ? (
          <Figure label={e.team_size ? "Team sales vs cost" : "Sales vs cost"} value={rupeesShort(e.sales)}
                  sub={e.team_size ? `Your team of ${e.team_size}: CTC + expenses ${rupeesShort(e.cost)}` : `Your CTC + expenses ${rupeesShort(e.cost)}`}
                  bad={lowSales} />
        ) : (
          <Figure label={e.team_size ? "Team sales" : "Sales"} value={rupeesShort(e.sales)}
                  sub={e.team_size ? `Your team of ${e.team_size}` : ""} />
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>How your score is made up</h3>
          <ScoreParts parts={e.score_parts} weights={data.score_weights} labels={data.score_labels} />
        </div>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>Last months</h3>
          <table className="data-table" style={{ fontSize: 13 }}>
            <thead><tr><th>Month</th><th>Score</th><th>Target achieved</th><th>Review</th></tr></thead>
            <tbody>
              {[...e.history].reverse().map((h) => (
                <tr key={h.month}>
                  <td>{monthLabel(h.month)}</td><td>{h.score ?? "—"}</td><td>{num(h.achievement_pct, "%")}</td>
                  <td>{h.low_performer == null ? "—" : h.low_performer ? <span style={BAD}>▼ Below</span> : <span style={{ color: "var(--success)" }}>✓ OK</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>Your manager's remarks</h3>
          {data.remarks.length === 0 ? <div style={{ color: "var(--ink-500)" }}>No remarks for {monthLabel(data.month)}.</div> : data.remarks.map((c, i) => (
            <div key={i} style={{ borderBottom: "1px solid var(--ink-100)", padding: "6px 0", fontSize: 13.5 }}>
              <div>{c.remark}</div>
              {c.plan && <div style={{ marginTop: 2 }}><b>Plan:</b> {c.plan}</div>}
              <div style={{ fontSize: 12, color: "var(--ink-500)" }}>{c.author} · {new Date(c.created_at).toLocaleDateString("en-IN")}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
