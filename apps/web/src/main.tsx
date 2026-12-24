import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";
import { initialTheme } from "./ui/theme.ts";

// before the first paint; the policy forbids an inline script that would do it earlier
document.documentElement.dataset["theme"] = initialTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
