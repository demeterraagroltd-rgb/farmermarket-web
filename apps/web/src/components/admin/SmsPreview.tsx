"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { apiFetch, getRole } from "../../lib/auth";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

const labels = {
  first: "Application saved · 24h",
  id: "Photo ID missing · 24h",
  submit: "Ready to submit · 24h",
  final: "Final reminder · 72h",
  verified: "Account verified · next daily run",
  shopping: "First order · 48h",
};
type Template = keyof typeof labels;
type Preview = {
  month: string; cap: number; rate: number; used: number; projected: number;
  invalid: number; overBudget: number; blockedShopping: number;
  scheduledAt: string; defaults: Record<Template, string>;
  templates: Record<Template, string>;
  rows: { firstName: string; due: number; suffix: string; template: Template }[];
};
const money = (kobo: number) => (kobo / 100).toLocaleString("en-NG", { style: "currency", currency: "NGN" });

const when = (time: string | number) => new Date(time).toLocaleString("en-GB", {
  timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

export function SmsPreview({ editing }: { editing: boolean }) {
  const [key, select] = useState<Template>("first");
  const [drafts, setDrafts] = useState<Partial<Record<Template, string>>>({});
  useEffect(() => { setOpen(null); }, [editing]);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [plan, setPlan] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    if (!["admin", "super_admin"].includes(getRole() ?? "")) return;
    setBusy(true);
    setError(false);
    try {
      const response = await apiFetch("/v1/admin/sms-preview", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setPlan(await response.json());
    } catch {
      setPlan(null);
      setError(true);
    } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!plan && !error && !busy) return null;
  const text = drafts[key] ?? plan?.templates[key] ?? "";
  const example = text.trim().replace("{firstName}", "Amaka");
  const valid = /^[a-zA-Z0-9 ?.,:'!()@&%+/_-]{1,160}$/.test(example) && !!example;
  const filtered = plan?.rows.filter(r => (r.suffix + " " + labels[r.template]).toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  async function save() {
    if (!plan || !valid || saving) return;
    setSaving(true);
    try {
      const res = await apiFetch("/v1/admin/sms-preview/drafts/" + key, {
        method: "POST", body: JSON.stringify({ body: text.trim() }),
      });
      if (!res.ok) throw new Error();
      await load();
      setDrafts(old => ({ ...old, [key]: text.trim() }));
      setNotice("Test draft saved for all admins. No SMS sent.");
    } catch { setNotice("Could not save. Your changes are still in this editor."); }
    finally { setSaving(false); }
  }
  return (
    <section className="scroll-mt-20">
      <Card className="space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-text-dark">
              {editing ? "Message editor" : "SMS schedule"} <Badge tone="info">Test mode</Badge>
            </h2>
            <p className="mt-1 text-sm text-text-muted">Preview only. Changes do not replace approved messages. See Live deliveries for the actual queue.</p>
          </div>
          {!editing && <Button variant="secondary" disabled={busy} onClick={load}>{busy ? "Checking…" : "Refresh preview"}</Button>}
        </div>
        {error && <p role="alert" className="text-error">Could not load the SMS preview. Try again.</p>}
        {plan && editing && <div className="grid gap-5 lg:grid-cols-[1fr_1.7fr]">
          <div className="flex flex-col gap-2">
            {(Object.keys(labels) as Template[]).map(k => (
              <button key={k} disabled={saving} aria-pressed={k===key} onClick={() => { select(k); setNotice(""); }}
                className={"rounded-xl border p-3 text-left text-sm font-medium " + (k === key ? "border-violet-300 bg-violet-50 text-violet-900" : "border-slate-200 text-slate-700")}>
                {labels[k]} {k === "shopping" ? " · Blocked" : " · " + plan.rows.filter(r => r.template === k).length + " due"}
                {drafts[k] !== undefined && drafts[k] !== plan.templates[k] && " · Unsaved"}
              </button>
            ))}
          </div>
          <div className="space-y-3">
            <label className="block font-semibold" htmlFor="sms-text">{labels[key]}</label>
            <p className="text-sm text-text-medium">Use <code>{"{firstName}"}</code> once for the greeting. If the name is unavailable or too long, the greeting becomes “Hi there”.</p>
            <textarea id="sms-text" rows={4} className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              disabled={saving} value={text} onChange={e => { setDrafts({ ...drafts, [key]: e.target.value }); setNotice(""); }} />
            <p className={valid ? "text-xs text-text-muted" : "text-xs text-error"}>{example.length}/160 characters with Amaka · {valid ? "One SMS" : "Use plain letters, numbers and common punctuation. No emoji or line breaks."}</p>
            <div className="rounded-2xl bg-slate-100 p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">Phone preview · Sample name</p>
              <p className="max-w-sm break-words rounded-2xl rounded-bl-sm bg-white p-4 text-sm text-slate-900 shadow-sm">{example || "Your text will appear here."}</p>
            </div>
            <p className="text-xs text-text-muted">Save before leaving this section. Only enter generic wording. Never include personal information or ask for a code.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!valid || saving || text.trim() === plan.templates[key]} onClick={save}>{saving ? "Saving…" : "Save test draft"}</Button>
              <Button variant="ghost" disabled={saving} onClick={() => { setDrafts({...drafts,[key]:plan.defaults[key]}); setNotice("Original wording loaded. Save to apply it."); }}>Restore original</Button>
            </div>
            <p role="status" className="text-sm text-text-medium">{notice}</p>
          </div>
        </div>}
        {plan && !editing && <>
          <div className="rounded-xl bg-violet-50 p-4 text-sm text-violet-950">
            <strong>Projected run · {when(plan.scheduledAt)} WAT</strong>
            <p className="mt-1">This projection does not schedule messages. Only explicitly approved batches can run.</p>
          </div>
          <div className="rounded-xl bg-surface p-4">
            <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
              <span>Simulated budget · {plan.month} WAT</span>
              <span>{money(plan.used + plan.projected)} of {money(plan.cap)}</span>
            </div>
            <progress aria-label="Simulated monthly cost including this preview" className="my-3 h-2 w-full accent-primary"
              max={plan.cap} value={plan.used + plan.projected} />
            <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              {[
                ["Prior simulations", money(plan.used)], ["Due now", plan.rows.length],
                ["This preview", money(plan.projected)], ["Left after preview", money(plan.cap - plan.used - plan.projected)],
              ].map(([label, value]) => <div key={label}><p className="text-text-muted">{label}</p>
                <strong className="text-lg text-text-dark">{value}</strong></div>)}
            </div>
            <p className="mt-3 text-xs text-text-muted">Estimated {money(plan.rate)} per text including VAT. See Live deliveries for charges.
              {" "}{plan.overBudget} held for budget · {plan.invalid} invalid numbers.</p>
          </div>
          <p className="text-sm text-text-medium">Daily simulation at 9:15 am WAT when enabled. Draft reminders stop at submission.
            The final reminder waits at least 48 hours after the first.</p>
          <p className="text-sm text-text-muted">{plan.blockedShopping} first-order messages held for consent. All marketing texts are disabled.</p>
          <input type="search" value={search} aria-label="Filter SMS recipients" placeholder="Search last four digits or message type" onChange={e => { setSearch(e.target.value); setOpen(null); }}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm"/>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <div className="divide-y divide-slate-200 md:hidden">
              {filtered.map((r,i) => <details key={i} className="p-4 text-sm">
                <summary className="cursor-pointer font-semibold text-emerald-900">
                  •••• {r.suffix} · {labels[r.template]}
                  <span className="mt-1 block text-xs font-normal text-slate-600">Eligible {when(r.due)} WAT</span>
                  <span className="block text-xs font-normal text-slate-600">Projected {when(plan.scheduledAt)} WAT · Tap to read</span>
                </summary>
                <p className="my-3 break-words">{plan.templates[r.template].replace("{firstName}", r.firstName)}</p>
                <a href="#drafts" className="font-semibold text-primary underline" onClick={() => {select(r.template);setNotice("");}}>Edit group message</a>
              </details>)}
            </div>
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="bg-slate-100 text-slate-700"><tr>{["Phone", "Message", "Eligible from", "Projected run", "Review"].map(h => <th key={h} className="whitespace-nowrap p-3">{h}</th>)}</tr></thead>
              <tbody>{filtered.map((r,i) => <Fragment key={i}>
                <tr className="cursor-pointer border-t border-slate-100 hover:bg-emerald-50" onClick={() => setOpen(open === i ? null : i)}>
                  <td className="whitespace-nowrap p-3 font-mono">•••• {r.suffix}</td>
                  <td className="p-3"><Badge tone={r.template === "verified" ? "success" : r.template === "id" ? "gold" : "info"}>{labels[r.template]}</Badge></td>
                  <td className="whitespace-nowrap p-3">{when(r.due)}</td>
                  <td className="whitespace-nowrap p-3">{when(plan.scheduledAt)} WAT</td>
                  <td className="p-3"><button aria-expanded={open===i} className="font-semibold text-primary">{open===i ? "Close" : "Read"}</button></td>
                </tr>
                {open===i && <tr><td colSpan={5} className="bg-emerald-50 p-4">
                  <p className="max-w-lg break-words">{plan.templates[r.template].replace("{firstName}", r.firstName)}</p>
                  <a href="#drafts" className="mt-2 inline-block font-semibold text-emerald-900 underline" onClick={() => {select(r.template); setNotice("");}}>Edit this message for everyone in this group</a>
                </td></tr>}
              </Fragment>)}</tbody>
            </table>
            {!filtered.length && <p className="p-5 text-sm">No matching messages for this run.</p>}
          </div>
        </>}
      </Card>
    </section>
  );
}
