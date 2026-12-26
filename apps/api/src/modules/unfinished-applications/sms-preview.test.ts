import { describe, expect, it } from "vitest";
import { CAP, RATE, nextPreview, singlePage, smsName, validTemplate, planSms, templates, type Candidate, type Entry } from "./sms-preview";

const now = new Date("2026-12-25T10:00:00Z");
const ago = (hours: number) => new Date(+now - hours * 3600000);
const draft: Candidate = { id: "a", phone: "08030000000", verified: false, verifiedAt: null,
  updatedAt: ago(24), step: "id", hasOrder: false };
const first: Entry = { id: "a", stage: "first", cost: RATE, at: now };

describe("SMS preview", () => {
  it("fits every personalised message on one page", () => {
    for (const body of Object.values(templates)) {
      expect(validTemplate(body)).toBe(true);
      expect(smsName("Dr. ADA OKO", body)).toBe("Ada");
      for (const raw of ["Ada", null, "123", "X".repeat(170), "Amaka-Joy", "Olú"]) {
        const name = smsName(raw, body);
        expect(singlePage(body.replace("{firstName}", name))).toBe(true);
      }
      expect(smsName(null, body)).toBe("there");
      expect(smsName("X".repeat(170), body)).toBe("there");
    }
    expect(validTemplate("{firstName}{firstName}")).toBe(false);
  });
  it("projects the next Lagos slot across month boundaries", () => {
    expect(nextPreview(new Date("2026-12-31T08:16:00Z")).toISOString()).toBe("2027-01-01T08:15:00.000Z");
    expect(nextPreview(new Date("2026-12-26T08:14:00Z")).toISOString()).toBe("2026-12-26T08:15:00.000Z");
    for (const message of Object.values(templates)) expect(validTemplate(message)).toBe(true);
    expect(singlePage(" ")).toBe(false);
    expect(singlePage("🙂")).toBe(false);
  });
  it("waits 24 hours and selects the missing step", () => {
    expect(planSms(now, [{ ...draft, updatedAt: ago(23) }], []).selected).toHaveLength(0);
    expect(planSms(now, [draft], []).selected[0].template).toBe("id");
    expect(planSms(now, [{ ...draft, step: "submit" }], []).selected[0].template).toBe("submit");
  });
  it("does not catch up both messages at once and stops after two", () => {
    const old = { ...draft, updatedAt: ago(90) };
    expect(planSms(now, [old], [first]).selected).toHaveLength(0);
    const prior = { ...first, at: ago(48) };
    expect(planSms(now, [old], [prior]).selected[0].stage).toBe("final");
    expect(planSms(now, [old], [prior, { ...first, stage: "final" }]).selected).toHaveLength(0);
  });
  it("prioritises verification, blocks promotions and suppresses orders", () => {
    const verified = { ...draft, id: "b", verified: true, verifiedAt: ago(1) };
    expect(planSms(now, [draft, verified], []).selected[0].stage).toBe("verified");
    expect(planSms(now, [{ ...verified, verifiedAt: ago(48) }], [])).toMatchObject({ selected: [], blockedShopping: 1 });
    expect(planSms(now, [{ ...verified, hasOrder: true }], []).selected).toHaveLength(0);
  });
  it("never allocates more than the cap and resets at Lagos midnight", () => {
    const candidates = Array.from({ length: 300 }, (_, i) => ({ ...draft, id: String(i) }));
    const plan = planSms(now, candidates, []);
    expect(plan.selected).toHaveLength(286);
    expect(plan.projected).toBeLessThanOrEqual(CAP);
    const history = candidates.slice(0, 286).map(c => ({ ...first, id: c.id }));
    expect(planSms(now, candidates, history).overBudget).toBe(14);
    expect(planSms(new Date("2026-12-31T23:00:00Z"), [draft], history).used).toBe(0);
  });
});
