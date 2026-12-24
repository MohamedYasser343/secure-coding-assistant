import { useEffect, useRef } from "react";

export function ConfirmDiscard({ onDiscard, onKeep }: { onDiscard(): void; onKeep(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="discard-title"
      // Escape
      onClose={onKeep}
      className="m-auto max-w-sm rounded-md border border-(--line) bg-(--panel) p-4 text-(--text) backdrop:bg-black/50"
    >
      <p id="discard-title" className="mt-0 font-semibold">
        Discard your edits?
      </p>
      <p>
        The code you changed in the editor has not been downloaded and will be lost. “Download code” in the
        menu saves it.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className="button" onClick={onKeep}>
          Keep editing
        </button>
        <button type="button" className="button primary" onClick={onDiscard}>
          Discard edits
        </button>
      </div>
    </dialog>
  );
}
