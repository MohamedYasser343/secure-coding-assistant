import type { SourceFile } from "../src/index.ts";

export const f = (path: string, content: string): SourceFile => ({ path, content });
