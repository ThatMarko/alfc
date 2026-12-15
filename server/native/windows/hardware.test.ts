import type { HardwareRequest, HardwareResponse } from "./hardware-protocol";

const existsSyncMock = vi.hoisted(() => vi.fn(() => true));

vi.mock("node:fs", () => ({
  existsSync: existsSyncMock,
}));

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage?: (event: MessageEvent<HardwareResponse>) => void;
  onerror?: (event: ErrorEvent) => void;
  requests: HardwareRequest[] = [];
  closeListeners: Array<() => void> = [];
  terminate = vi.fn();
  unref = vi.fn();

  constructor(
    readonly url: string,
    readonly options?: WorkerOptions,
  ) {
    FakeWorker.instances.push(this);
  }

  postMessage(request: HardwareRequest) {
    this.requests.push(request);
  }

  addEventListener(kind: string, listener: () => void) {
    if (kind === "close") this.closeListeners.push(listener);
  }

  close() {
    for (const listener of this.closeListeners) listener();
  }

  respond(response: HardwareResponse) {
    this.onmessage?.({ data: response } as MessageEvent<HardwareResponse>);
  }
}

describe("Windows hardware worker bridge", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    FakeWorker.instances = [];
    existsSyncMock.mockReset();
    existsSyncMock.mockReturnValue(true);
    vi.stubGlobal("Worker", FakeWorker);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("keeps the TypeScript worker path when running production mode from source", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const hardware = await import("./hardware");
    const init = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    expect(worker.url).toContain("/windows/hardware.worker.ts");
    worker.respond({ id: 1, ok: true });
    await init;
  });

  it("lazily owns one worker and correlates numeric and exact large results", async () => {
    const hardware = await import("./hardware");
    expect(FakeWorker.instances).toHaveLength(0);
    const first = hardware.getCall("225", "getCpuTemp");
    const second = hardware.getCall("96", "GetDeepFan");
    const worker = FakeWorker.instances[0]!;
    expect(worker.url).toContain("hardware.worker.ts");
    expect(FakeWorker.instances).toHaveLength(1);
    worker.respond({ id: 2, ok: true, result: "1208925819614629174706175" });
    worker.respond({ id: 1, ok: true, result: 42 });
    await expect(first).resolves.toBe(42);
    await expect(second).resolves.toBe("1208925819614629174706175");
  });

  it("propagates a native rejection without disabling unrelated CPU capabilities", async () => {
    const hardware = await import("./hardware");
    const first = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    worker.respond({ id: 1, ok: false, error: "WMI unavailable" });
    await expect(first).rejects.toThrow("WMI unavailable");
    const tune = hardware.tune(37, 106);
    const cpuWorker = FakeWorker.instances[1]!;
    expect(cpuWorker.requests[0]?.operation).toEqual({
      kind: "tune",
      pl1: 37,
      pl2: 106,
    });
    cpuWorker.respond({ id: 1, ok: true });
    await expect(tune).resolves.toBeUndefined();
  });

  it("permanently fails and terminates a stalled worker without reusing its DLLs", async () => {
    const hardware = await import("./hardware");
    const pending = hardware.setCall("107", "SetFixedFanSpeed", { Data: 100 });
    const rejection = expect(pending).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(5000);
    await rejection;
    expect(FakeWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
    await expect(hardware.getCall("225", "getCpuTemp")).rejects.toThrow(
      "restart ALFC",
    );
    expect(FakeWorker.instances).toHaveLength(1);
    await hardware.wmiCleanup();
    expect(FakeWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
  });

  it("retires a timed-out WMI cleanup without terminating twice", async () => {
    const hardware = await import("./hardware");
    const init = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    worker.respond({ id: 1, ok: true });
    await init;

    const cleanup = hardware.wmiCleanup();
    const rejection = expect(cleanup).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(2000);
    await rejection;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("performs native cleanup on its worker before terminating it", async () => {
    const hardware = await import("./hardware");
    const init = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    worker.respond({ id: 1, ok: true });
    await init;
    const cleanup = hardware.wmiCleanup();
    expect(worker.requests[1]?.operation).toEqual({ kind: "cleanupWmi" });
    expect(worker.terminate).not.toHaveBeenCalled();
    await expect(hardware.getCall("225", "getCpuTemp")).rejects.toThrow(
      "closing",
    );
    worker.respond({ id: 2, ok: true });
    await cleanup;
    await hardware.wmiCleanup();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("isolates a stalled optional CPU worker and retains Native AOT through cleanup", async () => {
    const hardware = await import("./hardware");
    const failed = vi.fn();
    hardware.onHardwareFailure(failed);
    const tune = hardware.tuneInit();
    const rejection = expect(tune).rejects.toMatchObject({
      restartRequired: true,
      channel: "cpuoc",
    });
    const cpuWorker = FakeWorker.instances[0]!;
    const get = hardware.getCall("225", "getCpuTemp");
    const wmiWorker = FakeWorker.instances[1]!;
    wmiWorker.respond({ id: 1, ok: true, result: 42 });
    await expect(get).resolves.toBe(42);
    await vi.advanceTimersByTimeAsync(20_000);
    await rejection;
    expect(failed.mock.calls[0]?.[0]).toBe("cpuoc");
    expect(cpuWorker.terminate).not.toHaveBeenCalled();
    const set = hardware.setCall("107", "SetFixedFanSpeed", { Data: 100 });
    wmiWorker.respond({ id: 2, ok: true });
    await set;
    await hardware.cpuocCleanup();
    expect(cpuWorker.unref).toHaveBeenCalled();
    expect(cpuWorker.terminate).not.toHaveBeenCalled();
    await expect(hardware.tune(37, 106)).rejects.toThrow();
  });

  it("propagates a native WMI deadline as a fatal channel failure before the JS watchdog", async () => {
    const hardware = await import("./hardware");
    const failed = vi.fn();
    hardware.onHardwareFailure(failed);
    const get = hardware.getCall("225", "getCpuTemp");
    const worker = FakeWorker.instances[0]!;
    worker.respond({
      id: 1,
      ok: false,
      error: "WMI provider timed out",
      restartRequired: true,
    });
    await expect(get).rejects.toMatchObject({
      restartRequired: true,
      channel: "wmi",
    });
    expect(failed.mock.calls[0]?.[0]).toBe("wmi");
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("reports an unexpectedly closed idle worker immediately", async () => {
    const hardware = await import("./hardware");
    const failed = vi.fn();
    hardware.onHardwareFailure(failed);
    const init = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    worker.respond({ id: 1, ok: true });
    await init;
    worker.close();
    expect(failed).toHaveBeenCalledWith(
      "wmi",
      expect.objectContaining({ restartRequired: true }),
    );
    await expect(hardware.getCall("225", "getCpuTemp")).rejects.toThrow(
      "exited unexpectedly",
    );
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("poisons the channel when parent postMessage throws", async () => {
    const hardware = await import("./hardware");
    const failed = vi.fn();
    hardware.onHardwareFailure(failed);
    const init = hardware.wmiInit();
    const worker = FakeWorker.instances[0]!;
    worker.respond({ id: 1, ok: true });
    await init;

    vi.spyOn(worker, "postMessage").mockImplementationOnce(() => {
      throw new Error("worker pipe broken");
    });
    await expect(hardware.getCall("225", "getCpuTemp")).rejects.toMatchObject({
      message: expect.stringContaining("worker pipe broken"),
      restartRequired: true,
      channel: "wmi",
    });
    expect(failed).toHaveBeenCalledWith(
      "wmi",
      expect.objectContaining({ restartRequired: true }),
    );
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("allows tuneInit up to 20 seconds before timing out like wmiInit", async () => {
    const hardware = await import("./hardware");
    const pending = hardware.tuneInit();
    const worker = FakeWorker.instances[0]!;
    expect(worker.options).toEqual({ smol: true });
    await vi.advanceTimersByTimeAsync(19_999);
    worker.respond({ id: 1, ok: true });
    await expect(pending).resolves.toBeUndefined();
  });

  it("spawns WMI and CPUOC workers with smol: true", async () => {
    const hardware = await import("./hardware");
    const wmi = hardware.wmiInit();
    const cpu = hardware.tuneInit();
    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances[0]?.options).toEqual({ smol: true });
    expect(FakeWorker.instances[1]?.options).toEqual({ smol: true });
    FakeWorker.instances[0]?.respond({ id: 1, ok: true });
    FakeWorker.instances[1]?.respond({ id: 1, ok: true });
    await Promise.all([wmi, cpu]);
  });

  it("rejects CPU tuning without spawning a worker when CPUOC.dll is absent", async () => {
    existsSyncMock.mockReturnValue(false);
    const hardware = await import("./hardware");
    const failed = vi.fn();
    hardware.onHardwareFailure(failed);

    await expect(hardware.tuneInit()).rejects.toThrow(
      /CPUOC\.dll not found.*CPU tuning is unavailable\./,
    );
    await expect(hardware.tune(37, 106)).rejects.toThrow(
      /CPUOC\.dll not found.*CPU tuning is unavailable\./,
    );
    expect(FakeWorker.instances).toHaveLength(0);
    expect(failed).not.toHaveBeenCalled();

    // WMI still spawns its own worker normally when CPUOC.dll is missing.
    const wmi = hardware.wmiInit();
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]?.options).toEqual({ smol: true });
    FakeWorker.instances[0]?.respond({ id: 1, ok: true });
    await expect(wmi).resolves.toBeUndefined();
  });
});
