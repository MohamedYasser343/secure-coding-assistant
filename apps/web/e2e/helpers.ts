import type { Page } from "@playwright/test";

export async function loadExample(page: Page, id: string) {
  await page.getByLabel("Load a vulnerable example").selectOption(id);
}

/** Scans, and returns once that scan's result is in; one that opening started is waited for first. */
export const scan = async (page: Page) => {
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  // the button reads "Scan" again when the result is in
  await page.getByRole("button", { name: "Scan", exact: true }).waitFor();
  await page.getByRole("status").waitFor({ state: "attached" });
};

export const openMenu = (page: Page) => page.getByText("Files and reports").click();
