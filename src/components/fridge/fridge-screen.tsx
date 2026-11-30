"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, type ChangeEvent } from "react";
import { FoodPicker } from "@/components/log/food-picker";
import { useBrowserSpeech } from "@/components/log/use-browser-speech";
import { useRecorder } from "@/components/log/use-recorder";
import { Pager } from "@/components/pager";
import { Button, Chevron, FormError, PageTitle } from "@/components/ui";
import { newClientId } from "@/lib/client-id";
import { amountLabel } from "@/lib/fridge/amount";
import { guessLocation, guessShape, shortName } from "@/lib/fridge/guess";
import { onShelf, type ShelfId } from "@/lib/fridge/layout";
import { shrinkPhoto } from "@/lib/fridge/photo";
import type { FridgeDraft, FridgeItem } from "@/lib/fridge/types";
import type { DraftFood } from "@/lib/logging/types";
import { ItemArt } from "./art";
import { DrawnFridge, Pantry, SHELF_NAMES } from "./drawn-fridge";
import { amountFrom, ItemEditor, type Editing } from "./item-editor";

type Stage = "home" | "shelf" | "add" | "working" | "find" | "review" | "item" | "match";
type View = "fridge" | "pantry";

/** An item open in the editor: from the check list, or already stored. */
type Open = {
  editing: Editing;
  saved: boolean;
  /** Undefined until the match is changed; null once it's removed. */
  food?: DraftFood | null;
};

const SPEECH_ERROR = "Voice didn't work here. Check the microphone is allowed, or type your groceries instead.";

function editingFor(item: Pick<FridgeItem, "id" | "name" | "shape" | "location" | "amount">, foodName: string | null, foodTrust: Editing["foodTrust"]): Editing {
  const { amount } = item;
  return {
    id: item.id,
    name: item.name,
    shape: item.shape,
    location: item.location,
    kind: amount.kind,
    number: amount.kind === "level" ? "" : String(amount.value),
    level: amount.kind === "level" ? amount.value : "full",
    foodName,
    foodTrust,
  };
}

function draftFrom(food: DraftFood): FridgeDraft {
  const shape = guessShape(food.name);
  const counted = shape === "eggs" || shape === "produce" || shape === "can";
  return {
    id: newClientId(),
    name: shortName(food.name),
    shape,
    location: guessLocation(food.name, shape),
    amount: counted ? { kind: "count", value: shape === "eggs" ? 12 : 1 } : { kind: "level", value: "full" },
    food,
  };
}

const request = async (url: string, method: string, body?: unknown) => {
  const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { ok: response.ok, body: await response.json() };
};

const RowArt = ({ item, detail, note }: { item: Pick<FridgeItem, "name" | "shape" | "amount">; detail: string; note?: string }) => (
  <>
    <ItemArt shape={item.shape} className="h-10 w-9 shrink-0" />
    <span className="min-w-0 flex-1">
      <span className="flex justify-between gap-3 text-sm font-medium">
        <span className="truncate">{item.name}</span>
        <span className="shrink-0 tabular-nums">{amountLabel(item.amount)}</span>
      </span>
      <span className="block truncate text-sm text-muted">{note ? `${detail} · ${note}` : detail}</span>
    </span>
  </>
);

const LOCATION_NAMES = { fridge: "Fridge", freezer: "Freezer", pantry: "Pantry" };

