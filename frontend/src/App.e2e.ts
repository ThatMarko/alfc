import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import type { MessageToServer, State } from "../../common/types";

const initialState: State = {
  protocolVersion: "1.1",
  cpuFanTable: [
    [40, 15],
    [83, 50],
    [88, 100],
  ],
  gpuFanTable: [
    [40, 15],
    [78, 50],
    [83, 100],
  ],
  doFixedSpeed: false,
  fixedPercentage: 50,
  gpuBoost: true,
  pl1: 37,
  pl2: 106,
  isFanControlAvailable: true,
  isCpuTuningAvailable: true,
  isGpuBoostAvailable: true,
};

async function trackBackendSockets(page: Page) {
  await page.addInitScript(() => {
    const sockets: WebSocket[] = [];
    Object.defineProperty(window, "testBackendSockets", { value: sockets });
    const track = (BrowserWebSocket: typeof WebSocket) =>
      class extends BrowserWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname === "/ws") sockets.push(this);
        }
      };
    // Playwright installs its routed WebSocket constructor through a separate
    // init script; support either initialization order and exclude Vite HMR.
    let browserWebSocket = track(window.WebSocket);
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      get: () => browserWebSocket,
      set: (replacement: typeof WebSocket) => {
        browserWebSocket = track(replacement);
      },
    });
  });
}

async function backend(
  page: Page,
  overrides: Partial<State> = {},
  { stateOnReconnect = true } = {},
) {
  const requests: MessageToServer[] = [];
  const subscriptions: WebSocketRoute[] = [];
  const connections: WebSocketRoute[] = [];
  const errors: string[] = [];
  let state = { ...structuredClone(initialState), ...overrides };
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("https://api.github.com/**", (route) =>
    route.fulfill({ status: 404, body: "{}" }),
  );
  await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
  await page.routeWebSocket(/\/ws$/, (socket) => {
    connections.push(socket);
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as MessageToServer;
      if (message.kind === "registeractivitysocket") subscriptions.push(socket);
      else requests.push(message);
    });
    if (connections.length === 1 || stateOnReconnect)
      socket.send(JSON.stringify({ kind: "state", data: state }));
  });
  const send = (message: object) => {
    const socket = connections.at(-1);
    if (!socket) throw new Error("WebSocket not connected");
    socket.send(JSON.stringify(message));
  };
  const push = (next: Partial<State>) => {
    state = { ...state, ...next };
    send({ kind: "state", data: state });
  };
  await page.goto("/");
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeVisible();
  return { requests, subscriptions, connections, errors, send, push };
}

