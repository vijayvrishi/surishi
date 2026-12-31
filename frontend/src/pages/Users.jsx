import { useEffect, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useAuth, ROLES, ROLE_LABELS } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { Loader, Modal, EmptyState } from "../components/UI";

export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState(null);
  const [editUser, setEditUser] = useState(null);
  const [resetUser, setResetUser] = useState(null);
  const [resetRequests, setResetRequests] = useState([]);
  const [pendingUsers, setPendingUsers] = useState([]);
  const [approveUser, setApproveUser] = useState(null);

  function load() {
    api.get("/users").then((res) => setUsers(res.data)).catch((e) => toast.error(apiErrorMessage(e)));
    api.get("/admin/reset-requests").then((res) => setResetRequests(res.data)).catch(() => {});
    api.get("/admin/pending-users").then((res) => setPendingUsers(res.data)).catch(() => {});
  }
  useEffect(load, []);

  async function rejectPending(u) {
    if (!window.confirm(`Reject the registration request from ${u.name} (${u.email})?`)) return;
    try {
      await api.delete(`/admin/pending-users/${u.id}`);
      toast.success("Registration rejected");
      load();
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  async function dismissRequest(id) {
    try {
      await api.delete(`/admin/reset-requests/${id}`);
      load();
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  async function handleDelete(u) {
    if (!window.confirm(`Delete user ${u.name}? This cannot be undone.`)) return;
    try {
      await api.delete(`/admin/users/${u.id}`);
      toast.success("User deleted");
      load();
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  async function handleClearData() {
    if (!window.confirm("Delete ALL tasks and ALL uploaded performance sheets? Users are kept. This cannot be undone.")) return;
    if (!window.confirm("Are you absolutely sure? Every task and uploaded sheet will be permanently removed.")) return;
    try {
      const res = await api.delete("/admin/data");
      const perf = Object.values(res.data.performance_deleted || {}).reduce((a, b) => a + b, 0);
      toast.success(`Cleared ${res.data.tasks_deleted} tasks and ${perf} performance rows`);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  if (users === null) return <Loader />;

  return (
    <div>
      <h1>Users &amp; Access</h1>

      <FeatureAccessCard />
      <ReviewRulesCard />

      {pendingUsers.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16, borderLeft: "4px solid var(--brand-700)" }}>
          <h3>Pending Registrations ({pendingUsers.length})</h3>
          <p style={{ fontSize: 12.5, color: "var(--ink-500)", marginBottom: 10 }}>
            New sign-ups wait here until an Admin approves them and confirms their designation.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {pendingUsers.map((u) => (
              <div key={u.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 10px", background: "var(--gold-100)", borderRadius: 8, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{u.name}</div>
                  <div style={{ fontSize: 12, color: "var(--ink-500)" }}>
                    {u.email} · requested {ROLE_LABELS[u.role] || u.role}{u.hq ? ` · ${u.hq}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn btn-gold btn-sm" onClick={() => setApproveUser(u)}>Approve</button>
                  <button className="btn btn-outline btn-sm" onClick={() => rejectPending(u)}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {resetRequests.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16, borderLeft: "4px solid var(--gold-600)" }}>
          <h3>Password Reset Requests ({resetRequests.length})</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {resetRequests.map((r) => {
              const target = users?.find((u) => u.email === r.email);
              return (
                <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 10px", background: "var(--gold-100)", borderRadius: 8, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{r.user_name || r.email}</div>
                    <div style={{ fontSize: 12, color: "var(--ink-500)" }}>
                      {r.email} · requested {new Date(r.requested_at).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {target && (
                      <button className="btn btn-gold btn-sm" onClick={() => setResetUser(target)}>Reset password</button>
                    )}
                    <button className="btn btn-outline btn-sm" onClick={() => dismissRequest(r.id)}>Dismiss</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card scroll-x">
        <table className="data-table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Role</th><th>HQ</th><th></th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>{ROLE_LABELS[u.role] || u.role}</td>
                <td>{u.hq || "—"}</td>
                <td>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-outline btn-sm" onClick={() => setEditUser(u)}>Edit</button>
                    <button className="btn btn-outline btn-sm" onClick={() => setResetUser(u)}>Reset PW</button>
                    {u.id !== me.id && (
                      <button className="btn btn-danger btn-sm" onClick={() => handleDelete(u)}>Delete</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card card-pad" style={{ marginTop: 20, borderLeft: "4px solid var(--danger)" }}>
        <h3 style={{ color: "var(--danger)" }}>Danger Zone</h3>
        <p style={{ fontSize: 13.5, color: "var(--ink-700)", marginBottom: 12 }}>
          Permanently delete <b>all tasks</b> and <b>all uploaded performance sheets</b>. User accounts are kept. This cannot be undone.
        </p>
        <button className="btn btn-danger" onClick={handleClearData}>Clear all tasks &amp; uploaded data</button>
      </div>

      {editUser && (
        <EditUserModal user={editUser} onClose={() => setEditUser(null)} onSaved={() => { setEditUser(null); load(); }} />
      )}
      {resetUser && (
        <ResetPasswordModal user={resetUser} onClose={() => { setResetUser(null); load(); }} />
      )}
      {approveUser && (
        <ApproveUserModal user={approveUser} onClose={() => setApproveUser(null)} onApproved={() => { setApproveUser(null); load(); }} />
      )}
    </div>
  );
}

function ApproveUserModal({ user, onClose, onApproved }) {
  const toast = useToast();
  const [role, setRole] = useState(user.role);
  const [hq, setHq] = useState(user.hq || "");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/admin/pending-users/${user.id}/approve`, { role, hq: hq || null });
      toast.success(`${user.name} approved`);
      onApproved();
    } catch (e2) {
      toast.error(apiErrorMessage(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Approve ${user.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 12 }}>
          {user.email} requested <b>{ROLE_LABELS[user.role] || user.role}</b>. Confirm or change the
          designation before approving.
        </p>
        <div className="field">
          <label className="field-label">Designation</label>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="field-label">HQ</label>
          <input className="input" value={hq} onChange={(e) => setHq(e.target.value)} placeholder="e.g. Mumbai" />
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
          {busy ? "Approving…" : "Approve & activate account"}
        </button>
      </form>
    </Modal>
  );
}

function EditUserModal({ user, onClose, onSaved }) {
  const toast = useToast();
  const [role, setRole] = useState(user.role);
  const [hq, setHq] = useState(user.hq || "");
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/admin/users/${user.id}`, { role, hq: hq || null, name });
      toast.success("User updated");
      onSaved();
    } catch (e2) {
      toast.error(apiErrorMessage(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Edit ${user.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label className="field-label">Name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">Role</label>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="field-label">HQ</label>
          <input className="input" value={hq} onChange={(e) => setHq(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
          {busy ? "Saving…" : "Save"}
        </button>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/admin/users/${user.id}/reset-password`, { new_password: pw });
      toast.success(`Password reset for ${user.name}`);
      onClose();
    } catch (e2) {
      toast.error(apiErrorMessage(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Reset password — ${user.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label className="field-label">New Password (min 6 chars)</label>
          <input className="input" type="password" required minLength={6} value={pw} onChange={(e) => setPw(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
          {busy ? "Resetting…" : "Reset Password"}
        </button>
      </form>
    </Modal>
  );
}

function FeatureAccessCard() {
  const toast = useToast();
  const { loadFeatures } = useAuth();
  const [data, setData] = useState(null);
  const [perms, setPerms] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/admin/permissions").then((res) => {
      setData(res.data);
      setPerms(res.data.permissions || {});
    }).catch((e) => toast.error(apiErrorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggle(role, feature) {
    setPerms((p) => {
      const cur = new Set(p[role] || []);
      cur.has(feature) ? cur.delete(feature) : cur.add(feature);
      return { ...p, [role]: [...cur] };
    });
  }

  async function save() {
    setBusy(true);
    try {
      await api.put("/admin/permissions", { permissions: perms });
      await loadFeatures(); // refresh own nav in case chairman changed something
      toast.success("Feature access saved");
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;

  return (
    <div className="card card-pad" style={{ marginBottom: 16, borderLeft: "4px solid var(--brand-700)" }}>
      <h3>Feature Access</h3>
      <p style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 12 }}>
        Choose which pages each role can see. Chairman always has full access; Profile is always visible.
        Profit &amp; Loss can only be given to the CEO, General Manager and Marketing Head, and Review Meetings
        only to the CEO and HR (shown as —). Reports also need Employee Review switched on. My Scorecard
        lets field staff (KAM, BM, AGM, PE, GM) see their own review only.
      </p>
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr>
              <th>Role</th>
              {data.features.map((f) => <th key={f} style={{ textAlign: "center" }}>{data.labels[f]}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.roles.map((role) => (
              <tr key={role}>
                <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{ROLE_LABELS[role] || data.role_labels[role]}</td>
                {data.features.map((f) => {
                  const allowed = !data.allowed_roles?.[f] || data.allowed_roles[f].includes(role);
                  return (
                    <td key={f} style={{ textAlign: "center" }}>
                      {allowed ? (
                        <input
                          type="checkbox"
                          aria-label={`${data.labels[f]} for ${ROLE_LABELS[role] || role}`}
                          style={{ width: 18, height: 18, cursor: "pointer" }}
                          checked={(perms[role] || []).includes(f)}
                          onChange={() => toggle(role, f)}
                        />
                      ) : (
                        <span style={{ color: "var(--ink-400, #94a3b8)" }} title="Not available for this role">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save Feature Access"}
      </button>
    </div>
  );
}

const RULE_FIELDS = [
  ["avg_calls", "Doctor calls / day"],
  ["avg_hours", "Hours / day"],
  ["achievement", "Target achieved %"],
];

// Employee Review minimums: one default, plus optional overrides per designation
function ReviewRulesCard() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [def, setDef] = useState({});
  const [by, setBy] = useState({});
  const [weights, setWeights] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/reviews/rules").then((res) => {
      setData(res.data);
      setDef(res.data.default);
      setBy(res.data.by_designation || {});
      setWeights(res.data.weights || {});
    }).catch(() => setData(null)); // no Employee Review yet: card stays hidden
  }, []);

  function setOver(key, field, value) {
    setBy((b) => ({ ...b, [key]: { ...(b[key] || {}), [field]: value === "" ? null : Number(value) } }));
  }

  async function save() {
    setBusy(true);
    try {
      const res = await api.put("/reviews/rules", { default: def, by_designation: by, weights });
      setDef(res.data.default);
      setBy(res.data.by_designation || {});
      setWeights(res.data.weights || {});
      toast.success("Review minimums and weightage saved");
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;
  const total = Object.values(weights).reduce((a, v) => a + (Number(v) || 0), 0);
  const totalOk = Math.abs(total - 100) < 0.01;
  return (
    <div className="card card-pad" style={{ marginBottom: 16, borderLeft: "4px solid var(--gold-600)" }}>
      <h3>Employee Review Score Weightage</h3>
      <p style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 12 }}>
        How much each criterion counts in an employee's score out of 100. Must add up to 100. Set a criterion to 0
        to leave it out of the score (it still counts towards low performer if below its minimum).
        <b> Review meeting</b> scores what that month's review meetings said about the employee (positive 100,
        neutral 60, concern 20) and whether last month's meeting action items were met (met 100, partly 50,
        not met 0), averaged; an employee not discussed in any meeting is scored on the other criteria.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
        {Object.keys(data.built_in_weights).map((k) => (
          <label key={k} style={{ fontSize: 13, fontWeight: 600 }}>
            {data.weight_labels[k]}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
              <input className="input" type="number" min="0" max="100" step="5" style={{ width: 90 }}
                value={weights[k] ?? ""} onChange={(e) => setWeights((w) => ({ ...w, [k]: e.target.value === "" ? 0 : Number(e.target.value) }))} />
              <span>%</span>
            </div>
          </label>
        ))}
      </div>
      <div style={{ marginTop: 8, fontSize: 13, fontWeight: 700, color: totalOk ? "var(--success)" : "var(--danger)" }}>
        {totalOk ? "✓" : "✗"} Total {Math.round(total * 10) / 10}%{totalOk ? "" : " — must be 100%"}
        <button type="button" className="btn btn-outline btn-sm" style={{ marginLeft: 10 }} onClick={() => setWeights({ ...data.built_in_weights })}>
          Reset to standard
        </button>
      </div>

      <h3 style={{ marginTop: 22 }}>Employee Review Minimums</h3>
      <p style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 12 }}>
        Below any of these an employee is a low performer (sales below CTC + expenses always counts; for a manager, the team's sales against the team's CTC + expenses, as in P&amp;L).
        Leave a designation's box empty to use the default. Target achieved % counts once the month's territory
        sheet is complete.
      </p>
      <div className="scroll-x">
        <table className="data-table">
          <thead>
            <tr><th>Designation</th>{RULE_FIELDS.map(([k, l]) => <th key={k}>{l}</th>)}</tr>
          </thead>
          <tbody>
            <tr style={{ background: "var(--ink-100)" }}>
              <td style={{ fontWeight: 700 }}>Default (everyone)</td>
              {RULE_FIELDS.map(([k]) => (
                <td key={k}>
                  <input className="input" type="number" min="0" max={data.limits[k]} step="0.5" style={{ width: 90 }}
                    value={def[k] ?? ""} onChange={(e) => setDef((d) => ({ ...d, [k]: e.target.value === "" ? null : Number(e.target.value) }))} />
                </td>
              ))}
            </tr>
            {data.designations.map((d) => (
              <tr key={d.key}>
                <td style={{ fontWeight: 600 }}>{d.label}</td>
                {RULE_FIELDS.map(([k]) => (
                  <td key={k}>
                    <input className="input" type="number" min="0" max={data.limits[k]} step="0.5" style={{ width: 90 }}
                      placeholder={String(def[k] ?? "")} value={by[d.key]?.[k] ?? ""} onChange={(e) => setOver(d.key, k, e.target.value)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.designations.length === 0 && <div style={{ fontSize: 13, color: "var(--ink-500)" }}>Designations appear here once an Employee Review sheet is uploaded.</div>}
      <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} onClick={save} disabled={busy || !totalOk}>
        {busy ? "Saving…" : "Save Weightage & Minimums"}
      </button>
    </div>
  );
}
