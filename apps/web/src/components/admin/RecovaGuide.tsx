"use client";

import { RECOVA_GUIDES } from "../../lib/recova-guide";
import { Card } from "../ui/Card";
import { RecovaTurnTag } from "./RecovaCustomers";

const STEPS = [
  { turn: "customer", who: "Customer", title: "Adds bank details", text: "On their order, they enter the account they'll repay from and send the request." },
  { turn: "customer", who: "Customer", title: "Says yes", text: "Recova sends them a text. They read the terms and approve." },
  { turn: "you", who: "You", title: "Decide on the order", text: "Once the customer has approved, open the order and approve or reject it." },
  { turn: "recova", who: "Recova", title: "Collects repayments", text: "Recova takes each repayment from the customer's bank account." },
  { turn: "you", who: "You", title: "Record the money", text: "Recova doesn't update our records by itself yet, so we check and record payments." },
] as const;

export function RecovaSteps() {
  return <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{STEPS.map((step, index) => <li key={step.title} className="rounded-xl border border-dark-border/60 bg-white p-4">
    <div className="flex items-center justify-between gap-2"><span className="text-sm font-bold text-text-muted">{index + 1}</span><RecovaTurnTag turn={step.turn} label={step.who} /></div>
    <p className="mt-3 text-sm font-semibold text-text-dark">{step.title}</p><p className="mt-1 text-sm text-text-medium">{step.text}</p>
  </li>)}</ol>;
}

const PEOPLE = [
  { title: "The customer", items: ["Enters their own bank details", "Reads and approves the request from Recova", "Keeps money in the account on repayment dates"] },
  { title: "You (Farmer Market staff)", items: ["Help customers who are stuck", "Approve or reject the order", "Check payments and record them"] },
  { title: "Recova", items: ["Asks the customer for permission", "Collects repayments from their bank", "Answers questions about a loan reference"] },
];
const BUTTONS = [
  ["Open the order", "To see the full order, or approve or reject it.", "Takes you to the order page.", "Nothing changes until you act there."],
  ["Check with Recova", "When you want to know what Recova has on file.", "Asks Recova and shows its answer in plain words.", "Nothing changes. It's safe to press."],
  ["Text the customer again", "When the customer lost the approval text or never got it.", "Asks Recova to send the text again. You confirm first.", "No money is taken. Nothing is approved for them."],
  ["Let the customer send again", "Only when Recova confirms it never got the first request.", "Checks with Recova, then unlocks the send button on the customer's order.", "Nothing is sent. You have to tell the customer."],
  ["Save payment report", "When you see a payment in Recova or on our bank statement.", "Saves a note for finance to check.", "The customer's balance does not change."],
  ["Dismiss report", "When a payment report is wrong or no longer needed.", "Closes the report and keeps your reason on record.", "No payment is reversed, and Recova is not told to stop."],
];
const WORDS = [
  ["Mandate", "The customer's permission for Recova to take repayments from their bank account."],
  ["Consent / authorization", "The customer saying yes. Once they do, Recova creates the mandate."],
  ["Collection", "Taking a repayment on the date it is due."],
  ["Recovery", "Collecting money that is still owed after the final repayment date."],
  ["Loan reference", "The code starting “fm-live-” that identifies one order at Recova. Quote it when you contact them."],
  ["Reconciliation", "Matching the money that arrived with what our records say."],
];
const QUESTIONS = [
  ["The customer says they never got the text", "Find them in the Customers tab and press “Text the customer again”. They can also approve without the text: on their order, they press “Continue authorization on Recova”."],
  ["The customer approved, but it still says waiting", "Ask them to open their order and press “Check authorization status”. That asks Recova and updates the status here. “Check with Recova” on this page shows the answer but doesn't update the status."],
  ["Recova took money, but the balance hasn't changed", "That's expected for now, because Recova doesn't report payments to us automatically. Save a payment report in the Payments tab. Once finance confirms the money arrived, record it on the Repayments page."],
  ["The customer paid us another way", "Record it on the Repayments page once it's confirmed. That does not tell Recova, so contact them if a collection is still planned."],
  ["Can I take money from a customer here?", "No. Nothing on this page can take money. Recova collects only after the customer has approved."],
];

export function RecovaGuideTab({ onOpenPayments }: { onOpenPayments: () => void }) {
  return <div className="space-y-8">
    <section className="space-y-3"><h2 className="text-lg font-bold">From start to finish</h2>
      <p className="max-w-3xl text-sm text-text-medium">Customers buy food now and pay later. Recova is the company that collects those repayments from their bank account, but only after the customer gives permission. This page is where you follow that permission and help when it gets stuck.</p>
      <RecovaSteps /></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">Who does what</h2>
      <div className="grid gap-3 md:grid-cols-3">{PEOPLE.map((person) => <Card key={person.title} className="p-5"><h3 className="font-semibold">{person.title}</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text-medium">{person.items.map((item) => <li key={item}>{item}</li>)}</ul></Card>)}</div></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">What each button does</h2>
      <Card className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead><tr>{["Button", "Use it when", "What happens", "What doesn't happen"].map((h) => <th key={h} className="px-4 py-3">{h}</th>)}</tr></thead>
        <tbody>{BUTTONS.map(([name, ...cells]) => <tr key={name} className="border-t border-slate-200 align-top"><th scope="row" className="!text-sm px-4 py-3 font-semibold !normal-case !tracking-normal">{name}</th>{cells.map((cell) => <td key={cell} className="px-4 py-3">{cell}</td>)}</tr>)}</tbody></table></Card></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">What each status means</h2>
      <Card className="divide-y divide-slate-200">{Object.values(RECOVA_GUIDES).map((guide) => <div key={guide.label} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm"><div className="min-w-0 flex-1 basis-72"><p className="font-semibold">{guide.label}</p><p className="text-text-medium">{guide.meaning}</p></div><RecovaTurnTag turn={guide.turn} /></div>)}</Card></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">Common questions</h2>
      <Card className="divide-y divide-slate-200">{QUESTIONS.map(([question, answer]) => <details key={question} className="px-5 py-3 text-sm"><summary className="cursor-pointer font-semibold">{question}</summary><p className="mt-2 max-w-3xl text-text-medium">{answer}</p></details>)}</Card>
      <button type="button" className="text-sm font-semibold text-primary underline" onClick={onOpenPayments}>Go to the Payments tab</button></section>
    <section className="space-y-3"><h2 className="text-lg font-bold">Words you may hear</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[12rem_1fr]">{WORDS.map(([word, meaning]) => <div key={word} className="contents"><dt className="font-semibold">{word}</dt><dd className="text-text-medium">{meaning}</dd></div>)}</dl></section>
  </div>;
}