test("mode follows backend snapshots and only its own response settles a command", async ({
  page,
}) => {
  const server = await backend(page);
  const fixed = page.getByLabel("Fixed fan speed percentage");
  await expect(fixed).toBeEnabled();
  const mode = page.getByRole("button", { name: "Fixed speed", exact: true });
  await mode.click();
  await expect.poll(() => server.requests.length).toBe(1);
  await expect(mode).toBeDisabled();
  server.send({ kind: "success", requestId: "other-client", data: true });
  server.send({
    kind: "error",
    requestId: server.requests[0]?.requestId,
    data: { message: "Malformed error must not settle the request" },
  });
  server.push({ pl1: 45 });
  await expect(mode).toBeDisabled();
  await expect(fixed).toBeDisabled();
  server.send({
    kind: "error",
    requestId: server.requests[0]?.requestId,
    data: "ACPI_ERROR: hardware refused the mode change",
  });
  await expect(mode).toBeEnabled();
  await expect(fixed).toBeEnabled();
  await mode.click();
  await expect.poll(() => server.requests.length).toBe(2);
  server.send({
    kind: "success",
    requestId: server.requests[1]?.requestId,
    data: true,
  });
  server.push({ doFixedSpeed: true });
  await expect(fixed).toBeEnabled();
  await expect(page.getByLabel("CPU temperature for row 1")).toBeEnabled();
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Edit fixed preset" }).click();
  await expect(page).toHaveURL(/#fixed-speed-preset$/);
  await expect(page.locator("#fixed-speed-preset")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(fixed).toBeFocused();
  server.push({ doFixedSpeed: false, gpuBoost: false });
  await expect(fixed).toBeEnabled();
  await expect(mode).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("link", { name: "Edit fan curves" }).click();
  await expect(page).toHaveURL(/#automatic-fan-curves$/);
  await expect(page.locator("#automatic-fan-curves")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("CPU temperature for row 1")).toBeFocused();
  await expect(
    page.getByRole("checkbox", { name: "GPU Boost" }),
  ).not.toBeChecked();
  expect(server.errors).toEqual([]);
});

test("unrelated snapshots preserve drafts and tuning uses correlated acknowledgements", async ({
  page,
}) => {
  const server = await backend(page);
  const pl1 = page.getByLabel("PL1 (W)");
  const temperature = page.getByLabel("CPU temperature for row 1");
  await pl1.fill("62");
  await temperature.fill("41.5");
  await page.getByLabel("CPU fan speed for row 1").fill("17.5");
  server.push({ gpuBoost: false });
  await expect(pl1).toHaveValue("62");
  await expect(temperature).toHaveValue("41.5");
  const tuning = page.locator("form").filter({ has: pl1 });
  await tuning.getByRole("button", { name: "Apply" }).click();
  await expect.poll(() => server.requests.length).toBe(1);
  expect(server.requests[0]).toMatchObject({
    kind: "tune",
    data: { pl1: 62, pl2: 106 },
  });
  await expect(pl1).toBeDisabled();
  server.send({ kind: "success", requestId: "unrelated-tune" });
  await expect(pl1).toBeDisabled();
  server.send({
    kind: "error",
    requestId: server.requests[0]?.requestId,
    data: "INTERNAL_ERROR: tuning failed",
  });
  await expect(pl1).toBeEnabled();
  await expect(pl1).toHaveValue("62");
  server.push({ pl1: 45, pl2: 88 });
  await expect(pl1).toHaveValue("45");
  await expect(temperature).toHaveValue("41.5");
  await page
    .locator("form")
    .filter({ has: temperature })
    .getByRole("button", { name: "Apply" })
    .click();
  await expect.poll(() => server.requests.length).toBe(2);
  expect(server.requests[1]).toMatchObject({
    kind: "fantable",
    data: {
      cpu: [
        [41.5, 17.5],
        [83, 50],
        [88, 100],
      ],
    },
  });
  expect(server.errors).toEqual([]);
});

test("inactive fixed presets and fan curves can be saved without changing modes", async ({
  page,
}) => {
  const server = await backend(page);
  const fixed = page.getByLabel("Fixed fan speed percentage");
  await fixed.fill("65");
  await page
    .locator("form")
    .filter({ has: fixed })
    .getByRole("button", { name: "Apply" })
    .click();
  await expect.poll(() => server.requests.length).toBe(1);
  expect(server.requests[0]).toMatchObject({
    kind: "fixedpercentage",
    data: 65,
  });
  server.push({ fixedPercentage: 65 });
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(
    page.getByRole("button", { name: "Automatic", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  server.push({ doFixedSpeed: true });
  const temperature = page.getByLabel("CPU temperature for row 1");
  await temperature.fill("42");
  await page
    .locator("form")
    .filter({ has: temperature })
    .getByRole("button", { name: "Apply" })
    .click();
  await expect.poll(() => server.requests.length).toBe(2);
  expect(server.requests[1]).toMatchObject({
    kind: "fantable",
    data: {
      cpu: [
        [42, 15],
        [83, 50],
        [88, 100],
      ],
    },
  });
  expect(
    server.requests.some((request) => request.kind === "dofixedspeed"),
  ).toBe(false);
  await expect(
    page.getByRole("button", { name: "Fixed speed", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(server.errors).toEqual([]);
});

test("unavailable hardware cannot be changed through disabled controls", async ({
  page,
}) => {
  const server = await backend(page, {
    isFanControlAvailable: false,
    isCpuTuningAvailable: false,
    isGpuBoostAvailable: false,
  });
  await expect(
    page.getByText("Fan control is not available on this system."),
  ).toBeVisible();
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  await expect(page.getByLabel("CPU temperature for row 1")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Fixed speed", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("PL1 (W)")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "GPU Boost" })).toHaveCount(
    0,
  );
  server.push({
    isFanControlAvailable: true,
    isCpuTuningAvailable: true,
    isGpuBoostAvailable: true,
  });
  await expect(page.getByLabel("CPU temperature for row 1")).toBeEnabled();
  await expect(page.getByLabel("PL1 (W)")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "GPU Boost" })).toBeVisible();
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("fixed speed slider syncs with numeric input and curve previews track live temperature", async ({
  page,
}) => {
  const server = await backend(page);
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 30,
      avgCPUTemp: 62,
      avgGPUTemp: 54,
      target: 30,
      sensorFailure: false,
    },
  });

  await expect(
    page.getByRole("img", {
      name: /CPU fan curve preview: 3 points from 40°C \(15%\) to 88°C \(100%\), current temperature 62°C/,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: /GPU fan curve preview: 3 points from 40°C \(15%\) to 83°C \(100%\), current temperature 54°C/,
    }),
  ).toBeVisible();

  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 120,
      avgGPUTemp: 54,
      target: 100,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByRole("img", {
      name: /CPU fan curve preview: 3 points from 40°C \(15%\) to 88°C \(100%\), current temperature 120°C/,
    }),
  ).toBeVisible();

  const slider = page.getByLabel("Fixed fan speed slider");
  const numeric = page.getByLabel("Fixed fan speed percentage");
  await slider.fill("75");
  await expect(numeric).toHaveValue("75");
  await expect(slider).toHaveAttribute("aria-valuetext", "75%");

  const fixedForm = page.getByRole("form", { name: "Fixed speed preset" });
  await fixedForm.getByRole("button", { name: "Apply" }).click();
  await expect
    .poll(() =>
      server.requests.find((request) => request.kind === "fixedpercentage"),
    )
    .toMatchObject({ kind: "fixedpercentage", data: 75 });
  expect(server.errors).toEqual([]);
});

test("manual reconnect button triggers an immediate reconnection attempt", async ({
  page,
}) => {
  const server = await backend(page);
  server.connections.at(-1)?.close();
  const reconnect = page.getByRole("button", { name: "Reconnect now" });
  await expect(reconnect).toBeVisible();
  const socketsBefore = server.connections.length;
  await reconnect.click();
  await expect
    .poll(() => server.connections.length)
    .toBeGreaterThan(socketsBefore);
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("disconnect preserves drafts and rejection guidance while requiring a fresh snapshot without replaying writes", async ({
  page,
}) => {
  const server = await backend(page, {}, { stateOnReconnect: false });
  const temperature = page.getByLabel("CPU temperature for row 1");
  const pl1 = page.getByLabel("PL1 (W)");
  const mode = page.getByRole("button", { name: "Fixed speed", exact: true });
  await temperature.fill("41.5");
  await pl1.fill("62");
  await mode.click();
  await expect.poll(() => server.requests.length).toBe(1);
  await page.clock.install();
  await server.connections[0]?.close({ code: 1012, reason: "Service restart" });
  await expect(mode).toBeDisabled();
  await expect(temperature).toHaveValue("41.5");
  await expect(pl1).toHaveValue("62");
  await expect(
    page.getByRole("alert").filter({
      hasText: "Connection lost before the server confirmed this request",
    }),
  ).toBeVisible();
  await page.clock.fastForward(1000);
  await expect.poll(() => server.connections.length).toBe(2);
  await expect(mode).toBeDisabled();
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(mode).toBeDisabled();
  server.push({});
  await expect(mode).toBeEnabled();
  await expect(temperature).toHaveValue("41.5");
  await expect(pl1).toHaveValue("62");
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeEnabled();
  expect(server.requests).toHaveLength(1);
  expect(server.errors).toEqual([]);
});

test("a replacement connection requires its own snapshot and ignores retired socket events", async ({
  page,
}) => {
  await trackBackendSockets(page);
  const server = await backend(page, {}, { stateOnReconnect: false });
  const mode = page.getByRole("button", { name: "Fixed speed", exact: true });
  await mode.click();
  await expect.poll(() => server.requests.length).toBe(1);
  await page.clock.install();
  await page.evaluate(() => {
    const socket = (window as Window & { testBackendSockets?: WebSocket[] })
      .testBackendSockets?.[0];
    if (!socket) throw new Error("Original socket missing");
    socket.dispatchEvent(new Event("error"));
  });
  await server.connections[0]?.close({ code: 1012, reason: "Service restart" });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { testBackendSockets?: WebSocket[] })
            .testBackendSockets?.[0]?.readyState,
      ),
    )
    .toBe(3);
  await page.clock.fastForward(1000);
  await expect.poll(() => server.connections.length).toBe(2);
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(mode).toBeDisabled();
  server.push({});
  await expect(mode).toBeEnabled();
  await page.evaluate(() => {
    const socket = (window as Window & { testBackendSockets?: WebSocket[] })
      .testBackendSockets?.[0];
    if (!socket) throw new Error("Original socket missing");
    socket.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          kind: "state",
          data: { protocolVersion: "2.0" },
        }),
      }),
    );
    socket.dispatchEvent(new Event("error"));
    socket.dispatchEvent(new CloseEvent("close", { code: 1000 }));
  });
  await page.clock.fastForward(10001);
  await expect(mode).toBeEnabled();
  await expect(
    page.getByText("incompatible or invalid state", { exact: false }),
  ).toHaveCount(0);
  expect(server.connections).toHaveLength(2);
  expect(server.subscriptions).toEqual(server.connections);
  expect(server.requests).toHaveLength(1);
  expect(server.errors).toEqual([]);
});

