"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../../lib/auth";
import { formatNaira } from "../../../lib/format";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { AppraisalReports } from "../AppraisalReports";
import { NotStoredYet, Row, Section, Updated, type TabProps } from "./parts";

// The AI credit check: deterministic rules + a DeepSeek second opinion, run on
// demand from stored Mono data. Advisory — nothing here changes a limit.

type Decision = "approve" | "refer" | "decline";
type Tone = "success" | "warning" | "error" | "info" | "neutral" | "gold";

interface Reason {
  code: string;
  effect: "decline" | "refer" | "info" | "positive";
  message: string;
}
interface AiReview {
  recommendation: Decision;
  riskLevel: "low" | "medium" | "high";
  confidence: number;
  suggestedLimitKobo: number | null;
  summary: string;
  incomeAssessment: string;
  strengths: string[];
  concerns: string[];
  redFlags: { code: string; severity: "low" | "medium" | "high"; detail: string }[];
  questionsForApplicant: string[];
}
interface Assessment {
  id: string;
  createdAt: string;
  policyVersion: number;
  final: { decision: Decision; limitKobo: number; monthlyRepaymentKobo: number; tier: string };
  policy: {
    decision: Decision;
    score: number;
    band: string;
    recommendedLimitKobo: number;
    computedLimitKobo: number;
    affordability: { incomeKobo: number | null; existingDebtMonthlyKobo: number; maxMonthlyRepaymentKobo: number };
    reasons: Reason[];
  };
  ai: { status: "ok" | "disabled" | "failed"; model: string | null; review: AiReview | null; error: string | null; latencyMs: number | null };
  adjustments: string[];
  features: { bank: { dataAgeDays: number | null; monthsOfHistory: number } };
}

const DECISION_LABEL: Record<Decision, string> = { approve: "Approve", refer: "Refer to officer", decline: "Decline" };
const DECISION_TONE: Record<Decision, Tone> = { approve: "success", refer: "warning", decline: "error" };
const EFFECT_TONE: Record<Reason["effect"], Tone> = { decline: "error", refer: "warning", info: "neutral", positive: "success" };
const EFFECT_LABEL: Record<Reason["effect"], string> = { decline: "Blocks", refer: "Needs review", info: "Note", positive: "Strength" };
const RISK_TONE: Record<AiReview["riskLevel"], Tone> = { low: "success", medium: "warning", high: "error" };

