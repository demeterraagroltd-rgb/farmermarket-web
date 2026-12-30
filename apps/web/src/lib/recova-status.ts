// Plain-language labels for recova_consents.status, shared by staff screens.
export const RECOVA_STATUS_LABEL: Record<string, string> = {
  draft: "Bank details entered, not yet submitted",
  submitting: "Sending to Recova",
  awaiting_consent: "Waiting for customer to approve on Recova",
  processing: "Recova is processing",
  active: "Mandate active",
  failed: "Failed",
  needs_review: "Needs staff review",
  cancelled: "Cancelled",
  expired: "Expired",
};

/** Why a sent setup ended up in review, from the status Recova answered with. */
export function recovaFailure(httpStatus: number | null | undefined): string {
  if (!httpStatus) return "We didn't get a response from Recova.";
  if (httpStatus === 401 || httpStatus === 403) return `Recova refused the request (error ${httpStatus}).`;
  if (httpStatus >= 400) return `Recova returned an error (${httpStatus}).`;
  return "Recova answered without a usable approval link.";
}
