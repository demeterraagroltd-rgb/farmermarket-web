"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { apiFetch, getToken } from "../../../../lib/auth";
import { PageHeader } from "../../../../components/ui/Card";
import { RecovaCustomers, type RecovaConsentRow, type RecovaLoanFacts } from "../../../../components/admin/RecovaCustomers";
import { RecovaGuideTab, RecovaSteps } from "../../../../components/admin/RecovaGuide";
import { RecovaProduction, type RecovaServerStatus } from "../../../../components/admin/RecovaProduction";
import { RecovaReconciliation } from "../../../../components/admin/RecovaReconciliation";
import { RecovaTestTools } from "../../../../components/admin/RecovaTestTools";

const developmentTools = process.env.NODE_ENV !== "production";
const TABS = [
  { id: "customers", label: "Customers" },
  { id: "payments", label: "Payments" },
  { id: "guide", label: "How it works" },
  { id: "setup", label: "Technical setup" },
  ...(developmentTools ? [{ id: "practice", label: "Practice (developers)" }] : []),
];
const INTRO_KEY = "farmermarket_recova_intro_hidden";
type Loan = RecovaLoanFacts & { reference: string; pendingReports: number };

async function getJson(path: string) {
  const response = await apiFetch(`/v1/admin/recova/${path}`, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? `Couldn't load this page's information (${response.status})`);
  return body;
}

function RecovaPage() {
  const router = useRouter();
  const pathname = usePathname();
  const wanted = useSearchParams().get("tab");
  const tab = TABS.find((t) => t.id === wanted)?.id ?? "customers";
  // Tabs stay mounted once opened, so a half-written payment report survives a look at the guide.
  const [opened, setOpened] = useState<string[]>([tab]);
  const [introHidden, setIntroHidden] = useState(false);
  const [consents, setConsents] = useState<RecovaConsentRow[] | null>(null);
  const [consentsError, setConsentsError] = useState<string | null>(null);
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const [loansFailed, setLoansFailed] = useState(false);
  const [status, setStatus] = useState<RecovaServerStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);

  const loadLoans = useCallback(async () => {
    try { setLoans((await getJson("reconciliation")).loans); setLoansFailed(false); }
    catch { setLoansFailed(true); }
  }, []);
  const loadCustomers = useCallback(async () => {
    setLoading(true);
    const list = getJson("production/consents").then((rows) => { setConsents(rows); setConsentsError(null); })
      .catch((e) => setConsentsError(e instanceof Error ? e.message : "Couldn't load customers."));
    await Promise.all([list, loadLoans()]);
    setLoading(false);
  }, [loadLoans]);
  // Reads our own server settings only: no message, provider call or debit.
  const loadStatus = useCallback(async () => {
    setChecking(true);
    try { setStatus(await getJson("production/status")); setStatusError(null); }
    catch (e) { setStatusError(e instanceof Error ? e.message : "Couldn't check the settings."); }
    finally { setChecking(false); }
  }, []);
  useEffect(() => {
    if (!getToken()) { router.push("/login"); return; }
    setIntroHidden(window.localStorage.getItem(INTRO_KEY) === "1");
    void loadCustomers(); void loadStatus();
  }, [router, loadCustomers, loadStatus]);
  useEffect(() => { setOpened((ids) => ids.includes(tab) ? ids : [...ids, tab]); }, [tab]);

  function openTab(id: string) { router.replace(id === "customers" ? pathname : `${pathname}?tab=${id}`, { scroll: false }); }
  function toggleIntro() {
    window.localStorage.setItem(INTRO_KEY, introHidden ? "0" : "1");
    setIntroHidden(!introHidden);
  }
  const facts = useMemo(() => loans && new Map(loans.map((loan) => [loan.reference, loan])), [loans]);
  const pendingReports = (loans ?? []).reduce((sum, loan) => sum + loan.pendingReports, 0);

  const panels: Record<string, React.ReactNode> = {
    customers: <div className="space-y-8">
      <section aria-label="How repayment works" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!introHidden && <h2 className="text-lg font-bold">How it works</h2>}
          <button type="button" className="text-sm font-semibold text-primary underline" aria-expanded={!introHidden} onClick={toggleIntro}>{introHidden ? "Show how it works" : "Hide this"}</button>
        </div>
        {!introHidden && <RecovaSteps />}
      </section>
      {status?.customerSetup && !status.customerSetup.submissionEnabled && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="font-semibold">Customers can&apos;t send requests to Recova right now</p>
        <p className="mt-1">They can save their bank details, but sending is switched off or not fully set up. Ask the technical team to look at <button type="button" className="font-semibold underline" onClick={() => openTab("setup")}>Technical setup</button>.</p>
      </div>}
      <RecovaCustomers consents={consents} loans={facts} loansFailed={loansFailed} error={consentsError} loading={loading}
        pendingReports={pendingReports} onReload={() => void loadCustomers()} onOpenPayments={() => openTab("payments")} />
    </div>,
    payments: <RecovaReconciliation onChanged={() => void loadLoans()} />,
    guide: <RecovaGuideTab onOpenPayments={() => openTab("payments")} />,
    setup: <RecovaProduction status={status} error={statusError} checking={checking} onCheck={() => void loadStatus()} />,
    practice: <RecovaTestTools />,
  };

  return <div className="mx-auto max-w-6xl space-y-6">
    <PageHeader title="Recova repayments" />
    <div className="!mt-2 max-w-3xl space-y-2 text-text-medium">
      <p>Recova collects repayments from customers&apos; bank accounts, once they give permission. Use this page to help customers finish giving permission and to keep track of payments.</p>
      <p className="text-sm">It&apos;s safe to look around: nothing here takes money from a customer, and you&apos;ll be asked to confirm before a customer is texted.</p>
    </div>
    <div>
      <div role="tablist" aria-label="Recova sections" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-dark-border">
        {TABS.map(({ id, label }) => <button key={id} type="button" role="tab" id={`recova-tab-${id}`} aria-selected={tab === id} aria-controls={`recova-panel-${id}`} onClick={() => openTab(id)}
          className={`-mb-px shrink-0 !rounded-none border-b-2 px-4 py-3 text-sm font-semibold ${tab === id ? "border-primary text-primary" : "border-transparent text-text-medium hover:text-text-dark"}`}>
          {label}{id === "payments" && pendingReports > 0 && ` (${pendingReports})`}</button>)}
      </div>
      {TABS.map(({ id }) => <div key={id} role="tabpanel" id={`recova-panel-${id}`} aria-labelledby={`recova-tab-${id}`} hidden={tab !== id} className="pt-6">
        {(tab === id || opened.includes(id)) && panels[id]}
      </div>)}
    </div>
  </div>;
}

// useSearchParams needs a Suspense boundary above it.
export default function RecovaIntegrationPage() {
  return <Suspense fallback={null}><RecovaPage /></Suspense>;
}
