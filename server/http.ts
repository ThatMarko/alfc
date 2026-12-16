import path from "node:path";
import { realpath } from "node:fs/promises";
import { BACKEND_PORT } from "./utils/consts";

const LOCALHOST_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PRODUCTION_PORTS = new Set([String(BACKEND_PORT)]);
const DEV_PORTS = new Set([String(BACKEND_PORT), "3000"]);
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  {
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  },
);

function securedTextResponse(
  body: string,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: { ...SECURITY_HEADERS, ...headers },
  });
}
const resolvedFrontendRoots = new Map<string, string>();

function resolveFrontendRoot(frontendDir: string) {
  const key = path.resolve(frontendDir);
  const cached = resolvedFrontendRoots.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  return realpath(key).then((resolved) => {
    resolvedFrontendRoots.set(key, resolved);
    return resolved;
  });
}

function isLoopbackAuthority(parsed: URL): boolean {
  return (
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === "/" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    LOCALHOST_HOSTNAMES.has(parsed.hostname)
  );
}

// Keep source, packaged execution, and the hardware-free integration entrypoint
// on the same HTTP and upgrade boundary. Only index.ts owns privilege checks
// and hardware startup; this handler has no permission bypass or test routes.
export function createHttpHandler({
  frontendDir,
  isDev,
  isReady = () => true,
  isShuttingDown,
}: {
  frontendDir: string;
  isDev: boolean;
  isReady?: () => boolean;
  isShuttingDown: () => boolean;
}) {
  return (request: Request, server: Bun.Server<undefined>) => {
    if (!isReady() || isShuttingDown()) {
      return securedTextResponse("Service Unavailable", 503);
    }
    // A request addressed to another host (DNS rebinding: a hostile name
    // resolving to 127.0.0.1) must not receive the dashboard or a WebSocket
    // upgrade. Browsers always send Host; a missing header is a non-browser
    // client such as the Plasma widget.
    if (!isAllowedHost(request.headers.get("host"))) {
      return securedTextResponse("Forbidden", 403);
    }
    const { pathname } = new URL(request.url);
    const webSocketResponse = handleWebSocketRequest(
      request,
      server,
      isDev,
      pathname,
    );
    if (webSocketResponse !== null) return webSocketResponse;
    if (request.method !== "GET" && request.method !== "HEAD") {
      return securedTextResponse("Method Not Allowed", 405, {
        Allow: "GET, HEAD",
      });
    }
    return isDev
      ? securedTextResponse("Nothing to see here.")
      : serveFrontendAsset(frontendDir, pathname);
  };
}

// null leaves non-WebSocket paths to the static HTTP handler; undefined means
// Bun accepted an upgrade and owns the response.
export function handleWebSocketRequest(
  request: Request,
  server: Pick<Bun.Server<undefined>, "upgrade">,
  isDev = false,
  pathname = new URL(request.url).pathname,
): Response | null | undefined {
  if (pathname !== "/ws" && pathname !== "/ws/") return null;
  if (request.method !== "GET") {
    return securedTextResponse("Method Not Allowed", 405, {
      Allow: "GET",
    });
  }
  const origin = request.headers.get("origin");
  if (!isAllowedWebSocketOrigin(origin, isDev)) {
    console.warn(`[WebSocket] Origin rejected: ${origin}`);
    return securedTextResponse("Forbidden", 403);
  }
  if (server.upgrade(request, { data: undefined })) return undefined;
  return securedTextResponse("WebSocket upgrade failed", 400);
}

export function isAllowedHost(host: string | null): boolean {
  // Browsers always send Host; a missing header means a non-browser client.
  if (host === null) return true;
  if (
    host.includes("/") ||
    host.includes("?") ||
    host.includes("#") ||
    host.includes("\\")
  ) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(`http://${host}`);
  } catch (_) {
    return false;
  }

  // Only the hostname matters here: a request addressed to another host
  // (DNS rebinding: a hostile name resolving to 127.0.0.1) must not
  // receive the dashboard or a WebSocket upgrade. The port is the
  // listener's own port, which tests may override. Userinfo and path/query/hash
  // suffixes in Host are never legitimate, so reject them like the Origin
  // check does.
  return isLoopbackAuthority(parsed);
}

export function isAllowedWebSocketOrigin(
  origin: string | null,
  isDev = false,
): boolean {
  // Native clients (including the Plasma widget) do not send an Origin header.
  if (origin === null) return true;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }

  // The backend listens on 5522; the dev UI runs on 3000. Any other
  // localhost port is another local service, not this dashboard, so it
  // must not drive hardware. An empty port is the scheme default (80/443),
  // which is never the dashboard either.
  const allowedPorts = isDev ? DEV_PORTS : PRODUCTION_PORTS;
  return (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    allowedPorts.has(parsed.port) &&
    isLoopbackAuthority(parsed)
  );
}

export function resolveFrontendPath(
  frontendDir: string,
  pathname: string,
): { filePath: string } | { status: 400 | 403 } {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (_) {
    return { status: 400 };
  }

  if (decoded.includes("\0")) return { status: 400 };
  // URLs use forward slashes. Reject Windows separators on every platform so
  // the same request cannot gain different filesystem meaning after deployment.
  if (decoded.includes("\\")) return { status: 403 };
  if (decoded === "/") decoded = "/index.html";

  // Decode before checking containment: encoded separators must not bypass
  // Windows path normalization, and real filenames may contain spaces/Unicode.
  const root = path.resolve(frontendDir);
  const filePath = path.resolve(root, "." + decoded);
  if (filePath === root || !filePath.startsWith(root + path.sep)) {
    return { status: 403 };
  }

  return { filePath };
}

export async function serveFrontendAsset(
  frontendDir: string,
  pathname: string,
): Promise<Response> {
  const resolved = resolveFrontendPath(frontendDir, pathname);
  if ("status" in resolved) {
    return securedTextResponse(
      resolved.status === 400 ? "Bad Request" : "Forbidden",
      resolved.status,
    );
  }

  let root: string;
  let filePath: string;
  try {
    [root, filePath] = await Promise.all([
      resolveFrontendRoot(frontendDir),
      realpath(resolved.filePath),
    ]);
  } catch (error) {
    const code =
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : undefined;
    // A missing asset and an unresolvable path are both "not found" to the
    // client; a permission failure is forbidden. Anything else (a failing
    // disk, a broken filesystem) is a server error, not a 404.
    if (
      code === "ENOENT" ||
      code === "ENOTDIR" ||
      code === "ENAMETOOLONG" ||
      code === "ELOOP"
    ) {
      return securedTextResponse("Not Found", 404);
    }
    if (code === "EACCES") {
      return securedTextResponse("Forbidden", 403);
    }
    throw error;
  }

  // The installed asset tree is trusted. Still check its real paths so a
  // symlink or Windows junction cannot expose a file outside that tree.
  // Resolve the root too, since a source build directory may itself be linked.
  const relative = path.relative(root, filePath);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  ) {
    return securedTextResponse("Forbidden", 403);
  }

  // A permitted link may change the target's extension. Keep MIME inference
  // based on the requested asset name while opening the checked real path.
  const file = Bun.file(filePath, { type: Bun.file(resolved.filePath).type });
  if (await file.exists()) {
    const headers: Record<string, string> = { ...SECURITY_HEADERS };
    if (file.type) {
      headers["Content-Type"] = file.type;
    }
    if (file.type.toLowerCase().startsWith("text/html")) {
      headers["Cache-Control"] = "no-cache";
    }
    return new Response(file, { headers });
  }
  return securedTextResponse("Not Found", 404);
}
