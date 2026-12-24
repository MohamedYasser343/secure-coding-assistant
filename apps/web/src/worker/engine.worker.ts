/// <reference lib="webworker" />
import { analyze, createParseCache } from "@sca/engine";
import { readZip } from "../upload/zip.ts";
import type { Request, Response } from "./protocol.ts";

/** Lives as long as the worker: a check while typing parses only what was typed in. */
const cache = createParseCache();

self.onmessage = ({ data }: MessageEvent<Request>) => {
  let response: Response;
  try {
    const result =
      data.kind === "scan" ? analyze(data.files, { ...data.options, cache }) : readZip(data.bytes);
    response = { id: data.id, result };
  } catch (error) {
    response = { id: data.id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
