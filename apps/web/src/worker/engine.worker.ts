/// <reference lib="webworker" />
import { analyze } from "@sca/engine";
import type { Request, Response } from "./protocol.ts";

self.onmessage = ({ data }: MessageEvent<Request>) => {
  let response: Response;
  try {
    if (data.kind !== "scan") throw new Error("unknown job");
    response = { id: data.id, result: analyze(data.files, data.options) };
  } catch (error) {
    response = { id: data.id, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
