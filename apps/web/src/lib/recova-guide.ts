// Turns a repayment setup's stored status into what a staff member needs to
// know: whose turn it is, what is going on, and what to do about it. The
// Recova page and its guide both read from here so they can't disagree.

export type RecovaTurn = "you" | "customer" | "recova" | "nobody";
export type RecovaGroup = "attention" | "customer" | "recova" | "done" | "closed";
export type RecovaGuide = { group: RecovaGroup; turn: RecovaTurn; label: string; meaning: string; steps: string[] };

export const RECOVA_TURN_LABEL: Record<RecovaTurn, string> = {
  you: "Your turn",
  customer: "Customer's turn",
  recova: "Recova's turn",
  nobody: "Nothing to do",
};

/** Setups whose approval text can be sent again (the API enforces the same rule). */
export const RECOVA_RESENDABLE = new Set(["awaiting_consent", "needs_review", "expired"]);

const CHECK_STATUS = "If they say they already approved, ask them to press “Check authorization status” on their order. That updates the status here.";

export const RECOVA_GUIDES: Record<string, RecovaGuide> = {
  draft: {
    group: "customer", turn: "customer", label: "Bank details saved, not sent",
    meaning: "The customer typed in their bank details but has not sent the request to Recova yet.",
    steps: ["Ask the customer to open Account → Orders → their order, then press “Send authorization request to Recova”.",
      "If they can't find it, open the order and use “Send repayment setup link”."],
  },
  submitting: {
    group: "recova", turn: "recova", label: "Sending to Recova",
    meaning: "The request is on its way to Recova. This normally takes less than a minute.",
    steps: ["Wait a minute, then press Refresh.", "If it stays like this, ask the customer to press “Check authorization status” on their order."],
  },
  awaiting_consent: {
    group: "customer", turn: "customer", label: "Waiting for customer to approve",
    meaning: "Recova has the request. The customer still has to say yes before any money can be collected.",
    steps: ["Remind the customer to approve using the text message, or “Continue authorization on Recova” on their order.",
      "If the text never arrived, press “Text the customer again”.", CHECK_STATUS],
  },
  processing: {
    group: "recova", turn: "recova", label: "Recova is finishing up",
    meaning: "The request is with Recova, which is switching on the permission to collect.",
    steps: ["Nothing to do yet. If it takes long, use “Check with Recova” to see its latest answer."],
  },
  active: {
    group: "done", turn: "nobody", label: "All set",
    meaning: "The customer has said yes and Recova has permission to collect the repayments. This does not mean any money has been received yet.",
    steps: ["Nothing to do here. Payments are followed up in the Payments tab."],
  },
  ready: {
    group: "attention", turn: "you", label: "Ready for you to review the order",
    meaning: "The customer has said yes to Recova. Their order is still waiting for a Farmer Market decision.",
    steps: ["Open the order, check the details, then approve or reject it."],
  },
  needs_review: {
    group: "attention", turn: "you", label: "Something went wrong",
    meaning: "We sent the request but could not confirm that Recova accepted it. The customer cannot continue until you sort this out.",
    steps: ["Press “Check with Recova” to see whether they have the request.",
      "If Recova has it, press “Text the customer again” so they can approve.",
      "If Recova has no record, contact Recova to confirm that, then press “Let the customer send again”."],
  },
  failed: {
    group: "attention", turn: "you", label: "Turned down",
    meaning: "The customer declined, or Recova rejected the request. No repayments will be collected through it.",
    steps: ["Press “Check with Recova” to see what was turned down.", "Speak to the customer, then ask Recova what is needed. A turned-down setup can't be restarted from this page.",
      "If it can't be fixed, open the order to decide what happens next."],
  },
  expired: {
    group: "attention", turn: "you", label: "Expired",
    meaning: "The permission request or mandate ran out, so Recova can't collect repayments through it.",
    steps: ["If the customer still wants the order, press “Text the customer again”.", "If that doesn't work, contact Recova about this loan reference."],
  },
  cancelled: {
    group: "closed", turn: "nobody", label: "Cancelled",
    meaning: "This repayment setup was cancelled.",
    steps: ["Nothing to do."],
  },
};

