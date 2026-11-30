"use client";

import { useEffect, useRef, useState } from "react";
import { amountLabel } from "@/lib/fridge/amount";
import { fit } from "@/lib/fridge/layout";
import type { FridgeItem } from "@/lib/fridge/types";
import { ItemArt } from "./art";

const TILE_HEIGHT = 62;

/**
 * One shelf, drawer or door bin. It shows as many items as really fit, then
 * "+N", because screens don't scroll.
 */
export function Shelf({
  label,
  items,
  tileWidth = 58,
  className = "",
  onItem,
  onMore,
}: {
  label: string;
  items: FridgeItem[];
  tileWidth?: number;
  className?: string;
  onItem: (item: FridgeItem) => void;
  onMore: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = container.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = Math.max(1, Math.floor(size.width / tileWidth));
  const rows = Math.max(1, Math.floor(size.height / TILE_HEIGHT));
  // On a short shelf the drawing shrinks, so nothing is cut off.
  const height = Math.min(TILE_HEIGHT, size.height);
  // Nothing is shown until the shelf has been measured.
  const { shown, hidden } = size.width ? fit(items, columns * rows) : { shown: [], hidden: 0 };

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div ref={container} className="min-h-0 flex-1 overflow-hidden">
        <ul aria-label={label} className="grid h-full content-end" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {shown.map((item) => (
            <li key={item.id} style={{ height }}>
              <button
                type="button"
                onClick={() => onItem(item)}
                aria-label={`${item.name}, ${amountLabel(item.amount)}`}
                className="flex h-full w-full flex-col items-center justify-end px-0.5"
              >
                <ItemArt shape={item.shape} className="min-h-0 w-full flex-1" />
                <span className="w-full truncate text-center text-[11px] leading-tight font-medium">{item.name}</span>
                <span className="w-full truncate text-center text-[10px] leading-tight text-muted tabular-nums">{amountLabel(item.amount)}</span>
              </button>
            </li>
          ))}
          {hidden ? (
            <li style={{ height }}>
              <button type="button" onClick={onMore} aria-label={`${hidden} more in ${label}`} className="flex h-full w-full items-center justify-center text-sm font-medium tabular-nums">
                +{hidden}
              </button>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
