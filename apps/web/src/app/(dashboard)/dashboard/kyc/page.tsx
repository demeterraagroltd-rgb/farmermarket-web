"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, getToken } from "../../../../lib/auth";
import { formatDateTime } from "../../../../lib/format";
import { VerificationNav } from "../../../../components/admin/VerificationNav";
import { Card, EmptyState } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import { SmsDeliveries } from "../../../../components/admin/SmsDeliveries";
import { SmsPreview } from "../../../../components/admin/SmsPreview";
import { UnfinishedApplications } from "../../../../components/admin/UnfinishedApplications";

interface QueueRow {
  userId: string;
  fullName: string;
  phone: string;
  email: string | null;
  verificationStatus: string;
  submittedAt: string | null;
  documentCount: number;
  pendingDocuments: number;
}

const TONE: Record<string, "neutral" | "info" | "success" | "error" | "gold"> = {
  submitted: "gold",
  needs_more_info: "error",
  verified: "success",
  unverified: "neutral",
};

export default function KycQueuePage() {
  const [tab, setTab] = useState("review");
  const [search, setSearch] = useState("");
  const router = useRouter();
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getToken()) {
      router.push("/login");
      return;
    }
    apiFetch("/v1/admin/kyc")
      .then(async (res) => {
        if (res.status === 401) return router.push("/login");
        const body = await res.json();
        if (!res.ok) throw new Error(body.message ?? `Failed to load (${res.status})`);
        setRows(body);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [router]);

  const visible = (rows ?? []).filter(r => [r.fullName, r.phone, r.email].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <VerificationNav tab={tab} onTab={setTab} />
      {tab === "review" && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-text-dark">Applications for review {rows && `(${rows.length})`}</h2>
        <input type="search" aria-label="Find an application" placeholder="Search name, phone or email" value={search}
          onChange={e => setSearch(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm sm:w-72" />
      </div>
      {error && <p className="text-sm text-error">{error}</p>}

      {!error && (rows === null ? (
        <div className="flex animate-pulse flex-col gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[76px] rounded-[var(--radius-lg)] bg-dark-border/20" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState label="Nobody's waiting for verification right now." />
      ) : (
        <div className="flex flex-col gap-3">
          {!visible.length && <EmptyState label="No matching applications." />}
          {visible.map((r) => (
            <Link key={r.userId} href={`/dashboard/kyc/${r.userId}`}>
              <Card className="p-5 transition-colors hover:border-primary">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-text-dark">{r.fullName}</span>
                      <Badge tone={TONE[r.verificationStatus] ?? "neutral"}>
                        {r.verificationStatus.replace(/_/g, " ")}
                      </Badge>
                      {r.verificationStatus === "submitted" && r.submittedAt && Date.now() - Date.parse(r.submittedAt) >= 86400000 && (
                        <Badge tone="error">Waiting over 24h · Review now</Badge>
                      )}
                    </div>
                    <p className="text-xs text-text-muted">
                      {r.phone} · {r.email ?? "no email"} ·{" "}
                      {r.submittedAt ? `submitted ${formatDateTime(r.submittedAt)}` : "not submitted"}
                    </p>
                  </div>
                  <div className="text-right text-xs text-text-muted">
                    {r.documentCount} document{r.documentCount === 1 ? "" : "s"}
                    {r.pendingDocuments > 0 && (
                      <span className="ml-1 font-semibold text-gold-dark">
                        ({r.pendingDocuments} to review)
                      </span>
                    )}
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      ))}
      </>}
      {tab === "deliveries" && <SmsDeliveries />}
      {(tab === "sms-preview" || tab === "drafts") && <SmsPreview editing={tab === "drafts"} />}
      {tab === "verified" && <UnfinishedApplications key="verified" firstOrder />}
      {tab === "unfinished" && <UnfinishedApplications key="unfinished" />}
    </div>
  );
}