const UNKNOWN: RecovaGuide = {
  group: "attention", turn: "you", label: "Unknown status",
  meaning: "This page doesn't recognise the status of this setup.", steps: ["Tell the technical team and give them the loan reference."],
};

export type RecovaCaseFacts = { status: string; orderStatus?: string; repaymentStatus?: string };

export function recovaGuide({ status, orderStatus, repaymentStatus }: RecovaCaseFacts): RecovaGuide {
  const base = RECOVA_GUIDES[status] ?? UNKNOWN;
  if (orderStatus === "cancelled" || orderStatus === "rejected") {
    return ["draft", "failed", "expired", "cancelled"].includes(status)
      ? { group: "closed", turn: "nobody", label: "Order closed", meaning: `The order was ${orderStatus}, so repayment setup is no longer needed.`, steps: ["Nothing to do."] }
      : { group: "attention", turn: "you", label: "Order closed, setup still open",
          meaning: `The order was ${orderStatus}, but this repayment setup has not been marked as cancelled. Recova may still be able to collect.`,
          steps: ["Press “Check with Recova” to see its current state.", "Contact Recova to confirm it is cancelled."] };
  }
  if (repaymentStatus === "paid_in_ledger") {
    return ["active", "processing"].includes(status)
      ? { ...base, group: "done", turn: "nobody", label: "Fully paid", meaning: "Farmer Market's records show this order is fully paid. The Recova permission is still open.",
          steps: ["If the customer paid outside Recova, confirm with Recova that nothing more will be collected."] }
      : { group: "closed", turn: "nobody", label: "Fully paid", meaning: "Farmer Market's records show this order is fully paid.", steps: ["Nothing to do."] };
  }
  if (status === "active" && orderStatus === "pending_approval") return RECOVA_GUIDES.ready;
  if (status === "cancelled" && orderStatus) {
    return { group: "attention", turn: "you", label: "Cancelled, order still open",
      meaning: "Recova's permission to collect was cancelled, but the order is still open. Repayments won't be collected through it.",
      steps: ["Speak to the customer about how they will pay.", "Open the order to review it, and contact Recova if the cancellation was a mistake."] };
  }
  return base;
}

type Answer = Record<string, unknown>;
/** Recova replies with either one record or a list; pick the one we asked about. */
export function recovaRecord(body: unknown, reference: string): Answer | null {
  const rows = Array.isArray(body) ? body : [body];
  return (rows.find((r) => r && typeof r === "object" && (r as Answer).loanReference === reference) as Answer | undefined) ?? null;
}

/** Recova's own status words, in plain English. */
const MANDATE_SAYS: Record<string, string> = {
  Active: "The customer approved, and Recova has permission to collect.",
  Pending: "The customer's permission is still being set up at Recova.",
  Cancelled: "The permission to collect was cancelled.",
  Expired: "The permission to collect has expired.",
  Rejected: "The permission to collect was rejected.",
};
const CONSENT_SAYS: Record<string, string> = {
  Initiated: "Recova has the request. The customer has not approved it yet.",
  Approved: "The customer approved. Recova has not switched on the permission yet.",
  Declined: "The customer declined the request.",
  Expired: "The request expired before the customer approved it.",
};
type Lookup = { httpStatus: number; ok: boolean; body: unknown; problem?: string | null };
export type RecovaVerdict = { tone: "ok" | "missing" | "problem"; text: string };

export function recovaVerdict(reference: string, mandate: Lookup, consent: Lookup): RecovaVerdict {
  const m = mandate.ok ? recovaRecord(mandate.body, reference) : null;
  if (m) return { tone: "ok", text: MANDATE_SAYS[String(m.status)] ?? `Recova has a record with the status “${String(m.status ?? "not stated")}”.` };
  const c = consent.ok ? recovaRecord(consent.body, reference) : null;
  if (c) return { tone: "ok", text: CONSENT_SAYS[String(c.requestStatus)] ?? `Recova has the request, with the status “${String(c.requestStatus ?? "not stated")}”.` };
  if (mandate.httpStatus === 404 && consent.httpStatus === 404)
    return { tone: "missing", text: "Recova found no record of this request. It probably never arrived, but contact Recova to confirm before asking the customer to send it again." };
  return { tone: "problem", text: mandate.problem ?? consent.problem ?? "Recova answered, but its reply didn't include this loan. Ask the technical team to look." };
}
