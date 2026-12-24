export type Theme = "dark" | "light";

/** The user's choice if one is stored, otherwise the system's. Storage may be blocked. */
export function initialTheme(): Theme {
  try {
    const stored = localStorage.getItem("theme");
    if (stored === "dark" || stored === "light") return stored;
  } catch {}
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function rememberTheme(theme: Theme) {
  try {
    localStorage.setItem("theme", theme);
  } catch {}
}
