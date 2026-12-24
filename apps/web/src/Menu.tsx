import { type ReactNode, useEffect, useRef } from "react";

/** A dropdown that closes on Escape, on a click elsewhere, and once something in it was done. */
export function Menu({ label, children }: { label: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  const close = () => details.current!.removeAttribute("open");

  useEffect(() => {
    const menu = details.current!;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary")!.focus();
    };
    const outside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, []);

  return (
    <details ref={details} className="relative">
      <summary className="button list-none">{label}</summary>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only watches what its controls do */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: buttons turn keys into clicks */}
      <div
        className="absolute right-0 z-20 mt-1 flex max-h-[80dvh] w-80 max-w-[calc(100vw-1.5rem)] flex-col items-start gap-2 overflow-auto rounded-md border border-(--line) bg-(--panel) p-3 shadow-lg"
        onClick={(event) => {
          if ((event.target as Element).closest("button")) close();
        }}
        onChange={(event) => {
          if ((event.target as HTMLInputElement).type === "file") close();
        }}
      >
        {children}
      </div>
    </details>
  );
}
