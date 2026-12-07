import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HardwareRequest, HardwareResponse } from "./hardware-protocol";

const {
  wmiInitMock,
  getCallMock,
  setCallMock,
  wmiCleanupMock,
  tuneInitMock,
  tuneMock,
  cpuocCleanupMock,
} = vi.hoisted(() => ({
  wmiInitMock: vi.fn(),
  getCallMock: vi.fn(),
  setCallMock: vi.fn(),
  wmiCleanupMock: vi.fn(),
  tuneInitMock: vi.fn(),
  tuneMock: vi.fn(),
  cpuocCleanupMock: vi.fn(),
}));

vi.mock("./acpi", () => ({
  wmiInit: wmiInitMock,
  getCall: getCallMock,
  setCall: setCallMock,
  wmiCleanup: wmiCleanupMock,
}));

vi.mock("./cpuoc", () => ({
  tuneInit: tuneInitMock,
  tune: tuneMock,
  cpuocCleanup: cpuocCleanupMock,
}));

type WorkerGlobal = {
  onmessage?: (event: MessageEvent<HardwareRequest>) => void;
  postMessage: ReturnType<typeof vi.fn>;
};

describe("Windows hardware worker", () => {
  const originalSelf = (globalThis as { self?: unknown }).self;
  let mockSelf: WorkerGlobal;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mockSelf = {
      postMessage: vi.fn(),
    };
    (globalThis as { self?: unknown }).self = mockSelf;
  });

  afterEach(() => {
    (globalThis as { self?: unknown }).self = originalSelf;
    vi.restoreAllMocks();
  });

  it("serializes operations and returns success and restartRequired error responses", async () => {
    getCallMock.mockResolvedValueOnce(64);
    const fatal = Object.assign(new Error("rollback failed"), {
      restartRequired: true,
    });
    tuneMock.mockRejectedValueOnce(fatal);

    await import("./hardware.worker");
    mockSelf.onmessage?.({
      data: {
        id: 1,
        operation: {
          kind: "get",
          methodId: "0xe1",
          methodName: "getCpuTemp",
        },
      },
    } as MessageEvent<HardwareRequest>);
    mockSelf.onmessage?.({
      data: {
        id: 2,
        operation: { kind: "tune", pl1: 37, pl2: 106 },
      },
    } as MessageEvent<HardwareRequest>);

    await vi.waitFor(() => {
      expect(mockSelf.postMessage).toHaveBeenCalledTimes(2);
    });

    expect(mockSelf.postMessage.mock.calls.map(([msg]) => msg)).toEqual([
      { id: 1, ok: true, result: 64 },
      {
        id: 2,
        ok: false,
        error: "rollback failed",
        restartRequired: true,
      },
    ] satisfies HardwareResponse[]);
  });

  it("keeps processing queued operations when postMessage throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    getCallMock.mockResolvedValueOnce(50).mockResolvedValueOnce(55);
    mockSelf.postMessage
      .mockImplementationOnce(() => {
        throw new Error("channel closed");
      })
      .mockImplementation(() => undefined);

    await import("./hardware.worker");
    mockSelf.onmessage?.({
      data: {
        id: 10,
        operation: {
          kind: "get",
          methodId: "0xe1",
          methodName: "getCpuTemp",
        },
      },
    } as MessageEvent<HardwareRequest>);
    mockSelf.onmessage?.({
      data: {
        id: 11,
        operation: {
          kind: "get",
          methodId: "0xe1",
          methodName: "getCpuTemp",
        },
      },
    } as MessageEvent<HardwareRequest>);

    await vi.waitFor(() => {
      expect(mockSelf.postMessage).toHaveBeenCalledTimes(2);
    });

    expect(getCallMock).toHaveBeenCalledTimes(2);
    expect(mockSelf.postMessage).toHaveBeenLastCalledWith({
      id: 11,
      ok: true,
      result: 55,
    });
    expect(warn).toHaveBeenCalledWith(
      "[Hardware worker] Failed to post response:",
      expect.any(Error),
    );
  });

  it("dispatches wmiInit, tuneInit, set, cleanupWmi, and plain error responses", async () => {
    wmiInitMock.mockResolvedValueOnce(undefined);
    tuneInitMock.mockResolvedValueOnce(undefined);
    setCallMock.mockRejectedValueOnce(new Error("EC write rejected"));
    wmiCleanupMock.mockReturnValueOnce(undefined);

    await import("./hardware.worker");
    const ops: HardwareRequest[] = [
      { id: 1, operation: { kind: "wmiInit" } },
      { id: 2, operation: { kind: "tuneInit" } },
      {
        id: 3,
        operation: {
          kind: "set",
          methodId: "0x6b",
          methodName: "SetFixedFanSpeed",
          args: { Data: 120 },
        },
      },
      { id: 4, operation: { kind: "cleanupWmi" } },
    ];
    for (const data of ops) {
      mockSelf.onmessage?.({ data } as MessageEvent<HardwareRequest>);
    }

    await vi.waitFor(() => {
      expect(mockSelf.postMessage).toHaveBeenCalledTimes(4);
    });

    expect(wmiInitMock).toHaveBeenCalledOnce();
    expect(tuneInitMock).toHaveBeenCalledOnce();
    expect(setCallMock).toHaveBeenCalledWith("0x6b", "SetFixedFanSpeed", {
      Data: 120,
    });
    expect(wmiCleanupMock).toHaveBeenCalledOnce();
    expect(mockSelf.postMessage.mock.calls.map(([msg]) => msg)).toEqual([
      { id: 1, ok: true, result: undefined },
      { id: 2, ok: true, result: undefined },
      {
        id: 3,
        ok: false,
        error: "EC write rejected",
        restartRequired: false,
      },
      { id: 4, ok: true, result: undefined },
    ] satisfies HardwareResponse[]);
  });

  it("keeps worker modules free of top-level await", () => {
    const hasTopLevelAwait = (node: ts.Node): boolean => {
      if (ts.isAwaitExpression(node)) return true;
      if (
        ts.isFunctionLike(node) ||
        ts.isClassLike(node) ||
        ts.isModuleBlock(node)
      ) {
        return false;
      }
      return ts.forEachChild(node, hasTopLevelAwait) ?? false;
    };

    for (const file of ["acpi.ts", "cpuoc.ts", "hardware.worker.ts"]) {
      const source = readFileSync(path.join(import.meta.dirname, file), "utf8");
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
      expect(
        hasTopLevelAwait(ast),
        `${file} must not use top-level await`,
      ).toBe(false);
    }
  });
});
