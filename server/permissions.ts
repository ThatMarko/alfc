import path from "node:path";

const WIN_BUILTIN_ADMINISTRATORS_SID = 26;
const SECURITY_MAX_SID_SIZE = 68;
// Keep temporary FFI backing buffers explicitly GC-rooted across synchronous
// native calls so JSC cannot collect a TypedArray after ptr() extracts its address.
const rootedFfiBuffers = new Set<ArrayBufferView>();

export async function isElevated(): Promise<boolean> {
  if (process.platform !== "win32") return process.getuid?.() === 0;

  const { dlopen, FFIType, ptr } = await import("bun:ffi");
  const advapi32Path = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "Advapi32.dll",
  );
  const library = dlopen(advapi32Path, {
    CreateWellKnownSid: {
      args: [FFIType.i32, FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    CheckTokenMembership: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
  });

  const sid = new Uint8Array(SECURITY_MAX_SID_SIZE);
  const sidSize = new Uint32Array([sid.byteLength]);
  const isMember = new Int32Array(1);
  rootedFfiBuffers.add(sid);
  rootedFfiBuffers.add(sidSize);
  rootedFfiBuffers.add(isMember);

  try {
    const sidPtr = ptr(sid);
    const sidSizePtr = ptr(sidSize);
    const isMemberPtr = ptr(isMember);
    if (
      library.symbols.CreateWellKnownSid(
        WIN_BUILTIN_ADMINISTRATORS_SID,
        null,
        sidPtr,
        sidSizePtr,
      ) === 0
    ) {
      return false;
    }

    // A null token checks the current effective token. A filtered UAC token's
    // deny-only Administrators SID does not count as enabled membership.
    // https://learn.microsoft.com/windows/win32/api/securitybaseapi/nf-securitybaseapi-checktokenmembership
    return (
      library.symbols.CheckTokenMembership(null, sidPtr, isMemberPtr) !== 0 &&
      isMember[0] !== 0
    );
  } finally {
    rootedFfiBuffers.delete(sid);
    rootedFfiBuffers.delete(sidSize);
    rootedFfiBuffers.delete(isMember);
    library.close();
  }
}
