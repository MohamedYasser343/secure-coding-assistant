import type { AnalyzeOptions, ScanResult, SourceFile } from "@sca/engine";

export type Request = { id: number; kind: "scan"; files: SourceFile[]; options: AnalyzeOptions };
export type Response = { id: number; result: ScanResult } | { id: number; error: string };
