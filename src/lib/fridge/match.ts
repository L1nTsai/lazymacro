import { randomUUID } from "node:crypto";
import type { Grocery } from "../ai/schemas";
import { brandMatches } from "../logging/brand";
import { candidateLabel, type ResolveDeps } from "../logging/resolve";
import type { DraftFood } from "../logging/types";
import type { Amount, FridgeDraft } from "./types";

export type MatchDeps = Pick<ResolveDeps, "alias" | "savedFoods" | "usdaCandidates" | "brandedFoods" | "pickFoods">;

export const MAX_GROCERIES = 40;
/** Keeps each matching request small enough to be answered in full. */
const PICK_BATCH = 10;

const normalize = (text: string) => text.trim().toLowerCase();

function amountOf({ count, grams }: Grocery): Amount {
  if (grams !== null && grams > 0) return { kind: "grams", value: Math.min(100000, Math.round(grams)) };
  if (count !== null && count > 0) return { kind: "count", value: Math.min(999, Math.round(count * 100) / 100) };
  return { kind: "level", value: "full" };
}

type Choice = { index: number; candidates: DraftFood[] };

async function pickAll(picks: Choice[], items: Grocery[], deps: MatchDeps): Promise<(DraftFood | null)[]> {
  const batches: Choice[][] = [];
  for (let i = 0; i < picks.length; i += PICK_BATCH) batches.push(picks.slice(i, i + PICK_BATCH));
  const chosen = await Promise.all(
    batches.map(async (batch) => {
      try {
        const answers = await deps.pickFoods(
          batch.map(({ index, candidates }) => ({ phrase: items[index].name, food: items[index].food, candidates: candidates.map(candidateLabel) })),
        );
        return batch.map(({ candidates }, i) => {
          const answer = answers[i];
          return answer === null || answer === undefined ? null : candidates[answer];
        });
      } catch {
        // Left unmatched, since nobody is checking macros on this screen.
        return batch.map(() => null);
      }
    }),
  );
  return chosen.flat();
}

/**
 * Finds each grocery in the database: saved phrases, then the named brand, then
 * generic foods. Unlike meal logging it never estimates, so no match means none.
 */
export async function matchGroceries(groceries: Grocery[], deps: MatchDeps): Promise<FridgeDraft[]> {
  const items = groceries.filter((item) => item.name.trim()).slice(0, MAX_GROCERIES);
  const foods: (DraftFood | null)[] = items.map(() => null);
  const first: (Choice & { branded: boolean })[] = [];

  const generic = async (index: number): Promise<DraftFood[]> => {
    const { food } = items[index];
    const [saved, usda] = await Promise.all([deps.savedFoods(food), deps.usdaCandidates(food)]);
    return [...saved, ...usda];
  };

  await Promise.all(
    items.map(async (item, index) => {
      const alias = (await deps.alias(normalize(item.food))) ?? (await deps.alias(normalize(item.name)));
      if (alias) {
        foods[index] = alias.food;
        return;
      }
      if (item.brand) {
        const query = normalize(item.food).includes(normalize(item.brand)) ? item.food : `${item.brand} ${item.food}`;
        const brand = item.brand;
        const branded = (await deps.brandedFoods(query, brand)).filter((food) => brandMatches(food, brand));
        if (branded.length > 0) {
          first.push({ index, candidates: branded, branded: true });
          return;
        }
      }
      const candidates = await generic(index);
      if (candidates.length > 0) first.push({ index, candidates, branded: false });
    }),
  );

  first.sort((a, b) => a.index - b.index);
  const answers = await pickAll(first, items, deps);
  first.forEach(({ index }, i) => {
    foods[index] = answers[i];
  });

  // None of the brand's products was it, so try the generic foods.
  const missed = first.filter((pick, i) => pick.branded && answers[i] === null);
  const retry = (await Promise.all(missed.map(async ({ index }) => ({ index, candidates: await generic(index) })))).filter((pick) => pick.candidates.length > 0);
  const second = await pickAll(retry, items, deps);
  retry.forEach(({ index }, i) => {
    foods[index] = second[i];
  });

  return items.map((item, index) => ({
    id: randomUUID(),
    name: item.name.trim().slice(0, 80),
    shape: item.shape,
    location: item.location,
    amount: amountOf(item),
    food: foods[index],
  }));
}