test("transport backpressure rejects an unsent command immediately and allows a later retry", async ({
  page,
}) => {
  await trackBackendSockets(page);
  const server = await backend(page);
  await page.evaluate(() => {
    const socket = (
      window as Window & { testBackendSockets?: WebSocket[] }
    ).testBackendSockets?.at(-1);
    if (!socket) throw new Error("Backend socket missing");
    Object.defineProperty(socket, "bufferedAmount", {
      configurable: true,
      get: () => 64 * 1024,
    });
  });
  const mode = page.getByRole("button", { name: "Fixed speed", exact: true });
  await mode.click();
  await expect(page.getByRole("alert")).toContainText("connection is busy");
  await expect(mode).toBeEnabled();
  expect(server.requests).toEqual([]);
  await page.evaluate(() => {
    const socket = (
      window as Window & { testBackendSockets?: WebSocket[] }
    ).testBackendSockets?.at(-1);
    if (!socket) throw new Error("Backend socket missing");
    Object.defineProperty(socket, "bufferedAmount", {
      configurable: true,
      get: () => 0,
    });
  });
  await mode.click();
  await expect.poll(() => server.requests.length).toBe(1);
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(mode).toBeEnabled();
  expect(server.errors).toEqual([]);
});

test("invalid state disables the UI and valid state restores it", async ({
  page,
}) => {
  const server = await backend(page);
  await page.getByRole("button", { name: "Fixed speed", exact: true }).click();
  await expect.poll(() => server.requests.length).toBe(1);
  server.send({
    kind: "state",
    data: { ...initialState, protocolVersion: "2.0" },
  });
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "incompatible or invalid state" }),
  ).toBeVisible();
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  server.push({});
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeVisible();
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 0,
      avgCPUTemp: 0,
      avgGPUTemp: 0,
      target: 0,
      sensorFailure: true,
    },
  });
  await expect(
    page.getByLabel("Fan control status", { exact: true }),
  ).toContainText("0°C");
  await expect(
    page.getByLabel("Fan control status", { exact: true }),
  ).toContainText("0%");
  expect(server.errors).toEqual([]);
});

test("mobile and tablet viewports fit without horizontal overflow", async ({
  page,
}, testInfo) => {
  const server = await backend(page);
  await page.getByRole("button", { name: "Advanced diagnostics" }).click();
  await expect(page.getByLabel("WMI method name")).toBeVisible();

  for (const width of [320, 560, 768, 840]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await expect
      .poll(() =>
        page
          .locator("#root > div")
          .evaluate((element) => element.scrollWidth - element.clientWidth),
      )
      .toBeLessThanOrEqual(0);
  }

  await page.setViewportSize({ width: 320, height: 900 });
  await page.getByRole("radio", { name: "Set", exact: true }).check();
  await page.getByLabel("WMI method name").selectOption("SetLightBar");
  await expect
    .poll(() =>
      page
        .locator("#root > div")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(0);
  await page.addStyleTag({
    content: "#root > div::-webkit-scrollbar { width: 16px; height: 16px; }",
  });
  await expect
    .poll(() =>
      page
        .locator("#root > div")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(0);
  await page.locator("#root > div").evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("mobile-ui.png") });
  await page.getByLabel("WMI method name").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("mobile-raw-ui.png") });
  expect(server.errors).toEqual([]);
});

test("raw diagnostics preserve large results, filter methods, and cannot bypass managed fan state", async ({
  page,
}) => {
  const server = await backend(page);
  await page.getByRole("button", { name: "Advanced diagnostics" }).click();
  await page.getByLabel("Filter methods").fill("DeepFan");
  await page.getByLabel("WMI method name").selectOption("GetDeepFan");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => server.requests.length).toBe(1);
  server.send({
    kind: "success",
    requestId: server.requests[0]?.requestId,
    data: "1208925819614629174706175",
  });
  await expect(page.getByLabel("WMI command output")).toHaveValue(
    /1208925819614629174706175 \(0xffffffffffffffffffff\)/,
  );
  await page.getByLabel("Filter methods").fill("");
  await page.getByRole("radio", { name: "Set", exact: true }).check();
  await expect(
    page.getByText(/Caution: Set commands write directly to laptop firmware/),
  ).toBeVisible();
  await page.getByLabel("WMI method name").selectOption("SetFixedFanSpeed");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("This fan setting is managed by the backend.", {
      exact: false,
    }),
  ).toBeVisible();
  expect(server.requests).toHaveLength(1);
  expect(server.errors).toEqual([]);
});

