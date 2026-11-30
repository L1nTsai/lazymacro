import type { Amount } from "./types";

const LEVEL_LABELS = { full: "Full", half: "Half", low: "Low" };

/** "× 6", "500 g" or "Half". */
export function amountLabel(amount: Amount): string {
  if (amount.kind === "level") return LEVEL_LABELS[amount.value];
  if (amount.kind === "count") return `× ${amount.value}`;
  return amount.value >= 1000 ? `${Math.round(amount.value / 100) / 10} kg` : `${Math.round(amount.value)} g`;
}

type AmountColumns = { quantity_g: number | null; pieces: number | null; level: "full" | "half" | "low" | null };

export function toColumns(amount: Amount): AmountColumns {
  return {
    quantity_g: amount.kind === "grams" ? amount.value : null,
    pieces: amount.kind === "count" ? amount.value : null,
    level: amount.kind === "level" ? amount.value : null,
  };
}

export function fromColumns(row: { quantity_g: number | string | null; pieces: number | string | null; level: AmountColumns["level"] }): Amount {
  if (row.pieces !== null) return { kind: "count", value: Number(row.pieces) };
  if (row.quantity_g !== null) return { kind: "grams", value: Number(row.quantity_g) };
  return { kind: "level", value: row.level ?? "full" };
}
