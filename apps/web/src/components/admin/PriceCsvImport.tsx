"use client";

import { useState } from "react";
import { parsePriceObservationCsv, PRICE_OBSERVATION_CSV_HEADER, type PriceObservationCsvRow } from "@farmermarket/core";
import { apiFetch } from "../../lib/auth";
import { readApiError } from "../../lib/price-suggestions";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

const TEMPLATE = `${PRICE_OBSERVATION_CSV_HEADER}
PL-2026-22,OjaOba,online,68000,2026-12-20,https://shop.example.com/bua-rice-50kg,,Same 50kg bag
PL-2026-22,Mile 12 market,market,66500,2026-12-19,,Lagos,
`;

/** Bulk-add competitor prices from a spreadsheet saved as CSV. All rows are
 * checked before anything is saved; one bad row saves nothing. */
export function PriceCsvImport({ onSaved }: { onSaved: () => void }) {
  const [rows, setRows] = useState<PriceObservationCsvRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function choose(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setRows([]); setErrors([]); setMessage(""); setFileName(file?.name ?? "");
    if (!file) return;
    if (file.size > 1024 * 1024) { setErrors(["The file is larger than 1 MB. Split it into smaller files."]); return; }
    const parsed = parsePriceObservationCsv(await file.text());
    if (parsed.rows.length > 1000) parsed.errors.push("At most 1,000 rows per file. Split it into smaller files.");
    setRows(parsed.rows); setErrors(parsed.errors);
  }

  async function upload() {
    if (busy || errors.length || !rows.length) return;
    setBusy(true); setMessage("");
    try {
      const res = await apiFetch("/v1/admin/catalog/price-observations/import", { method: "POST", body: JSON.stringify({
        rows: rows.map(r => ({ line: r.line, sku: r.sku, sourceName: r.sourceName, sourceType: r.sourceType, priceNaira: r.priceNaira,
          observedOn: r.observedOn, sourceUrl: r.sourceUrl || null, location: r.location, note: r.note })) }) });
      if (!res.ok) { setErrors((await readApiError(res, "Nothing was imported")).split("\n")); return; }
      const body = await res.json();
      setMessage(`${body.added} prices imported from ${fileName}.`); setRows([]); setFileName("");
      onSaved();
    } catch { setErrors(["Could not reach the server. Nothing was imported."]); }
    finally { setBusy(false); }
  }

  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;
  return <Card className="p-5">
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-primary">Import competitor prices from a spreadsheet (CSV)</summary>
      <p className="my-3 text-sm text-text-muted">
        One row per price seen. <code>source_type</code> is <code>online</code>, <code>market</code> or <code>wholesale</code>; dates are YYYY-MM-DD.
        Use the product SKU shown in the table below. Every row is checked first: if one row is wrong, nothing is saved.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <a href={templateHref} download="competitor-prices-template.csv" className="text-sm text-primary underline">Download template</a>
        <input type="file" accept=".csv,text/csv" onChange={choose} aria-label="Choose CSV file" className="text-sm" />
        <Button type="button" onClick={upload} disabled={busy || !!errors.length || !rows.length}>
          {busy ? "Importing…" : rows.length ? `Import ${rows.length} prices` : "Import"}
        </Button>
      </div>
      {!!errors.length && <ul role="alert" className="mt-3 list-disc space-y-1 pl-5 text-sm text-error">{errors.slice(0, 20).map(e => <li key={e}>{e}</li>)}
        {errors.length > 20 && <li>…and {errors.length - 20} more</li>}</ul>}
      {message && <p role="status" className="mt-3 text-sm text-success">{message}</p>}
    </details>
  </Card>;
}
