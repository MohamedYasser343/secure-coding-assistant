import type { SkippedFile, SourceFile } from "@sca/engine";

export interface Project {
  files: ReadonlyMap<string, string>;
  /** What the upload itself left out; added to every result. */
  uploadSkipped: SkippedFile[];
}

export const toSources = (project: Project): SourceFile[] =>
  [...project.files].map(([path, content]) => ({ path, content }));
