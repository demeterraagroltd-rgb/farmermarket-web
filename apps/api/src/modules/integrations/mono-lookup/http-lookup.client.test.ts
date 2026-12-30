import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BVN_UNAVAILABLE_MESSAGE, HttpLookupClient } from "./http-lookup.client";

const BVN = "22222222222";

function mockFetch(...replies: Array<{ status: number; body: unknown }>) {
  const fn = vi.fn();
  for (const { status, body } of replies) {
    fn.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("HttpLookupClient BVN consent", () => {
  it("runs all three steps on Mono v3 with the lookup key and session header", async () => {
    const fetchMock = mockFetch(
      {
        status: 200,
        body: { status: "successful", data: { session_id: "s1", methods: [{ method: "phone", hint: "080***12" }] } },
      },
      { status: 200, body: { status: "successful", data: null } },
      {
        status: 200,
        body: {
          status: "successful",
          data: { first_name: "ADA", last_name: "TEST", dob: "1990-04-28", phone_number: "08000000000", nin: "11111111111" },
        },
      },
    );
    const client = new HttpLookupClient("test_key");

    const session = await client.initiateBvn(BVN);
    expect(session).toEqual({ sessionId: "s1", methods: [{ method: "phone", hint: "080***12" }] });
    await client.sendBvnOtp("s1", "phone");
    const record = await client.fetchBvn("s1", "123456");
    expect(record).toMatchObject({ source: "bvn", firstName: "ADA", lastName: "TEST", dateOfBirth: "1990-04-28" });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.withmono.com/v3/lookup/bvn/initiate",
      "https://api.withmono.com/v3/lookup/bvn/verify",
      "https://api.withmono.com/v3/lookup/bvn/details",
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      { bvn: BVN, scope: "identity" },
      { method: "phone" },
      { otp: "123456" },
    ]);
    for (const [, init] of fetchMock.mock.calls) expect(init.headers["mono-sec-key"]).toBe("test_key");
    expect(fetchMock.mock.calls[1]![1].headers["x-session-id"]).toBe("s1");
    expect(fetchMock.mock.calls[2]![1].headers["x-session-id"]).toBe("s1");
  });

  it.each([
    [400, { status: "failed", message: "Sorry we could not initiate BVN lookup, please try again" }],
    [502, { message: "Bad gateway" }],
  ])("reports an outage as temporarily down (HTTP %i)", async (status, body) => {
    mockFetch({ status, body });
    const error = await new HttpLookupClient("k").initiateBvn(BVN).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).toBe(BVN_UNAVAILABLE_MESSAGE);
  });

  it("reports an unreachable Mono as temporarily down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(new HttpLookupClient("k").initiateBvn(BVN)).rejects.toThrow(BVN_UNAVAILABLE_MESSAGE);
  });

  it("keeps Mono's own message for a problem the customer can fix", async () => {
    mockFetch({ status: 400, body: { status: "failed", message: "Invalid or expired session id" } });
    const error = await new HttpLookupClient("k").fetchBvn("old", "123456").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe("Mono Lookup: Invalid or expired session id");
  });
});
