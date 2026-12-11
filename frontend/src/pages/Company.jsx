import { useEffect, useRef, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useToast } from "../context/ToastContext";
import { Loader, Modal } from "../components/UI";

const TEXT_FIELDS = ["tagline", "about", "mission", "vision", "founded", "address", "phone", "email", "website"];

function fileSize(bytes) {
  if (bytes == null) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function websiteHref(url) {
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export default function Company() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(false);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef(null);

  function load() {
    api.get("/company")
      .then((res) => setData(res.data))
      .catch((e) => toast.error(apiErrorMessage(e)));
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);

  // The PDF needs the login token, so fetch it and show it from a local URL
  const brochureKey = data?.brochure ? `${data.brochure.uploaded_at}-${data.brochure.size}` : null;
  useEffect(() => {
    if (!brochureKey) {
      setPdfUrl(null);
      return undefined;
    }
    let url = null;
    let cancelled = false;
    api.get("/company/brochure", { responseType: "blob" })
      .then((res) => {
        if (cancelled) return;
        url = window.URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
        setPdfUrl(url);
      })
      .catch((e) => toast.error(apiErrorMessage(e)));
    return () => {
      cancelled = true;
      if (url) window.URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brochureKey]);

  async function uploadPdf(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error("The PDF is larger than 15 MB. Please upload a smaller file.");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await api.post("/company/brochure", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Company profile PDF uploaded");
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function removePdf() {
    if (!window.confirm("Remove the company profile PDF? Everyone will stop seeing it.")) return;
    try {
      await api.delete("/company/brochure");
      toast.success("Company profile PDF removed");
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  if (!data) return <Loader />;

  const site = websiteHref(data.website);
  const hasText = TEXT_FIELDS.some((f) => f !== "website" && data[f]) || data.brands.length || data.leadership.length;
  const hasContact = data.address || data.phone || data.email || data.website;

  return (
    <div style={{ maxWidth: 1000 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ margin: 0 }}>About Surishi</h1>
        {data.can_edit && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-outline btn-sm" onClick={() => setEditing(true)}>Edit Company Profile</button>
            <button className="btn btn-gold btn-sm" disabled={uploading} onClick={() => fileInput.current?.click()}>
              {uploading ? "Uploading…" : data.brochure ? "Replace PDF" : "Upload Company Profile PDF"}
            </button>
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={uploadPdf} />
          </div>
        )}
      </div>

      <div className="card card-pad" style={{ display: "flex", gap: 18, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
        <img src="/icons/icon-192.png" alt="Surishi logo" width={84} height={84} style={{ borderRadius: 18, boxShadow: "var(--shadow-md)" }} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 24, fontWeight: 800, color: "var(--brand-700)" }}>{data.name}</div>
          {data.tagline && <div style={{ fontSize: 15, color: "var(--ink-700)", marginTop: 2 }}>{data.tagline}</div>}
          <div style={{ fontSize: 13, color: "var(--ink-500)", marginTop: 6, display: "flex", gap: 14, flexWrap: "wrap" }}>
            {data.founded && <span>Founded {data.founded}</span>}
            {site && <a href={site} target="_blank" rel="noopener noreferrer">{data.website.replace(/^https?:\/\//i, "")}</a>}
          </div>
        </div>
      </div>

      {!hasText && !data.brochure && (
        <div className="card card-pad" style={{ marginBottom: 14, color: "var(--ink-500)", fontSize: 14 }}>
          {data.can_edit
            ? "The company profile is empty. Upload the company profile PDF, or click “Edit Company Profile” to add the company's story, mission, brands, leadership and contact details."
            : "The company profile hasn't been filled in yet."}
        </div>
      )}

      {data.about && (
        <Section title="About Us"><p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{data.about}</p></Section>
      )}

      {(data.mission || data.vision) && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, marginBottom: 14 }}>
          {data.mission && (
            <div className="card card-pad"><h3 style={{ marginTop: 0 }}>Our Mission</h3><p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{data.mission}</p></div>
          )}
          {data.vision && (
            <div className="card card-pad"><h3 style={{ marginTop: 0 }}>Our Vision</h3><p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{data.vision}</p></div>
          )}
        </div>
      )}

      {data.brands.length > 0 && (
        <Section title="Our Brands">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {data.brands.map((b) => (
              <span key={b} className="badge" style={{ background: "var(--gold-100, #fef3c7)", color: "var(--ink-900)", fontSize: 13, padding: "5px 10px" }}>{b}</span>
            ))}
          </div>
        </Section>
      )}

      {data.leadership.length > 0 && (
        <Section title="Leadership">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10 }}>
            {data.leadership.map((p, i) => (
              <div key={i} style={{ border: "1px solid var(--ink-100, #e5e7eb)", borderRadius: 10, padding: "10px 12px" }}>
                <div style={{ fontWeight: 700 }}>{p.name}</div>
                {p.title && <div style={{ fontSize: 13, color: "var(--ink-500)" }}>{p.title}</div>}
              </div>
            ))}
          </div>
        </Section>
      )}

      {hasContact && (
        <Section title="Contact">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, fontSize: 14 }}>
            {data.address && <div><div className="field-label">Address</div><div style={{ whiteSpace: "pre-wrap" }}>{data.address}</div></div>}
            {data.phone && <div><div className="field-label">Phone</div><a href={`tel:${data.phone.replace(/\s/g, "")}`}>{data.phone}</a></div>}
            {data.email && <div><div className="field-label">Email</div><a href={`mailto:${data.email}`}>{data.email}</a></div>}
            {site && <div><div className="field-label">Website</div><a href={site} target="_blank" rel="noopener noreferrer">{data.website}</a></div>}
          </div>
        </Section>
      )}

      {data.brochure && (
        <Section
          title="Company Profile"
          extra={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12.5, color: "var(--ink-500)" }}>{data.brochure.filename} · {fileSize(data.brochure.size)}</span>
              {pdfUrl && <a className="btn btn-outline btn-sm" href={pdfUrl} download={data.brochure.filename}>Download</a>}
              {pdfUrl && <a className="btn btn-outline btn-sm" href={pdfUrl} target="_blank" rel="noopener noreferrer">Open full screen</a>}
              {data.can_edit && <button className="btn btn-outline btn-sm" onClick={removePdf}>Remove</button>}
            </div>
          }
        >
          {pdfUrl ? (
            <iframe title="Company profile PDF" src={pdfUrl} style={{ width: "100%", height: "80vh", border: "1px solid var(--ink-100, #e5e7eb)", borderRadius: 8 }} />
          ) : (
            <Loader label="Loading PDF…" />
          )}
        </Section>
      )}

      {data.updated_at && (
        <div style={{ fontSize: 12, color: "var(--ink-500)", marginTop: 8 }}>
          Last updated {new Date(data.updated_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
          {data.updated_by ? ` by ${data.updated_by}` : ""}
        </div>
      )}

      {editing && <EditCompany data={data} onClose={() => setEditing(false)} onSaved={(d) => { setEditing(false); setData(d); }} />}
    </div>
  );
}

function Section({ title, extra, children }) {
  return (
    <div className="card card-pad" style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {extra}
      </div>
      {children}
    </div>
  );
}

function EditCompany({ data, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({
    name: data.name || "",
    ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, data[f] || ""])),
    brands: (data.brands || []).join("\n"),
  }));
  const [leaders, setLeaders] = useState(() => (data.leadership || []).map((p) => ({ ...p })));
  const [saving, setSaving] = useState(false);

  const set = (f, v) => setForm({ ...form, [f]: v });

  async function save(e) {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error("Company name is required");
      return;
    }
    setSaving(true);
    try {
      const res = await api.put("/company", {
        ...form,
        brands: form.brands.split(/\n|,/).map((b) => b.trim()).filter(Boolean),
        leadership: leaders.filter((p) => p.name.trim()),
      });
      toast.success("Company profile saved");
      onSaved(res.data);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const input = (f, label, props = {}) => (
    <div className="field">
      <label className="field-label">{label}</label>
      <input className="input" value={form[f]} onChange={(e) => set(f, e.target.value)} {...props} />
    </div>
  );
  const area = (f, label, rows = 4) => (
    <div className="field">
      <label className="field-label">{label}</label>
      <textarea className="input" rows={rows} value={form[f]} onChange={(e) => set(f, e.target.value)} style={{ resize: "vertical" }} />
    </div>
  );

  return (
    <Modal title="Edit Company Profile" onClose={onClose} width={720}>
      <form onSubmit={save}>
        {input("name", "Company Name *", { required: true })}
        {input("tagline", "Tagline")}
        {area("about", "About Us", 6)}
        {area("mission", "Mission", 3)}
        {area("vision", "Vision", 3)}
        {input("founded", "Founded (year)")}
        {area("brands", "Brands (one per line)", 4)}

        <div className="field">
          <label className="field-label">Leadership</label>
          {leaders.map((p, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 6, marginBottom: 6 }}>
              <input className="input" placeholder="Name" value={p.name}
                onChange={(e) => setLeaders(leaders.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input className="input" placeholder="Title (e.g. Managing Director)" value={p.title}
                onChange={(e) => setLeaders(leaders.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
              <button type="button" className="btn btn-outline btn-sm" aria-label={`Remove ${p.name || "person"}`}
                onClick={() => setLeaders(leaders.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setLeaders([...leaders, { name: "", title: "" }])}>+ Add person</button>
        </div>

        {area("address", "Address", 3)}
        {input("phone", "Phone")}
        {input("email", "Email", { type: "email" })}
        {input("website", "Website")}
        <button className="btn btn-gold" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </form>
    </Modal>
  );
}
