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
  missing: string[];
  timesEmailed: number;
  lastEmailedAt: string | null;
  doNotEmail: boolean;
}

/**
 * People who created an account on /apply and never pressed Submit. Staff see
 * what's missing and decide who to email; nothing is sent automatically.
 */
export function UnfinishedApplications() {
  const [applicants, setApplicants] = useState<Applicant[] | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/v1/admin/unfinished-applications");
    if (res.status === 401 || res.status === 403) return setAllowed(false);
    const body = await res.json();
    if (!res.ok) throw new Error(body.message ?? "Couldn't load unfinished applications");
    setApplicants(body);
  }, []);

  useEffect(() => {
    load().catch((e) => setMessage(e instanceof Error ? e.message : "Couldn't load unfinished applications"));
  }, [load]);

  async function act(a: Applicant, action: "email" | "do-not-email") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/v1/admin/unfinished-applications/${a.userId}/${action}`, { method: "POST" });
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

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold text-text-dark">Started but not submitted</h2>
        <p className="text-sm text-text-muted">
          See where each person stopped and decide whether to email them. Nothing is sent automatically.
        </p>
      </div>
      {message && <p role="status" className="text-sm text-text-medium">{message}</p>}
      {applicants?.length === 0 && <p className="text-sm text-text-muted">Nobody right now.</p>}
      {applicants?.map((a) => (
        <Card key={a.userId} className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-text-dark">{a.fullName}</span>
                {a.missing.length === 0 && <Badge tone="gold">Only needs to submit</Badge>}
              </div>
              <p className="text-xs text-text-muted">
                {a.phone} · {a.email ?? "no email"} · started {formatDateTime(a.startedAt)}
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
                <Button disabled={busy} onClick={() => setConfirming(a.userId)}>Email</Button>
              </div>
            )}
          </div>
        </Card>
      ))}
    </section>
  );
}
