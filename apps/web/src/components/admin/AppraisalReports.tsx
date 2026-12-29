"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../lib/auth";
import { formatDate, formatDateTime } from "../../lib/format";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Input, Select, Textarea } from "../ui/Field";
import { Section } from "./customer360/parts";

// Written appraisals staff leave for each other on an applicant. The applicant
// never sees these — "Note to applicant" is the field that reaches them.

type Recommendation = "proceed" | "hold" | "decline";
interface Report {
  id: string;
  recommendation: Recommendation;
  source: string;
  reportDate: string;
  findings: string;
  nextSteps: string | null;
  createdAt: string;
  createdBy: string;
}

const LABEL: Record<Recommendation, string> = { proceed: "Proceed", hold: "Hold", decline: "Decline" };
const TONE: Record<Recommendation, "success" | "warning" | "error"> = { proceed: "success", hold: "warning", decline: "error" };
const EMPTY = { recommendation: "", source: "", reportDate: "", findings: "", nextSteps: "" };

export function AppraisalReports({ userId }: { userId: string }) {
  const [items, setItems] = useState<Report[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [busy, setBusy] = useState(false);

  const request = useCallback(
    async (body?: object) => {
      const res = await apiFetch(
        `/v1/admin/kyc/${userId}/appraisal-reports`,
        body && { method: "POST", body: JSON.stringify(body) },
      );
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof out.message === "string" ? out.message : `Request failed (${res.status})`);
      setItems(out.items);
      setError(null);
    },
    [userId],
  );

  useEffect(() => {
    request().catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [request]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    try {
      await request({ ...form, nextSteps: form.nextSteps.trim() || undefined });
      setForm(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => f && { ...f, ...patch });

  return (
    <Section
      title="Appraisal report"
      description="Staff only. The applicant never sees this. It is advice and does not change their status or limit."
      action={!form && items && <Button variant="secondary" onClick={() => setForm(EMPTY)}>Add report</Button>}
    >
      {error && <p className="mb-3 text-sm text-error">{error}</p>}
      {form && (
        <form onSubmit={save} className="mb-4 flex flex-col gap-3">
          <Select label="Recommendation" required value={form.recommendation} onChange={(e) => set({ recommendation: e.target.value })}>
            <option value="">Choose…</option>
            {Object.entries(LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
          <Input label="Source" required minLength={3} maxLength={200} placeholder="e.g. FirstCentral credit report" value={form.source} onChange={(e) => set({ source: e.target.value })} />
          <Input label="Date of source report" type="date" required value={form.reportDate} onChange={(e) => set({ reportDate: e.target.value })} />
          <Textarea label="Findings" required minLength={3} maxLength={4000} rows={4} value={form.findings} onChange={(e) => set({ findings: e.target.value })} />
          <Textarea label="Next steps" maxLength={2000} rows={2} value={form.nextSteps} onChange={(e) => set({ nextSteps: e.target.value })} />
          <p className="text-xs text-text-muted">A saved report can&apos;t be edited. To correct it, add a new one.</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save report"}</Button>
            <Button type="button" variant="ghost" onClick={() => setForm(null)} disabled={busy}>Cancel</Button>
          </div>
        </form>
      )}
      {!items && !error && <p className="text-sm text-text-muted">Loading…</p>}
      {items?.length === 0 && !form && <p className="text-sm text-text-muted">No appraisal report yet.</p>}
      <ul className="flex flex-col divide-y divide-dark-border/40">
        {items?.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <div><Badge tone={TONE[r.recommendation]}>{LABEL[r.recommendation]}</Badge></div>
            <p className="whitespace-pre-wrap text-sm text-text-dark">{r.findings}</p>
            {r.nextSteps && (
              <p className="whitespace-pre-wrap text-sm text-text-medium"><strong>Next steps:</strong> {r.nextSteps}</p>
            )}
            <p className="text-xs text-text-muted">
              {r.source}, dated {formatDate(r.reportDate)} · saved by {r.createdBy}, {formatDateTime(r.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
