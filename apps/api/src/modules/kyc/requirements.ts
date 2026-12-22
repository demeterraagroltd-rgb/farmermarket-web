import { applicantProfiles } from "@farmermarket/db";

type Profile = typeof applicantProfiles.$inferSelect;

// A profile is ready to submit for verification once these are present.
// NIN used to be deferrable; it no longer is — Mashup needs it alongside the
// BVN for the no-consent identity check, so it's required from here on.
// Employment details are required too: they're the inputs to income
// verification and the scorecard (§8), and a file without them can't be
// underwritten at all. Employment *documents* stay deferrable.
const REQUIRED_PROFILE_FIELDS = {
  fullName: "your full name",
  dateOfBirth: "your date of birth",
  bvnHash: "your BVN",
  nin: "your NIN",
  residentialAddress: "your residential address",
  stateOfOrigin: "your state of origin",
  lgaOfOrigin: "your LGA of origin",
  employmentType: "your employment status",
  employer: "your employer",
  jobTitle: "your job title",
  netMonthlySalaryKobo: "your monthly income",
} satisfies Partial<Record<keyof Profile, string>>;

type RequiredField = keyof typeof REQUIRED_PROFILE_FIELDS;

export const ID_DOC_KINDS = ["id_card", "passport", "drivers_license"] as const;
export const MISSING_ID_LABEL = "a government photo ID (ID card, passport, or driver's licence)";

export function missingProfileFields(p: Pick<Profile, RequiredField>): string[] {
  // An empty string is "not filled in" just as much as null — older rows
  // predate the `.min(1)` on these fields, and `== null` would wave them
  // through with a blank employer on the file.
  const blank = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
  return (Object.keys(REQUIRED_PROFILE_FIELDS) as RequiredField[])
    .filter((f) => blank(p[f]))
    .map((f) => REQUIRED_PROFILE_FIELDS[f]);
}
