"use client";

import { onShelf, type ShelfId } from "@/lib/fridge/layout";
import type { FridgeItem } from "@/lib/fridge/types";
import { Shelf } from "./shelf";
import "./fridge.css";

export const SHELF_NAMES: Record<ShelfId, string> = {
  freezer: "Freezer",
  dairy: "Top shelf",
  meat: "Middle shelf",
  other: "Bottom shelf",
  drawer: "Crisper drawer",
  "door-bottles": "Door, bottles",
  "door-jars": "Door, jars",
};

type Handlers = { onItem: (item: FridgeItem) => void; onMore: (shelf: ShelfId) => void };

/** A fridge with a freezer on top. Its door swings open to show what's inside. */
export function DrawnFridge({ items, open, onOpen, onItem, onMore }: { items: FridgeItem[]; open: boolean; onOpen: () => void } & Handlers) {
  const stored = items.filter((item) => item.location !== "pantry").length;
  const shelf = (id: ShelfId, className = "", tileWidth?: number) => (
    <Shelf label={SHELF_NAMES[id]} items={onShelf(items, id)} className={className} tileWidth={tileWidth} onItem={onItem} onMore={() => onMore(id)} />
  );

  return (
    <div className="fridge" data-open={open || undefined}>
      <div className="fridge-inside" inert={!open}>
        <div className="fridge-cabinet">
          <div className="fridge-freezer">{shelf("freezer", "h-full")}</div>
          <div className="fridge-cold">
            {shelf("dairy", "fridge-glass flex-1")}
            {shelf("meat", "fridge-glass flex-1")}
            {shelf("other", "fridge-glass flex-1")}
            <div className="fridge-drawer">{shelf("drawer", "h-full")}</div>
          </div>
        </div>
        <div className="fridge-door-inside">
          {shelf("door-bottles", "fridge-bin flex-1", 44)}
          {shelf("door-jars", "fridge-bin flex-1", 44)}
        </div>
      </div>

      <button type="button" onClick={onOpen} aria-label="Open the fridge" aria-hidden={open} tabIndex={open ? -1 : 0} className="fridge-front">
        <span className="fridge-panel fridge-panel-freezer">
          <span className="fridge-handle" />
        </span>
        <span className="fridge-panel fridge-panel-main">
          <span className="fridge-handle" />
          <span className="m-auto flex flex-col items-center gap-1">
            <span className="text-sm font-medium">Tap to open</span>
            <span className="text-sm text-muted tabular-nums">{stored === 0 ? "Empty" : `${stored} ${stored === 1 ? "item" : "items"}`}</span>
          </span>
        </span>
      </button>
    </div>
  );
}

const PANTRY_SHELVES = 4;

/** Open shelves for dry goods, filled from the top. */
export function Pantry({ items, onItem, onMore }: { items: FridgeItem[]; onItem: (item: FridgeItem) => void; onMore: () => void }) {
  const stored = items.filter((item) => item.location === "pantry");
  const perShelf = Math.max(4, Math.ceil(stored.length / PANTRY_SHELVES));
  return (
    <div className="pantry">
      {Array.from({ length: PANTRY_SHELVES }, (_, i) => (
        <Shelf
          key={i}
          label={`Pantry shelf ${i + 1}`}
          items={stored.slice(i * perShelf, (i + 1) * perShelf)}
          className="pantry-shelf flex-1"
          onItem={onItem}
          onMore={onMore}
        />
      ))}
    </div>
  );
}
