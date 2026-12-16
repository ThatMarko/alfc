import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import {
  type Args,
  type FanControlActivity,
  MessageToClientKind,
  type MessageToServer,
  MessageToServerKind,
} from "../../common/types";
import {
  parsePowerLimits,
  validateFanTable,
  validateFixedPercentage,
} from "../../common/validation";
import {
  argumentMaximum,
  getMethods,
  managedFanMethods,
  setMethods,
} from "../../common/methods";
import { getCall, setCall, tune } from "../native/index";
import { persistState, state } from "../state/index";
import { applyFixedFan } from "../fan-control/index";
import { isFanWriteError } from "../fan-control/errors";

type Publisher = Pick<Server<unknown>, "publish">;
let servers: readonly Publisher[] = [];
let messageQueue: Promise<void> = Promise.resolve();
let queuedMessages = 0;
let isShuttingDown = false;
const MAX_QUEUED_MESSAGES = 64;
const MAX_BACKPRESSURE_BYTES = 1024 * 1024;
const openSockets = new Set<ServerWebSocket<unknown>>();
const rejectedSockets = new WeakSet<ServerWebSocket<unknown>>();
// One client must not starve the rest: the 64-message queue is shared, so
// cap both the number of connected clients and the pending messages per
// client. A client past its own limit gets BUSY instead of queueing work
// other clients need.
const MAX_CONNECTIONS = 16;
const MAX_QUEUED_PER_SOCKET = 4;
export const RAW_CALL_WAIT_MS = 6_000;
const queuedBySocket = new Map<ServerWebSocket<unknown>, number>();
let backpressureCheck: ReturnType<typeof setTimeout> | undefined;
// Binary WebSocket messages are Buffers by default. Buffer.toString() would
// replace invalid UTF-8 and could execute a corrupted request with a changed ID.
// Keep a BOM in the decoded text so JSON.parse treats binary and text equally.
const binaryMessageDecoder = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

export function startWebSocketShutdown(): Promise<void> {
  isShuttingDown = true;
  openSockets.clear();
  clearBackpressureCheck();
  return messageQueue;
}

function clearBackpressureCheck() {
  if (backpressureCheck !== undefined) clearTimeout(backpressureCheck);
  backpressureCheck = undefined;
}

function forgetSocket(ws: ServerWebSocket<unknown>) {
  openSockets.delete(ws);
  queuedBySocket.delete(ws);
  if (openSockets.size === 0) clearBackpressureCheck();
}

function retireSocket(ws: ServerWebSocket<unknown>) {
  // Remove before terminate: a close callback may run synchronously, or the
  // platform may deliver it later. Neither case should retain the slow peer.
  forgetSocket(ws);
  try {
    if (ws.readyState === WebSocket.OPEN) ws.terminate();
  } catch {
    try {
      ws.terminate();
    } catch {
      /* Socket is already closing or unusable. */
    }
  }
}

function enforceBackpressure(ws: ServerWebSocket<unknown>): boolean {
  try {
    if (ws.readyState !== WebSocket.OPEN) {
      forgetSocket(ws);
      return false;
    }
    if (ws.getBufferedAmount() < MAX_BACKPRESSURE_BYTES) return true;
  } catch (error) {
    console.warn("[WebSocket] Failed to inspect socket state:", error);
    retireSocket(ws);
    return false;
  }
  retireSocket(ws);
  return false;
}

function checkBackpressure() {
  for (const ws of openSockets) enforceBackpressure(ws);
}

function scheduleBackpressureCheck() {
  if (isShuttingDown || openSockets.size === 0) return;
  // Bun corks callbacks and may flush pub/sub after publish() returns. One
  // coalesced check follows the latest output, including a later native flush
  // queued after an earlier check. Keep at most one outstanding timer.
  clearBackpressureCheck();
  backpressureCheck = setTimeout(() => {
    backpressureCheck = undefined;
    checkBackpressure();
  }, 0);
  backpressureCheck.unref();
}

function sendText(ws: ServerWebSocket<unknown>, message: string) {
  if (!enforceBackpressure(ws)) return;
  let status: number;
  try {
    status = ws.send(message);
  } catch (error) {
    console.warn("[WebSocket] Failed to send message:", error);
    retireSocket(ws);
    return;
  }
  // -1 already enqueued this reply: retrying would duplicate it. A dropped
  // reply on an open transport instead needs a reconnect and fresh snapshot.
  if (status === 0) {
    retireSocket(ws);
    return;
  }
  enforceBackpressure(ws);
  scheduleBackpressureCheck();
}

