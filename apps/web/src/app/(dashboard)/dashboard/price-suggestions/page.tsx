"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../../../lib/auth";
import { formatDate, formatNairaAmount } from "../../../../lib/format";
import { FLAG_TEXT, formatPercent, readApiError, SOURCE_TYPE_LABEL, type PriceSuggestionRow } from "../../../../lib/price-suggestions";
import { Card, EmptyState, PageHeader } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { Input, Select } from "../../../../components/ui/Field";
import { PriceObservationForm } from "../../../../components/admin/PriceObservationForm";
import { PriceCsvImport } from "../../../../components/admin/PriceCsvImport";
import { PricingRules } from "../../../../components/admin/PricingRules";

type View = "all" | "ready" | "attention" | "missing";

export default function PriceSuggestionsPage() {
  const [rows, setRows] = useState<PriceSuggestionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [view, setView] = useState<View>("all");

  const load = useCallback(async () => {
    const res = await apiFetch("/v1/admin/catalog/price-suggestions");
    if (!res.ok) throw new Error(`${await readApiError(res, "Could not load price suggestions")} (${res.status}). Sign in with an admin account and try again.`);
    setRows(await res.json()); setError("");
  }, []);
  const reload = useCallback(() => { load().catch(e => setError(e.message)); }, [load]);
  useEffect(() => { load().catch(e => setError(e.message)).finally(() => setLoading(false)); }, [load]);

  const categories = useMemo(() => [...new Map(rows.map(r => [r.categoryId, { id: r.categoryId, name: r.category }])).values()], [rows]);
  const visible = rows.filter(r => {
    if (category && r.categoryId !== category) return false;
    const q = query.trim().toLowerCase();
    if (q && !`${r.name} ${r.sku ?? ""} ${r.unit}`.toLowerCase().includes(q)) return false;
    if (view === "ready") return r.suggestedNaira !== null && r.suggestedNaira !== currentPrice(r);
    if (view === "attention") return r.flags.some(f => f === "below_floor" || f === "large_change" || f === "few_sources");
    if (view === "missing") return r.flags.includes("no_market_data");
    return true;
  });
  const counts = {
    withMarket: rows.filter(r => r.marketNaira !== null).length,
    ready: rows.filter(r => r.suggestedNaira !== null && r.suggestedNaira !== currentPrice(r)).length,
    belowFloor: rows.filter(r => r.flags.includes("below_floor")).length,
  };

  async function apply(row: PriceSuggestionRow) {
    if (row.suggestedNaira === null || applying) return;
    const effects = [
      `Change ${row.name} from ${formatNairaAmount(currentPrice(row))} to ${formatNairaAmount(row.suggestedNaira)}?`,
      row.pricingMode === "percentage" ? "The product will switch from cost + markup to a manual price (its cost is kept)." : "",
      row.discountPriceNaira !== null ? "Its current discount will be removed." : "",
      "Existing orders keep the price they were placed at.",
    ].filter(Boolean).join("\n\n");
    if (!window.confirm(effects)) return;
    setApplying(row.productId); setNotice(""); setError("");
    try {
      const res = await apiFetch(`/v1/admin/catalog/price-suggestions/${row.productId}/apply`, { method: "POST",
        body: JSON.stringify({ expectedPriceNaira: row.suggestedNaira }) });
      if (!res.ok) throw new Error(await readApiError(res, "Could not apply the suggestion"));
      setNotice(`${row.name} now sells at ${formatNairaAmount(row.suggestedNaira)}.`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not apply the suggestion"); await load().catch(() => undefined); }
    finally { setApplying(null); }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this recorded price? Use this only for mistakes.")) return;
    const res = await apiFetch(`/v1/admin/catalog/price-observations/${id}`, { method: "DELETE" });
    if (!res.ok) setError(await readApiError(res, "Could not delete this price"));
    reload();
  }

  return <div className="space-y-6">
    <PageHeader title="Price suggestions"
      description="Record what competitors charge for the same products, and get a suggested selling price that stays above your minimum margin. Prices only change when you apply a suggestion." />

    {error && <div role="alert" className="whitespace-pre-line rounded-lg bg-error/10 p-3 text-sm text-error">{error}
      <button className="ml-2 underline" onClick={reload}>Try again</button></div>}
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}

    <div className="grid gap-4 sm:grid-cols-3">
      <Stat label="Products with recent market prices" value={`${counts.withMarket} of ${rows.length}`} />
      <Stat label="Suggestions different from current price" value={String(counts.ready)} />
      <Stat label="Market below our minimum" value={String(counts.belowFloor)} hint="Can't match without losing margin" />
    </div>

    <PriceCsvImport onSaved={reload} />
    <PricingRules categories={categories} onSaved={reload} />

    <Card className="p-5">
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Input label="Search" placeholder="Product, SKU or unit" value={query} onChange={e => setQuery(e.target.value)} />
        <Select label="Category" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">All categories</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select label="Show" value={view} onChange={e => setView(e.target.value as View)}>
          <option value="all">All products</option>
          <option value="ready">Suggestion differs from current price</option>
          <option value="attention">Needs a closer look</option>
          <option value="missing">No recent competitor prices</option>
        </Select>
      </div>

      {loading ? <p className="text-sm text-text-muted">Loading…</p> : !visible.length ? <EmptyState label={rows.length ? "No products match these filters." : "No active products yet."} /> :
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-dark-border/60 text-xs uppercase tracking-wide text-text-muted">
              <tr><th className="py-2 pr-3">Product</th><th className="pr-3 text-right">Current</th><th className="pr-3 text-right">Minimum</th>
                <th className="pr-3 text-right">Market</th><th className="pr-3 text-right">Suggested</th><th className="pr-3">Notes</th><th /></tr>
            </thead>
            <tbody>
              {visible.map(row => <Fragment key={row.productId}>
                <tr className="border-b border-dark-border/30 align-top">
                  <td className="py-3 pr-3">
                    <p className="font-semibold">{row.name}</p>
                    <p className="text-xs text-text-muted">{row.unit} · {row.category}{row.sku ? ` · ${row.sku}` : ""}{row.status !== "published" ? ` · ${row.status}` : ""}</p>
                  </td>
                  <td className="py-3 pr-3 text-right">{formatNairaAmount(currentPrice(row))}
                    <p className="text-xs text-text-muted">{row.pricingMode === "percentage" ? "cost + markup" : "manual"}{row.discountPriceNaira !== null ? " · discounted" : ""}</p></td>
                  <td className="py-3 pr-3 text-right">{formatNairaAmount(row.floorNaira)}
                    <p className="text-xs text-text-muted">{row.costNaira !== null ? `cost ${formatNairaAmount(row.costNaira)}` : "no cost"}</p></td>
                  <td className="py-3 pr-3 text-right">{formatNairaAmount(row.marketNaira)}
                    <p className="text-xs text-text-muted">{row.sourceCount} source{row.sourceCount === 1 ? "" : "s"}{row.currentVsMarketPercent !== null ? ` · we are ${formatPercent(row.currentVsMarketPercent)}` : ""}</p></td>
                  <td className="py-3 pr-3 text-right font-semibold text-primary">{formatNairaAmount(row.suggestedNaira)}
                    <p className="text-xs font-normal text-text-muted">{formatPercent(row.changePercent)}</p></td>
                  <td className="py-3 pr-3"><div className="flex flex-wrap gap-1">{row.flags.map(f =>
                    <span key={f} title={FLAG_TEXT[f].help}><Badge tone={FLAG_TEXT[f].tone}>{FLAG_TEXT[f].label}</Badge></span>)}</div></td>
                  <td className="py-3 text-right whitespace-nowrap">
                    <Button variant="ghost" aria-expanded={open === row.productId} onClick={() => setOpen(open === row.productId ? null : row.productId)}>
                      {open === row.productId ? "Close" : `Prices (${row.observationCount})`}</Button>
                    <Button disabled={row.suggestedNaira === null || row.suggestedNaira === currentPrice(row) || applying !== null} onClick={() => apply(row)}>
                      {applying === row.productId ? "Applying…" : "Apply"}</Button>
                  </td>
                </tr>
                {open === row.productId && <tr className="border-b border-dark-border/30"><td colSpan={7} className="py-4">
                  {/* Stays in view while the wide table scrolls sideways on smaller screens. */}
                  <div className="sticky left-0 max-w-[calc(100vw-5rem)] space-y-4 lg:max-w-[calc(100vw-25.5rem)]">
                  {row.flags.map(f => <p key={f} className="text-xs text-text-muted"><span className="font-semibold">{FLAG_TEXT[f].label}:</span> {FLAG_TEXT[f].help}</p>)}
                  <p className="text-xs text-text-muted">Rule: {row.policy.positionPercent}% of the market median, minimum margin {row.policy.minMarginPercent}%,
                    prices from the last {row.policy.maxAgeDays} days, rounded to ₦{row.policy.roundToNaira}. Only the latest price from each source counts.</p>
                  {row.observations.length ? <table className="w-full text-sm">
                    <thead className="text-xs uppercase tracking-wide text-text-muted"><tr><th className="pr-3 text-left">Seen</th><th className="pr-3 text-left">Where</th>
                      <th className="pr-3 text-right">Price</th><th className="pr-3 text-left">Note</th><th /></tr></thead>
                    <tbody>{row.observations.map(o => <tr key={o.id} className={o.fresh ? "" : "text-text-muted"}>
                      <td className="py-1 pr-3">{formatDate(o.observedOn)}{!o.fresh && " (too old)"}</td>
                      <td className="pr-3">{o.sourceUrl ? <a href={o.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">{o.sourceName}</a> : o.sourceName}
                        <span className="text-xs text-text-muted"> · {SOURCE_TYPE_LABEL[o.sourceType]}{o.location ? ` · ${o.location}` : ""}</span></td>
                      <td className="pr-3 text-right">{formatNairaAmount(o.priceNaira)}</td>
                      <td className="pr-3 text-xs">{o.note}</td>
                      <td className="text-right"><button className="text-xs text-error underline" onClick={() => remove(o.id)}>Delete</button></td>
                    </tr>)}</tbody>
                  </table> : <p className="text-sm text-text-muted">No competitor prices recorded yet.</p>}
                  {row.observationCount > row.observations.length && <p className="text-xs text-text-muted">Showing the latest {row.observations.length} of {row.observationCount}.</p>}
                  <PriceObservationForm productId={row.productId} unit={row.unit} onSaved={reload} />
                  </div>
                </td></tr>}
              </Fragment>)}
            </tbody>
          </table>
        </div>}
    </Card>
  </div>;
}

function currentPrice(row: PriceSuggestionRow) { return row.discountPriceNaira ?? row.priceNaira; }

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <Card className="p-4"><p className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</p>
    <p className="mt-1 text-2xl font-bold">{value}</p>{hint && <p className="text-xs text-text-muted">{hint}</p>}</Card>;
}
