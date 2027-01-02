import { expect, test } from "@playwright/test";

type Row = { name: string; url: string; category: string; ends: string | null };

// Uses whichever listed offer has an announced date, so the test outlives the offers it was written with.
test("the label and the notice turn to Ended once the date has passed, without a rebuild", async ({ page, request }) => {
  const { generated, entries } = (await (await request.get("/api/v1/entries.json")).json()) as { generated: string; entries: Row[] };
  const row = entries.find(({ ends }) => ends && ends !== "soon");
  test.skip(!row, "no listed offer has an announced end date");
  const path = new URL(row!.url).pathname;
  const cell = page.getByRole("row").filter({ has: page.getByRole("link", { name: row!.name, exact: true }) });

  await page.clock.setFixedTime(new Date(`${generated}T12:00:00Z`));
  await page.goto(`/category/${row!.category}/`);
  await expect(cell.getByText(/^Ends /)).toBeVisible();
  await page.goto(path);
  await expect(page.getByText(/^This free offer ends (on|in) /)).toBeVisible();

  await page.clock.setFixedTime(new Date("2100-01-01T12:00:00Z"));
  await page.reload();
  await expect(page.getByText(/^This free offer ended (on|in) /)).toBeVisible();
  await expect(page.getByText("Plan your move before then.")).toHaveCount(0);
  await expect(page.getByText("Ended", { exact: true })).toBeVisible();
  await page.goto(`/category/${row!.category}/`);
  await expect(cell.getByText(/^Ended /)).toBeVisible();
});
