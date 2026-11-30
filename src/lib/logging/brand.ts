const words = (text: string) => text.toLowerCase().replace(/['\u2019]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Whether a food is from the brand someone named. "Kirkland" matches "KIRKLAND
 * SIGNATURE". A name only counts when it starts with the brand, so "Sea Quest"
 * candy isn't taken for Quest.
 */
export function brandMatches(food: { name: string; brand: string | null }, brand: string): boolean {
  const wanted = words(brand).join("");
  if (!wanted) return false;
  const startsWithWanted = (text: string) => {
    let joined = "";
    return words(text).some((word) => (joined += word) === wanted);
  };
  const own = words(food.brand ?? "").join("");
  return startsWithWanted(food.name) || startsWithWanted(food.brand ?? "") || (own !== "" && words(brand).some((_, i, all) => all.slice(0, i + 1).join("") === own));
}
