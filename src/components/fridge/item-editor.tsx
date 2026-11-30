"use client";

import { Button, Field, Input, SegmentedControl, Select, TrustBadge } from "@/components/ui";
import { LEVELS, SHAPES, type Amount, type Location, type Shape } from "@/lib/fridge/types";
import { ItemArt } from "./art";

const SHAPE_NAMES: Record<Shape, string> = {
  carton: "Carton",
  bottle: "Bottle",
  jar: "Jar",
  eggs: "Eggs",
  tub: "Tub",
  produce: "Produce",
  meat: "Meat or fish",
  box: "Box",
  can: "Can",
  bag: "Bag",
};

const LEVEL_NAMES = { full: "Full", half: "Half", low: "Low" };

/** What the editor holds. The number is kept as typed until it's saved. */
export type Editing = {
  id: string;
  name: string;
  shape: Shape;
  location: Location;
  kind: Amount["kind"];
  number: string;
  level: (typeof LEVELS)[number];
  foodName: string | null;
  foodTrust: "verified" | "estimated" | "rough" | null;
};

export function amountFrom({ kind, number, level }: Editing): Amount | null {
  if (kind === "level") return { kind, value: level };
  const value = Number(number);
  return value > 0 && value <= (kind === "count" ? 999 : 100000) ? { kind, value } : null;
}

export function ItemEditor({ item, onChange, onMatch }: { item: Editing; onChange: (change: Partial<Editing>) => void; onMatch: () => void }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-end gap-3">
        <ItemArt shape={item.shape} className="h-11 w-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <Field label="Name">
            <Input value={item.name} maxLength={80} onChange={(e) => onChange({ name: e.target.value })} />
          </Field>
        </div>
      </div>
      <SegmentedControl
        label="Kept in"
        hideLabel
        value={item.location}
        onChange={(location) => onChange({ location })}
        options={[{ value: "fridge", label: "Fridge" }, { value: "freezer", label: "Freezer" }, { value: "pantry", label: "Pantry" }]}
      />
      <SegmentedControl
        label="Amount"
        hideLabel
        value={item.kind}
        onChange={(kind) => onChange({ kind, number: kind === item.kind ? item.number : kind === "count" ? "1" : "" })}
        options={[{ value: "count", label: "Count" }, { value: "grams", label: "Weight" }, { value: "level", label: "How full" }]}
      />
      <div className="grid grid-cols-2 gap-3">
        {item.kind === "level" ? (
          <Field label="Level">
            <Select value={item.level} onChange={(e) => onChange({ level: e.target.value as Editing["level"] })}>
              {LEVELS.map((level) => <option key={level} value={level}>{LEVEL_NAMES[level]}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label={item.kind === "count" ? "How many" : "Grams"}>
            <Input inputMode="decimal" value={item.number} onChange={(e) => onChange({ number: e.target.value })} />
          </Field>
        )}
        <Field label="Drawing">
          <Select value={item.shape} onChange={(e) => onChange({ shape: e.target.value as Shape })}>
            {SHAPES.map((shape) => <option key={shape} value={shape}>{SHAPE_NAMES[shape]}</option>)}
          </Select>
        </Field>
      </div>
      <div className="flex items-center gap-2 rounded-md border border-border p-2">
        <p className="min-w-0 flex-1 text-sm">
          <span className={`line-clamp-2 ${item.foodName ? "" : "text-muted"}`}>{item.foodName ?? "No database match, so no macros."}</span>
          {item.foodTrust ? <TrustBadge confidence={item.foodTrust} /> : null}
        </p>
        <Button type="button" variant="secondary" className="shrink-0" onClick={onMatch}>{item.foodName ? "Change" : "Find match"}</Button>
      </div>
    </div>
  );
}
