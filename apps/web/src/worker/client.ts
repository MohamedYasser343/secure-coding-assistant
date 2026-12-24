/**
 * One job in the worker at a time. `analyze` cannot be interrupted, so a time limit or a cancel ends the
 * worker and the next job starts a new one.
 */
import type { AnalyzeOptions, ScanResult, SourceFile } from "@sca/engine";
import type { Upload } from "../upload/types.ts";
import type { Job, Request, Response } from "./protocol.ts";

interface Waiting {
  job: Job;
  live: boolean;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export function createScanner(spawn: () => Worker, timeoutMs = 120_000) {
  let worker: Worker | undefined;
  let running: (Waiting & { id: number; timer: ReturnType<typeof setTimeout> }) | undefined;
  const queue: Waiting[] = [];
  let lastId = 0;

  const discard = () => {
    worker?.terminate();
    worker = undefined;
  };

  const finish = () => {
    const done = running!;
    clearTimeout(done.timer);
    running = undefined;
    return done;
  };

  const fail = (message: string) => {
    discard();
    finish().reject(new Error(message));
    next();
  };

  const listen = (started: Worker) => {
    started.onmessage = ({ data }: MessageEvent<Response>) => {
      // a terminated worker may still have had a reply on its way
      if (started !== worker || data.id !== running?.id) return;
      const done = finish();
      if ("error" in data) done.reject(new Error(data.error));
      else done.resolve(data.result);
      next();
    };
    started.onerror = (event) => {
      if (started === worker && running) fail(event.message || "the analysis worker stopped");
    };
    return started;
  };

  function next(): void {
    if (running) return;
    const job = queue.shift();
    if (!job) return;
    const id = ++lastId;
    const timer = setTimeout(() => fail("the time limit was reached"), timeoutMs);
    running = { ...job, id, timer };
    try {
      worker ??= listen(spawn());
      worker.postMessage({ ...job.job, id } satisfies Request);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }

  const add = <T>(job: Job, live: boolean) =>
    new Promise<T>((resolve, reject) => {
      const waiting: Waiting = { job, live, resolve: resolve as (value: unknown) => void, reject };
      const stale = live ? queue.findIndex((other) => other.live) : -1;
      if (stale >= 0) queue.splice(stale, 1)[0]!.resolve("superseded");
      queue.push(waiting);
      next();
    });

  return {
    scan: (files: SourceFile[], options: AnalyzeOptions = {}, live = false) =>
      add<ScanResult | "superseded">({ kind: "scan", files, options }, live),
    unzip: (bytes: Uint8Array) => add<Upload>({ kind: "unzip", bytes }, false),
    cancel(): void {
      const dropped = queue.splice(0);
      discard();
      if (running) finish().reject(new Error("cancelled"));
      for (const job of dropped) job.reject(new Error("cancelled"));
    },
  };
}

export type Scanner = ReturnType<typeof createScanner>;
