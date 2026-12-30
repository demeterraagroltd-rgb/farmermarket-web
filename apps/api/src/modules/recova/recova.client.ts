import { Logger, ServiceUnavailableException } from "@nestjs/common";
import { productionConnection } from "./recova-production.config";
import { assertConsentSubmissionEnabled } from "./recova-consent.config";

const log = new Logger("RecovaClient");

export const RECOVA_STAGING = "https://staging.recova.ng/recova_ofi_handshake/api";
export type SandboxOperation = "consent" | "mandate" | "create-consent" | "resend-consent" | "cancel-mandate";
const POSTS: ReadonlySet<SandboxOperation> = new Set(["create-consent", "resend-consent", "cancel-mandate"]);

export function assertSandboxEnabled() {
  if (process.env.RECOVA_SANDBOX_ENABLED !== "true") {
    throw new ServiceUnavailableException("Recova sandbox is disabled. Set RECOVA_SANDBOX_ENABLED=true on the API.");
  }
}

function redact(value: unknown, token: string): unknown {
  if (typeof value === "string") return value.split(token).join("[redacted]");
  if (Array.isArray(value)) return value.map((v) => redact(v, token));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k,
    /token|password|secret|authorization/i.test(k) ? "[redacted]" : redact(v, token),
  ]));
  return value;
}

/** Recova wraps refusals from its own backend, e.g. an HTTP 500 whose message says 403. */
export function providerStatus(httpStatus: number, body: unknown): number {
  const message = body && typeof body === "object" && "message" in body ? body.message : null;
  const inner = httpStatus >= 400 && typeof message === "string" ? /does not indicate success: (\d{3})\b/.exec(message) : null;
  return inner ? Number(inner[1]) : httpStatus;
}

/** Plain explanation of a failed answer, or null when it succeeded or found nothing. */
export function providerProblem(result: { ok: boolean; httpStatus: number; providerStatus: number }): string | null {
  if (result.ok || result.httpStatus === 404) return null;
  return result.providerStatus === 401 || result.providerStatus === 403
    ? `Recova refused our request (error ${result.providerStatus}). Farmer Market's access needs to be fixed with Recova.`
    : `Recova returned an error (${result.providerStatus}). Try again later.`;
}

/** Why no response arrived. Uses only error codes, since messages could echo a secret. */
function transportReason(error: unknown): string {
  if (!(error instanceof Error)) return "connection failed";
  if (error.name === "TimeoutError") return "timed out after 25 seconds";
  // fetch only rejects without a cause when it refuses our own headers or URL.
  if (error instanceof TypeError && !error.cause) return "invalid Recova key or address saved on our server";
  const cause = error.cause as { code?: unknown; message?: unknown } | undefined;
  if (cause?.message === "unexpected redirect") return "unexpected redirect";
  return typeof cause?.code === "string" && /^[A-Z0-9_]{1,50}$/.test(cause.code) ? cause.code : "connection failed";
}

/** Fixed staging destination, no redirect following and no automatic POST retry. */
export async function requestSandbox(operation: SandboxOperation, reference: string, payload?: unknown) {
  assertSandboxEnabled();
  const token = process.env.RECOVA_API_TOKEN?.trim();
  if (!token || /\s/.test(token)) throw new ServiceUnavailableException("Set a bare RECOVA_API_TOKEN on the API (without Bearer).");
  return sendRequest(RECOVA_STAGING, token, "staging", operation, reference, payload);
}

/** Production is intentionally lookup-only. No mutation can reach this path. */
export async function requestProductionLookup(operation: "consent" | "mandate", reference: string) {
  if (operation !== "consent" && operation !== "mandate") throw new ServiceUnavailableException("Production supports read-only lookups only.");
  const { baseUrl, token } = productionConnection();
  return sendRequest(baseUrl, token, "production", operation, reference);
}

