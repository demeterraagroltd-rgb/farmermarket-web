// No SMS provider dependency. A simulation never marks a real notification delivered.
export const CAP = 200_000; // kobo per Lagos calendar month
export const RATE = 698; // 649 kobo + VAT, rounded up per segment
const HOUR = 3600000;
export const lagosMonth = (date: Date) => new Date(date.getTime() + HOUR).toISOString().slice(0, 7);

export const templates = {
  first: "Hi {firstName}, thanks for starting your Farmer Market application! We've saved your progress. Pick up where you left off at farmermarket.ng/apply",
  id: "Hi {firstName}, you're almost there! Upload one government photo ID at farmermarket.ng/apply, then review and submit your Farmer Market application.",
  submit: "Hi {firstName}, just one step left! Review your Farmer Market application at farmermarket.ng/apply and tap Submit for verification.",
  final: "Hi {firstName}, a friendly reminder from Farmer Market. Your progress is saved. Finish your application at farmermarket.ng/apply when you're ready.",
  verified: "Hi {firstName}, good news! Your Farmer Market account is verified. Sign in at farmermarket.ng/account to get started. We review each order separately.",
  shopping: "Hi {firstName}, welcome to Farmer Market! Ready for your first order? Find your favourite groceries at farmermarket.ng/marketplace.",
} as const;

export type Candidate = {
  id: string;
  phone: string;
  updatedAt: Date;
  verifiedAt: Date | null;
  verified: boolean;
  hasOrder: boolean;
  step: "profile" | "id" | "submit";
};
export type Stage = "first" | "final" | "verified";
export type Entry = { id: string; stage: Stage; at: Date; cost: number };

export function planSms(now: Date, candidates: Candidate[], history: Entry[]) {
  const month = lagosMonth(now);
  let used = 0;
  const previous = new Map<string, Map<Stage, Date>>();
  for (const row of history) {
    if (lagosMonth(row.at) === month) used += row.cost;
    const stages = previous.get(row.id) ?? new Map<Stage, Date>();
    stages.set(row.stage, row.at);
    previous.set(row.id, stages);
  }
  const pending: { id: string; stage: Stage; template: keyof typeof templates; suffix: string; due: number }[] = [];
  let blockedShopping = 0;
  let invalid = 0;
  for (const c of candidates) {
    const digits = c.phone.replace(/[ +()-]/g, "").replace(/^0/, "234");
    if (!/^234[789]\d{9}$/.test(digits)) { invalid++; continue; }
    const stages = previous.get(c.id);
    const verifiedAt = c.verifiedAt?.getTime();
    let stage: Stage;
    let due: number;
    if (c.verified) {
      if (!verifiedAt) continue;
      if (!c.hasOrder && now.getTime() >= verifiedAt + 48 * HOUR) blockedShopping++;
      // Avoid sending stale verification announcements on the initial rollout.
      if (c.hasOrder || now.getTime() - verifiedAt >= 48 * HOUR) continue;
      stage = "verified";
      due = verifiedAt;
    } else {
      const first = stages?.get("first");
      stage = first ? "final" : "first";
      due = first ? Math.max(c.updatedAt.getTime() + 72 * HOUR, first.getTime() + 48 * HOUR)
        : c.updatedAt.getTime() + 24 * HOUR;
    }
    if (stages?.has(stage) || due > now.getTime()) continue;
    const template = stage === "first" && c.step !== "profile" ? c.step : stage;
    pending.push({ id: c.id, stage, template, suffix: digits.slice(-4), due });
  }
  pending.sort((a, b) => Number(b.stage === "verified") - Number(a.stage === "verified") || a.due - b.due || a.id.localeCompare(b.id));
  const selected = pending.slice(0, Math.max(0, Math.floor((CAP - used) / RATE)));
  return { month, used, projected: selected.length * RATE, selected, blockedShopping, invalid,
    overBudget: pending.length - selected.length };
}

// The workflow runs at 08:15 UTC, i.e. 09:15 in Lagos throughout the year.
export function nextPreview(now: Date) {
  const slot = new Date(now);
  slot.setUTCHours(8, 15, 0, 0);
  if (+slot <= +now) slot.setUTCDate(slot.getUTCDate() + 1);
  return slot;
}

export function singlePage(text: string) {
  return /^[a-zA-Z0-9 ?.,:'!()@&%+/_-]{1,160}$/.test(text) && text.trim().length > 0;
}

export function validTemplate(body: string) {
  return singlePage(body.replace("{firstName}", "there"));
}

// Profiles store a full name only. Skip titles and avoid partial names or UCS-2.
export function smsName(fullName: string | null, body: string) {
  const token = fullName?.trim().split(/\s+/).find(t => !/^(mr|mrs|ms|miss|dr|prof|chief|alhaji|hajia|engr)\.?$/i.test(t));
  const name = token?.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'");
  if (!name || !/^[a-z]+(?:[-'][a-z]+)*$/i.test(name) || name.length < 2 || !singlePage(body.replace("{firstName}", name))) return "there";
  return name === name.toUpperCase() || name === name.toLowerCase()
    ? name.toLowerCase().replace(/(^|[-'])[a-z]/g, s => s.toUpperCase()) : name;
}
