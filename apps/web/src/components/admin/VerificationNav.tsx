import { getRole } from "../../lib/auth";
import { useEffect, useState } from "react";

const sections = [
  ["review", "Review queue", "M9 5H5v16h14V5h-4M9 3h6v4H9zM8 14l3 3 5-6", "Open a customer file", "Check the identity and documents", "Verify or request a correction"],
  ["unfinished", "Unfinished", "M12 3a9 9 0 1 0 9 9M12 7v5l3 2M17 3h4v4M21 3l-5 5", "Find a missing step", "Check previous contact", "Confirm an email only if needed"],
  ["verified", "First orders", "M3 4h3l3 12h10l3-9H7M11 20a1 1 0 1 0-2 0 1 1 0 1 0 2 0M20 20a1 1 0 1 0-2 0 1 1 0 1 0 2 0", "Find verified customers without orders", "Check when they were verified", "Offer help by email"],
  ["sms-preview", "SMS preview", "M3 4h18v14H9l-6 4zM7 9h10M7 13h6", "Check the cost", "Find a phone ending", "Select a row to read the SMS"],
  ["deliveries", "Live deliveries", "M3 12l5 5L20 5M12 17l3 3 7-8", "Check scheduled texts", "Refresh provider reports", "Review delivery and cost"],
  ["drafts", "Edit SMS", "M13 5H4v15h15v-9M9 15l1-4 9-9 3 3-9 9z", "Choose a message", "Edit and review the text", "Save the shared test draft"],
] as const;

export function VerificationNav({ tab, onTab }: { tab: string; onTab: (key: string) => void }) {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    const allowed = ["admin", "super_admin"].includes(getRole() ?? "");
    setAdmin(allowed);
    function readHash() {
      const key = window.location.hash.slice(1);
      onTab(allowed && sections.some(s => s[0] === key) ? key : "review");
    }
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, [onTab]);
  const active = sections.find(s => s[0] === tab) ?? sections[0];
  return <>
    <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#073f36] to-[#116b58] px-6 py-7 text-white sm:px-9">
      <svg aria-hidden="true" className="absolute -right-5 -top-12 -z-10 h-64 w-64 opacity-20" viewBox="0 0 200 200" fill="none" stroke="#a7f3d0">
        {[60,77,95].map(r => <circle key={r} cx="100" cy="100" r={r} />)}
        <path strokeWidth="6" strokeLinejoin="round" d="M100 52l38 15v30q0 32-38 51-38-19-38-51V67zM80 99l14 14 27-29" />
      </svg>
      <p className="text-xs font-semibold uppercase tracking-[.2em] text-emerald-100">Customer management</p>
      <h1 className="mt-2 text-3xl font-bold">Verification</h1>
      <p className="mt-2 max-w-lg text-sm text-emerald-50">Review applications and guide customers through their next step.</p>
    </header>
    <nav aria-label="Verification tools" className="flex flex-wrap gap-2">
      {sections.slice(0, admin ? sections.length : 1).map(([key, title, path], i) => (
        <a key={key} href={"#" + key} aria-current={tab === key ? "page" : undefined}
          className={"flex grow items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold transition hover:shadow-md " +
            (tab === key ? "border-emerald-900 bg-emerald-900 text-white" : "border-slate-200 bg-white text-slate-700")}>
          <svg aria-hidden="true" className={tab === key ? "text-emerald-200" : ["text-emerald-700","text-amber-700","text-blue-700","text-violet-700","text-cyan-700","text-rose-700"][i]} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>
          {title}
        </a>
      ))}
    </nav>
    <ol className="grid gap-3 rounded-2xl border border-emerald-100 bg-emerald-50 p-4 sm:grid-cols-3">
      {active.slice(3).map((item, i) => <li key={item} className="flex items-center gap-2 text-sm font-medium text-emerald-950">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-800 text-xs text-white">{i+1}</span>{item}
      </li>)}
    </ol>
  </>;
}
