import { useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Modal } from "./UI";

// Excel upload dialog shared by the Employee Review, Performance and P&L pages
export function UploadModal({ endpoint, title, hint, onClose, onDone, accept = ".xlsx,.xlsm", allowReplace = false }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function submit(e) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const url = allowReplace && replace ? `${endpoint}?replace=true` : endpoint;
      const res = await api.post(url, fd, { headers: { "Content-Type": "multipart/form-data" } });
      setResult(res.data);
      onDone();
      toast.success("Upload complete");
    } catch (e2) {
      toast.error(apiErrorMessage(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <p style={{ fontSize: 13, color: "var(--ink-500)", marginBottom: 14 }}>{hint}</p>
      <form onSubmit={submit}>
        <input className="input" type="file" accept={accept} onChange={(e) => setFile(e.target.files?.[0] || null)} style={{ marginBottom: 14 }} />
        {allowReplace && (
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13, marginBottom: 14, cursor: "pointer" }}>
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              <b>Replace existing task sheet</b>
              <div style={{ fontSize: 12, color: "var(--ink-500)" }}>
                For plain task tables: removes tasks from previous sheet uploads before adding these, so updated
                rows don't create duplicates. Monthly plans always update their own month. Manually created tasks
                are never affected.
              </div>
            </span>
          </label>
        )}
        <button className="btn btn-gold" type="submit" disabled={!file || busy} style={{ width: "100%" }}>
          {busy ? "Uploading…" : "Upload"}
        </button>
      </form>
      {result && (
        <div style={{ marginTop: 16, fontSize: 13.5 }}>
          <div style={{ color: "var(--success)", fontWeight: 700 }}>
            {result.message ? result.message : result.inserted_count != null ? `${result.inserted_count} rows inserted` : `${result.type} data: ${result.inserted_count} rows across ${result.months?.join(", ")}`}
          </div>
          {result.replaced_count != null && (
            <div style={{ marginTop: 4, color: "var(--ink-700)" }}>
              {result.plan_month
                ? `Updated the ${result.plan_month} plan (${result.replaced_count} earlier task(s) replaced; progress kept).`
                : `${result.replaced_count} prior sheet task(s) removed.`}
            </div>
          )}
          {result.applied?.length > 0 && (
            <div style={{ marginTop: 8, color: "var(--ink-700)" }}>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {result.applied.map((a, i) => (
                  <li key={i}>
                    <b>{a.new}</b> {a.kind === "left" ? "" : `in place of ${a.was || "—"}`} · {result.level_labels?.[a.level] || a.level}
                    {a.hqs?.length ? ` · ${a.hqs.length > 3 ? `${a.hqs.slice(0, 3).join(", ")} +${a.hqs.length - 3}` : a.hqs.join(", ")}` : ""} · from {a.month}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.skipped?.length > 0 && (
            <div style={{ marginTop: 8, color: "var(--warn)" }}>
              {result.skipped.length} row(s) skipped:
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {result.skipped.slice(0, 20).map((s, i) => <li key={i}>{s.row != null ? `Row ${s.row}` : `${s.name}${s.hq ? ` (${s.hq})` : ""}`}: {s.reason}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
