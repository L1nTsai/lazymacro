import { describe, expect, it } from "vitest";
import { amountLabel, fromColumns, toColumns } from "./amount";
import { guessLocation, guessShape, shortName } from "./guess";
import { fit, shelfFor } from "./layout";
import type { Amount } from "./types";

describe("amounts", () => {
  it("survive a trip through the database columns", () => {
    const amounts: Amount[] = [{ kind: "count", value: 6 }, { kind: "grams", value: 450 }, { kind: "level", value: "half" }];
    for (const amount of amounts) {
      const columns = toColumns(amount);
      expect(Object.values(columns).filter((value) => value !== null)).toHaveLength(1);
      expect(fromColumns(columns)).toEqual(amount);
    }
  });

  it("read naturally on a shelf", () => {
    expect(amountLabel({ kind: "count", value: 6 })).toBe("× 6");
    expect(amountLabel({ kind: "grams", value: 450 })).toBe("450 g");
    expect(amountLabel({ kind: "grams", value: 1360 })).toBe("1.4 kg");
    expect(amountLabel({ kind: "level", value: "low" })).toBe("Low");
  });
});

describe("guesses for a food added by search", () => {
  it.each([
    ["Milk, reduced fat, fluid, 2%", "carton", "fridge"],
    ["Eggs, Grade A, Large, egg whole", "eggs", "fridge"],
    ["Peanut butter, smooth style", "jar", "pantry"],
    ["Chicken, breast, boneless, skinless, raw", "meat", "fridge"],
    ["Broccoli, raw", "produce", "fridge"],
    ["Rice, white, long-grain, raw", "box", "pantry"],
    ["Peas, green, frozen", "bag", "freezer"],
    ["Ice cream, vanilla", "tub", "freezer"],
  ])("%s", (name, shape, location) => {
    expect(guessShape(name)).toBe(shape);
    expect(guessLocation(name, guessShape(name))).toBe(location);
  });

  it("shortens database names", () => {
    expect(shortName("Yogurt, Greek, plain, nonfat")).toBe("Yogurt, Greek");
    expect(shortName("Chicken, breast, boneless, skinless, raw")).toBe("Chicken, breast");
    expect(shortName("Strawberries, raw")).toBe("Strawberries");
    expect(shortName("GREEK NONFAT YOGURT")).toBe("Greek nonfat yogurt");
  });
});

describe("the drawn fridge", () => {
  it("puts things where people would", () => {
    expect(shelfFor({ location: "fridge", shape: "carton" })).toBe("dairy");
    expect(shelfFor({ location: "fridge", shape: "produce" })).toBe("drawer");
    expect(shelfFor({ location: "fridge", shape: "bottle" })).toBe("door-bottles");
    expect(shelfFor({ location: "freezer", shape: "produce" })).toBe("freezer");
    expect(shelfFor({ location: "pantry", shape: "can" })).toBe("pantry");
  });

  it("keeps a slot for the rest when a shelf is full", () => {
    expect(fit([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], hidden: 0 });
    expect(fit([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2], hidden: 3 });
    expect(fit([1, 2], 1)).toEqual({ shown: [], hidden: 2 });
  });
});
