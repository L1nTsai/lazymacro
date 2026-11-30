import { FridgeScreen } from "@/components/fridge/fridge-screen";
import { loadFridge } from "@/lib/fridge/items";
import { requireProfile } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";

export default async function Page() {
  const { userId } = await requireProfile();
  const items = await loadFridge(await createClient(), userId);
  // The same choice meal logging makes between the browser's voice and Gemini.
  return <FridgeScreen items={items} browserVoice={!process.env.GEMINI_API_KEY} />;
}