export function FridgeScreen({ items, browserVoice }: { items: FridgeItem[]; browserVoice: boolean }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("home");
  const [view, setView] = useState<View>("fridge");
  const [doorOpen, setDoorOpen] = useState(false);
  const [shelf, setShelf] = useState<ShelfId | "pantry">("freezer");
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<FridgeDraft[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [cameFrom, setCameFrom] = useState<Stage>("home");
  const [workingText, setWorkingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const go = (next: Stage) => {
    (document.activeElement as HTMLElement | null)?.blur();
    setError(null);
    setStage(next);
  };

  const addSpoken = useCallback((spoken: string) => {
    setError(null);
    setText((current) => [current.trim(), spoken.trim()].filter(Boolean).join(", ").slice(0, 2000));
  }, []);

  const transcribe = useCallback(
    async (audio: Blob) => {
      setError(null);
      try {
        const form = new FormData();
        form.append("audio", audio);
        const response = await fetch("/api/transcribe", { method: "POST", body: form });
        const body = await response.json();
        if (!response.ok) setError(body.error);
        else if (body.transcript) addSpoken(body.transcript);
        else setError("No speech was heard. Try again, or type your groceries.");
      } catch {
        setError("That recording didn't send. Check your connection and try again.");
      }
    },
    [addSpoken],
  );

  const recorder = useRecorder(transcribe);
  const speech = useBrowserSpeech(addSpoken);
  const voice = browserVoice ? speech : recorder;
  const voiceError = (browserVoice ? speech.error : recorder.error) ? SPEECH_ERROR : null;

  /** Reads a haul into the check list, adding to anything already on it. */
  const read = async (what: string, haul: () => Promise<{ text: string } | { photo: string }>) => {
    setError(null);
    setWorkingText(what);
    setStage("working");
    const fail = (message: string) => {
      setStage("add");
      setError(message);
    };
    let payload: { text: string } | { photo: string };
    try {
      payload = await haul();
    } catch {
      return fail("That photo couldn't be opened. Try another, or take a new one.");
    }
    try {
      const response = await request("/api/fridge/read", "POST", payload);
      if (!response.ok) return fail(response.body.error);
      if (response.body.items.length === 0) return fail("No groceries found in that. Try again, or add foods by search.");
      setDrafts((current) => [...current, ...response.body.items].slice(0, 60));
      if ("text" in payload) setText("");
      setStage("review");
    } catch {
      fail("You're offline or the connection dropped. Try again.");
    }
  };

  const choosePhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so the same photo can be chosen again.
    event.target.value = "";
    if (file) void read("Looking at your photo", async () => ({ photo: await shrinkPhoto(file) }));
  };

  const openStored = (item: FridgeItem) => {
    setCameFrom(stage);
    setOpen({ editing: editingFor(item, item.foodName, null), saved: true });
    go("item");
  };

  const openDraft = (draft: FridgeDraft) => {
    setCameFrom("review");
    setOpen({ editing: editingFor(draft, draft.food?.name ?? null, draft.food?.trust ?? null), saved: false });
    go("item");
  };

  const changeEditing = (change: Partial<Editing>) => setOpen((current) => current && { ...current, editing: { ...current.editing, ...change } });

  const setMatch = (food: DraftFood | null) =>
    setOpen((current) => current && { ...current, food, editing: { ...current.editing, foodName: food?.name ?? null, foodTrust: food?.trust ?? null } });

  /** Shows the stored items again, on whichever side the new ones went. */
  const showStored = (locations: FridgeItem["location"][]) => {
    const pantryOnly = locations.length > 0 && locations.every((location) => location === "pantry");
    setView(pantryOnly ? "pantry" : "fridge");
    if (!pantryOnly) setDoorOpen(true);
    go("home");
  };

  const finishEditing = async () => {
    if (!open) return;
    const amount = amountFrom(open.editing);
    if (!amount) return;
    const { id, name, shape, location } = open.editing;
    const change = { name: name.trim(), shape, location, amount };

    if (!open.saved) {
      setDrafts((current) => current.map((draft) => (draft.id === id ? { ...draft, ...change, food: open.food === undefined ? draft.food : open.food } : draft)));
      go("review");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await request(`/api/fridge/items/${id}`, "PATCH", { ...change, ...(open.food === undefined ? {} : { food: open.food }) });
      if (!response.ok) return setError(response.body.error);
      router.refresh();
      go(cameFrom);
    } catch {
      setError("That change wasn't saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const removeOpen = async () => {
    if (!open) return;
    const { id } = open.editing;
    if (!open.saved) {
      setDrafts((current) => current.filter((draft) => draft.id !== id));
      go("review");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await request(`/api/fridge/items/${id}`, "DELETE");
      if (!response.ok) return setError(response.body.error);
      router.refresh();
      go(cameFrom);
    } catch {
      setError("That wasn't removed. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const store = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await request("/api/fridge/items", "POST", { items: drafts });
      if (!response.ok) return setError(response.body.error);
      router.refresh();
      showStored(drafts.map((draft) => draft.location));
      setDrafts([]);
    } catch {
      setError("You're offline or the connection dropped. Your list is still here, and nothing will be added twice.");
    } finally {
      setSaving(false);
    }
  };

  const shelfItems = shelf === "pantry" ? items.filter((item) => item.location === "pantry") : onShelf(items, shelf);

  const back: Partial<Record<Stage, () => void>> = {
    shelf: () => go("home"),
    add: () => go(drafts.length ? "review" : "home"),
    find: () => go("add"),
    review: () => go("add"),
    item: () => go(cameFrom),
    match: () => go("item"),
  };

  const title: Record<Stage, string> = {
    home: "Fridge",
    shelf: shelf === "pantry" ? "Pantry" : SHELF_NAMES[shelf],
    add: "Add groceries",
    working: workingText,
    find: "Find a food",
    review: "Check your groceries",
    item: "Edit item",
    match: "Find a match",
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-lg flex-col gap-3 px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3 lg:py-6">
      <div className="flex min-h-11 shrink-0 items-center gap-2">
        {back[stage] ? (
          <button type="button" aria-label="Back" onClick={back[stage]} className="-ml-3 flex size-11 shrink-0 items-center justify-center">
            <Chevron direction="left" />
          </button>
        ) : null}
        <PageTitle>{title[stage]}</PageTitle>
        {stage === "home" && view === "fridge" && doorOpen ? (
          <Button type="button" variant="secondary" className="ml-auto" onClick={() => setDoorOpen(false)}>Close door</Button>
        ) : null}
      </div>

      {stage === "home" ? (
        <>
          <div role="radiogroup" aria-label="Storage" className="flex shrink-0 gap-px overflow-hidden rounded-md border border-border bg-border">
            {(["fridge", "pantry"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={view === option}
                onClick={() => setView(option)}
                className={`min-h-11 flex-1 text-sm font-medium ${view === option ? "bg-foreground text-background" : "bg-background text-muted"}`}
              >
                {LOCATION_NAMES[option]}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">
            {view === "fridge" ? (
              <DrawnFridge items={items} open={doorOpen} onOpen={() => setDoorOpen(true)} onItem={openStored} onMore={(id) => { setShelf(id); go("shelf"); }} />
            ) : (
              <Pantry items={items} onItem={openStored} onMore={() => { setShelf("pantry"); go("shelf"); }} />
            )}
          </div>
          <Button type="button" className="w-full shrink-0" onClick={() => go(drafts.length ? "review" : "add")}>
            {drafts.length ? `Check your list (${drafts.length})` : "Add groceries"}
          </Button>
        </>
      ) : null}

      {stage === "shelf" ? (
        <div className="min-h-0 flex-1">
          {shelfItems.length ? (
            <Pager
              label={title.shelf}
              items={shelfItems}
              rowHeight={60}
              renderRow={(item) => (
                <button type="button" onClick={() => openStored(item)} className="flex h-full w-full items-center gap-3 text-left">
                  <RowArt item={item} detail={item.foodName ?? "No database match"} />
                </button>
              )}
            />
          ) : (
            <p className="text-sm text-muted">Nothing here now.</p>
          )}
        </div>
      ) : null}

      {stage === "add" ? (
        <form
          className="flex min-h-0 flex-1 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && !voice.recording) void read("Reading your list", async () => ({ text: text.trim() }));
          }}
        >
          <label className="flex min-h-0 flex-1 flex-col">
            <span className="sr-only">Your groceries</span>
            <textarea
              value={voice.recording ? [text.trim(), browserVoice ? speech.liveText : ""].filter(Boolean).join(", ") : text}
              readOnly={voice.recording}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
              placeholder={voice.recording ? "Listening. Tap Stop to finish, or just pause." : "Type what you bought, such as a dozen eggs, a gallon of milk and 2 lb of chicken. Or use a photo or your voice."}
              className="bare-field min-h-0 w-full flex-1 resize-none bg-background text-foreground placeholder:text-muted"
            />
          </label>
          <FormError message={error ?? voiceError} />
          {text.trim() && !voice.recording ? <Button type="submit" className="w-full shrink-0">Continue</Button> : null}
          <div className="grid shrink-0 grid-cols-2 gap-2">
            <label className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border text-sm font-medium focus-within:outline-2">
              Photo
              <input type="file" accept="image/*" aria-label="Photo of your groceries" onChange={choosePhoto} disabled={voice.recording} className="sr-only" />
            </label>
            <Button type="button" variant="secondary" onClick={() => (voice.recording ? voice.stop() : voice.start())}>
              {voice.recording ? "Stop" : "Speak"}
            </Button>
          </div>
          <Button type="button" variant="secondary" className="w-full shrink-0" onClick={() => go("find")}>Search for one food</Button>
        </form>
      ) : null}

      {stage === "working" ? (
        <div className="flex flex-1 items-center justify-center">
          <div role="status" aria-label={workingText} className="h-1.5 w-40 overflow-hidden rounded-full bg-track">
            <div className="working-bar h-full w-1/3 rounded-full" style={{ background: "var(--data-calories)" }} />
          </div>
        </div>
      ) : null}

      {stage === "find" ? (
        <div className="min-h-0 flex-1">
          <FoodPicker
            onPick={(food) => {
              const draft = draftFrom(food);
              setDrafts((current) => [...current, draft].slice(0, 60));
              openDraft(draft);
            }}
          />
        </div>
      ) : null}

      {stage === "review" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <p className="shrink-0 text-sm text-muted">Fix anything that&apos;s wrong, and add what&apos;s missing.</p>
          <div className="min-h-0 flex-1">
            {drafts.length ? (
              <Pager
                label="Check list"
                items={drafts}
                rowHeight={60}
                renderRow={(draft) => (
                  <button type="button" onClick={() => openDraft(draft)} className="flex h-full w-full items-center gap-3 text-left">
                    <RowArt item={draft} detail={LOCATION_NAMES[draft.location]} note={draft.food?.name ?? "No database match"} />
                  </button>
                )}
              />
            ) : (
              <p className="text-sm text-muted">The list is empty.</p>
            )}
          </div>
          <FormError message={error} />
          <div className="grid shrink-0 grid-cols-[auto_1fr] gap-2">
            <Button type="button" variant="secondary" onClick={() => go("add")}>Add more</Button>
            <Button type="button" disabled={saving || drafts.length === 0} onClick={store}>Put in fridge</Button>
          </div>
        </div>
      ) : null}

      {stage === "item" && open ? (
        <form
          className="flex min-h-0 flex-1 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (open.editing.name.trim()) void finishEditing();
          }}
        >
          <ItemEditor item={open.editing} onChange={changeEditing} onMatch={() => go("match")} />
          <div className="mt-auto space-y-2">
            <FormError message={error} />
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <Button type="button" variant="danger" disabled={saving} onClick={removeOpen}>Remove</Button>
              <Button type="submit" disabled={saving || !open.editing.name.trim() || !amountFrom(open.editing)}>{open.saved ? "Save" : "Done"}</Button>
            </div>
          </div>
        </form>
      ) : null}

      {stage === "match" && open ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="min-h-0 flex-1">
            <FoodPicker
              initialQuery={open.editing.name}
              onPick={(food) => {
                setMatch(food);
                go("item");
              }}
            />
          </div>
          {open.editing.foodName ? (
            <Button
              type="button"
              variant="secondary"
              className="w-full shrink-0"
              onClick={() => {
                setMatch(null);
                go("item");
              }}
            >
              Remove match
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
