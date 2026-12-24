import type { AnalyzeOptions, ScanResult, SourceFile } from "@sca/engine";
import type { Upload } from "../upload/types.ts";

export type Job =
  { kind: "scan"; files: SourceFile[]; options: AnalyzeOptions } | { kind: "unzip"; bytes: Uint8Array };
export type Request = Job & { id: number };
export type Response = { id: number; result: ScanResult | Upload } | { id: number; error: string };
