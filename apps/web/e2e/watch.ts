import type { Page } from "@playwright/test";

/**
 * Collects what must never happen: errors (a blocked resource is one), and any request other than a
 * same-origin GET for the app's own files.
 */
export function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.context().on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    const own = url.origin === "http://localhost:4173" && /^\/(?:$|assets\/|favicon)/.test(url.pathname);
    if (request.method() !== "GET" || !own || url.search)
      problems.push(`request: ${request.method()} ${url}`);
  });
  return problems;
}
