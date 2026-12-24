import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Dropped, dropped } from "../upload/drop.ts";

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

/**
 * Files dragged onto the page. Without a handler they are refused, so that a miss does not make the
 * browser leave the app. Dragged text is left alone. Returns whether files are being dragged over.
 */
export function useFileDrop(onDrop: ((what: Dropped) => void) | undefined): boolean {
  const [over, setOver] = useState(false);
  const handler = useRef(onDrop);
  handler.current = onDrop;
  useEffect(() => {
    const move = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = handler.current ? "copy" : "none";
      setOver(Boolean(handler.current));
    };
    const leave = (event: DragEvent) => {
      // no related target: the pointer left the window
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      handler.current?.(dropped(event.dataTransfer));
    };
    const listeners = { dragenter: move, dragover: move, dragleave: leave, drop };
    for (const [type, listen] of Object.entries(listeners))
      addEventListener(type, listen as EventListener, true);
    return () => {
      for (const [type, listen] of Object.entries(listeners))
        removeEventListener(type, listen as EventListener, true);
    };
  }, []);
  return over;
}

/** Asks the browser to warn before the page is closed or reloaded. */
export function useLeaveWarning(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [on]);
}
