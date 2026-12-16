const IPV6_UNAVAILABLE_CODES = new Set([
  "EAFNOSUPPORT",
  "EADDRNOTAVAIL",
  "ENODEV",
]);

export async function listenOnLoopback<T>(
  options: Bun.Serve.Options<T> & { unix?: never },
  ownedListeners: Bun.Server<T>[] = [],
): Promise<Bun.Server<T>[]> {
  // Resolving "localhost" may bind only ::1. Native clients and the web UI
  // can use either address family, so bind each loopback address explicitly.
  const ipv4 = Bun.serve({ ...options, hostname: "127.0.0.1" });
  ownedListeners.push(ipv4);
  const servers = [ipv4];
  try {
    const ipv6 = Bun.serve({
      ...options,
      port: ipv4.port,
      hostname: "::1",
      ipv6Only: true,
    });
    servers.push(ipv6);
    ownedListeners.push(ipv6);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      IPV6_UNAVAILABLE_CODES.has(error.code)
    ) {
      console.warn("[Server] IPv6 loopback is unavailable; using IPv4 only.");
      return servers;
    }

    // An occupied IPv6 port may belong to another process. Close our owned
    // listener before failing instead of leaving a partially running service;
    // if the stop fails, leave it in ownedListeners so shutdown can retry.
    try {
      await ipv4.stop(true);
      const index = ownedListeners.indexOf(ipv4);
      if (index >= 0) ownedListeners.splice(index, 1);
    } catch (cleanupError) {
      console.error("[Server] Failed to close IPv4 listener:", cleanupError);
    }
    throw error;
  }

  return servers;
}
