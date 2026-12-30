"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/auth";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { RecovaReadiness, type RecovaReadinessReport } from "./RecovaReadiness";

export type RecovaServerStatus = { enabled: boolean; tokenConfigured: boolean; configurationReady: boolean; destination: string | null; institutionCode: string | null; issues: string[];
  readiness?: RecovaReadinessReport;
  customerSetup?: { draftAvailable: boolean; submissionEnabled: boolean; issues: string[] } };

/** Server settings, webhook addresses and raw provider lookups, for the technical team. */
export function RecovaProduction({ status, error, checking, onCheck }: { status: RecovaServerStatus | null; error: string | null; checking: boolean; onCheck: () => void }) {
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [result, setResult] = useState<unknown>(null);
  async function lookup(kind: "mandate" | "consent") {
    setBusy(true); setLookupError(null); setResult(null);
    try {
      const response = await apiFetch(`/v1/admin/recova/production/${kind}/${encodeURIComponent(reference.trim())}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
      setResult(body); if (body.problem) setLookupError(body.problem);
    } catch (e) { setLookupError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }
  return <div className="space-y-6">
    <div className="max-w-3xl space-y-1 text-sm text-text-medium">
      <p><strong className="text-text-dark">This tab is for the technical team.</strong> You don&apos;t need it to help a customer.</p>
      <p>It shows whether our server is set up to work with Recova, and what is still missing before full launch.</p>
    </div>
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Is everything set up?</h2>
        <Button type="button" className="disabled:opacity-40" disabled={checking} onClick={onCheck}>{checking ? "Checking…" : "Check again"}</Button></div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}{status && " The results below are from the previous successful check."}</p>}
      {!status && !error && <p role="status" className="text-sm text-text-medium">Checking our settings…</p>}
      {status?.readiness && <RecovaReadiness report={status.readiness} />}
      {status && !status.readiness && <div className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
        <p className="rounded-lg bg-amber-50 p-3 text-amber-900">The API is returning the earlier configuration report. The full readiness checklist will appear after the API update is deployed.</p>
        <p className="font-semibold">{status.configurationReady ? "Configuration ready — connection has not yet been verified" : "Production connection is not configured yet"}</p>
        <p>Lookups: {status.enabled ? "enabled" : "disabled"} · Production token: {status.tokenConfigured ? "configured" : "missing or invalid"}</p>
        {status.institutionCode && <p>Configured institution: {status.institutionCode} (not yet verified against the token)</p>}
        {status.destination && <p className="break-all">API destination: {status.destination}</p>}
        {status.customerSetup && <div className="space-y-2 border-t pt-3">
          <p>Customer setup drafts: {status.customerSetup.draftAvailable ? "available" : "not configured"} · Live consent requests: {status.customerSetup.submissionEnabled ? "enabled" : "disabled"}</p>
          {!!status.customerSetup.issues.length && <ul className="list-disc pl-5">{status.customerSetup.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
        </div>}
        {!!status.issues.length && <ul className="list-disc space-y-1 pl-5">{status.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      </div>}
    </Card>
    <Card className="space-y-4 p-6">
      <div><h2 className="text-lg font-bold">Look up a record at Recova</h2>
        <p className="mt-1 max-w-3xl text-sm text-text-medium">Shows Recova&apos;s full technical reply for one loan reference. For everyday use, press “Check with Recova” in the Customers tab instead. Looking up never collects money or changes anything.</p></div>
      <label className="block text-sm">Loan reference
        <input className="mt-1 w-full border px-3 py-2" value={reference} disabled={busy} autoComplete="off" onChange={(e) => setReference(e.target.value)} placeholder="fm-live-…" /></label>
      <div className="flex flex-wrap gap-3">
        <Button type="button" className="disabled:opacity-40" disabled={busy || !status?.configurationReady || !reference.trim()} onClick={() => void lookup("consent")}>Look up consent (the request)</Button>
        <Button type="button" className="disabled:opacity-40" disabled={busy || !status?.configurationReady || !reference.trim()} onClick={() => void lookup("mandate")}>Look up mandate (the permission)</Button>
      </div>
      {status && !status.configurationReady && <p className="text-sm text-amber-900">Lookups are off until the Recova connection above is set up.</p>}
      {busy && <p role="status" className="text-sm text-text-medium">Asking Recova…</p>}
      {lookupError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{lookupError}</p>}
      {result !== null && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-4 text-xs text-slate-100">{JSON.stringify(result, null, 2)}</pre>}
      <p className="text-xs text-text-medium">A “404” reply means no record was found. It doesn&apos;t prove that our access key works.</p>
    </Card>
  </div>;
}
