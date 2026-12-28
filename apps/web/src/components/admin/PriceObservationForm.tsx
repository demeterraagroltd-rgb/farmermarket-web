"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/auth";
import { readApiError, SOURCE_TYPE_LABEL } from "../../lib/price-suggestions";
import { Button } from "../ui/Button";
import { Input, Select } from "../ui/Field";

const lagosToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

/** Record one competitor price for the same pack as our product. */
export function PriceObservationForm({ productId, unit, onSaved }: { productId: string; unit: string; onSaved: () => void }) {
  const empty = { sourceName: "", sourceType: "online", sourceUrl: "", location: "", priceNaira: "", observedOn: lagosToday(), note: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value });

  async function save(event: React.FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError("");
    try {
      const res = await apiFetch("/v1/admin/catalog/price-observations", { method: "POST", body: JSON.stringify({
        productId, sourceName: form.sourceName, sourceType: form.sourceType, sourceUrl: form.sourceUrl || null,
        location: form.location, priceNaira: Number(form.priceNaira), observedOn: form.observedOn, note: form.note }) });
      if (!res.ok) throw new Error(await readApiError(res, "Could not save this price"));
      setForm({ ...empty, sourceType: form.sourceType, observedOn: form.observedOn });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save this price"); }
    finally { setBusy(false); }
  }

  return <form onSubmit={save} className="space-y-3 rounded-lg border border-dark-border/60 bg-surface/40 p-4">
    <p className="text-sm font-semibold">Add a competitor price</p>
    <p className="text-xs text-text-muted">Enter the price for the same pack we sell ({unit}). Use the shelf selling price, not a supplier cost.</p>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Input label="Where (shop or market)" required maxLength={100} placeholder="OjaOba, Mile 12…" value={form.sourceName} onChange={set("sourceName")} />
      <Select label="Type" value={form.sourceType} onChange={set("sourceType")}>
        {Object.entries(SOURCE_TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
      <Input label="Price (₦)" required type="number" min="0.01" step="0.01" inputMode="decimal" value={form.priceNaira} onChange={set("priceNaira")} />
      <Input label="Date seen" required type="date" max={lagosToday()} value={form.observedOn} onChange={set("observedOn")} />
      <Input label="Link (optional)" type="url" placeholder="https://…" value={form.sourceUrl} onChange={set("sourceUrl")} />
      <Input label="Location (optional)" maxLength={100} placeholder="Lagos" value={form.location} onChange={set("location")} />
      <div className="sm:col-span-2"><Input label="Note (optional)" maxLength={500} value={form.note} onChange={set("note")} /></div>
    </div>
    <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save price"}</Button>
    {error && <p role="alert" className="whitespace-pre-line text-sm text-error">{error}</p>}
  </form>;
}
