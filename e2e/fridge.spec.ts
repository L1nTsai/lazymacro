import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, logEmailFor, queryJson, runSql } from "./helpers";

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Hi,/ })).toBeVisible();
}

/** The same design rules as the other tests. */
async function expectDesignRules(page: Page) {
  const problems = await page.evaluate(() => {
    const found: string[] = [];
    const viewport = window.innerHeight;
    const root = document.documentElement;
    if (root.scrollHeight > viewport + 1) found.push(`page is ${root.scrollHeight}px tall in a ${viewport}px screen`);
    if (root.scrollWidth > window.innerWidth + 1) found.push("page scrolls sideways");
    for (const el of document.querySelectorAll("main, main *, nav, nav *")) {
      if (el.closest("svg") || el.closest("[aria-hidden]") || el.closest("[inert]") || el.closest(".sr-only")) continue;
      const box = el.getBoundingClientRect();
      if (box.height > 0 && box.bottom > viewport + 1) found.push(`${el.tagName} "${el.textContent?.slice(0, 30)}" is cut off at ${Math.round(box.bottom)}px`);
    }
    for (const el of document.querySelectorAll("*")) {
      const style = getComputedStyle(el);
      const shadow = style.boxShadow !== "none" && !/^(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+$/.test(style.boxShadow);
      if (shadow || style.textShadow !== "none" || style.filter !== "none") found.push(`${el.tagName} has a shadow or filter`);
    }
    return found;
  });
  expect(problems).toEqual([]);
}

/** Longer than the door's swing. */
const swung = (page: Page) => page.waitForTimeout(700);

const owner = (email: string) => `(select id from auth.users where email = '${email}')`;

const stored = (email: string) =>
  queryJson<{ name: string; location: string; matched: boolean }>(
    `select name, location, food_id is not null as matched from public.inventory_items where user_id = ${owner(email)} order by name`,
  );

test.beforeEach(async ({ page }, info) => {
  const email = logEmailFor(info.project.name);
  runSql(`
    delete from public.inventory_items where user_id = ${owner(email)};
    delete from public.ai_usage where user_id = ${owner(email)};
  `);
  await signIn(page, email);
  await page.goto("/fridge");
});

test("a typed haul is checked, then waits behind the fridge door", async ({ page }, info) => {
  const email = logEmailFor(info.project.name);
  await expect(page.getByRole("button", { name: "Open the fridge" })).toContainText("Empty");
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-closed.png` });

  await page.getByRole("button", { name: "Add groceries" }).click();
  await expectDesignRules(page);
  await page.getByRole("textbox", { name: "Your groceries" }).fill("milk, a dozen eggs, 2 lb chicken breast and rice");
  await page.getByRole("button", { name: "Continue" }).click();

  const list = page.getByRole("list", { name: "Check list" });
  await expect(page.getByRole("heading", { name: "Check your groceries" })).toBeVisible();
  await expect(list).toContainText("907 g");
  await expect(list).toContainText("No database match");
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-check.png` });
  // Nothing is saved until the person says so.
  expect(stored(email)).toEqual([]);

  await list.getByRole("button", { name: /Eggs/ }).click();
  await page.getByLabel("How many").fill("10");
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-edit.png` });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(list).toContainText("× 10");

  await page.getByRole("button", { name: "Put in fridge" }).click();
  await expect(page.getByRole("list", { name: "Top shelf" }).getByRole("button", { name: "Eggs, × 10" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Middle shelf" }).getByRole("button", { name: "Chicken breast, 907 g" })).toBeVisible();
  await swung(page);
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-open.png` });
  expect(stored(email)).toEqual([
    { name: "Chicken breast", location: "fridge", matched: true },
    { name: "Eggs", location: "fridge", matched: false },
    { name: "Rice", location: "pantry", matched: true },
    { name: "Whole milk", location: "fridge", matched: true },
  ]);

  await page.getByRole("radio", { name: "Pantry" }).click();
  await expect(page.getByRole("button", { name: /^Rice,/ })).toBeVisible();
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-pantry.png` });

  // The door starts closed on a new visit.
  await page.reload();
  await expect(page.getByRole("button", { name: "Open the fridge" })).toContainText("3 items");
  await expect(page.getByRole("button", { name: /^Whole milk,/ })).toBeHidden();
  await page.getByRole("button", { name: "Open the fridge" }).click();
  await swung(page);

  // Stored items can be changed and taken out.
  await page.getByRole("button", { name: /^Whole milk,/ }).click();
  await page.getByRole("radio", { name: "How full" }).click();
  await page.getByLabel("Level").selectOption("half");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Whole milk, Half" })).toBeVisible();
  await page.getByRole("button", { name: "Whole milk, Half" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Fridge" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Whole milk,/ })).toHaveCount(0);
  expect(stored(email).map((item) => item.name)).toEqual(["Chicken breast", "Eggs", "Rice"]);
});

test("a photo of a big haul fills the shelves without scrolling", async ({ page }, info) => {
  await page.getByRole("button", { name: "Add groceries" }).click();
  // Any picture will do: the stand-in doesn't look at it.
  const picture = await page.screenshot({ type: "png" });
  await page.getByLabel("Photo of your groceries").setInputFiles({ name: "haul.png", mimeType: "image/png", buffer: picture });
  // Two dozen items are each looked up in the live database.
  await expect(page.getByRole("heading", { name: "Check your groceries" })).toBeVisible({ timeout: 30_000 });
  await expectDesignRules(page);
  await page.getByRole("button", { name: "Put in fridge" }).click();
  await expect(page.getByRole("list", { name: "Freezer" }).getByRole("button", { name: /^Frozen peas,/ })).toBeVisible();
  await swung(page);
  await expectDesignRules(page);
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-full.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: `test-results/${info.project.name}-fridge-full-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });

  await page.getByRole("button", { name: /more in Crisper drawer/ }).click();
  await expect(page.getByRole("heading", { name: "Crisper drawer" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Crisper drawer" })).toContainText("× 3");
  await expectDesignRules(page);
});

test("a single food can be added by search, with no AI", async ({ page }, info) => {
  const email = logEmailFor(info.project.name);
  await page.getByRole("button", { name: "Add groceries" }).click();
  await page.getByRole("button", { name: "Search for one food" }).click();
  await page.getByLabel("Food name").fill("chicken breast raw");
  await page.getByRole("list", { name: "Matching foods" }).getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "Edit item" })).toBeVisible();
  await expectDesignRules(page);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Put in fridge" }).click();
  await expect(page.getByRole("button", { name: "Close door" })).toBeVisible();
  expect(stored(email)).toHaveLength(1);
  expect(queryJson(`select 1 from public.ai_usage where user_id = ${owner(email)}`)).toEqual([]);
});
