import type { Location, Shape } from "./types";

export type ShelfId = "freezer" | "dairy" | "meat" | "other" | "drawer" | "door-bottles" | "door-jars";

type Placed = { location: Location; shape: Shape };

/** Where an item sits in the drawn fridge, the way people tend to load one. */
export function shelfFor({ location, shape }: Placed): ShelfId | "pantry" {
  if (location !== "fridge") return location;
  if (shape === "produce") return "drawer";
  if (shape === "bottle") return "door-bottles";
  if (shape === "jar") return "door-jars";
  if (shape === "carton" || shape === "eggs" || shape === "tub") return "dairy";
  return shape === "meat" ? "meat" : "other";
}

export function onShelf<T extends Placed>(items: T[], shelf: ShelfId): T[] {
  return items.filter((item) => shelfFor(item) === shelf);
}

/** Items that fit in `slots`, keeping the last slot for "+N" when they don't all fit. */
export function fit<T>(items: T[], slots: number): { shown: T[]; hidden: number } {
  if (items.length <= slots) return { shown: items, hidden: 0 };
  const shown = items.slice(0, Math.max(0, slots - 1));
  return { shown, hidden: items.length - shown.length };
}