test("filtering out the selected raw method clears the selection and disables Run", async ({
  page,
}) => {
  const server = await backend(page);
  await page.getByRole("button", { name: "Advanced diagnostics" }).click();
  const filter = page.getByLabel("Filter methods");
  const select = page.getByLabel("WMI method name");
  const run = page.getByRole("button", { name: "Run", exact: true });
  await filter.fill("CheckBIOSMode");
  await select.selectOption("CheckBIOSMode");
  await expect(run).toBeEnabled();
  await expect(
    page.getByText("CheckBIOSMode", { exact: true }).first(),
  ).toBeVisible();
  await filter.fill("Fan");
  await expect(select).toHaveValue("");
  await expect(run).toBeDisabled();
  await expect(
    page
      .locator(".raw-method-meta")
      .getByText("CheckBIOSMode", { exact: true }),
  ).toHaveCount(0);
  expect(server.errors).toEqual([]);
});

test("raw diagnostics shows inline validation and clears it when corrected", async ({
  page,
}) => {
  const server = await backend(page);
  await page.getByRole("button", { name: "Advanced diagnostics" }).click();
  await page.getByLabel("WMI method name").selectOption("GetLightBar");
  const input = page.getByLabel(/Index/);
  const run = page.getByRole("button", { name: "Run", exact: true });
  await input.fill("999");
  await expect(run).toBeDisabled();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAttribute(
    "aria-describedby",
    /raw-arg-Index-error/,
  );
  await expect(
    page.getByText("Must be a whole number from 0 to 255.", { exact: true }),
  ).toBeVisible();
  await input.fill("1");
  await expect(input).not.toHaveAttribute("aria-invalid");
  await expect(run).toBeEnabled();
  await expect(
    page.getByText("Must be a whole number from 0 to 255.", { exact: true }),
  ).toHaveCount(0);
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("stale telemetry is marked until fresh data arrives and restart guidance persists", async ({
  page,
}) => {
  await page.clock.install();
  const server = await backend(page);
  const activity = {
    appliedSpeed: 25,
    avgCPUTemp: 52,
    avgGPUTemp: 43,
    target: 30,
    sensorFailure: false,
  };
  server.send({ kind: "fancontrolactivity", data: activity });
  const status = page.getByLabel("Fan control status", { exact: true });
  await expect(status).toContainText("52°C");
  await expect(status).toContainText("Ramping up toward target");
  await page.clock.fastForward(10001);
  await expect(
    page.getByText(
      "Telemetry is stale. The backend has not sent readings for 10 seconds.",
    ),
  ).toBeVisible();
  await expect(status).toContainText("Stale (10s)");
  await page.clock.fastForward(2000);
  await expect(
    page.getByRole("alert").filter({
      hasText:
        "Telemetry is stale. The backend has not sent readings for 10 seconds.",
    }),
  ).toBeVisible();
  await expect(status).toContainText("Stale (12s)");
  server.send({
    kind: "fancontrolactivity",
    data: { ...activity, avgCPUTemp: 53 },
  });
  await expect(status).toContainText("53°C");
  server.push({ restartRequired: true, isCpuTuningAvailable: false });
  await expect(
    page.getByText(
      "A native service stopped responding. Restart ALFC to restore unavailable features.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Fixed speed", exact: true }),
  ).toBeEnabled();
  expect(server.errors).toEqual([]);
});

test("a missing initial activity stream expires despite settings broadcasts and resets on reconnect", async ({
  page,
}) => {
  await page.clock.install();
  const server = await backend(page);
  const status = page.getByLabel("Fan control status", { exact: true });
  await expect(status).toContainText("Waiting for readings");
  await page.clock.fastForward(9000);
  server.push({ pl1: 45 });
  await expect(page.getByLabel("PL1 (W)")).toHaveValue("45");
  await page.clock.fastForward(1001);
  await expect(status).toContainText("Telemetry is stale");

  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: null,
      avgCPUTemp: 52,
      avgGPUTemp: 43,
      target: 30,
      sensorFailure: false,
    },
  });
  await expect(status).toContainText("Unconfirmed");
  await expect(status).not.toContainText("Telemetry is stale");
  await server.connections[0]?.close({ code: 1012, reason: "Service restart" });
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  await page.clock.fastForward(1000);
  await expect.poll(() => server.connections.length).toBe(2);
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeEnabled();
  await expect(status).toContainText("Waiting for readings");
  await expect(status).not.toContainText("Unconfirmed");
  await expect(status).not.toContainText("Telemetry is stale");

  server.push({ isFanControlAvailable: false });
  await expect(status).toContainText("Unavailable");
  await expect(status).not.toContainText("Telemetry is stale");
  await page.clock.fastForward(20000);
  server.push({ pl1: 47 });
  await expect(status).not.toContainText("Telemetry is stale");
  server.push({ isFanControlAvailable: true });
  await expect(status).toContainText("Waiting for readings");
  await expect(status).not.toContainText("Telemetry is stale");
  await page.clock.fastForward(9000);
  server.push({ pl1: 48 });
  server.connections.at(-1)?.send("pong");
  await expect(page.getByLabel("PL1 (W)")).toHaveValue("48");
  await expect(status).not.toContainText("Telemetry is stale");
  server.send({
    kind: "state",
    data: { ...initialState, protocolVersion: "2.0" },
  });
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  server.push({ pl1: 49 });
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeEnabled();
  await page.clock.fastForward(1001);
  await expect(status).toContainText("Telemetry is stale");
  expect(server.errors).toEqual([]);
});

