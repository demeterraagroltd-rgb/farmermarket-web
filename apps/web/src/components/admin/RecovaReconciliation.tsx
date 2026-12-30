"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/auth";
import { formatNaira } from "../../lib/format";
import { recovaGuide } from "../../lib/recova-guide";
import { Card } from "../ui/Card";

type Loan = { reference: string; mandateStatus: string; orderId: string; orderStatus: string; customerName: string | null; installmentCount: number;
  scheduledKobo: string; paidKobo: string; outstandingKobo: string | null; dueKobo: string; ledgerConsistent: boolean; pendingReports: number; reportedKobo: string; repaymentStatus: string };
type Overview = { checkedAt: string; loans: Loan[]; limit: number };
type Report = { id: string; channel: string; sourceName: string; transactionReference: string; amountKobo: string; observedAt: string; note: string; status: string; dismissalReason: string | null };
type Detail = { reference: string; checkedAt: string; installments: { id: string; number: number; dueDate: string; amountKobo: string; paidKobo: string }[];
  payments: { id: string; installment: number; amountKobo: string; paidAt: string }[]; reports: Report[]; limit: number };
const labels: Record<string, string> = { not_booked: "No repayment dates yet", ledger_review: "Records don't match, ask finance", paid_in_ledger: "Fully paid",
  part_paid_in_ledger: "Part paid", overdue_in_ledger: "Overdue", not_yet_due: "Not yet due" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const button = "rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40";
async function request(path: string, options: RequestInit = {}) {
  const response = await apiFetch(`/v1/admin/recova/reconciliation${path}`, { cache: "no-store", ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
  return body;
}

export function RecovaReconciliation({ onChanged }: { onChanged: () => void }) {
  const detailRef = useRef<HTMLElement>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [query, setQuery] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissId, setDismissId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setOverview(await request("")); }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to load payments"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    setDetail(null); setDetailError(null); setNotice(null); setDismissId(null);
    if (!selected) return;
    detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    const controller = new AbortController();
    void request(`/${encodeURIComponent(selected)}`, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setDetail(result); }).catch(e => {
      if (!controller.signal.aborted) setDetailError(e instanceof Error ? e.message : "Unable to load payment history");
    });
    return () => controller.abort();
  }, [selected]);
  async function reloadDetail() { setDetail(await request(`/${encodeURIComponent(selected)}`)); }
  async function report(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
    setBusy(true); setDetailError(null); setNotice(null);
    try {
      const observed = new Date(String(data.get("observedAt")));
      if (!Number.isFinite(observed.getTime())) throw new Error("Choose a valid payment date and time.");
      await request(`/${encodeURIComponent(selected)}/reports`, { method: "POST", body: JSON.stringify({
        channel: data.get("channel"), sourceName: data.get("sourceName"), transactionReference: data.get("transactionReference"),
        amountNaira: data.get("amountNaira"), observedAt: observed.toISOString(), note: data.get("note"),
      }) });
      setNotice("Report saved. Finance now needs to check it. The customer's balance has not changed."); form.reset(); onChanged();
      await Promise.all([reloadDetail(), load()]);
    } catch (e) { setDetailError(e instanceof Error ? e.message : "Unable to save report"); }
    finally { setBusy(false); }
  }
  async function dismiss() {
    if (!dismissId) return;
    setBusy(true); setDetailError(null); setNotice(null);
    try {
      await request(`/reports/${dismissId}/dismiss`, { method: "POST", body: JSON.stringify({ reason }) });
      setDismissId(null); setReason(""); setNotice("Report dismissed. Your reason is kept on record, and no payment or balance was changed."); onChanged();
      await Promise.all([reloadDetail(), load()]);
    } catch (e) { setDetailError(e instanceof Error ? e.message : "Unable to dismiss report"); }
    finally { setBusy(false); }
  }
  const loan = overview?.loans.find(row => row.reference === selected);
  const visible = overview?.loans.filter(row => (!pendingOnly || row.pendingReports > 0) && `${row.customerName ?? ""} ${row.reference}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="space-y-6">
    <section className="space-y-3"><h2 className="text-lg font-bold">What this tab is for</h2>
      <p className="max-w-3xl text-sm text-text-medium">Recova doesn&apos;t tell our system when it collects money yet. When you see a payment in Recova or on our bank statement, note it here so finance can check it.</p>
      <ol className="grid gap-3 md:grid-cols-3">{([
        ["You save a report", "Find the customer below and enter the payment you saw. Their balance doesn't change."],
        ["Finance checks it", "They confirm that the money really arrived."],
        ["Finance records it", "They mark it paid on the Repayments page. That is what updates the balance."],
      ] as const).map(([title, text], index) => <li key={title} className="rounded-xl border border-dark-border/60 bg-white p-4 text-sm"><p className="font-semibold">{index + 1}. {title}</p><p className="mt-1 text-text-medium">{text}</p></li>)}</ol>
      <Link href="/dashboard/repayments" className="inline-block text-sm font-semibold text-primary underline">Open the Repayments page</Link>
    </section>
    <Card className="space-y-5 p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Payments by customer</h2><button className={button} disabled={loading || busy} onClick={() => void load()}>{loading ? "Refreshing…" : "Refresh"}</button></div>
    <p className="max-w-3xl text-sm text-text-medium">These amounts come from Farmer Market&apos;s own records, not from Recova. If Recova collected money that nobody has recorded, it won&apos;t show here.</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}{overview && " The overview below is from the previous successful check."}</p>}
    {overview && <>
      <p className="text-xs text-slate-500">Checked {when(overview.checkedAt)}, Nigeria time. Shows the latest {overview.limit} customers.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-slate-50 p-4"><p className="text-2xl font-bold">{overview.loans.length}</p><p className="text-sm">Customers shown</p></div>
        <div className="rounded-lg bg-amber-50 p-4"><p className="text-2xl font-bold">{overview.loans.reduce((sum, row) => sum + row.pendingReports, 0)}</p><p className="text-sm">Reports for finance to check</p></div>
        <div className="rounded-lg bg-slate-50 p-4"><p className="text-2xl font-bold">{formatNaira(overview.loans.reduce((sum, row) => sum + Number(row.reportedKobo), 0))}</p><p className="text-sm">Reported, not yet confirmed</p></div>
      </div>
      <div className="flex flex-wrap items-end gap-4"><label className="min-w-0 flex-1 text-sm">Find a customer by name or loan reference<input className={input} value={query} onChange={e => setQuery(e.target.value)} /></label>
        <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} />Only show reports to check</label></div>
      {!visible?.length ? <p className="text-sm text-slate-600">No customers match. Clear the search or the tick box.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr>{["Customer", "Recova permission", "Paid so far", "Still owed", "Reports to check", ""].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{visible.map(row => <tr key={row.reference} className="border-t border-slate-200 align-top">
          <td className="p-2"><p className="font-semibold">{row.customerName ?? "Customer"}</p><p className="max-w-64 break-all font-mono text-xs text-slate-500">{row.reference}</p></td>
          <td className="p-2">{recovaGuide({ status: row.mandateStatus, orderStatus: row.orderStatus }).label}</td>
          <td className="p-2"><p>{formatNaira(row.paidKobo)}</p><p className="text-xs text-slate-600">{labels[row.repaymentStatus]}</p></td>
          <td className="p-2">{formatNaira(row.outstandingKobo)}<p className="text-xs text-slate-600">Due now: {formatNaira(row.dueKobo)}</p></td>
          <td className="p-2">{row.pendingReports || "None"}{row.outstandingKobo !== null && BigInt(row.reportedKobo) > BigInt(row.outstandingKobo) && <p className="text-xs text-amber-800">More was reported than is owed. Ask finance to check.</p>}</td>
          <td className="p-2"><button className="text-left font-semibold text-emerald-800 underline disabled:opacity-40" disabled={busy || selected === row.reference} onClick={() => setSelected(row.reference)}>{selected === row.reference ? "Open below" : row.outstandingKobo === null ? "View details" : "View or add payment"}</button></td>
        </tr>)}</tbody>
      </table></div>}
    </>}
    {selected && <section ref={detailRef} className="scroll-mt-4 space-y-4 border-t border-slate-200 pt-5" aria-label="Payment details for one customer">
      <h3 className="font-semibold">{loan?.customerName ?? "Customer"}</h3><p className="break-all font-mono text-xs">{selected}</p>
      {detailError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{detailError}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {!detail && !detailError && <p role="status">Loading payment history…</p>}
      {detail && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Loaded {when(detail.checkedAt)}, Nigeria time</p><button className="text-sm font-semibold text-emerald-800 underline" disabled={busy} onClick={() => { setBusy(true); setDetailError(null); void reloadDetail().catch(e => setDetailError(e instanceof Error ? e.message : "Unable to refresh history")).finally(() => setBusy(false)); }}>Refresh</button></div>
        <h4 className="font-semibold">Repayment dates</h4>
        {!detail.installments.length ? <p className="text-sm">No repayment dates yet. They are added when the order is approved.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Installment</th><th className="p-2">Due date</th><th className="p-2">Amount due</th><th className="p-2">Paid</th></tr></thead><tbody>{detail.installments.map(row => <tr key={row.id} className="border-t border-slate-200"><td className="p-2">{row.number}</td><td className="p-2">{when(row.dueDate)}</td><td className="p-2">{formatNaira(row.amountKobo)}</td><td className="p-2">{formatNaira(row.paidKobo)}</td></tr>)}</tbody></table></div>}
        <h4 className="font-semibold">Payments we have recorded</h4><p className="text-xs text-slate-500">Latest {detail.limit} payments, however the customer paid.</p>
        {!detail.payments.length ? <p className="text-sm">Nothing recorded yet. Check Recova&apos;s statement too, because it may have collected money we haven&apos;t recorded.</p> : <ul className="space-y-2">{detail.payments.map(payment => <li key={payment.id} className="rounded-lg bg-slate-50 p-3 text-sm">{formatNaira(payment.amountKobo)} · Installment {payment.installment} · {when(payment.paidAt)} WAT<p className="break-all font-mono text-xs">Receipt {payment.id}</p></li>)}</ul>}
        <h4 className="font-semibold">Payment reports from staff</h4><p className="text-sm text-slate-600">Latest {detail.limit} reports. Don&apos;t ask the customer to pay again while a report is still being checked.</p>
        {!detail.reports.length ? <p className="text-sm text-slate-500">No reports yet.</p> : <ul className="space-y-3">{detail.reports.map(row => <li key={row.id} className="space-y-2 rounded-lg border p-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><strong>{formatNaira(row.amountKobo)} · {row.channel}</strong><span>{row.status === "dismissed" ? "Dismissed" : "Waiting for finance to check"}</span></div>
          <p className="break-all">{row.sourceName} · Transaction {row.transactionReference}</p><p>{when(row.observedAt)} WAT</p>{row.note && <p>{row.note}</p>}
          {row.dismissalReason && <p>Dismissal reason: {row.dismissalReason}</p>}
          {row.status === "needs_verification" && <button className="text-sm font-semibold text-emerald-800 underline" disabled={busy} onClick={() => { setDismissId(row.id); setReason(""); }}>Dismiss this report…</button>}
          {dismissId === row.id && <div className="space-y-2 rounded-lg bg-slate-50 p-3"><label>Why are you dismissing it? For example, wrong amount, entered twice, or already recorded on the Repayments page.<textarea className={input} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} disabled={busy} /></label><p>This closes the report only. It doesn&apos;t reverse a payment or tell Recova to stop collecting.</p><div className="flex gap-3"><button className={button} disabled={busy || reason.trim().length < 5} onClick={() => void dismiss()}>Dismiss report</button><button disabled={busy} onClick={() => setDismissId(null)}>Cancel</button></div></div>}
        </li>)}</ul>}
        {detail.installments.length > 0 && !["cancelled", "rejected", "pending_approval"].includes(loan?.orderStatus ?? "") && <details className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">Report a payment you&apos;ve seen</summary>
          <p className="my-3 text-sm text-slate-600">Copy the details from Recova or our bank statement. Never enter a BVN, full account number, PIN or password. Saving doesn&apos;t reduce what the customer owes.</p>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => void report(event)}>
            <label className="text-sm">How was it paid?<select className={input} name="channel" disabled={busy}><option value="collection">Collected by Recova on the due date</option><option value="recovery">Recovered by Recova after the final due date</option><option value="voluntary">Customer paid it themselves</option></select></label>
            <label className="text-sm">Where did you see it?<input className={input} name="sourceName" placeholder="Recova, or the name of our bank" required minLength={2} maxLength={80} disabled={busy} /></label>
            <label className="text-sm">Transaction reference<input className={input} name="transactionReference" required minLength={3} maxLength={120} disabled={busy} /></label>
            <label className="text-sm">Amount (₦)<input className={input} name="amountNaira" inputMode="decimal" placeholder="22000.00" required pattern="[0-9]+(\.[0-9]{1,2})?" disabled={busy} /></label>
            <label className="text-sm">When was it paid?<input className={input} name="observedAt" type="datetime-local" required disabled={busy} /></label>
            <label className="text-sm">Anything finance should know? (optional)<textarea className={input} name="note" maxLength={500} disabled={busy} /></label>
            <div className="sm:col-span-2"><button className={button} disabled={busy}>{busy ? "Saving…" : "Save payment report"}</button></div>
          </form>
        </details>}
      </>}
    </section>}
    </Card>
  </div>;
}
