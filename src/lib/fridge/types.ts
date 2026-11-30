import { z } from "zod";
import { draftFoodSchema } from "../logging/types";

export const SHAPES = ["carton", "bottle", "jar", "eggs", "tub", "produce", "meat", "box", "can", "bag"] as const;
export const shapeSchema = z.enum(SHAPES);
export type Shape = z.infer<typeof shapeSchema>;

export const LOCATIONS = ["fridge", "freezer", "pantry"] as const;
export const locationSchema = z.enum(LOCATIONS);
export type Location = z.infer<typeof locationSchema>;

export const LEVELS = ["full", "half", "low"] as const;

/** One of: a count, a weight, or how full it is when neither is known. */
export const amountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("count"), value: z.number().positive().max(999) }),
  z.object({ kind: z.literal("grams"), value: z.number().positive().max(100000) }),
  z.object({ kind: z.literal("level"), value: z.enum(LEVELS) }),
]);
export type Amount = z.infer<typeof amountSchema>;

const itemName = z.string().trim().min(1).max(80);

/** Something on the check list, not yet in the fridge. */
export const draftSchema = z.object({
  id: z.string().uuid(),
  name: itemName,
  shape: shapeSchema,
  location: locationSchema,
  amount: amountSchema,
  /** Null when nothing in the food database matches. */
  food: draftFoodSchema.nullable(),
});
export type FridgeDraft = z.infer<typeof draftSchema>;

export const addSchema = z.object({ items: z.array(draftSchema).min(1).max(60) });

/** A saved item. `food` is only sent when it was changed. */
export const changeSchema = draftSchema.omit({ id: true, food: true }).extend({ food: draftFoodSchema.nullable().optional() });

export type FridgeItem = Omit<FridgeDraft, "food"> & { foodName: string | null };
