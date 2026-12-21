"use client";
import { measure } from "../../lib/measure";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SiteHeader } from "../../components/site/SiteHeader";
import { Card } from "../../components/ui/Card";
import { Button } from "../../components/ui/Button";
import { Input, Select } from "../../components/ui/Field";
import { formatNairaAmount } from "../../lib/format";
import { clearCart, getCart, refreshCartPrices, totalsOf, type CartLine } from "../../lib/cart";
import { usePickupCenters } from "../../lib/pickup-centers";
import {
  accountFetch,
  getCustomerSession,
  patchCustomerSession,
  readError,
  type CustomerSession,
} from "../../lib/customer";

interface BnplPlan {
  id: string;
  name: string;
  durationMonths: number;
  durationDays: number | null;
  interestPercent: number;
  isPopular: boolean;
  isActive: boolean;
}

function planMath(plan: BnplPlan, total: number) {
  const installments = plan.durationDays || plan.durationMonths === 0 ? 1 : plan.durationMonths;
  const totalWithFee = total + total * (plan.interestPercent / 100);
  return { installments, totalWithFee, installmentAmount: totalWithFee / installments };
}
const payNowPlan = (plan: BnplPlan) => !plan.durationDays && plan.durationMonths === 0;

// Mirrors the phone app's checkout: pick a BNPL plan (GET /v1/catalog/bnpl-
// plans), choose the pickup centre and date you'll collect from, authorize
// with the 4-digit transaction code (creating one first if this is the
// account's first order — see
// lib/features/auth/presentation/widgets/transaction_pin_sheet.dart for the
// pattern this follows), then POST /v1/orders. The server re-prices and
// re-checks verification independently of anything shown here.
export default function CheckoutPage() {
  const router = useRouter();
  const [session, setSession] = useState<CustomerSession | null | undefined>(undefined);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [plans, setPlans] = useState<BnplPlan[] | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const { centers, error: centersError } = usePickupCenters();
  const [pickupCenterId, setPickupCenterId] = useState("");
  const [pickupDate, setPickupDate] = useState("");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [availability,setAvailability]=useState<{warehouseId:string;available:boolean;issues:string[];shortages:{name:string;required:number;available:number}[]}|null>(null);
  const [availabilityError,setAvailabilityError]=useState('');
  useEffect(()=>{
    let active=true;setAvailability(null);setAvailabilityError('');
    if(!pickupCenterId||!lines.length)return;
    fetch(`${process.env.NEXT_PUBLIC_API_URL}/v1/catalog/availability`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({warehouseId:pickupCenterId,items:lines.map(l=>({...(l.product.kind==='bundle'?{bundleId:l.product.id}:{productId:l.product.id}),quantity:l.quantity}))})}).then(async r=>{const b=await r.json();if(!r.ok)throw new Error(typeof b.message==='string'?b.message:'Unable to check pickup stock');return b;}).then(b=>{if(active)setAvailability(b);}).catch(e=>{if(active)setAvailabilityError(e.message);});
    return()=>{active=false;};
  },[pickupCenterId,lines]);

  useEffect(() => {
    const current = getCustomerSession();
    setSession(current);
    if (!current) {
      router.replace("/account/login?next=/checkout");
      return;
    }
    if (current.verificationStatus !== "verified" && current.verificationStatus !== "submitted") {
      router.replace("/cart");
      return;
    }

    const cartLines = getCart();
    if (cartLines.length === 0) {
      router.replace("/cart");
      return;
    }

    setLines(cartLines);
    refreshCartPrices().then(setLines).catch(err => setError(err.message));

    // The saved session can say "no code yet" after the customer set one in
    // the app or during repayment setup. Ask the server so checkout shows
    // the right form instead of failing with "already set".
    accountFetch("/v1/auth/customer/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { hasTxnPin?: boolean } | null) => {
        if (typeof me?.hasTxnPin === "boolean" && me.hasTxnPin !== current.hasTxnPin) {
          patchCustomerSession({ hasTxnPin: me.hasTxnPin });
          setSession((s) => (s ? { ...s, hasTxnPin: me.hasTxnPin as boolean } : s));
        }
      })
      .catch(() => undefined);

    // The customer's own plan list also carries any test plans they're allowed.
    accountFetch("/v1/orders/plans", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: BnplPlan[]) => {
        setPlans(rows);
        const popular = rows.find((p) => p.isPopular) ?? rows[0];
        if (popular) setSelectedPlanId(popular.id);
      })
      .catch(() => setPlans([]));
  }, [router]);

  const trackedCheckout = useRef(false);
  useEffect(() => {
    if (!session || !lines.length) return;
    const record = () => {
      if (!trackedCheckout.current && measure("checkout")) {
        trackedCheckout.current = true;
      }
    };
    const timer = window.setTimeout(record, 0);
    window.addEventListener("fm:accepted", record);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("fm:accepted", record);
    };
  }, [session, lines.length]);

  if (!session || lines.length === 0) {
    return (
      <>
        <SiteHeader />
        <main className="min-h-screen bg-white px-6 py-16">
          <p className="mx-auto max-w-2xl text-text-medium">Loading checkout…</p>
        </main>
      </>
    );
  }

  const selectedPlan = plans?.find((p) => p.id === selectedPlanId) ?? null;
  const payNow = !!selectedPlan && payNowPlan(selectedPlan);
  const payNowReady = lines.every(line => line.product.payNowPrice !== undefined);
  const totals = totalsOf(lines, payNow);
  const math = selectedPlan ? planMath(selectedPlan, totals.total) : null;
  const needsNewPin = !session.hasTxnPin;
  const selectedCenter = centers?.find((c) => c.id === pickupCenterId) ?? null;
  // <input type="date"> speaks yyyy-mm-dd, and en-CA is the one locale that
  // formats a Date that way without hand-rolling the zero-padding.
  const today = new Date().toLocaleDateString("en-CA");

  async function handlePlaceOrder() {
    setError(null);

    if (!pickupCenterId) {
      setError("Choose where you'll collect your order.");
      return;
    }
    if (!availability||availability.warehouseId!==pickupCenterId||!availability.available) {
      setError(availabilityError||"Some items are unavailable at this pickup location. Choose another location or change your cart.");return;
    }
    if (!pickupDate) {
      setError("Choose a pickup date.");
      return;
    }
    if (!selectedPlan) {
      setError("Choose a repayment plan.");
      return;
    }
    if (payNow && !payNowReady) {
      setError("Pay Now prices are still loading. Refresh checkout before placing your order."); return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError("Your transaction code must be 4 digits.");
      return;
    }
    if (needsNewPin && pin !== pinConfirm) {
      setError("The transaction codes don't match.");
      return;
    }

    setPlacing(true);
    try {
      const refreshed = await refreshCartPrices();
      if (refreshed.length !== lines.length || refreshed.some((line, i) => line.product.id !== lines[i]?.product.id || line.quantity !== lines[i]?.quantity || line.product.price !== lines[i]?.product.price || (payNow && line.product.payNowPrice !== lines[i]?.product.payNowPrice))) {
        setLines(refreshed);
        throw new Error("Your cart prices have updated. Review the new total, then place your order again.");
      }

      if (needsNewPin) {
        const pinRes = await accountFetch("/v1/auth/customer/txn-pin", {
          method: "POST",
          body: JSON.stringify({ pin }),
        });
        if (!pinRes.ok) {
          const message = await readError(pinRes);
          if (/already set/i.test(message)) {
            // Switch to "enter your code"; don't place the order with a code
            // the customer meant as a new one.
            patchCustomerSession({ hasTxnPin: true });
            setSession((s) => (s ? { ...s, hasTxnPin: true } : s));
            setPin("");
            setPinConfirm("");
            throw new Error("You already have a transaction code. Enter that code to place your order.");
          }
          throw new Error(message);
        }
        patchCustomerSession({ hasTxnPin: true });
      }

      const orderRes = await accountFetch("/v1/orders", {
        method: "POST",
        body: JSON.stringify({
          items: lines.map((l) => ({ ...(l.product.kind === "bundle" ? { bundleId: l.product.id } : { productId: l.product.id }), quantity: l.quantity })),
          expectedSubtotalNaira: totals.subtotal,
          pickupCenterId,
          pickupDate,
          bnplPlanId: selectedPlan.id,
          txnPin: pin,
        }),
      });
      if (!orderRes.ok) throw new Error(await readError(orderRes));
      const order = await orderRes.json();

      measure("order", order.id);
      clearCart();
      router.push(`/checkout/confirmation?orderId=${order.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't place your order.");
    } finally {
      setPlacing(false);
    }
  }

  return (
    <>
      <SiteHeader />
      <main className="min-h-screen bg-white px-6 py-12">
        <div className="mx-auto max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-text-dark">Checkout</h1>

          <Card className="mt-6 p-5">
            <p className="text-sm font-semibold text-text-dark">
              {lines.reduce((n, l) => n + l.quantity, 0)} item
              {lines.reduce((n, l) => n + l.quantity, 0) === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-xs text-text-muted">
              {lines.map((l) => `${l.quantity}× ${l.product.name}`).join(", ")}
            </p>
          </Card>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Select
              label="Pickup centre"
              value={pickupCenterId}
              onChange={(e) => setPickupCenterId(e.target.value)}
              disabled={centers === null}
              required
            >
              <option value="">{centers === null ? "Loading centres…" : "Choose a centre"}</option>
              {(centers ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Pickup date"
              type="date"
              min={today}
              value={pickupDate}
              onChange={(e) => setPickupDate(e.target.value)}
              required
            />
            {pickupCenterId && <div role="status" className="mt-3 text-sm">{availabilityError ? <p className="text-error">{availabilityError}</p> : !availability ? <p>Checking stock at this pickup location…</p> : availability.available ? <p className="text-primary">Your items are available at this pickup location.</p> : <div className="text-error"><p>Some items are unavailable here:</p>{availability.issues.map((issue,i)=><p key={i}>{issue}</p>)}{availability.shortages.map(item=><p key={item.name}>{item.name}: {item.available} available, {item.required} needed.</p>)}<p>Choose another pickup location or change your cart.</p></div>}</div>}
            {selectedCenter && (
              <p className="text-xs text-text-muted sm:col-span-2">{selectedCenter.address}</p>
            )}
            {centersError && (
              <p className="text-xs text-error sm:col-span-2">{centersError}</p>
            )}
            {centers?.length === 0 && (
              <p className="text-xs text-error sm:col-span-2">
                No pickup centres are open yet — check back shortly.
              </p>
            )}
          </div>

          <div className="mt-6">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
              Payment plan
            </p>
            {plans === null ? (
              <p className="text-sm text-text-muted">Loading plans…</p>
            ) : (
              <div className="flex flex-col gap-2">
                {plans.map((plan) => {
                  const m = planMath(plan, totalsOf(lines, payNowPlan(plan)).total);
                  const active = plan.id === selectedPlanId;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => setSelectedPlanId(plan.id)}
                      className={`flex items-center justify-between rounded-[var(--radius-sm)] border-2 px-4 py-3 text-left transition-colors ${
                        active ? "border-primary bg-primary-surface" : "border-dark-border/60 hover:bg-surface"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-text-dark">{plan.name}</span>
                          {plan.isPopular && (
                            <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-bold uppercase text-gold-dark">
                              Popular
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-text-muted">
                          {plan.durationDays
                            ? `Pay in full in ${plan.durationDays} day${plan.durationDays === 1 ? "" : "s"}`
                            : m.installments === 1
                            ? (plan.durationMonths === 1 ? "Pay in full in one month" : "Pay in full today")
                            : `${m.installments} monthly installments of ${formatNairaAmount(m.installmentAmount)}`}
                          {plan.interestPercent > 0 ? ` · ${plan.interestPercent}% fee` : " · no fee"}
                          {payNowPlan(plan) && " · no insurance"}
                        </p>
                      </div>
                      <span className="font-bold tabular-nums text-primary">
                        {payNowPlan(plan) && !payNowReady ? "Loading price…" : formatNairaAmount(m.totalWithFee)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-6">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
              {needsNewPin ? "Create a 4-digit transaction code" : "Enter your transaction code"}
            </p>
            {needsNewPin && (
              <p className="mb-3 text-sm text-text-medium">
                You&apos;ll use this to authorize orders and repayments — on the web and in the app.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label={needsNewPin ? "New code" : "Transaction code"}
                inputMode="numeric"
                type="password"
                autoComplete={needsNewPin ? "new-password" : "off"}
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
              {needsNewPin && (
                <Input
                  label="Confirm code"
                  inputMode="numeric"
                  type="password"
                  autoComplete={needsNewPin ? "new-password" : "off"}
                  maxLength={4}
                  value={pinConfirm}
                  onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ""))}
                />
              )}
            </div>
          </div>

          <Card className="mt-6 p-5">
            {payNow && <p className="mb-3 text-sm font-semibold text-primary">Insurance is not applied to Pay Now purchases.{!payNowReady && " Refresh checkout to load Pay Now prices."}</p>}
            <div className="flex flex-col gap-1.5 text-sm text-text-medium">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatNairaAmount(totals.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span className="tabular-nums">{formatNairaAmount(totals.deliveryFee)}</span>
              </div>
              <div className="flex justify-between">
                <span>Service fee</span>
                <span className="tabular-nums">{formatNairaAmount(totals.serviceFee)}</span>
              </div>
              {math && math.totalWithFee > totals.total && (
                <div className="flex justify-between">
                  <span>Plan fee</span>
                  <span className="tabular-nums">{formatNairaAmount(math.totalWithFee - totals.total)}</span>
                </div>
              )}
            </div>
          </Card>

          {error && <p className="mt-4 whitespace-pre-line text-sm text-error">{error}</p>}

          <Button
            onClick={handlePlaceOrder}
            disabled={placing || !selectedPlan || (payNow && !payNowReady)}
            className="mt-5 w-full"
          >
            {placing ? "Placing order…" : `Place order — ${formatNairaAmount(math?.totalWithFee ?? totals.total)}`}
          </Button>
          <p className="mt-3 text-center text-xs text-text-muted">
            Your order is reviewed before it&apos;s confirmed — nothing is charged until then.
          </p>
        </div>
      </main>
    </>
  );
}