export function CreditCheckTab({ data, role }: TabProps) {
  const customerId = data.customer.id;
  const [items, setItems] = useState<Assessment[] | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch(`/v1/admin/customers/${customerId}/credit-assessments`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message ?? `Failed to load (${res.status})`);
    setItems(body.items);
    setAiEnabled(body.aiEnabled);
  }, [customerId]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [load]);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await apiFetch(`/v1/admin/customers/${customerId}/credit-assessments`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message ?? `Assessment failed (${res.status})`);
      setItems((prev) => [body, ...(prev ?? [])]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Assessment failed");
    } finally {
      setRunning(false);
    }
  };

  const canRun = role === "super_admin" || role === "admin" || role === "credit";
  const latest = items?.[0] ?? null;

  return (
    <div className="flex flex-col gap-4">
      <AppraisalReports userId={customerId} />
      <Section
        title="Credit check"
        description={`Rules${aiEnabled ? " + AI review (DeepSeek)" : " only — AI review is off (no DEEPSEEK_API_KEY)"}. Uses the stored bank data; refresh it first if it is stale. This is a recommendation — it does not change the customer's limit.`}
        action={
          canRun && (
            <Button onClick={run} disabled={running}>
              {running ? "Assessing…" : latest ? "Run again" : "Run credit check"}
            </Button>
          )
        }
      >
        {error && <p className="text-sm text-error">{error}</p>}
        {items === null && !error && <p className="text-sm text-text-muted">Loading…</p>}
        {items?.length === 0 && (
          <NotStoredYet title="No credit check yet">
            Run one to see whether this customer is fit for credit and how much to offer, based on their bank data, declared details,
            identity checks and repayment history.
          </NotStoredYet>
        )}
        {latest && <Result a={latest} />}
      </Section>

      {items && items.length > 1 && (
        <Section title="Earlier checks">
          <ul className="flex flex-col gap-1 text-sm">
            {items.slice(1).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                <Badge tone={DECISION_TONE[a.final.decision]}>{DECISION_LABEL[a.final.decision]}</Badge>
                <span>{formatNaira(a.final.limitKobo)}</span>
                <span className="text-text-muted">· score {a.policy.score}</span>
                <span className="text-text-muted">
                  · <Updated at={a.createdAt} prefix="" />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Result({ a }: { a: Assessment }) {
  const r = a.ai.review;
  const stale = a.features.bank.dataAgeDays !== null && a.features.bank.dataAgeDays > 7;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Recommendation" value={<Badge tone={DECISION_TONE[a.final.decision]}>{DECISION_LABEL[a.final.decision]}</Badge>} />
        <Stat label="Credit limit" value={formatNaira(a.final.limitKobo)} />
        <Stat label="Max monthly repayment" value={formatNaira(a.policy.affordability.maxMonthlyRepaymentKobo)} />
        <Stat label="Score / band" value={`${a.policy.score} · ${a.final.tier}`} />
      </div>
      <p className="text-xs text-text-muted">
        <Updated at={a.createdAt} prefix="Assessed" /> · rules v{a.policyVersion}
        {a.features.bank.dataAgeDays !== null && ` · bank data ${a.features.bank.dataAgeDays} day(s) old`}
        {stale && <span className="text-warning"> — consider refreshing before deciding</span>}
      </p>
      {a.adjustments.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-text-medium">
          {a.adjustments.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}

      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-text-muted">AI review</h4>
        {a.ai.status === "disabled" && <p className="text-sm text-text-muted">Not run — no AI key configured.</p>}
        {a.ai.status === "failed" && <p className="text-sm text-warning">The AI review failed ({a.ai.error}). The recommendation above is from the rules alone.</p>}
        {r && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={RISK_TONE[r.riskLevel]}>{r.riskLevel} risk</Badge>
              <Badge tone={DECISION_TONE[r.recommendation]}>AI says: {DECISION_LABEL[r.recommendation]}</Badge>
              {r.suggestedLimitKobo !== null && <Badge tone="neutral">AI limit {formatNaira(r.suggestedLimitKobo)}</Badge>}
              <span className="text-xs text-text-muted">confidence {Math.round(r.confidence * 100)}%</span>
            </div>
            <p className="text-sm text-text-dark">{r.summary}</p>
            <Row label="Income" value={r.incomeAssessment} />
            <List title="Strengths" items={r.strengths} />
            <List title="Concerns" items={r.concerns} />
            {r.redFlags.length > 0 && (
              <div>
                <p className="mb-1 text-sm font-semibold text-text-dark">Red flags</p>
                <ul className="flex flex-col gap-1 text-sm">
                  {r.redFlags.map((f) => (
                    <li key={f.code + f.detail} className="flex items-start gap-2">
                      <Badge tone={RISK_TONE[f.severity]}>{f.severity}</Badge>
                      <span>{f.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <List title="Ask the applicant" items={r.questionsForApplicant} />
            <p className="text-xs text-text-muted">AI output can be wrong — check it against the Transactions and Income tabs.</p>
          </div>
        )}
      </div>

      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-text-muted">Rules ({DECISION_LABEL[a.policy.decision]})</h4>
        <ul className="flex flex-col gap-1.5 text-sm">
          {a.policy.reasons.map((x) => (
            <li key={x.code} className="flex items-start gap-2">
              <Badge tone={EFFECT_TONE[x.effect]}>{EFFECT_LABEL[x.effect]}</Badge>
              <span>{x.message}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <Row label="Bank income / month" value={a.policy.affordability.incomeKobo ? formatNaira(a.policy.affordability.incomeKobo) : null} origin="bank" />
          <Row label="Other loans / month" value={formatNaira(a.policy.affordability.existingDebtMonthlyKobo)} origin="bank" />
          <Row label="Affordable limit" value={formatNaira(a.policy.computedLimitKobo)} />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dark-border/40 p-3">
      <p className="text-xs text-text-muted">{label}</p>
      <div className="mt-1 text-lg font-bold text-text-dark">{value}</div>
    </div>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 text-sm font-semibold text-text-dark">{title}</p>
      <ul className="list-disc pl-5 text-sm text-text-medium">
        {items.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  );
}