/** Called only after a durable loan consent intent has been reserved. */
export async function requestProductionConsent(reference: string, payload: unknown) {
  assertConsentSubmissionEnabled();
  const { baseUrl, token } = productionConnection();
  return sendRequest(baseUrl, token, "production", "create-consent", reference, payload);
}

/** Asks Recova to send the approval token again. Recova delivers it through
 * our SMS webhook, so this needs the same settings as a live submission. */
export async function requestProductionConsentResend(reference: string) {
  assertConsentSubmissionEnabled();
  const { baseUrl, token } = productionConnection();
  return sendRequest(baseUrl, token, "production", "resend-consent", reference);
}

/** Cancels a customer's mandate when their order will not go ahead. */
export async function requestProductionCancel(reference: string, comment: string) {
  const { baseUrl, token } = productionConnection();
  return sendRequest(baseUrl, token, "production", "cancel-mandate", reference, undefined, comment);
}

async function sendRequest(baseUrl: string, token: string, environment: "staging" | "production", operation: SandboxOperation, reference: string, payload?: unknown,
  cancelComment = "Farmer Market sandbox test cleanup") {
  const ref = encodeURIComponent(reference);
  const path = {
    "create-consent": "/ConsentRequest/CreateConsentRequest",
    consent: `/ConsentRequest/RetrieveConsentRequestByLoanReference/${ref}`,
    mandate: `/Mandate/RetrieveMandateByLoanReference/${ref}`,
    "resend-consent": `/ConsentRequest/ResendConsentRequestMessage/${ref}`,
    "cancel-mandate": `/Mandate/CancelMandateByLoanReference/${ref}?comment=${encodeURIComponent(cancelComment)}`,
  }[operation];
  const isPost = POSTS.has(operation);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: isPost ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Cache-Control": "no-store", ...(payload ? { "Content-Type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(25_000), redirect: "error",
    });
    const raw = await response.text();
    let body: unknown;
    try { body = JSON.parse(raw); } catch { body = raw.slice(0, 2000); }
    const upstream = providerStatus(response.status, body);
    const outcome = { httpStatus: response.status, ok: response.ok, providerStatus: upstream };
    if (providerProblem(outcome)) {
      const safe = maskIdentity(redact(body, token));
      const message = safe && typeof safe === "object" && "message" in safe ? String(safe.message).slice(0, 200) : "no message";
      log.warn(`Recova ${environment} ${operation} for ${reference} failed: HTTP ${response.status}, provider status ${upstream}: ${message}`);
    }
    return {
      environment, operation, reference, ...outcome, problem: providerProblem(outcome),
      authentication: upstream === 401 || upstream === 403 ? "rejected" : "not_verified",
      body: environment === "production" ? maskIdentity(redact(body, token)) : redact(body, token),
      note: response.status === 404 ? "No matching test record or endpoint was found. Inspect the provider message; a 404 alone does not establish token validity."
        : operation === "create-consent" ? "Consent request only. Open consentApprovalUrl as the test customer (no SMS callback is registered yet), then retrieve consent and mandate status. This is not activation or payment confirmation."
        : operation === "cancel-mandate" ? "Retrieve the mandate to confirm its status is Cancelled." : null,
    };
  } catch (error) {
    const reason = transportReason(error);
    log.warn(`Recova ${environment} ${operation} for ${reference} got no response: ${reason}`);
    throw new ServiceUnavailableException(isPost
      ? "No confirmed response from Recova. The request may have arrived: look up this reference before taking further action."
      : `We could not get an answer from Recova (${reason}). Please try again shortly.`);
  }
}

function maskIdentity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskIdentity);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (/bvn|account(number|no|$)|repaymentaccount|phone|email|taxidentification/i.test(key)) {
      return [key, typeof item === "string" && item ? `***${item.slice(-4)}` : "[redacted]"];
    }
    return [key, maskIdentity(item)];
  }));
  // A non-JSON response can echo identity data without usable field names.
  return typeof value === "string" ? value.replace(/\b\d{10,15}\b/g, "[redacted identifier]") : value;
}
