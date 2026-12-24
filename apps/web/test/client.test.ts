import type { ScanResult } from "@sca/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createScanner } from "../src/worker/client.ts";
import type { Request, Response } from "../src/worker/protocol.ts";

class FakeWorker {
  sent: Request[] = [];
  terminated = false;
  onmessage: ((event: { data: Response }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  postMessage(request: Request) {
    this.sent.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  reply(at = this.sent.length - 1, result = { marker: this.sent[at]!.id } as unknown as ScanResult) {
    this.onmessage!({ data: { id: this.sent[at]!.id, result } });
  }
}

let workers: FakeWorker[];
const scanner = (timeoutMs?: number) =>
  createScanner(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  }, timeoutMs);
const file = (path: string) => [{ path, content: "" }];
const sentPaths = () =>
  workers.flatMap((w) => w.sent.map((r) => (r.kind === "scan" ? r.files[0]!.path : r.kind)));

beforeEach(() => {
  workers = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("scanner", () => {
  it("runs one job at a time and keeps only the newest waiting live one", async () => {
    const s = scanner();
    const first = s.scan(file("1"), {}, true);
    const second = s.scan(file("2"), {}, true);
    const third = s.scan(file("3"), {}, true);
    await expect(second).resolves.toBe("superseded");
    expect(sentPaths()).toEqual(["1"]);
    workers[0]!.reply();
    await expect(first).resolves.toBeDefined();
    workers[0]!.reply();
    await expect(third).resolves.toBeDefined();
    expect(sentPaths()).toEqual(["1", "3"]);
  });

  it("never lets a live job supersede a waiting scan or unzip", async () => {
    const s = scanner();
    s.scan(file("1"));
    const scan = s.scan(file("2"));
    const unzip = s.unzip(new Uint8Array());
    s.scan(file("3"), {}, true);
    workers[0]!.reply();
    workers[0]!.reply();
    workers[0]!.reply();
    workers[0]!.reply();
    await expect(scan).resolves.not.toBe("superseded");
    await expect(unzip).resolves.toBeDefined();
    expect(sentPaths()).toEqual(["1", "2", "unzip", "3"]);
  });

  it("gives up after the time limit, then works again in a new worker", async () => {
    const s = scanner(1000);
    const slow = expect(s.scan(file("1"))).rejects.toThrow("time limit");
    const next = s.scan(file("2"));
    await vi.advanceTimersByTimeAsync(1000);
    await slow;
    expect(workers[0]!.terminated).toBe(true);
    workers[1]!.reply();
    await expect(next).resolves.toBeDefined();
  });

  it("ignores a late reply", async () => {
    const s = scanner(1000);
    const slow = expect(s.scan(file("1"))).rejects.toThrow();
    const next = s.scan(file("2"));
    await vi.advanceTimersByTimeAsync(1000);
    await slow;
    workers[0]!.reply(0);
    workers[1]!.reply(0, { marker: "new" } as unknown as ScanResult);
    await expect(next).resolves.toEqual({ marker: "new" });
  });

  it("rejects what the worker reports, and a crash, and carries on", async () => {
    const s = scanner();
    const reported = s.scan(file("1"));
    workers[0]!.onmessage!({ data: { id: workers[0]!.sent[0]!.id, error: "boom" } });
    await expect(reported).rejects.toThrow("boom");
    const crashed = s.scan(file("2"));
    workers[0]!.onerror!({ message: "out of memory" });
    await expect(crashed).rejects.toThrow("out of memory");
    const after = s.scan(file("3"));
    workers[1]!.reply();
    await expect(after).resolves.toBeDefined();
  });

  it("cancel stops the running job and everything waiting", async () => {
    const s = scanner();
    const running = expect(s.scan(file("1"))).rejects.toThrow("cancelled");
    const waiting = expect(s.scan(file("2"))).rejects.toThrow("cancelled");
    s.cancel();
    await running;
    await waiting;
    expect(workers[0]!.terminated).toBe(true);
    expect(sentPaths()).toEqual(["1"]);
  });
});
