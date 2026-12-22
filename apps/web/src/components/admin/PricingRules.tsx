"use client";

import { useEffect, useState } from "react";
import { DEFAULT_PRICE_SUGGESTION_POLICY } from "@farmermarket/core";
import { apiFetch } from "../../lib/auth";
import { readApiError, type PriceSuggestionPolicies, type PriceSuggestionPolicy } from "../../lib/price-suggestions";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Input, Select } from "../ui/Field";

const FIELDS: { key: keyof PriceSuggestionPolicy; label: string; step: string; min: number; max: number }[] = [
  { key: "minMarginPercent", label: "Minimum margin over cost (%)", step: "0.01", min: 0, max: 1000 },
  { key: "positionPercent", label: "Price vs market (%)", step: "0.01", min: 50, max: 200 },
  { key: "maxAgeDays", label: "Ignore prices older than (days)", step: "1", min: 1, max: 365 },
  { key: "minSources", label: "Sources wanted", step: "1", min: 1, max: 20 },
  { key: "roundToNaira", label: "Round to nearest (₦)", step: "1", min: 1, max: 10000 },
];

function PolicyFields({ value, onChange }: { value: PriceSuggestionPolicy; onChange: (v: PriceSuggestionPolicy) => void }) {
  return <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
    {FIELDS.map(f => <Input key={f.key} label={f.label} type="number" required step={f.step} min={f.min} max={f.max}
      value={Number.isNaN(value[f.key]) ? "" : value[f.key]} onChange={e => onChange({ ...value, [f.key]: e.target.valueAsNumber })} />)}
  </div>;
}

/** Default suggestion rules plus optional per-category overrides. */
export function PricingRules({ categories, onSaved }: { categories: { id: string; name: string }[]; onSaved: () => void }) {
  const [policies, setPolicies] = useState<PriceSuggestionPolicies | null>(null);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    apiFetch("/v1/admin/catalog/price-suggestions/policy").then(async res => {
      if (!res.ok) throw new Error(await readApiError(res, "Could not load the pricing rules"));
      setPolicies(await res.json());
    }).catch(e => setError(e.message));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!policies || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await apiFetch("/v1/admin/catalog/price-suggestions/policy", { method: "PUT", body: JSON.stringify(policies) });
      if (!res.ok) throw new Error(await readApiError(res, "Could not save the rules"));
      setPolicies(await res.json()); setMessage("Rules saved. Suggestions below are updated."); onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the rules"); }
    finally { setBusy(false); }
  }

  const name = (id: string) => categories.find(c => c.id === id)?.name ?? "Unknown category";
  const unused = categories.filter(c => !policies?.categories[c.id]);
  return <Card className="p-5">
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-primary">Suggestion rules</summary>
      <p className="my-3 text-sm text-text-muted">
        Suggested price = middle (median) competitor price × “price vs market”, rounded, and never below cost × (1 + minimum margin) plus catalog insurance.
        Use 100% to match the market, or 97% to sit 3% below it on items customers compare, such as rice, oil and noodles.
      </p>
      {!policies ? <p className="text-sm text-text-muted">{error || "Loading…"}</p> : <form onSubmit={save} className="space-y-5">
        <div><p className="mb-2 text-sm font-semibold">All categories (default)</p>
          <PolicyFields value={policies.default} onChange={v => setPolicies({ ...policies, default: v })} /></div>
        {Object.entries(policies.categories).map(([id, policy]) => <div key={id}>
          <div className="mb-2 flex items-center gap-3"><p className="text-sm font-semibold">{name(id)}</p>
            <button type="button" className="text-xs text-error underline" onClick={() => {
              const rest = { ...policies.categories }; delete rest[id]; setPolicies({ ...policies, categories: rest });
            }}>Remove rule</button></div>
          <PolicyFields value={policy} onChange={v => setPolicies({ ...policies, categories: { ...policies.categories, [id]: v } })} />
        </div>)}
        {!!unused.length && <div className="flex flex-wrap items-end gap-3">
          <div className="w-64"><Select label="Add a rule for a category" value={adding} onChange={e => setAdding(e.target.value)}>
            <option value="">Choose category…</option>{unused.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select></div>
          <Button type="button" variant="secondary" disabled={!adding} onClick={() => {
            setPolicies({ ...policies, categories: { ...policies.categories, [adding]: { ...(policies.default ?? DEFAULT_PRICE_SUGGESTION_POLICY) } } }); setAdding("");
          }}>Add rule</Button>
        </div>}
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save rules"}</Button>
      </form>}
      {message && <p role="status" className="mt-3 text-sm text-success">{message}</p>}
      {error && policies && <p role="alert" className="mt-3 whitespace-pre-line text-sm text-error">{error}</p>}
    </details>
  </Card>;
}
