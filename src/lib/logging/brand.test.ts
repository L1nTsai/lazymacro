import { describe, expect, it } from "vitest";
import { brandMatches } from "./brand";

const food = (name: string, brand: string | null = null) => ({ name, brand });

describe("brandMatches", () => {
  it("accepts the ways USDA writes a brand", () => {
    expect(brandMatches(food("GROUND BEEF", "KIRKLAND SIGNATURE"), "Kirkland")).toBe(true);
    expect(brandMatches(food("MILK", "fairlife"), "Fair Life")).toBe(true);
    expect(brandMatches(food("YOGURT", "Chobani"), "Chobani Zero Sugar")).toBe(true);
    expect(brandMatches(food("QUEST, PROTEIN BAR"), "Quest")).toBe(true);
    expect(brandMatches(food("CRUNCHY BUTTER", "TRADER JOE'S"), "Trader Joes")).toBe(true);
  });
  it("rejects other brands and look-alike words", () => {
    expect(brandMatches(food("SEA QUEST EGG HUNT", "BEE"), "Quest")).toBe(false);
    expect(brandMatches(food("Yogurt, Greek, plain"), "Chobani")).toBe(false);
    expect(brandMatches(food("QUESTAR BAR", "Other"), "Quest")).toBe(false);
  });
});
