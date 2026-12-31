import { expect, test, type Page, type TestInfo } from "@playwright/test";

async function openFilters(page: Page, info: TestInfo) {
  if (info.project.name === "phone") await page.getByRole("button", { name: /^Filters/ }).click();
}

async function closeFilters(page: Page, info: TestInfo) {
  if (info.project.name === "phone") await page.getByRole("button", { name: /^Show \d+ results$/ }).click();
}

async function readCount(page: Page): Promise<number> {
  const count = page.getByTestId("result-count");
  await expect(count).toHaveText(/^\d+$/);
  return Number(await count.textContent());
}

test("a filter updates the URL and the results, and back restores them", async ({ page }, info) => {
  await page.goto("/explorer/");
  const count = page.getByTestId("result-count");
  const before = String(await readCount(page));
  expect(Number(before)).toBeGreaterThan(0);

  await openFilters(page, info);
  await page.getByRole("checkbox", { name: /^Database/ }).check();
  await closeFilters(page, info);

  await expect(page).toHaveURL(/cat=database/);
  await expect(count).not.toHaveText(before);
  await expect(page.getByRole("link", { name: "Supabase", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).not.toHaveURL(/cat=database/);
  await expect(count).toHaveText(before);
});

test("a filter click keeps text typed a moment ago", async ({ page }, info) => {
  await page.goto("/explorer/");
  const input = page.getByRole("searchbox", { name: "Search the explorer" });
  await input.fill("supabase");

  await openFilters(page, info);
  await page.getByRole("checkbox", { name: /^Database/ }).check();
  await closeFilters(page, info);

  await expect(page).toHaveURL(/q=supabase/);
  await expect(page).toHaveURL(/cat=database/);
  await expect(input).toHaveValue("supabase");
});

test("back restores the search text", async ({ page }) => {
  await page.goto("/explorer/");
  const input = page.getByRole("searchbox", { name: "Search the explorer" });
  await input.fill("supabase");
  await expect(page).toHaveURL(/q=supabase/);
  await page.getByRole("link", { name: "Supabase", exact: true }).click();
  await expect(page).toHaveURL(/\/services\/supabase\//);
  await page.goBack();
  await expect(input).toHaveValue("supabase");
});

test("slow typing keeps every letter", async ({ page }) => {
  await page.goto("/explorer/");
  await page.waitForLoadState("networkidle");
  const input = page.getByRole("searchbox", { name: "Search the explorer" });
  await input.focus();
  await input.pressSequentially("supabase", { delay: 250 });
  await expect(input).toHaveValue("supabase");
  await expect(page).toHaveURL(/q=supabase/);
});

test("the search chip clears the box", async ({ page }) => {
  await page.goto("/explorer/");
  await page.waitForLoadState("networkidle");
  const input = page.getByRole("searchbox", { name: "Search the explorer" });
  await input.fill("supabase");
  await expect(page).toHaveURL(/q=supabase/);
  await page.getByRole("button", { name: "Remove filter: “supabase”" }).click();
  await expect(input).toHaveValue("");
  await page.waitForTimeout(400);
  await expect(page).not.toHaveURL(/q=/);
});

test("Clear all empties the box", async ({ page }, info) => {
  await page.goto("/explorer/");
  await page.waitForLoadState("networkidle");
  const input = page.getByRole("searchbox", { name: "Search the explorer" });
  await input.fill("supabase");

  await openFilters(page, info);
  await page.getByRole("checkbox", { name: /^Database/ }).check();
  await closeFilters(page, info);

  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(input).toHaveValue("");
  await page.waitForTimeout(400);
  await expect(page).not.toHaveURL(/q=/);
});

test("every row says how the plan is free, and the plan filters match the labels", async ({ page }, info) => {
  await page.goto("/explorer/");
  const table = page.getByRole("table", { name: "Free tiers" });
  const rows = table.getByRole("row").filter({ has: page.getByRole("link") });
  await expect(rows.filter({ hasText: /Always free|One-time credit|Trial|Time-limited/ })).toHaveCount(50);
  // The table needs room for six columns; a phone gets one block per entry instead.
  await expect(table.getByRole("columnheader", { name: "Plan type" })).toBeVisible({ visible: info.project.name !== "phone" });
  await readCount(page);

  await openFilters(page, info);
  await page.getByRole("group", { name: "Plan type" }).getByRole("button", { name: "Trial" }).click();
  await closeFilters(page, info);
  await expect(page).toHaveURL(/plan=trial/);
  await expect(rows.filter({ hasNotText: "Trial" })).toHaveCount(0);
  await expect(rows.first()).toContainText(/Trial.*\d+ days/);
  await page.getByRole("button", { name: "Remove filter: Trial" }).click();

  await openFilters(page, info);
  await page.getByRole("group", { name: "Quota resets" }).getByRole("button", { name: "Daily" }).click();
  await closeFilters(page, info);
  await expect(page).toHaveURL(/quota=daily/);
  await expect(rows.filter({ hasNotText: "Daily quota" })).toHaveCount(0);
  expect(await readCount(page)).toBeGreaterThan(0);
});

test("old explorer links still filter", async ({ page }) => {
  await page.goto("/explorer/?kind=services&domain=database");
  await expect(page.getByRole("button", { name: "Remove filter: Services" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove filter: Database" })).toBeVisible();
});

test("show more adds 50 rows", async ({ page }) => {
  await page.goto("/explorer/");
  const links = page.getByRole("table", { name: "Free tiers" }).getByRole("link");
  await expect(links).toHaveCount(50);
  await page.getByRole("button", { name: "Show 50 more" }).click();
  await expect(links).toHaveCount(100);
});

test("keeps the default list when data fails to load", async ({ page }) => {
  await page.route("**/data/explorer.json", (route) => route.abort());
  await page.goto("/explorer/");
  await expect(page.getByText("Could not load the full list")).toBeVisible();
  await expect(page.getByRole("table", { name: "Free tiers" }).getByRole("row").nth(1)).toBeVisible();
});

test("the explorer has no horizontal scroll", async ({ page }) => {
  await page.goto("/explorer/");
  await expect(page.getByTestId("result-count")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
