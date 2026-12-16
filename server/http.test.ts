import path from "node:path";
import {
  createHttpHandler,
  handleWebSocketRequest,
  isAllowedHost,
  isAllowedWebSocketOrigin,
  resolveFrontendPath,
} from "./http";

describe("WebSocket origins", () => {
  it.each([
    null,
    "http://localhost:5522",
    "https://127.0.0.1:5522",
    "http://[::1]:5522",
  ])("allows loopback browser and native origins: %s", (origin) => {
    expect(isAllowedWebSocketOrigin(origin)).toBe(true);
  });

  it("allows the dev UI origin only in dev mode", () => {
    expect(isAllowedWebSocketOrigin("http://localhost:3000")).toBe(false);
    expect(isAllowedWebSocketOrigin("http://localhost:3000", true)).toBe(true);
    expect(isAllowedWebSocketOrigin("http://localhost:5522", true)).toBe(true);
  });

  it.each([
    "null",
    "https://localhost.example.com",
    "https://example.com",
    "file:///localhost",
    "http://user:password@localhost:5522",
    "http://localhost/path",
    "http://localhost/?query=true",
    "http://localhost/#fragment",
    "http://localhost:8080",
    "http://localhost",
    "http://localhost:3000",
  ])("rejects non-loopback or malformed origins: %s", (origin) => {
    expect(isAllowedWebSocketOrigin(origin)).toBe(false);
  });
});

describe("Host header", () => {
  it.each([
    null,
    "localhost:5522",
    "127.0.0.1:5522",
    "[::1]:5522",
    "localhost:3000",
    "localhost",
  ])("allows loopback hosts: %s", (host) => {
    expect(isAllowedHost(host)).toBe(true);
  });

  it.each([
    "example.com:5522",
    "evil.com",
    "localhost:5522:5522",
    "user@localhost:5522",
    "user:pass@localhost:5522",
    "localhost/",
    "localhost/path",
    "localhost:5522/path",
    "localhost?query",
    "localhost:5522?q=1",
    "localhost#hash",
    "localhost:5522#frag",
    "localhost\\path",
  ])("rejects other hosts: %s", (host) => {
    expect(isAllowedHost(host)).toBe(false);
  });
});

describe("HTTP handler", () => {
  it("rejects a non-loopback Host header with 403 before serving", async () => {
    const handler = createHttpHandler({
      frontendDir: path.resolve("frontend", "dist"),
      isDev: false,
      isShuttingDown: () => false,
    });
    // Bun's Request does not set Host from the URL at construction time,
    // so the header under test is set explicitly, as a real client sends it.
    const response = await handler(
      new Request("http://localhost:5522/", {
        headers: { host: "evil.com" },
      }),
      undefined as unknown as Bun.Server<undefined>,
    );
    expect(response?.status).toBe(403);
  });

  it("parses request.url only once across HTTP and WebSocket dispatch", async () => {
    const RealURL = globalThis.URL;
    let urlConstructions = 0;
    const CountingURL = new Proxy(RealURL, {
      construct(target, args, newTarget) {
        urlConstructions++;
        return Reflect.construct(target, args, newTarget);
      },
    });
    vi.stubGlobal("URL", CountingURL);
    try {
      const handler = createHttpHandler({
        frontendDir: path.resolve("frontend", "dist"),
        isDev: true,
        isShuttingDown: () => false,
      });
      const request = new Request("http://localhost:5522/index.html");
      urlConstructions = 0;
      const response = await handler(
        request,
        undefined as unknown as Bun.Server<undefined>,
      );
      expect(response?.status).toBe(200);
      expect(urlConstructions).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("HTTP security headers", () => {
  const expected: Record<string, string> = {
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };

  function expectSecured(response: Response | null | undefined) {
    expect(response).toBeInstanceOf(Response);
    const secured = response as Response;
    for (const [name, value] of Object.entries(expected)) {
      expect(secured.headers.get(name)).toBe(value);
    }
  }

  it("applies security headers to availability, host, method, and dev responses", async () => {
    const frontendDir = path.resolve("frontend", "dist");
    const notReady = createHttpHandler({
      frontendDir,
      isDev: false,
      isReady: () => false,
      isShuttingDown: () => false,
    });
    const ready = createHttpHandler({
      frontendDir,
      isDev: false,
      isShuttingDown: () => false,
    });
    const dev = createHttpHandler({
      frontendDir,
      isDev: true,
      isShuttingDown: () => false,
    });
    const request = (url: string, init?: RequestInit) => new Request(url, init);
    const server = undefined as unknown as Bun.Server<undefined>;

    expectSecured(await notReady(request("http://localhost:5522/"), server));
    expectSecured(
      await ready(
        request("http://localhost:5522/", { headers: { host: "evil.com" } }),
        server,
      ),
    );
    expectSecured(
      await ready(
        request("http://localhost:5522/", { method: "POST" }),
        server,
      ),
    );
    expectSecured(await dev(request("http://localhost:5522/"), server));
    expectSecured(
      await ready(request("http://localhost:5522/missing.txt"), server),
    );
  });

  it("applies security headers to WebSocket error responses", () => {
    const noUpgrade = { upgrade: () => false };
    expectSecured(
      handleWebSocketRequest(
        new Request("http://localhost:5522/ws", { method: "POST" }),
        noUpgrade,
      ),
    );
    expectSecured(
      handleWebSocketRequest(
        new Request("http://localhost:5522/ws", {
          headers: { origin: "https://evil.example" },
        }),
        noUpgrade,
      ),
    );
    expectSecured(
      handleWebSocketRequest(
        new Request("http://localhost:5522/ws"),
        noUpgrade,
      ),
    );
  });
});

describe("frontend asset paths", () => {
  const frontendDir = path.resolve("frontend", "dist");

  it("serves the document root and URL-encoded filenames", () => {
    expect(resolveFrontendPath(frontendDir, "/")).toEqual({
      filePath: path.join(frontendDir, "index.html"),
    });
    expect(
      resolveFrontendPath(frontendDir, "/assets/fan%20%CE%B1.svg"),
    ).toEqual({
      filePath: path.join(frontendDir, "assets", "fan α.svg"),
    });
  });

  it.each([
    "/../alfc.config.json",
    "/..%2falfc.config.json",
    "/assets/../..%2fsecret",
    "/..%5csecret",
    "/assets%5c..%5c..%5csecret",
  ])(
    "rejects paths outside the asset directory on Linux and Windows: %s",
    (pathname) => {
      expect(resolveFrontendPath(frontendDir, pathname)).toEqual({
        status: 403,
      });
    },
  );

  it.each(["/%", "/%FF", "/assets/%00.js"])(
    "rejects invalid path encodings before filesystem access: %s",
    (pathname) => {
      expect(resolveFrontendPath(frontendDir, pathname)).toEqual({
        status: 400,
      });
    },
  );
});
