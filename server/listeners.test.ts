import { afterEach, describe, expect, it, vi } from "vitest";
import { listenOnLoopback } from "./listeners";

const options = { port: 0, fetch: () => new Response("ok") };

describe("listenOnLoopback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("removes a stopped IPv4 listener from the caller's owned list on rollback", async () => {
    const ipv4 = { stop: vi.fn(async () => {}) };
    const busy = Object.assign(new Error("IPv6 busy"), { code: "EADDRINUSE" });
    vi.spyOn(Bun, "serve")
      .mockReturnValueOnce(ipv4 as unknown as Bun.Server<undefined>)
      .mockImplementationOnce(() => {
        throw busy;
      });
    const owned: Bun.Server<undefined>[] = [];

    await expect(listenOnLoopback(options, owned)).rejects.toBe(busy);
    expect(ipv4.stop).toHaveBeenCalledWith(true);
    expect(owned).toEqual([]);
  });

  it("retains an IPv4 listener for shutdown retry when rollback stop fails", async () => {
    const stopError = new Error("stop failed");
    const ipv4 = {
      stop: vi.fn(() => Promise.reject(stopError)),
    };
    const busy = Object.assign(new Error("IPv6 busy"), { code: "EADDRINUSE" });
    vi.spyOn(Bun, "serve")
      .mockReturnValueOnce(ipv4 as unknown as Bun.Server<undefined>)
      .mockImplementationOnce(() => {
        throw busy;
      });
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const owned: Bun.Server<undefined>[] = [];

    await expect(listenOnLoopback(options, owned)).rejects.toBe(busy);
    expect(owned).toEqual([ipv4]);
    expect(errorLog).toHaveBeenCalledWith(
      "[Server] Failed to close IPv4 listener:",
      stopError,
    );
  });
});
