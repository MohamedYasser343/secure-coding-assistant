import { useEffect, useRef } from "react";
import { monaco } from "./monaco.ts";

export function Editor({ value, language }: { value: string; language: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const model = monaco.editor.createModel(value, language);
    const editor = monaco.editor.create(host.current!, { model, automaticLayout: true });
    return () => {
      editor.dispose();
      model.dispose();
    };
  }, [value, language]);
  return <div ref={host} className="h-80" />;
}
