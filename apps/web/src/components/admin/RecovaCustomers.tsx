"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/auth";
import { formatNairaAmount } from "../../lib/format";
import { RECOVA_BANKS } from "../../lib/recova-banks";
import { RECOVA_RESENDABLE, RECOVA_TURN_LABEL, recovaGuide, recovaVerdict, type RecovaGroup, type RecovaGuide, type RecovaTurn, type RecovaVerdict } from "../../lib/recova-guide";
import { recovaFailure } from "../../lib/recova-status";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { RecovaMandateDetails } from "./RecovaMandateDetails";

export type RecovaConsentRow = { reference: string; status: string; purpose: string; bankCode: string; accountLast4: string;
  httpStatus?: number | null; submittedAt: string | null; createdAt: string; orderId: string; total: number; customerName: string | null };
/** What the payments overview knows about the same loan; absent if it didn't load. */
export type RecovaLoanFacts = { orderStatus: string; repaymentStatus: string };
type Case = { row: RecovaConsentRow; guide: RecovaGuide };

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const TURN_STYLE: Record<RecovaTurn, string> = {
  you: "border-amber-300 bg-amber-50 text-amber-900",
  customer: "border-sky-200 bg-sky-50 text-sky-900",
  recova: "border-violet-200 bg-violet-50 text-violet-900",
  nobody: "border-emerald-200 bg-emerald-50 text-emerald-900",
};
export function RecovaTurnTag({ turn, label }: { turn: RecovaTurn; label?: string }) {
  return <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${TURN_STYLE[turn]}`}>{label ?? RECOVA_TURN_LABEL[turn]}</span>;
}

const link = "text-sm font-semibold text-primary underline disabled:opacity-40";
const FILTERS: { id: "all" | Exclude<RecovaGroup, "attention">; label: string }[] = [
  { id: "all", label: "Everyone else" }, { id: "customer", label: "Waiting on customer" }, { id: "recova", label: "Waiting on Recova" },
  { id: "done", label: "All set" }, { id: "closed", label: "Closed" },
];

async function lookup(kind: "mandate" | "consent", reference: string) {
  const response = await apiFetch(`/v1/admin/recova/production/${kind}/${encodeURIComponent(reference)}`, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `Lookup failed (${response.status})`);
  return body;
}

/** Everything staff can do for one customer, with the outcome spelled out before they press. */
function CaseActions({ row, guide, onReopened }: Case & { onReopened: (name: string) => void }) {
  const [panel, setPanel] = useState<"resend" | "reopen" | null>(null);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"check" | "resend" | "reopen" | null>(null);
  const [verdict, setVerdict] = useState<RecovaVerdict | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const name = row.customerName ?? "the customer";
  const sent = row.status !== "draft";
  const open = guide.group !== "closed";
  // Highlight the button that matches step 1 of the instructions.
  const checkFirst = guide.group === "attention" && guide.steps[0].includes("Check with Recova");
  const canResend = open && RECOVA_RESENDABLE.has(row.status);
  const canReopen = open && row.status === "needs_review";
  const bank = RECOVA_BANKS.find((b) => b.code === row.bankCode)?.name ?? `Bank ${row.bankCode}`;

  function show(next: "resend" | "reopen" | null) { setPanel(next); setNote(""); setConfirmed(false); setMessage(null); }
  async function run(kind: "check" | "resend" | "reopen", action: () => Promise<void>) {
    setBusy(kind); setMessage(null);
    try { await action(); }
    catch (e) { setMessage({ ok: false, text: e instanceof Error ? e.message : "Something went wrong. Please try again." }); }
    finally { setBusy(null); }
  }
  const check = () => run("check", async () => {
    setVerdict(null);
    const [mandate, consent] = await Promise.all([lookup("mandate", row.reference), lookup("consent", row.reference)]);
    setVerdict(recovaVerdict(row.reference, mandate, consent));
  });
  const resend = () => run("resend", async () => {
    const response = await apiFetch(`/v1/admin/recova/production/consent/${encodeURIComponent(row.reference)}/resend`, { method: "POST" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
    setPanel(null);
    setMessage(body.ok
      ? { ok: true, text: `Recova accepted. ${name} should get the text within a few minutes. If it doesn't arrive, wait at least 2 minutes before trying again.` }
      : { ok: false, text: `The text was not sent. ${body.problem ?? `Recova answered with error ${body.httpStatus}.`}` });
  });
  const reopen = (event: FormEvent) => {
    event.preventDefault();
    void run("reopen", async () => {
      const response = await apiFetch(`/v1/admin/recova/production/consent/${encodeURIComponent(row.reference)}/reopen`, { method: "POST", body: JSON.stringify({ recovaConfirmedMissing: confirmed, note }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
      onReopened(name);
    });
  };

  return <div className="space-y-4">
    <p className="text-sm text-text-medium">{guide.meaning}</p>
    {row.status === "needs_review" && row.httpStatus !== undefined && <p className="text-sm font-semibold text-red-800">What happened: {recovaFailure(row.httpStatus)}</p>}
    <div>
      <p className="text-sm font-semibold text-text-dark">What to do</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-text-dark">{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <Link href={`/dashboard/orders/${row.orderId}/review`} className={`inline-flex items-center justify-center rounded-[10px] px-4 py-2 text-sm font-semibold ${guide.label === "Ready for you to review the order" ? "bg-primary text-white" : "border border-dark-border bg-white text-text-dark hover:bg-surface"}`}>Open the order</Link>
      {sent && <Button type="button" className={checkFirst ? "disabled:opacity-40" : "border border-dark-border bg-white !text-text-dark hover:bg-surface"} variant={checkFirst ? "primary" : "ghost"} disabled={!!busy} onClick={() => void check()}>{busy === "check" ? "Asking Recova…" : "Check with Recova"}</Button>}
      {canResend && <Button type="button" className="border border-dark-border bg-white !text-text-dark hover:bg-surface" variant="ghost" aria-expanded={panel === "resend"} disabled={!!busy} onClick={() => show(panel === "resend" ? null : "resend")}>Text the customer again</Button>}
      {canReopen && <Button type="button" className="border border-dark-border bg-white !text-text-dark hover:bg-surface" variant="ghost" aria-expanded={panel === "reopen"} disabled={!!busy} onClick={() => show(panel === "reopen" ? null : "reopen")}>Let the customer send again</Button>}
    </div>

    {verdict && <div role="status" className={`rounded-lg border p-3 text-sm ${verdict.tone === "ok" ? "border-sky-200 bg-sky-50 text-sky-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
      <p><strong>Recova says:</strong> {verdict.text}</p>
      <p className="mt-1 text-xs">This was only a check. It doesn&apos;t change the status on this page.</p>
    </div>}

    {panel === "resend" && <div className="space-y-3 rounded-lg border border-dark-border bg-slate-50 p-4 text-sm">
      <p className="font-semibold">Text {name} again?</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>What happens:</strong> Recova is asked to send the approval text to {name}&apos;s phone again.</li>
        <li><strong>What doesn&apos;t happen:</strong> no money is taken, and nothing is approved for them.</li>
      </ul>
      <div className="flex gap-3"><Button type="button" className="disabled:opacity-40" disabled={!!busy} onClick={() => void resend()}>{busy === "resend" ? "Sending…" : "Yes, send the text"}</Button><button type="button" className={link} disabled={!!busy} onClick={() => show(null)}>Cancel</button></div>
    </div>}

    {panel === "reopen" && <form onSubmit={reopen} className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="font-semibold">Let {name} send the request again?</p>
      <p>Only do this if the first request never reached Recova. Otherwise the customer could end up with two.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong>What happens:</strong> we check with Recova once more. If it has no record, {name} can press send again on their order.</li>
        <li><strong>What doesn&apos;t happen:</strong> nothing is sent to Recova or the customer, so you need to tell {name} yourself.</li>
      </ul>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={!!busy} required />I contacted Recova, and they confirmed this request does not exist.</label>
      <label className="block">Who at Recova confirmed it, and when?<textarea className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2" value={note} onChange={(e) => setNote(e.target.value)} minLength={10} maxLength={500} disabled={!!busy} required /></label>
      <div className="flex gap-3"><Button className="disabled:opacity-40" disabled={!!busy || !confirmed || note.trim().length < 10}>{busy === "reopen" ? "Checking…" : "Check and allow"}</Button><button type="button" className={link} disabled={!!busy} onClick={() => show(null)}>Cancel</button></div>
    </form>}

    {message && <p role={message.ok ? "status" : "alert"} className={`rounded-lg p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

    <details className="text-sm">
      <summary className="cursor-pointer text-text-medium">Bank account, dates and loan reference</summary>
      <dl className="mt-3 grid gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_1fr]">
        <dt className="text-text-muted">Repayment account</dt><dd>{bank}, ending {row.accountLast4}</dd>
        <dt className="text-text-muted">Type of permission</dt><dd>{row.purpose}</dd>
        <dt className="text-text-muted">Started</dt><dd>{when(row.createdAt)}</dd>
        <dt className="text-text-muted">Sent to Recova</dt><dd>{row.submittedAt ? when(row.submittedAt) : "Not sent yet"}</dd>
        <dt className="text-text-muted">Loan reference</dt><dd><span className="break-all font-mono text-xs">{row.reference}</span>{" "}
          <button type="button" className={link} onClick={() => void navigator.clipboard?.writeText(row.reference).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy"}</button>
          <span className="block text-xs text-text-muted">Quote this when you contact Recova about this customer.</span></dd>
      </dl>
      {sent && <RecovaMandateDetails reference={row.reference} />}
    </details>
  </div>;
}

export function RecovaCustomers({ consents, loans, loansFailed, error, loading, pendingReports, onReload, onOpenPayments }: {
  consents: RecovaConsentRow[] | null; loans: Map<string, RecovaLoanFacts> | null; loansFailed: boolean; error: string | null; loading: boolean;
  pendingReports: number; onReload: () => void; onOpenPayments: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [notice, setNotice] = useState<string | null>(null);

  const cases: Case[] = (consents ?? []).map((row) => ({ row, guide: recovaGuide({ status: row.status, ...loans?.get(row.reference) }) }));
  const attention = cases.filter((c) => c.guide.group === "attention");
  const others = cases.filter((c) => c.guide.group !== "attention");
  const matches = others.filter((c) => (filter === "all" || c.guide.group === filter)
    && `${c.row.customerName ?? ""} ${c.row.reference}`.toLowerCase().includes(query.trim().toLowerCase()));
  const todo = attention.length + (pendingReports ? 1 : 0);
  function reopened(name: string) {
    setNotice(`Done. ${name} can now send the request again. Tell them to open their order and press “Send authorization request to Recova”. Nothing has been sent for them.`);
    onReload();
  }

  return <div className="space-y-6">
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}{consents && " The list below is from the last time it loaded."}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
    {!consents && !error && <p role="status" className="text-sm text-text-medium">Loading customers…</p>}
    {!consents && error && <Button type="button" onClick={onReload} disabled={loading}>Try again</Button>}
    {consents && <>
      <section aria-labelledby="recova-attention" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="recova-attention" className="text-lg font-bold">Needs you{todo > 0 && ` (${todo})`}</h2>
          <button type="button" className={link} disabled={loading} onClick={onReload}>{loading ? "Refreshing…" : "Refresh"}</button>
        </div>
        {loansFailed && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">We couldn&apos;t load order and payment details, so this list may be missing some things. Press Refresh to try again.</p>}
        {todo === 0 && !loansFailed && <Card className="p-5"><p className="font-semibold text-text-dark">Nothing needs you right now</p>
          <p className="mt-1 text-sm text-text-medium">{consents.length ? "Every customer below is either all set, closed, or waiting on someone else." : "No customer has started repayment setup yet. They'll appear here once they enter their bank details on their order."}</p></Card>}
        {attention.map(({ row, guide }) => <Card key={row.reference} className="p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="font-semibold text-text-dark">{row.customerName ?? "Customer"}</h3><p className="text-sm text-text-medium">{formatNairaAmount(row.total)} order</p></div>
            <RecovaTurnTag turn="you" label={guide.label} />
          </div>
          <CaseActions row={row} guide={guide} onReopened={reopened} />
        </Card>)}
        {pendingReports > 0 && <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="min-w-0"><h3 className="font-semibold text-text-dark">{pendingReports === 1 ? "1 payment report is" : `${pendingReports} payment reports are`} waiting to be checked</h3>
            <p className="text-sm text-text-medium">Staff noted money that isn&apos;t in our repayment records yet. Finance needs to confirm it arrived.</p></div>
          <Button type="button" onClick={onOpenPayments}>Go to Payments</Button>
        </Card>}
      </section>

      {others.length > 0 && <section aria-labelledby="recova-others" className="space-y-3">
        <div><h2 id="recova-others" className="text-lg font-bold">Everyone else</h2>
          <p className="text-sm text-text-medium">You don&apos;t need to act on these. Click a customer to see what is happening.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map(({ id, label }) => {
            const count = id === "all" ? others.length : others.filter((c) => c.guide.group === id).length;
            return <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
              className={`border px-3 py-1.5 text-sm font-semibold ${filter === id ? "border-primary bg-primary-surface text-primary-dark" : "border-dark-border bg-white text-text-medium hover:bg-surface"}`}>{id === "all" ? "All" : label} ({count})</button>;
          })}
          <input type="search" aria-label="Search by customer name or loan reference" placeholder="Search name or loan reference" value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 basis-56 border bg-white px-3 py-2 text-sm" />
        </div>
        {!matches.length ? <p className="py-4 text-sm text-text-medium">No customers match. Clear the search or choose “All”.</p>
          : <Card className="divide-y divide-slate-200 overflow-hidden">{matches.map(({ row, guide }) => <details key={row.reference} className="group">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 hover:bg-surface [&::-webkit-details-marker]:hidden">
              <span aria-hidden="true" className="text-text-muted transition-transform group-open:rotate-90">›</span>
              <span className="min-w-0 flex-1 basis-48"><span className="font-semibold text-text-dark">{row.customerName ?? "Customer"}</span>
                <span className="block text-sm text-text-medium">{guide.label}</span></span>
              <span className="text-sm text-text-dark">{formatNairaAmount(row.total)}</span>
              <RecovaTurnTag turn={guide.turn} />
            </summary>
            <div className="border-t border-slate-200 px-5 py-4 sm:pl-12"><CaseActions row={row} guide={guide} onReopened={reopened} /></div>
          </details>)}</Card>}
      </section>}
    </>}
  </div>;
}
