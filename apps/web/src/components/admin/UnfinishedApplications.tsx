"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

interface Applicant {
  userId: string;
  fullName: string;
  email: string | null;
  phone: string;
  startedAt: string;
  verifiedAt: string | null;
  updatedAt: string;
  missing: string[];
  timesEmailed: number;
  lastEmailedAt: string | null;
  doNotEmail: boolean;
}

interface Results {
  emailsSent: number;
  peopleEmailed: number;
  submittedAfter: number;
}

/**
 * People who created an account on /apply and never pressed Submit. Staff see
 * what's missing and decide who to email; nothing is sent automatically.
 */
export function UnfinishedApplications({ firstOrder = false }: { firstOrder?: boolean }) {
  const [applicants, setApplicants] = useState<Applicant[] | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [olderOnly, setOlderOnly] = useState(false);
  const [allowed, setAllowed] = useState(true);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/v1/admin/unfinished-applications" + (firstOrder ? "/first-order" : ""));
    if (res.status === 401 || res.status === 403) return setAllowed(false);
    const body = await res.json();
    if (!res.ok) throw new Error(body.message ?? "Couldn't load unfinished applications");
    setApplicants(body);
    if (firstOrder) return;
    // The list still works if the totals can't load.
    const totals = await apiFetch("/v1/admin/unfinished-applications/results").catch(() => null);
    setResults(totals?.ok ? await totals.json() : null);
  }, [firstOrder]);

  useEffect(() => {
    load().catch((e) => setMessage(e instanceof Error ? e.message : "Couldn't load unfinished applications"));
  }, [load]);

  async function act(a: Applicant, action: "email" | "do-not-email") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/v1/admin/unfinished-applications/${a.userId}/${firstOrder && action === "email" ? "first-order" : action}`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message ?? "That didn't work");
      setMessage(action === "email" ? `Email sent to ${a.fullName}.` : `${a.fullName} won't be emailed about this.`);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "That didn't work");
    } finally {
      setConfirming(null);
      setBusy(false);
    }
  }

  if (!allowed) return null;
  const cutoff = Date.now() - 86400000;
  const older = applicants?.filter(a => Date.parse((firstOrder && a.verifiedAt) || a.updatedAt) <= cutoff);
  const visible = olderOnly ? older : applicants;

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold text-text-dark">{firstOrder ? "Verified · No orders yet" : "Started but not submitted"} {applicants && `(${applicants.length})`}</h2>
        <p className="text-sm text-text-muted">
          {firstOrder ? "Offer help placing a first order." : "The first missing requirement indicates where to resume."} Emails require staff confirmation.
        </p>
      </div>
      {results && (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">
            Emails sent<strong className="block text-xl">{results.emailsSent}</strong>
            to {results.peopleEmailed} {results.peopleEmailed === 1 ? "person" : "people"}
          </div>
          <div className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">
            Submitted after an email<strong className="block text-xl">{results.submittedAfter}</strong>
            of {results.peopleEmailed} emailed
          </div>
        </div>
      )}
      {older && (
        <label className="flex items-center gap-2 text-sm text-text-medium">
          <input type="checkbox" checked={olderOnly} onChange={e => setOlderOnly(e.target.checked)} />
          {firstOrder ? "Verified" : "Profile last updated"} at least 24 hours ago ({older.length})
        </label>
      )}
      {message && <p role="status" className="text-sm text-text-medium">{message}</p>}
      {visible?.length === 0 && <p className="text-sm text-text-muted">Nobody right now.</p>}
      {visible?.map((a) => (
        <Card key={a.userId} className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-text-dark">{a.fullName}</span>
                {!firstOrder && <Badge tone="gold">{a.missing.length ? "Next · " + a.missing[0].replace(/^your /, "") : "Review and submit"}</Badge>}
              </div>
              <p className="text-xs text-text-muted">
                {a.phone} · {a.email ?? "no email"} · {firstOrder && a.verifiedAt ? "verified " + formatDateTime(a.verifiedAt) : "updated " + formatDateTime(a.updatedAt)}
              </p>
              {a.missing.length > 0 && (
                <p className="mt-2 text-sm text-text-medium">
                  <span className="font-semibold">Missing:</span>{" "}
                  {a.missing.map((m) => m.replace(/^your /, "")).join(", ")}
                </p>
              )}
              {a.lastEmailedAt && (
                <p className="mt-1 text-xs text-text-muted">
                  Emailed {a.timesEmailed === 1 ? "once" : `${a.timesEmailed} times`}, last on {formatDateTime(a.lastEmailedAt)}
                </p>
              )}
            </div>
            {a.doNotEmail ? (
              <span className="text-xs text-text-muted">Asked not to be emailed</span>
            ) : !a.email ? null : confirming === a.userId ? (
              <div className="flex items-center gap-2">
                <Button disabled={busy} onClick={() => act(a, "email")}>Send to {a.email}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Cancel</Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="ghost" disabled={busy} onClick={() => act(a, "do-not-email")}>Don&apos;t email</Button>
                <Button disabled={busy} onClick={() => setConfirming(a.userId)}>{firstOrder ? "Offer shopping help" : "Send reminder"}</Button>
              </div>
            )}
          </div>
        </Card>
      ))}
    </section>
  );
}