test("updates to another field in a form preserve independent drafts", async ({
  page,
}) => {
  const server = await backend(page);
  const pl1 = page.getByLabel("PL1 (W)");
  const cpuTemperature = page.getByLabel("CPU temperature for row 1");
  await pl1.fill("62");
  await cpuTemperature.fill("41.5");
  server.push({
    pl2: 120,
    gpuFanTable: [
      [45, 20],
      [80, 100],
    ],
  });
  await expect(pl1).toHaveValue("62");
  await expect(page.getByLabel("PL2 (W)")).toHaveValue("120");
  await expect(cpuTemperature).toHaveValue("41.5");
  await expect(page.getByLabel("GPU temperature for row 1")).toHaveValue("45");
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("fan row controls cannot insert duplicate floating-point temperatures", async ({
  page,
}) => {
  const server = await backend(page, {
    cpuFanTable: [
      [0, 15],
      [Number.MIN_VALUE, 50],
      [88, 100],
    ],
  });
  await expect(
    page.getByRole("button", { name: "Add CPU row before row 2", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", {
      name: "Add row: append CPU fan curve row",
      exact: true,
    })
    .click();
  await expect(page.getByLabel("CPU temperature for row 4")).toHaveValue("89");
  await page
    .getByRole("button", { name: "Add CPU row before row 4", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Add CPU row before row 5", exact: true }),
  ).toBeFocused();
  const originalRow = page.getByLabel("CPU temperature for row 5");
  await expect(originalRow).toHaveValue("89");
  await originalRow.fill("90");
  await expect(
    page.getByRole("button", {
      name: "Add row: append CPU fan curve row",
      exact: true,
    }),
  ).toBeDisabled();
  await originalRow.fill("2");
  await expect(originalRow).toBeFocused();
  await expect(originalRow).toHaveValue("2");
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("removing a fan curve row keeps keyboard focus in the remaining curve", async ({
  page,
}) => {
  const server = await backend(page);
  const gpuTemperature = page.getByLabel("GPU temperature for row 1");
  await gpuTemperature.fill("42.5");
  await page
    .getByRole("button", { name: "Remove CPU row 2", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const nextTemperature = page.getByLabel("CPU temperature for row 2");
  await expect(nextTemperature).toHaveValue("88");
  await expect(nextTemperature).toBeFocused();
  await nextTemperature.fill("89");
  await page
    .getByRole("button", { name: "Remove CPU row 2", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("CPU temperature for row 1")).toBeFocused();
  await expect(page.getByLabel("CPU temperature for row 2")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Remove CPU row 1", exact: true }),
  ).toBeDisabled();
  await expect(gpuTemperature).toHaveValue("42.5");
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("a server without request correlation is rejected before writes are enabled", async ({
  page,
}) => {
  const server = await backend(page);
  server.push({ protocolVersion: "1.0" });
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "incompatible or invalid state" }),
  ).toBeVisible();
  await expect(page.getByLabel("Fixed fan speed percentage")).toBeDisabled();
  server.push({ protocolVersion: "1.1" });
  await expect(
    page.getByRole("button", { name: "Fixed speed", exact: true }),
  ).toBeEnabled();
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("information tooltips are keyboard accessible, associated and dismissible", async ({
  page,
}) => {
  const server = await backend(page);
  const trigger = page.getByRole("button", {
    name: "About fan control status",
    exact: true,
  });
  await trigger.focus();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("Both fans use the same target speed");
  await expect(trigger).toHaveAttribute(
    "aria-describedby",
    (await tooltip.getAttribute("id")) ?? "",
  );
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  expect(server.errors).toEqual([]);
});

test("unknown GPU capability cannot advertise or enable GPU boost writes", async ({
  page,
}) => {
  const server = await backend(page, { isGpuBoostAvailable: undefined });
  await expect(page.getByRole("checkbox", { name: "GPU Boost" })).toHaveCount(
    0,
  );
  await page
    .getByRole("button", { name: "Advanced diagnostics", exact: true })
    .click();
  await page.getByRole("radio", { name: "Set", exact: true }).check();
  await page.getByLabel("WMI method name").selectOption("SetAIBoostStatus");
  await page.getByLabel("Data (uint8)", { exact: true }).fill("1");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("GPU boost is not available on this system.", {
      exact: true,
    }),
  ).toBeVisible();
  server.push({ isGpuBoostAvailable: true });
  await expect(page.getByRole("checkbox", { name: "GPU Boost" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Data (uint8)", { exact: true }).fill("2");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByLabel("Data (uint8)", { exact: true }),
  ).toHaveAttribute("max", "1");
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("keyboard submissions restore focus after confirmation without stealing focus from another form", async ({
  page,
}) => {
  const server = await backend(page);
  const fixed = page.getByLabel("Fixed fan speed percentage");
  const apply = page
    .getByRole("form", { name: "Fixed speed preset" })
    .getByRole("button", { name: "Apply" });
  await fixed.fill("61");
  await fixed.press("Enter");
  await expect.poll(() => server.requests.length).toBe(1);
  server.push({ fixedPercentage: 61 });
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(fixed).toBeEnabled();
  await expect(fixed).toBeFocused();
  await expect(apply).toBeDisabled();

  // Completing a separate operation must respect a user's new focus target.
  await fixed.fill("62");
  await fixed.press("Enter");
  await expect.poll(() => server.requests.length).toBe(2);
  const pl1 = page.getByLabel("PL1 (W)");
  await pl1.focus();
  server.push({ fixedPercentage: 62 });
  server.send({ kind: "success", requestId: server.requests[1]?.requestId });
  await expect(fixed).toBeEnabled();
  await expect(pl1).toBeFocused();

  // Tuning submits from its input and must also keep its keyboard position
  // after an error re-enables the fieldset.
  await pl1.fill("47");
  await pl1.press("Enter");
  await expect.poll(() => server.requests.length).toBe(3);
  server.send({
    kind: "error",
    requestId: server.requests[2]?.requestId,
    data: "Power limit could not be confirmed.",
  });
  await expect(pl1).toBeEnabled();
  await expect(pl1).toBeFocused();
  await expect(
    page.getByText("Power limit could not be confirmed."),
  ).toBeVisible();

  // Both forms can be pending together. The older completion cannot reclaim
  // focus after navigation to the newer form, even while its field is disabled.
  await fixed.fill("63");
  await fixed.press("Enter");
  await expect.poll(() => server.requests.length).toBe(4);
  await pl1.fill("48");
  await pl1.press("Enter");
  await expect.poll(() => server.requests.length).toBe(5);
  server.push({ fixedPercentage: 63 });
  server.send({ kind: "success", requestId: server.requests[3]?.requestId });
  await expect(fixed).toBeEnabled();
  await expect(page.locator("body")).toBeFocused();
  server.send({ kind: "success", requestId: server.requests[4]?.requestId });
  await expect(pl1).toBeEnabled();
  await expect(pl1).toBeFocused();
  expect(server.errors).toEqual([]);
});

test("keyboard mode changes retain focus after success or error without resending the selected mode", async ({
  page,
}) => {
  const server = await backend(page);
  const fixedMode = page.getByRole("button", {
    name: "Fixed speed",
    exact: true,
  });
  const autoMode = page.getByRole("button", { name: "Automatic", exact: true });
  await fixedMode.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => server.requests.length).toBe(1);
  await expect(fixedMode).toBeDisabled();
  await expect(autoMode).toBeDisabled();
  server.push({ doFixedSpeed: true });
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(fixedMode).toHaveAttribute("aria-pressed", "true");
  await expect(fixedMode).toBeFocused();
  await fixedMode.press("Enter");
  await fixedMode.press("Space");
  await autoMode.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => server.requests.length).toBe(2);
  expect(server.requests[1]).toMatchObject({
    kind: "dofixedspeed",
    data: false,
  });
  await expect(autoMode).toBeDisabled();
  server.send({
    kind: "error",
    requestId: server.requests[1]?.requestId,
    data: "ACPI_ERROR: mode change rejected",
  });
  await expect(autoMode).toBeEnabled();
  await expect(autoMode).toBeFocused();
  await expect(fixedMode).toHaveAttribute("aria-pressed", "true");
  expect(server.requests.map((request) => request.data)).toEqual([true, false]);
  expect(server.errors).toEqual([]);
});

test("fan curve add-row controls disable at sixteen rows and re-enable after removal", async ({
  page,
}) => {
  const sixteen: [number, number][] = Array.from({ length: 16 }, (_, index) => [
    index * 6,
    Math.min(100, index * 7),
  ]);
  const server = await backend(page, { cpuFanTable: sixteen });
  const append = page.getByRole("button", {
    name: "Add row: append CPU fan curve row",
  });
  const insertSecond = page.getByRole("button", {
    name: "Add CPU row before row 2",
  });
  const insertLast = page.getByRole("button", {
    name: "Add CPU row before row 16",
  });
  await expect(append).toBeDisabled();
  await expect(insertSecond).toBeDisabled();
  await expect(insertLast).toBeDisabled();
  await page.getByRole("button", { name: "Remove CPU row 16" }).click();
  await expect(append).toBeEnabled();
  await expect(insertSecond).toBeEnabled();
  expect(server.errors).toEqual([]);
});

test("critical temperature override latches across 95°C to <90°C hysteresis in the status panel", async ({
  page,
}) => {
  const server = await backend(page, {
    doFixedSpeed: true,
    fixedPercentage: 40,
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 96,
      avgGPUTemp: 70,
      target: 100,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByText(
      "Critical temperature reached (≥95°C). Fans are commanded to 100% emergency speed.",
    ),
  ).toBeVisible();

  // Stays latched while between 90°C and 94.9°C.
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 92,
      avgGPUTemp: 70,
      target: 100,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByText(
      "Critical thermal override active until temperatures drop below 90°C. Fans remain at 100% emergency speed.",
    ),
  ).toBeVisible();

  // Releases below 90°C and shows ramping down cue when applied > target.
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 88,
      avgGPUTemp: 70,
      target: 40,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByText(/Critical (temperature|thermal override)/),
  ).toHaveCount(0);
  await expect(
    page.getByText(/Ramping down toward target \(cool-down waits ~60s\)/),
  ).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("fractional normal target near 100% is not reported as a critical override", async ({
  page,
}) => {
  const server = await backend(page, {
    cpuFanTable: [
      [40, 15],
      [88, 99.6],
    ],
    gpuFanTable: [
      [40, 15],
      [83, 99.6],
    ],
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 99.6,
      avgCPUTemp: 90,
      avgGPUTemp: 70,
      target: 99.6,
      sensorFailure: false,
    },
  });
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await expect(page.getByText("Current target")).toBeVisible();
  await expect(
    page.getByText(/Critical (temperature|thermal override)/),
  ).toHaveCount(0);
  expect(server.errors).toEqual([]);
});

test("state changes do not infer a critical override from older activity", async ({
  page,
}) => {
  const server = await backend(page, {
    cpuFanTable: [
      [40, 15],
      [90, 100],
    ],
    gpuFanTable: [
      [40, 15],
      [90, 100],
    ],
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 92,
      avgGPUTemp: 70,
      target: 100,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByText(/Critical (temperature|thermal override)/),
  ).toHaveCount(0);
  server.push({
    cpuFanTable: [
      [40, 15],
      [90, 85],
    ],
    gpuFanTable: [
      [40, 15],
      [90, 85],
    ],
  });
  await expect(page.getByLabel("CPU temperature for row 2")).toHaveValue("90");
  await expect(
    page.getByText(/Critical (temperature|thermal override)/),
  ).toHaveCount(0);
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 85,
      avgCPUTemp: 92,
      avgGPUTemp: 70,
      target: 85,
      sensorFailure: false,
    },
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 92,
      avgGPUTemp: 70,
      target: 100,
      sensorFailure: false,
    },
  });
  await expect(
    page.getByText(
      "Critical thermal override active until temperatures drop below 90°C. Fans remain at 100% emergency speed.",
    ),
  ).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("sensor failure alert names the fail-hot policy", async ({ page }) => {
  const server = await backend(page);
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 80,
      avgCPUTemp: 60,
      avgGPUTemp: 55,
      target: 80,
      sensorFailure: true,
    },
  });
  await expect(page.getByText(/fail-hot/)).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("sensor failure alert describes retained speed in nonzero fixed mode", async ({
  page,
}) => {
  const server = await backend(page, {
    doFixedSpeed: true,
    fixedPercentage: 25,
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 25,
      avgCPUTemp: 60,
      avgGPUTemp: 55,
      target: 25,
      sensorFailure: true,
    },
  });
  await expect(
    page.getByText(/Fixed mode retains your configured fan speed/),
  ).toBeVisible();

  // If a critical thermal emergency is latched during sensor failure, the
  // backend overrides the fixed preset to 100% and must not claim it is retained.
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 100,
      avgCPUTemp: 60,
      avgGPUTemp: 55,
      target: 100,
      sensorFailure: true,
    },
  });
  await expect(page.getByText(/fail-hot/)).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("clearing a saved zero fan-table field enables Reload", async ({
  page,
}) => {
  const server = await backend(page, {
    cpuFanTable: [
      [0, 0],
      [88, 100],
    ],
  });
  const curves = page.getByRole("form", { name: "Automatic fan curves" });
  const temperature = page.getByLabel("CPU temperature for row 1");
  const reload = curves.getByRole("button", { name: "Reload" });
  await expect(reload).toBeDisabled();
  await temperature.fill("");
  await expect(reload).toBeEnabled();
  await reload.click();
  await expect(temperature).toHaveValue("0");
  await expect(reload).toBeDisabled();

  // Clearing the last row temperature also disables Append so it cannot insert 1°C.
  const lastTemp = page.getByLabel("CPU temperature for row 2");
  const append = page.getByRole("button", {
    name: "Add row: append CPU fan curve row",
    exact: true,
  });
  await expect(append).toBeEnabled();
  await lastTemp.fill("");
  await expect(append).toBeDisabled();
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("reset, reload, and row-cap actions keep keyboard focus inside the form", async ({
  page,
}) => {
  const fifteen: [number, number][] = Array.from({ length: 15 }, (_, index) => [
    index * 6,
    Math.min(100, index * 7),
  ]);
  const server = await backend(page, { cpuFanTable: fifteen });
  const fixed = page.getByLabel("Fixed fan speed percentage");
  const fixedForm = page.getByRole("form", { name: "Fixed speed preset" });
  await fixed.fill("61");
  const fixedReset = fixedForm.getByRole("button", { name: "Reset" });
  await fixedReset.focus();
  await page.keyboard.press("Enter");
  await expect(fixed).toHaveValue("50");
  await expect(fixed).toBeFocused();
  await expect(fixedReset).toBeDisabled();

  const pl1 = page.getByLabel("PL1 (W)");
  const tuning = page.locator("form").filter({ has: pl1 });
  await pl1.fill("47");
  const tuningReset = tuning.getByRole("button", { name: "Reset" });
  await tuningReset.focus();
  await page.keyboard.press("Enter");
  await expect(pl1).toHaveValue("37");
  await expect(pl1).toBeFocused();
  await expect(tuningReset).toBeDisabled();

  const curves = page.getByRole("form", { name: "Automatic fan curves" });
  const temperature = page.getByLabel("CPU temperature for row 1", {
    exact: true,
  });
  await temperature.fill("42");
  const reload = curves.getByRole("button", { name: "Reload" });
  await reload.focus();
  await page.keyboard.press("Enter");
  await expect(temperature).toHaveValue("0");
  await expect(temperature).toBeFocused();
  await expect(reload).toBeDisabled();

  const append = curves.getByRole("button", {
    name: "Add row: append CPU fan curve row",
    exact: true,
  });
  await append.click();
  await expect(
    page.getByLabel("CPU temperature for row 16", { exact: true }),
  ).toBeFocused();
  await expect(append).toBeDisabled();
  expect(server.errors).toEqual([]);
});

test("focus returns to the disabled control after reconnect and capability recovery", async ({
  page,
}) => {
  const server = await backend(page);
  const fixed = page.getByLabel("Fixed fan speed percentage");
  await fixed.focus();
  await server.connections.at(-1)?.close({ code: 1012, reason: "restart" });
  await expect(fixed).toBeDisabled();
  await expect(page.getByText("Reconnecting", { exact: true })).toBeVisible();
  await expect(fixed).toBeEnabled();
  await expect(fixed).toBeFocused();

  const pl1 = page.getByLabel("PL1 (W)");
  await pl1.focus();
  server.push({ isCpuTuningAvailable: false });
  await expect(
    page.getByText("CPU Tuning is not available.", { exact: false }),
  ).toBeVisible();
  server.push({ isCpuTuningAvailable: true });
  await expect(pl1).toBeEnabled();
  await expect(pl1).toBeFocused();

  await fixed.focus();
  server.push({ isFanControlAvailable: false });
  await expect(fixed).toBeDisabled();
  server.push({ isFanControlAvailable: true });
  await expect(fixed).toBeEnabled();
  await expect(fixed).toBeFocused();
  expect(server.errors).toEqual([]);
});

test("fan controls include visible labels in accessible names", async ({
  page,
}) => {
  await backend(page);
  await expect(
    page.getByRole("spinbutton", {
      name: "Fan target (%) — fixed fan speed percentage",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("slider", {
      name: "Fan target (%) — fixed fan speed slider",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Add row: append CPU fan curve row",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Add row: append GPU fan curve row",
      exact: true,
    }),
  ).toBeVisible();
});

test("append-row hints explain negative and above-maximum temperatures", async ({
  page,
}) => {
  await backend(page);
  const lastTemperature = page.getByLabel("CPU temperature for row 3");
  const append = page.getByRole("button", {
    name: "Add row: append CPU fan curve row",
    exact: true,
  });
  await lastTemperature.fill("-5");
  await expect(append).toBeDisabled();
  await expect(append).toHaveAttribute("aria-describedby", "cpu-append-hint");
  await expect(page.locator("#cpu-append-hint")).toHaveText(
    "Enter a last temperature from 0 to 90°C to append a row.",
  );
  await lastTemperature.fill("95");
  await expect(page.locator("#cpu-append-hint")).toHaveText(
    "Lower the last temperature below 90°C to append a row.",
  );
  await lastTemperature.fill("90");
  await expect(page.locator("#cpu-append-hint")).toHaveText(
    "Last row is already at 90°C.",
  );
});

test("sensor failure copy waits for fresh activity after a settings change", async ({
  page,
}) => {
  const server = await backend(page, {
    doFixedSpeed: true,
    fixedPercentage: 25,
  });
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 25,
      avgCPUTemp: 60,
      avgGPUTemp: 55,
      target: 25,
      sensorFailure: true,
    },
  });
  await expect(
    page.getByText(/Fixed mode retains your configured fan speed/),
  ).toBeVisible();
  server.push({ fixedPercentage: 50 });
  await expect(
    page.getByText(/waiting for updated sensor-failure telemetry/i),
  ).toBeVisible();
  await expect(
    page.getByText(/Fixed mode retains your configured fan speed/),
  ).toHaveCount(0);
  await expect(page.getByText(/fail-hot/)).toHaveCount(0);
  server.send({
    kind: "fancontrolactivity",
    data: {
      appliedSpeed: 50,
      avgCPUTemp: 60,
      avgGPUTemp: 55,
      target: 50,
      sensorFailure: true,
    },
  });
  await expect(
    page.getByText(/Fixed mode retains your configured fan speed/),
  ).toBeVisible();
  expect(server.errors).toEqual([]);
});

test("reloading fan curves discards unsaved edits", async ({ page }) => {
  const server = await backend(page);
  const curves = page.getByRole("form", { name: "Automatic fan curves" });
  const temperature = page.getByLabel("CPU temperature for row 1");
  const reload = curves.getByRole("button", { name: "Reload" });
  await expect(reload).toBeDisabled();
  await temperature.fill("41.5");
  await expect(reload).toBeEnabled();
  await reload.click();
  await expect(temperature).toHaveValue("40");
  await expect(reload).toBeDisabled();
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("cpu tuning helper states the exact power limits and focuses invalid inputs on submit", async ({
  page,
}) => {
  const server = await backend(page);
  await expect(
    page.getByText(
      "PL1 from 15 to 115 W and PL2 from 15 to 150 W, with PL1 no higher than PL2.",
    ),
  ).toBeVisible();
  const tuning = page.getByRole("region", { name: "CPU power limits" });
  const pl1 = tuning.getByLabel("PL1 (W)");
  const pl2 = tuning.getByLabel("PL2 (W)");
  await pl1.fill("100");
  await pl2.fill("80");
  await expect(tuning.getByText("Unsaved")).toBeVisible();
  await tuning.getByRole("button", { name: "Apply" }).click();
  await expect(pl1).toBeFocused();
  await expect(
    tuning.getByText(
      "PL1 must be a whole number from 15 to 115 watts and PL2 from 15 to 150 watts, with PL1 no higher than PL2.",
    ),
  ).toBeVisible();
  await tuning.getByRole("button", { name: "Reset" }).click();
  await expect(pl1).toHaveValue("37");
  await expect(pl2).toHaveValue("106");
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("invalid curve and fixed-speed drafts show inline validation and focus invalid inputs on submit", async ({
  page,
}) => {
  const server = await backend(page);
  const curves = page.getByRole("form", { name: "Automatic fan curves" });
  const cpuTempRow2 = page.getByLabel("CPU temperature for row 2");
  await cpuTempRow2.fill("35");
  await expect(cpuTempRow2).toHaveAttribute("aria-invalid", "true");
  await expect(
    curves.getByText(/Row 2: temperature must be higher than the previous row/),
  ).toBeVisible();
  await expect(
    curves.getByText(/Draft points are incomplete or out of order/),
  ).toBeVisible();
  await curves.getByRole("button", { name: "Apply" }).click();
  await expect(cpuTempRow2).toBeFocused();
  await curves.getByRole("button", { name: "Reload" }).click();
  await expect(cpuTempRow2).toHaveValue("83");
  await cpuTempRow2.fill("95");
  await expect(cpuTempRow2).toHaveAttribute("aria-invalid", "true");
  await expect(
    curves.getByText(/Row 2: temperature must be between 0 and 90/),
  ).toBeVisible();
  await curves.getByRole("button", { name: "Reload" }).click();
  await expect(cpuTempRow2).toHaveValue("83");

  const cpuSpeedRow2 = page.getByLabel("CPU fan speed for row 2");
  await cpuSpeedRow2.fill("10");
  await expect(cpuSpeedRow2).toHaveAttribute("aria-invalid", "true");
  await expect(
    curves.getByText(/Row 2: fan speed must not decrease as temperature rises/),
  ).toBeVisible();
  await curves.getByRole("button", { name: "Apply" }).click();
  await expect(cpuSpeedRow2).toBeFocused();
  await curves.getByRole("button", { name: "Reload" }).click();
  await expect(cpuSpeedRow2).toHaveValue("50");

  const fixedForm = page.getByRole("form", { name: "Fixed speed preset" });
  const fixedInput = page.getByLabel("Fixed fan speed percentage");
  const fixedSlider = page.getByLabel("Fixed fan speed slider");
  await fixedInput.fill("");
  await expect(fixedSlider).toHaveValue("50");
  await expect(fixedInput).toHaveAttribute("aria-invalid", "true");
  await expect(fixedForm.getByText("Unsaved")).toBeVisible();
  await fixedForm.getByRole("button", { name: "Apply" }).click();
  await expect(fixedInput).toBeFocused();

  await fixedInput.fill("0");
  await expect(
    fixedForm.getByText(
      /0% stops both fans only while healthy temperatures are confirmed/,
    ),
  ).toBeVisible();
  await fixedForm.getByRole("button", { name: "75%", exact: true }).click();
  await expect(fixedInput).toHaveValue("75");
  await fixedForm.getByRole("button", { name: "Reset" }).click();
  await expect(fixedInput).toHaveValue("50");
  await expect(fixedForm.getByRole("button", { name: "Apply" })).toBeDisabled();
  expect(server.requests).toEqual([]);
  expect(server.errors).toEqual([]);
});

test("GPU Boost toggle sends a minimal SetAIBoostStatus payload and updates status", async ({
  page,
}) => {
  const server = await backend(page);
  const toggle = page.getByRole("checkbox", { name: "GPU Boost" });
  const region = page.getByRole("region", { name: "GPU boost settings" });
  await expect(toggle).toBeChecked();
  await expect(region).toContainText("Enabled by the server.");

  await toggle.click();
  await expect.poll(() => server.requests.length).toBe(1);
  expect(server.requests[0]).toEqual({
    kind: "set",
    methodId: "129",
    methodName: "SetAIBoostStatus",
    data: { Data: 0 },
    requestId: expect.any(String),
  });
  await expect(toggle).toBeDisabled();
  await expect(region).toContainText("Confirming change…");

  server.push({ gpuBoost: false });
  server.send({ kind: "success", requestId: server.requests[0]?.requestId });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await expect(region).toContainText("Disabled by the server.");
  expect(server.errors).toEqual([]);
});
