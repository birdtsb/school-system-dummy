'use client';

import { useState } from 'react';

export type ItemOption = { id: number; label: string; disabled?: boolean };

/**
 * Rows of item and quantity for a sale or a delivery, with a button to add as many lines as needed.
 * Every row is submitted (blank rows too), so the server reads item, qty and cost by position.
 */
export function LineItems({ items, withCost = false, start = 3, firstLabel = 'Item' }: { items: ItemOption[]; withCost?: boolean; start?: number; firstLabel?: string }) {
  const [rows, setRows] = useState(start);
  return (
    <div className="lines">
      {Array.from({ length: rows }, (_, i) => (
        <div className="row" key={i} style={{ marginBottom: 6, flexWrap: 'nowrap' }}>
          <select name="item" className="pick" defaultValue="" style={{ flex: 1, minWidth: 0 }} aria-label={`Item ${i + 1}`}>
            <option value="">{i === 0 ? firstLabel : 'Another item (optional)'}</option>
            {items.map((it) => <option key={it.id} value={it.id} disabled={it.disabled}>{it.label}</option>)}
          </select>
          <input type="text" name="qty" className="date" style={{ width: 64 }} placeholder="Qty" aria-label={`Quantity ${i + 1}`} inputMode="numeric" />
          {withCost && <input type="text" name="cost" className="date" style={{ width: 96 }} placeholder="Unit cost" aria-label={`Unit cost ${i + 1}`} inputMode="decimal" />}
        </div>
      ))}
      <button type="button" className="btn small ghost" onClick={() => setRows(rows + 1)}>Add a line</button> <span className="muted small">{rows} lines</span>
    </div>
  );
}
