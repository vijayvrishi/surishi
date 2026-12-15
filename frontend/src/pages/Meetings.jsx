import { useCallback, useEffect, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, EmptyState, Modal } from "../components/UI";
import { monthLabel, MeetingNotes } from "./Reviews";

const STATUS = {
  pending: { background: "#fef3c7", color: "#92400e", label: "AI reading…" },
  done: { background: "#dcfce7", color: "#15803d", label: "AI done" },
  failed: { background: "#fee2e2", color: "#b91c1c", label: "AI failed" },
  not_configured: { background: "#e2e8f0", color: "#334155", label: "AI not set up" },
};

export default function Meetings() {
  const toast = useToast();
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [posting, setPosting] = useState(false);

  const load = useCallback(
    (m) =>
      api
        .get("/meetings", { params: m ? { month: m } : {} })
        .then((res) => {
          setData(res.data);
          setErr("");
        })
        .catch((e) => setErr(apiErrorMessage(e))),
    []
  );

  useEffect(() => {
    load(month);
  }, [month, load]);

  // While the AI is still reading a meeting, check back every few seconds
  const pending = data?.meetings.some((m) => m.ai_status === "pending");
  useEffect(() => {
    if (!pending) return undefined;
    const id = setInterval(() => load(month), 4000);
    return () => clearInterval(id);
  }, [pending, month, load]);

  async function reanalyse(m) {
    try {
      await api.post(`/meetings/${m.id}/analyse`);
      load(month);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  async function remove(m) {
    if (!window.confirm(`Delete the minutes of ${data.levels[m.level]}: ${m.name}?`)) return;
    try {
      await api.delete(`/meetings/${m.id}`);
      toast.success("Minutes deleted");
      load(month);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  }

  if (err) return <EmptyState text={err} />;
  if (!data) return <Loader label="Loading review meetings…" />;

  const months = data.months.includes(data.month) ? data.months : [data.month, ...data.months];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
        <h1 style={{ margin: 0 }}>Review Meetings</h1>
        <button className="btn btn-gold btn-sm" onClick={() => setPosting(true)}>+ Post Minutes</button>
      </div>
      <div style={{ color: "var(--ink-500)", fontSize: 14, marginBottom: 14 }}>
        Minutes of the monthly HQ-wise and BM / ABM-wise reviews. The AI picks out what was said about each
        employee and adds it to their Employee Review for that month.
      </div>

      {!data.ai_configured && (
        <div className="card card-pad" style={{ marginBottom: 14, background: "#fffbeb", borderColor: "#fde68a", fontSize: 13.5 }}>
          The AI is not set up on the server yet, so minutes are saved but not read. Once it is set up, use
          “Run AI again” on each meeting.
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {months.map((m) => (
          <button key={m} className={`chip ${data.month === m ? "active" : ""}`} onClick={() => setMonth(m)}>
            {monthLabel(m)}
          </button>
        ))}
      </div>

      {data.meetings.length === 0 ? (
        <EmptyState text={`No meeting minutes for ${monthLabel(data.month)} yet.`} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {data.meetings.map((m) => (
            <MeetingCard key={m.id} m={m} levels={data.levels} onReanalyse={() => reanalyse(m)} onDelete={() => remove(m)} />
          ))}
        </div>
      )}

      {posting && (
        <PostMinutes
          defaultMonth={data.month}
          levels={data.levels}
          options={data.options}
          onClose={() => setPosting(false)}
          onSaved={(saved) => {
            setPosting(false);
            if (saved.month === data.month) load(month);
            else setMonth(saved.month);
          }}
        />
      )}
    </div>
  );
}

function MeetingCard({ m, levels, onReanalyse, onDelete }) {
  const st = STATUS[m.ai_status] || STATUS.pending;
  return (
    <div className="card card-pad">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div>
          <h3 style={{ margin: 0 }}>{levels[m.level]}: {m.name}</h3>
          <div style={{ fontSize: 12.5, color: "var(--ink-500)", marginTop: 2 }}>
            {[m.meeting_date && `Held ${m.meeting_date}`, m.attendees && `Attendees: ${m.attendees}`, `Posted by ${m.created_by}`]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <span className="badge" style={{ background: st.background, color: st.color }}>{st.label}</span>
          {m.ai_status !== "pending" && (
            <button className="btn btn-outline btn-sm" onClick={onReanalyse}>Run AI again</button>
          )}
          {m.can_delete && <button className="btn btn-outline btn-sm" onClick={onDelete}>Delete</button>}
        </div>
      </div>

      {m.ai_error && m.ai_status !== "pending" && (
        <div style={{ marginTop: 8, fontSize: 12.5, color: "#b91c1c" }}>{m.ai_error}</div>
      )}

      {m.ai_status === "done" && (
        <div style={{ marginTop: 12 }}>
          {m.ai_points.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--ink-500)" }}>The AI found no points about individual employees.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 10 }}>
              {m.ai_points.map((p, i) => (
                <div key={i} style={{ padding: "8px 10px", borderRadius: 8, background: "var(--ink-100)" }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>
                    {p.employee}{p.hq ? <span style={{ fontWeight: 400, color: "var(--ink-500)" }}> · {p.hq}</span> : null}
                  </div>
                  <MeetingNotes notes={[{ ...p, meeting: "", meeting_date: null }]} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <details style={{ marginTop: 12 }}>
        <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--brand-700)" }}>Show minutes</summary>
        <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.55, marginTop: 8 }}>{m.minutes}</div>
      </details>
    </div>
  );
}

function PostMinutes({ defaultMonth, levels, options, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({
    month: defaultMonth, level: "hq", name: "", meeting_date: "", attendees: "", minutes: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (f, v) => setForm({ ...form, [f]: v });

  async function save(e) {
    e.preventDefault();
    if (form.minutes.trim().length < 10) {
      toast.error("Please paste the minutes of the meeting");
      return;
    }
    setSaving(true);
    try {
      const res = await api.post("/meetings", { ...form, meeting_date: form.meeting_date || null });
      toast.success("Minutes posted. The AI is reading them now.");
      onSaved(res.data);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/\.(txt|md)$/i.test(file.name)) {
      toast.error("Choose a .txt file, or copy the text from your document and paste it below");
      return;
    }
    set("minutes", (await file.text()).slice(0, 50000));
  }

  const listId = `meeting-names-${form.level}`;
  return (
    <Modal title="Post Meeting Minutes" onClose={onClose} width={720}>
      <form onSubmit={save}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div className="field">
            <label className="field-label">Review month *</label>
            <input className="input" type="month" required value={form.month} onChange={(e) => set("month", e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label">Meeting date</label>
            <input className="input" type="date" value={form.meeting_date} onChange={(e) => set("meeting_date", e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label">Review of *</label>
            <select className="input" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value, name: "" })}>
              {Object.entries(levels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">{form.level === "hq" ? "HQ *" : "BM / ABM *"}</label>
            <input className="input" required list={listId} value={form.name} onChange={(e) => set("name", e.target.value)}
              placeholder={form.level === "hq" ? "e.g. Indore" : "BM / ABM name"} />
            <datalist id={listId}>
              {(options[form.level] || []).map((o) => <option key={o} value={o} />)}
            </datalist>
          </div>
        </div>
        <div className="field">
          <label className="field-label">Attendees</label>
          <input className="input" value={form.attendees} onChange={(e) => set("attendees", e.target.value)} placeholder="e.g. AGM, BM, KAMs of the HQ" />
        </div>
        <div className="field">
          <label className="field-label" style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Minutes of meeting *</span>
            <label style={{ fontWeight: 500, color: "var(--brand-700)", cursor: "pointer" }}>
              Load .txt file
              <input type="file" accept=".txt,.md,text/plain" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
            </label>
          </label>
          <textarea className="input" rows={12} required value={form.minutes} onChange={(e) => set("minutes", e.target.value)}
            style={{ resize: "vertical" }} placeholder="Paste the minutes here: who was discussed, figures, targets set, concerns…" />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={saving}>{saving ? "Posting…" : "Post Minutes"}</button>
        </div>
      </form>
    </Modal>
  );
}
