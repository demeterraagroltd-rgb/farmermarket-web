"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/auth";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

type Delivery = {
  suffix: string; template: string; at: number; state: string;
  attemptedAt?: number; checkedAt?: number; costKobo?: number | null; messageId?: string;
};
type Report = { rows: Delivery[]; actualKobo: number; missing: number; errors: number; enabled: boolean };
const amount = (kobo: number) => "₦" + (kobo / 100).toFixed(2);
const time = (at: number) => new Date(at).toLocaleString("en-GB", {
  timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const types: Record<string,string> = { id: "Photo ID", verified: "Verification", first: "Application", submit: "Submission", final: "Final reminder" };

export function SmsDeliveries() {
  const [data, set] = useState<Report>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  async function load(action = "") {
    if (action === "/cancel" && !window.confirm("Cancel all remaining scheduled texts? This cannot recall messages already attempted.")) return;
    wait(true);
    fail(false);
    try {
      const response = await apiFetch("/v1/admin/sms-preview/deliveries" + action, { method: action ? "POST" : "GET", cache: "no-store" });
      if (!response.ok) throw new Error();
      set(await response.json());
    } catch { fail(true); }
    finally { wait(false); }
  }
  useEffect(() => { void load(); }, []);
  const count = (state: string) => data?.rows.filter(r => r.state === state).length ?? 0;
  return <Card className="space-y-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Live SMS delivery &amp; cost</h2>
      <Button disabled={busy} onClick={() => load("/refresh")}>{busy ? "Checking…" : "Refresh delivery reports"}</Button>
    </div>
    {error && <p role="alert" className="text-error">Could not update delivery data. Refresh before relying on these figures.</p>}
    {data && <>
      <Badge tone={data.enabled ? "success" : "warning"}>{data.enabled ? "Worker enabled on this server" : "Worker off on this server"}</Badge>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Scheduled", count("scheduled")], ["Delivered", count("delivered")], ["Failed", count("failed")], ["Reported charges", amount(data.actualKobo)]].map(([title,n]) =>
          <div key={title} className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">{title}<strong className="block text-xl">{n}</strong></div>)}
      </div>
      <p className="text-sm text-text-muted">Approved follow-ups only. Charges are the original provider debits, excluding funding fees and later refunds. Earlier tests and OTPs are outside this report. All times WAT.</p>
      {data.missing > 0 && <p role="status">{data.missing} attempts have unknown charges and are excluded from the total.</p>}
      {data.errors > 0 && <p role="alert">{data.errors} reports unavailable. Previous statuses retained.</p>}
      <p className="text-sm">Accepted means the provider received the request. Only delivered confirms delivery. Check unconfirmed attempts with the provider before taking further action.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr>{["Phone","Message","Scheduled","Attempted","Status","Cost","Last report"].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead>
          <tbody>{data.rows.map((r,i) => <tr key={i} className="border-t border-slate-100">
            <td className="whitespace-nowrap p-2">•••• {r.suffix}</td><td className="p-2">{types[r.template] ?? r.template}</td>
            <td className="p-2">{time(r.at)}</td><td className="p-2">{r.attemptedAt ? time(r.attemptedAt) : "—"}</td>
            <td className="p-2"><Badge tone={r.state === "delivered" ? "success" : ["unconfirmed","failed"].includes(r.state) ? "error" : "info"}>{r.state}</Badge>
              {r.messageId && <details className="mt-1 text-xs"><summary className="cursor-pointer">Provider ID</summary>{r.messageId}</details>}</td>
            <td className="p-2">{r.costKobo != null ? amount(r.costKobo) : r.attemptedAt ? "Unknown" : "—"}</td>
            <td className="p-2">{r.checkedAt ? time(r.checkedAt) : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {!data.rows.length && <p>No approved batches yet.</p>}
      {count("scheduled") > 0 && <Button variant="danger" disabled={busy} onClick={() => load("/cancel")}>Cancel remaining texts</Button>}
    </>}
  </Card>;
}