function publish(topic: string, message: string) {
  checkBackpressure();
  for (const server of servers) {
    try {
      server.publish(topic, message, false);
    } catch (error) {
      console.warn("[WebSocket] Failed to publish message:", error);
    }
  }
  checkBackpressure();
  scheduleBackpressureCheck();
}

type MessageMetadata = Partial<
  Pick<MessageToServer, "methodId" | "methodName" | "requestId">
>;

const validMessageToServerKinds = new Set<string>(
  Object.values(MessageToServerKind),
);

const requiredDataKinds = new Set<MessageToServerKind>([
  MessageToServerKind.FixedPercentage,
  MessageToServerKind.DoFixedSpeed,
  MessageToServerKind.FanTable,
  MessageToServerKind.Tune,
  MessageToServerKind.Set,
]);

const fanControlKinds = new Set<MessageToServerKind>([
  MessageToServerKind.FixedPercentage,
  MessageToServerKind.DoFixedSpeed,
  MessageToServerKind.FanTable,
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function waitForNativeCall<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.warn(`[WebSocket] ${label} timed out.`);
      reject(new Error(`${label} timed out`));
    }, RAW_CALL_WAIT_MS);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function isIntegerInRange(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    isFiniteNumber(value) &&
    Number.isInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function isArgsRecord(value: unknown): value is Args {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.values(value).every(
    (entry) => typeof entry === "number" && Number.isFinite(entry),
  );
}

function validateNativeCall(
  payload: MessageToServer,
): { methodId: string; methodName: string; args: Args } | string {
  if (
    typeof payload.methodId !== "string" ||
    !/^(?:0x[\da-f]+|\d+)$/i.test(payload.methodId) ||
    typeof payload.methodName !== "string"
  ) {
    return "get/set require a numeric methodId and a known methodName";
  }
  const methods =
    payload.kind === MessageToServerKind.Get ? getMethods : setMethods;
  const method = Object.hasOwn(methods, payload.methodName)
    ? methods[payload.methodName]
    : undefined;
  if (!method || Number(payload.methodId) !== Number(method.methodId)) {
    return "methodId and methodName must identify the same documented method";
  }
  const args = payload.data === undefined ? {} : payload.data;
  if (!isArgsRecord(args)) {
    return "get/set data must be an argument map";
  }
  if (Object.keys(args).length !== method.inArgs.length) {
    return "arguments must match the documented method signature";
  }
  const orderedArgs: Args = {};
  for (const argument of method.inArgs) {
    const maximum = argumentMaximum(argument.type);
    if (
      !Object.hasOwn(args, argument.name) ||
      !isIntegerInRange(args[argument.name], 0, maximum)
    ) {
      return `${argument.name} must be a ${argument.type} integer`;
    }
    // Linux transports arguments by position, Windows by name. Preserve the
    // canonical signature order independently of JSON property order.
    orderedArgs[argument.name] = args[argument.name] as number;
  }
  return {
    methodId: method.methodId,
    methodName: method.methodName,
    args: orderedArgs,
  };
}

export function setServer(s: Server<unknown>) {
  setServers([s]);
}

export function setServers(listeners: readonly Publisher[]) {
  // One publisher per listener, even if the caller repeats a reference.
  servers = [...new Set(listeners)];
}

export function publishState() {
  if (servers.length === 0) return;
  const message = JSON.stringify({
    kind: MessageToClientKind.State,
    data: state,
  });
  publish("state", message);
}

export function publishActivity(data: FanControlActivity) {
  if (servers.length === 0) return;
  const message = JSON.stringify({
    kind: MessageToClientKind.FanControlActivity,
    data,
  });
  publish("activity", message);
}

function sendState(ws: ServerWebSocket<unknown>) {
  sendText(
    ws,
    JSON.stringify({
      kind: MessageToClientKind.State,
      data: state,
    }),
  );
}

function sendSuccess(
  ws: ServerWebSocket<unknown>,
  payload: MessageToServer,
  data?: unknown,
) {
  sendText(
    ws,
    JSON.stringify({
      ...getMessageMetadata(payload),
      kind: MessageToClientKind.Success,
      data: data !== undefined ? data : payload.data,
    }),
  );
}

async function persistAndPublishState(
  ws: ServerWebSocket<unknown>,
  payload: MessageToServer,
): Promise<void> {
  try {
    await persistState();
  } catch (_) {
    // Hardware has already accepted this configuration. Publish the real
    // active state even when its durable save failed, then tell the caller.
    publishState();
    sendError(
      ws,
      payload,
      "PERSISTENCE_ERROR: Configuration is active but could not be saved",
    );
    return;
  }
  publishState();
  sendSuccess(ws, payload);
}

function getMessageMetadata(payload: unknown): MessageMetadata {
  if (!payload || typeof payload !== "object") {
    return {};
  }

  const maybePayload = payload as Record<string, unknown>;
  const metadata: MessageMetadata = {};

  if (typeof maybePayload.methodId === "string") {
    metadata.methodId = maybePayload.methodId;
  }

  if (typeof maybePayload.methodName === "string") {
    metadata.methodName = maybePayload.methodName;
  }

  if (typeof maybePayload.requestId === "string") {
    metadata.requestId = maybePayload.requestId;
  }

  return metadata;
}

function sendError(
  ws: ServerWebSocket<unknown>,
  payload: unknown,
  errorMessage: string,
) {
  sendText(
    ws,
    JSON.stringify({
      ...getMessageMetadata(payload),
      kind: MessageToClientKind.Error,
      data: errorMessage,
    }),
  );
}

function rejectUnsupportedFeature(
  ws: ServerWebSocket<unknown>,
  payload: unknown,
  message: string,
) {
  sendError(ws, payload, `UNSUPPORTED_FEATURE: ${message}`);
}

function rejectInvalidPayload(
  ws: ServerWebSocket<unknown>,
  payload: unknown,
  message: string,
) {
  sendError(ws, payload, `INVALID_PAYLOAD: ${message}`);
}

function rejectInvalidRange(
  ws: ServerWebSocket<unknown>,
  payload: unknown,
  message: string,
) {
  sendError(ws, payload, `INVALID_RANGE: ${message}`);
}

function restartRequiredCause(error: unknown): Error | undefined {
  const seen = new Set<Error>();
  let cause = error;
  while (cause instanceof Error && !seen.has(cause)) {
    if ("restartRequired" in cause && cause.restartRequired === true)
      return cause;
    seen.add(cause);
    cause = cause.cause;
  }
  return undefined;
}

async function handleMessage(
  ws: ServerWebSocket<unknown>,
  parsedPayload: unknown,
) {
  const maybePayload =
    parsedPayload && typeof parsedPayload === "object"
      ? (parsedPayload as Partial<MessageToServer>)
      : null;
  const payloadKind = maybePayload?.kind;

  if (
    !maybePayload ||
    typeof payloadKind !== "string" ||
    !validMessageToServerKinds.has(payloadKind)
  ) {
    // A JSON object can shadow toString/valueOf, so coercing an arbitrary
    // kind before validation can itself throw and bypass a structured reply.
    const description =
      typeof payloadKind === "string" ? payloadKind : typeof payloadKind;
    console.warn(`[WebSocket] Invalid message: unknown kind "${description}"`);
    sendError(ws, parsedPayload, `UNKNOWN_KIND: ${description}`);
    return;
  }

  const payload = maybePayload as MessageToServer;

  if (
    requiredDataKinds.has(payload.kind) &&
    (payload.data === undefined || payload.data === null)
  ) {
    console.warn(
      `[WebSocket] Invalid message: missing data for "${payload.kind}"`,
    );
    sendError(ws, payload, `MISSING_DATA: ${payload.kind}`);
    return;
  }

  try {
    if (
      fanControlKinds.has(payload.kind) &&
      state.isFanControlAvailable === false
    ) {
      return rejectUnsupportedFeature(
        ws,
        payload,
        "Fan control is not available on this system",
      );
    }

    switch (payload.kind) {
      case MessageToServerKind.RegisterActivitySocket:
        ws.subscribe("activity");
        return;
      case MessageToServerKind.FixedPercentage: {
        const fixedError = validateFixedPercentage(payload.data);
        if (fixedError) {
          return rejectInvalidRange(
            ws,
            payload,
            `fixedpercentage ${fixedError}`,
          );
        }

        const fixedPercentage = payload.data as number;
        if (state.doFixedSpeed) {
          await applyFixedFan(fixedPercentage);
        }
        state.fixedPercentage = fixedPercentage;
        return persistAndPublishState(ws, payload);
      }
      case MessageToServerKind.DoFixedSpeed: {
        if (!isBoolean(payload.data)) {
          return rejectInvalidPayload(
            ws,
            payload,
            "dofixedspeed requires a boolean payload",
          );
        }

        if (payload.data) {
          await applyFixedFan(state.fixedPercentage);
        }
        state.doFixedSpeed = payload.data;
        // Monitoring runs in both modes. Keep its current applied speed when
        // returning to a curve instead of resetting hot fans to the minimum.
        return persistAndPublishState(ws, payload);
      }
      case MessageToServerKind.FanTable: {
        const fanTableData =
          payload.data && typeof payload.data === "object"
            ? (payload.data as { cpu?: unknown; gpu?: unknown })
            : null;
        if (!fanTableData) {
          return rejectInvalidPayload(
            ws,
            payload,
            "fantable requires cpu and gpu fan tables",
          );
        }
        const cpuError = validateFanTable(fanTableData.cpu);
        if (cpuError) {
          return rejectInvalidPayload(
            ws,
            payload,
            `fantable CPU table: ${cpuError}`,
          );
        }
        const gpuError = validateFanTable(fanTableData.gpu);
        if (gpuError) {
          return rejectInvalidPayload(
            ws,
            payload,
            `fantable GPU table: ${gpuError}`,
          );
        }

        state.cpuFanTable = fanTableData.cpu as typeof state.cpuFanTable;
        state.gpuFanTable = fanTableData.gpu as typeof state.gpuFanTable;
        return persistAndPublishState(ws, payload);
      }
      case MessageToServerKind.Tune: {
        if (state.isCpuTuningAvailable === false) {
          return rejectUnsupportedFeature(
            ws,
            payload,
            "CPU tuning is not available on this system",
          );
        }
        const tuneData =
          payload.data && typeof payload.data === "object"
            ? (payload.data as { pl1?: unknown; pl2?: unknown })
            : null;
        if (!tuneData) {
          return rejectInvalidRange(
            ws,
            payload,
            "tune requires pl1/pl2 values",
          );
        }
        const powerLimits = parsePowerLimits(tuneData.pl1, tuneData.pl2);
        if (typeof powerLimits === "string") {
          return rejectInvalidRange(ws, payload, powerLimits);
        }

        await waitForNativeCall(
          tune(powerLimits.pl1, powerLimits.pl2),
          "Native tune call",
        );
        state.pl1 = powerLimits.pl1;
        state.pl2 = powerLimits.pl2;
        return persistAndPublishState(ws, payload);
      }
      case MessageToServerKind.Get: {
        const call = validateNativeCall(payload);
        if (typeof call === "string")
          return rejectInvalidPayload(ws, payload, call);
        const result = await waitForNativeCall(
          getCall(call.methodId, call.methodName, call.args),
          "Native get call",
        );
        if (typeof result === "number" && !Number.isFinite(result)) {
          return sendError(ws, payload, "ACPI_ERROR: Get call failed");
        }
        return sendSuccess(ws, payload, result);
      }
      case MessageToServerKind.Set: {
        const call = validateNativeCall(payload);
        if (typeof call === "string")
          return rejectInvalidPayload(ws, payload, call);
        if (managedFanMethods.has(call.methodName)) {
          return sendError(
            ws,
            payload,
            "MANAGED_FAN_CONTROL: Use the fan mode, percentage, and curve commands",
          );
        }
        if (call.methodName === "SetAIBoostStatus") {
          if (state.isGpuBoostAvailable === false) {
            return rejectUnsupportedFeature(
              ws,
              payload,
              "GPU boost is not available on this system",
            );
          }
          if (call.args.Data !== 0 && call.args.Data !== 1) {
            return rejectInvalidPayload(
              ws,
              payload,
              "SetAIBoostStatus requires Data to be 0 or 1",
            );
          }
        }

        await waitForNativeCall(
          setCall(call.methodId, call.methodName, call.args),
          "Native set call",
        );
        if (call.methodName === "SetAIBoostStatus") {
          state.gpuBoost = call.args.Data === 1;
          return persistAndPublishState(ws, payload);
        }
        return sendSuccess(ws, payload);
      }
      default: {
        const unhandled: never = payload.kind;
        throw new Error(`Unhandled message kind: ${String(unhandled)}`);
      }
    }
  } catch (error) {
    const restartError = restartRequiredCause(error);
    if (restartError) {
      // Native adapters may already include the wire code in their message.
      // Expose one code even when multiple failure wrappers preserved it.
      const detail = restartError.message.replace(
        /^(?:RESTART_REQUIRED:\s*)+/,
        "",
      );
      sendError(ws, payload, `RESTART_REQUIRED: ${detail}`);
      return;
    }
    if (isFanWriteError(error)) {
      sendError(ws, payload, `INTERNAL_ERROR: ${error.message}`);
      return;
    }
    sendError(ws, payload, "INTERNAL_ERROR: An unexpected error occurred");
  }
}

export const websocketHandlers = {
  sendPings: true,
  idleTimeout: 120,
  maxPayloadLength: 64 * 1024,
  backpressureLimit: MAX_BACKPRESSURE_BYTES,
  closeOnBackpressureLimit: true,
  perMessageDeflate: false,

  open(ws: ServerWebSocket<unknown>) {
    console.log("[WebSocket] Client connected");
    try {
      if (isShuttingDown) {
        rejectedSockets.add(ws);
        ws.terminate();
        return;
      }
      if (openSockets.size >= MAX_CONNECTIONS) {
        console.warn("[WebSocket] Connection rejected: too many clients");
        rejectedSockets.add(ws);
        ws.close(1013, "Too many connections");
        return;
      }
      openSockets.add(ws);
      ws.subscribe("state");
      sendState(ws);
    } catch (error) {
      console.warn("[WebSocket] Failed to initialize client:", error);
      rejectedSockets.add(ws);
      retireSocket(ws);
    }
  },

  message(ws: ServerWebSocket<unknown>, message: string | Buffer) {
    if (rejectedSockets.has(ws)) {
      return Promise.resolve();
    }
    let messageString: string;
    try {
      messageString =
        typeof message === "string"
          ? message
          : binaryMessageDecoder.decode(message);
    } catch (_) {
      sendError(ws, null, "INVALID_JSON: Failed to parse message");
      return Promise.resolve();
    }
    if (messageString === "ping") {
      sendText(ws, "pong");
      return Promise.resolve();
    }
    let payload: unknown;
    try {
      payload = JSON.parse(messageString);
    } catch (_) {
      sendError(ws, null, "INVALID_JSON: Failed to parse message");
      return Promise.resolve();
    }
    if (isShuttingDown) {
      sendError(ws, payload, "SHUTTING_DOWN: The server is shutting down");
      return Promise.resolve();
    }
    // Activity subscription is connection setup, independent of hardware
    // commands. A busy queue must not permanently silence a new client.
    if (
      payload !== null &&
      typeof payload === "object" &&
      "kind" in payload &&
      payload.kind === MessageToServerKind.RegisterActivitySocket
    ) {
      try {
        ws.subscribe("activity");
      } catch (error) {
        console.warn("[WebSocket] Failed to subscribe client:", error);
        retireSocket(ws);
      }
      return Promise.resolve();
    }
    if (queuedMessages >= MAX_QUEUED_MESSAGES) {
      sendError(ws, payload, "BUSY: Too many pending requests");
      return Promise.resolve();
    }
    const perSocketQueued = queuedBySocket.get(ws) ?? 0;
    if (perSocketQueued >= MAX_QUEUED_PER_SOCKET) {
      sendError(
        ws,
        payload,
        "BUSY: Too many pending requests from this client",
      );
      return Promise.resolve();
    }
    queuedBySocket.set(ws, perSocketQueued + 1);
    queuedMessages++;
    // One queue across all sockets: an older failed mutation must never
    // roll back or publish over a newer successful mutation from another UI.
    const result = messageQueue
      .then(async () => {
        if (isShuttingDown) {
          sendError(ws, payload, "SHUTTING_DOWN: The server is shutting down");
          return;
        }
        await handleMessage(ws, payload);
      })
      .finally(() => {
        queuedMessages--;
        const remaining = (queuedBySocket.get(ws) ?? 1) - 1;
        if (remaining <= 0) queuedBySocket.delete(ws);
        else queuedBySocket.set(ws, remaining);
      });
    messageQueue = result.catch((error: unknown) => {
      console.warn("[WebSocket] Failed to handle message:", error);
    });
    return messageQueue;
  },

  error(error: Error, ws: ServerWebSocket<unknown>) {
    console.error("[WebSocket] Socket error:", error);
    forgetSocket(ws);
    try {
      if (ws.readyState === WebSocket.CLOSED) return;
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, "Internal server error");
      } else {
        ws.terminate();
      }
    } catch {
      try {
        ws.terminate();
      } catch {
        /* Socket is already unusable. */
      }
    }
  },

  close(ws: ServerWebSocket<unknown>, code: number, reason: string) {
    forgetSocket(ws);
    console.log(
      `[WebSocket] Client disconnected (code: ${code}${reason ? `, reason: ${reason}` : ""})`,
    );
  },
} satisfies WebSocketHandler<unknown>;
