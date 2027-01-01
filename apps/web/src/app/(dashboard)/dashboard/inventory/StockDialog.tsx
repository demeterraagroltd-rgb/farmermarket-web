"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../../../lib/auth";
import { Button } from "../../../../components/ui/Button";
import { Input, Select } from "../../../../components/ui/Field";
import type { Warehouse } from "./WarehousePanel";

export interface DialogProduct { id: string; name: string; unit: string; available: number; reserved: number; unassigned: number; locations: { warehouseId: string; available: number }[] }
export type StockDirection = "add" | "remove";

// The API totals movements whose reason starts with this text as sold units (SOLD_REASON).
const SOLD = "Sold outside the app";
const REASONS: Record<StockDirection, { label: string; reason: string; kind: "receive" | "adjustment" }[]> = {
  add: [
    { label: "New stock / delivery", reason: "New stock received", kind: "receive" },
    { label: "Count correction", reason: "Count correction", kind: "adjustment" },
    { label: "Undo a sale entered by mistake", reason: `${SOLD}: entry reversed`, kind: "adjustment" },
  ],
  remove: [
    { label: "Sold outside the app", reason: SOLD, kind: "adjustment" },
    { label: "Count correction", reason: "Count correction", kind: "adjustment" },
    { label: "Damaged, expired or lost", reason: "Damaged, expired or lost", kind: "adjustment" },
  ],
};
const UNASSIGNED = "unassigned";

export function StockDialog({ products, warehouses, initialProductId, initialDirection, onClose, onSaved }: {
  products: DialogProduct[]; warehouses: Warehouse[]; initialProductId: string; initialDirection: StockDirection;
  onClose: () => void; onSaved: (message: string) => void;
}) {
  const [productId, setProductId] = useState(initialProductId);
  const [direction, setDirection] = useState<StockDirection>(initialDirection);
  const [chosenLocation, setChosenLocation] = useState("");
  const [reasonIndex, setReasonIndex] = useState(0);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Same ID on a retry of the same entry, so a lost response cannot post it twice.
  const operation = useRef({ key: "", id: "" });

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [busy, onClose]);

  const product = products.find((p) => p.id === productId);
  if (!product) return null;
  const availableAt = (id: string) => id === UNASSIGNED ? product.unassigned : product.locations.find((l) => l.warehouseId === id)?.available ?? 0;
  const places = direction === "add" ? warehouses.filter((w) => w.isActive).map((w) => ({ id: w.id, name: w.name }))
    : [...warehouses.map((w) => ({ id: w.id, name: w.name })), { id: UNASSIGNED, name: "Not assigned to a warehouse" }].filter((p) => availableAt(p.id) > 0);
  const location = places.some((p) => p.id === chosenLocation) ? chosenLocation : places.length === 1 ? places[0].id : "";
  const units = Number(quantity);
  const validUnits = Number.isInteger(units) && units >= 1 && units <= 1_000_000;
  const tooMany = direction === "remove" && !!location && validUnits && units > availableAt(location);
  const after = product.available + (direction === "add" ? units : -units);

  function switchTo(next: StockDirection) { setDirection(next); setReasonIndex(0); setError(""); }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !product || !location || !validUnits || tooMany) return;
    const choice = REASONS[direction][reasonIndex];
    const entry = { kind: choice.kind, quantity: direction === "add" ? units : -units, reason: choice.reason,
      reference: note.trim(), ...(location === UNASSIGNED ? {} : { warehouseId: location }) };
    const key = JSON.stringify([product.id, entry]);
    if (operation.current.key !== key) operation.current = { key, id: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      const response = await apiFetch(`/v1/admin/inventory/products/${product.id}/movements`, { method: "POST",
        body: JSON.stringify({ ...entry, operationId: operation.current.id }) });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "Stock was not changed. Check the quantity and try again.");
      onSaved(`${product.name}: ${direction === "add" ? "added" : "removed"} ${units}. ${body.availableAfter} now available.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Stock was not changed. Try again."); setBusy(false); }
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="stock-dialog-title" className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-6 shadow-xl">
      <form onSubmit={save} className="space-y-4">
        <h2 id="stock-dialog-title" className="text-lg font-bold">Adjust stock</h2>
        <Select label="Product" value={productId} disabled={busy} onChange={(e) => { setProductId(e.target.value); setChosenLocation(""); setError(""); }}>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.unit}</option>)}
        </Select>
        <div role="group" aria-label="Add or remove stock" className="grid grid-cols-2 gap-3">
          <Button type="button" aria-pressed={direction === "add"} variant={direction === "add" ? "primary" : "ghost"} className="border border-primary/30" disabled={busy} onClick={() => switchTo("add")}>+ Add</Button>
          <Button type="button" aria-pressed={direction === "remove"} variant={direction === "remove" ? "danger" : "ghost"} className="border border-error/30" disabled={busy} onClick={() => switchTo("remove")}>− Remove</Button>
        </div>
        {places.length === 0 ? <p className="rounded-lg bg-surface p-3 text-sm">{direction === "remove"
          ? `There is no available stock to remove.${product.reserved ? ` ${product.reserved} reserved for customer orders can only be released by completing or cancelling those orders.` : ""}`
          : "Add an active pickup centre before adding stock."}</p> : <>
          <Input label={`How many? (${product.unit})`} required autoFocus type="number" inputMode="numeric" min="1" max="1000000" step="1" disabled={busy} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          {places.length > 1 && <Select label="Where" required disabled={busy} value={location} onChange={(e) => setChosenLocation(e.target.value)}>
            <option value="">Choose warehouse</option>
            {places.map((p) => <option key={p.id} value={p.id}>{p.name} · {availableAt(p.id)} available</option>)}
          </Select>}
          <Select label="Why" disabled={busy} value={String(reasonIndex)} onChange={(e) => setReasonIndex(Number(e.target.value))}>
            {REASONS[direction].map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
          </Select>
          <Input label="Note (optional)" maxLength={160} disabled={busy} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="rounded-lg bg-surface p-3 text-sm">Available now: <strong>{product.available}</strong>{validUnits && !tooMany && <> → after saving: <strong>{after}</strong></>}{product.reserved > 0 && <span className="text-text-muted"> · {product.reserved} reserved for orders</span>}</p>
          {tooMany && <p role="alert" className="text-sm text-error">Only {availableAt(location)} can be removed here.</p>}
        </>}
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !location || !validUnits || tooMany}>{busy ? "Saving…" : direction === "add" ? "Add stock" : "Remove stock"}</Button>
        </div>
      </form>
    </section>
  </div>;
}
