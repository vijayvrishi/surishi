import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { Loader, StatCard, StatusBadge, Progress, EmptyState } from "../components/UI";
import { monthLabel, rupeesShort, num } from "./Reviews";

export default function Dashboard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api
      .get("/dashboard")
      .then((res) => setData(res.data))
      .catch((e) => setErr(apiErrorMessage(e)));
  }, []);

  if (err) return <EmptyState text={err} />;
  if (!data) return <Loader label="Loading dashboard…" />;

  const { kpis, sales, todays_tasks, recent_tasks, company, reviews } = data;
  const hasTasks = kpis.total > 0 || recent_tasks.length > 0;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <div>
          <h1>Welcome, {user?.name?.split(" ")[0]}</h1>
          <div style={{ color: "var(--ink-500)", fontSize: 14 }}>
            {company?.name}{company?.tagline ? ` · ${company.tagline}` : ""}
          </div>
        </div>
        <Link to="/company" className="btn btn-outline btn-sm">🏢 About Surishi</Link>
      </div>

      {reviews && <ReviewOverview reviews={reviews} />}

      {hasTasks && (
      <>
      <h2 style={{ fontSize: 17, margin: "6px 0 12px" }}>Field Tasks · this month</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginBottom: 20 }}>
        <StatCard label="Total Tasks" value={kpis.total} />
        <StatCard label="Completed" value={kpis.completed} accent="var(--success)" />
        <StatCard label="In Progress" value={kpis.in_progress} accent="var(--warn)" />
        <StatCard label="Overdue" value={kpis.overdue} accent="var(--danger)" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 16, marginBottom: 20 }} className="dashboard-grid">
        <div className="card card-pad">
          <h3>Sales Collection vs Target</h3>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "var(--ink-500)", marginBottom: 8 }}>
            <span>₹{sales.collected_total.toLocaleString("en-IN")} collected</span>
            <span>Target ₹{sales.target_total.toLocaleString("en-IN")}</span>
          </div>
          <Progress pct={sales.achievement_pct} color="var(--gold-600)" />
          <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-500)" }}>
            {sales.achievement_pct}% achieved · {sales.count} sales items
          </div>
        </div>
        <div className="card card-pad">
          <h3>Completion Rate</h3>
          <div style={{ fontSize: 34, fontWeight: 800, color: "var(--brand-700)" }}>{kpis.completion_rate}%</div>
          <Progress pct={kpis.completion_rate} />
          <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-500)" }}>
            {kpis.completed} of {kpis.total} tasks completed this month
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }} className="dashboard-grid">
        <div className="card card-pad">
          <h3>Today's Focus</h3>
          {todays_tasks.length === 0 ? (
            <EmptyState text="Nothing due today." />
          ) : (
            <TaskMiniList tasks={todays_tasks} />
          )}
        </div>
        <div className="card card-pad">
          <h3>Recently Added</h3>
          {recent_tasks.length === 0 ? (
            <EmptyState text="No tasks yet." />
          ) : (
            <TaskMiniList tasks={recent_tasks} />
          )}
        </div>
      </div>
      </>
      )}

      {!reviews && !hasTasks && <EmptyState text="Nothing to show yet." />}
    </div>
  );
}

function ReviewOverview({ reviews }) {
  const { month, summary: s, thresholds: t, low_performers: low } = reviews;
  if (!month) {
    return (
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <h3 style={{ marginTop: 0 }}>Employee Review</h3>
        <div style={{ color: "var(--ink-500)", fontSize: 14 }}>
          No review sheet uploaded yet. <Link to="/reviews">Go to Employee Review →</Link>
        </div>
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "6px 0 12px" }}>
        <h2 style={{ fontSize: 17, margin: 0 }}>Employee Review · {monthLabel(month)}</h2>
        <Link to="/reviews" style={{ fontSize: 13.5 }}>View all employees →</Link>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginBottom: 16 }}>
        <StatCard label="Employees" value={num(s.employees)} />
        <StatCard label="Low Performers" value={num(s.low_performers)} accent={s.low_performers ? "var(--danger)" : "var(--success)"}
          sub={s.employees ? `${Math.round((s.low_performers / s.employees) * 100)}% of team` : undefined} />
        {reviews.show_total_sales && <StatCard label="Total Sales" value={rupeesShort(s.total_sales)} accent="var(--gold-600)" />}
        <StatCard label="Avg Doctor Calls / Day" value={num(s.avg_calls)} sub={`Minimum ${t.avg_calls}`}
          accent={s.avg_calls != null && s.avg_calls < t.avg_calls ? "var(--danger)" : undefined} />
        <StatCard label="Avg Hours / Day" value={num(s.avg_hours)} sub={`Minimum ${t.avg_hours}`}
          accent={s.avg_hours != null && s.avg_hours < t.avg_hours ? "var(--danger)" : undefined} />
        <StatCard label="Avg TP Deviation" value={num(s.avg_tp_deviation_pct, "%")} accent="var(--warn)" />
      </div>
      <div className="card card-pad">
        <h3 style={{ marginTop: 0 }}>Low Performers</h3>
        {s.low_performers > 0 && (
          <div style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 10 }}>
            Low calls: {s.reason_counts.calls} · Low hours: {s.reason_counts.hours} · Sales below CTC + expenses: {s.reason_counts.sales}
          </div>
        )}
        {low.length === 0 ? (
          <EmptyState text="No low performers this month." />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {low.map((e) => (
              <Link key={e.id || e.name} to="/reviews"
                style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", padding: "8px 10px", borderRadius: 8, background: "var(--ink-100)", color: "var(--ink-900)" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>{e.name}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ink-500)" }}>{[e.designation, e.hq].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                <div style={{ fontSize: 12, color: "var(--danger)", textAlign: "right" }}>{e.reasons.join(" · ")}</div>
              </Link>
            ))}
            {s.low_performers > low.length && (
              <Link to="/reviews" style={{ fontSize: 13 }}>+ {s.low_performers - low.length} more →</Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TaskMiniList({ tasks }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {tasks.map((t) => (
        <Link
          key={t.id}
          to={`/tasks/${t.id}`}
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 10px", borderRadius: 8, background: "var(--ink-100)", color: "var(--ink-900)" }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</div>
            <div style={{ fontSize: 11.5, color: "var(--ink-500)" }}>{t.hq || "—"} · {t.due_date || "no due date"}</div>
          </div>
          <StatusBadge status={t.status} />
        </Link>
      ))}
    </div>
  );
}
