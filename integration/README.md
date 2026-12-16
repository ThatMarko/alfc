# Cross-client production protocol tests

Run on Linux with both IPv4 and IPv6 loopback available. This tier requires
Node.js 24.11 or newer within major 24, the pinned Bun 1.4.5 toolchain, Chromium,
Python 3.12, and `PySide6==6.12.0`. Qt/Plasma editor component tests are a
separate tier; this suite uses Qt's actual widget `BackendConnection.qml` without
loading Plasma.

## Prerequisites

- **Node and Bun:** Node.js 24.11 or newer within major 24 (the project engine
  floor) and Bun 1.4.5.
- **Chromium:** install it with Playwright, including system dependencies on a
  fresh Linux host (`bun x playwright install --with-deps chromium`, or install
  Chromium separately and point `ALFC_CHROMIUM_EXECUTABLE` at the binary).
- **Qt protocol client:** Python 3.12 with `PySide6==6.12.0` in an isolated
  virtual environment. PySide6 wheels need the platform's EGL/GL shared
  libraries; CI installs the Debian/Ubuntu packages `libegl1` and `libgl1`.
- **Environment overrides:** `ALFC_BUN_EXECUTABLE`, `ALFC_QT_PYTHON`, and
  `ALFC_CHROMIUM_EXECUTABLE` select already installed test tools; they are not
  backend settings. `ALFC_QT_PYTHON` is optional only when the default `python3`
  already imports `PySide6==6.12.0`.
- **System Qt tier:** the Omarchy module's system `qmltestrunner` tests are a
  separate tier; see [OMARCHY.md](../OMARCHY.md#automated-and-manual-validation).

## Run the suite

```sh
bun install --frozen-lockfile
bun run --cwd frontend build
python3 -m venv "$HOME/.venvs/alfc-integration"
"$HOME/.venvs/alfc-integration/bin/python" -m pip install PySide6==6.12.0
sudo apt-get install -y libegl1 libgl1 # Debian/Ubuntu example; use distro equivalents
bun x playwright install --with-deps chromium
ALFC_QT_PYTHON="$HOME/.venvs/alfc-integration/bin/python" bun run test:integration
```

The production web client uses backend port 5522, so leave that port free on
both loopback addresses. Do not run this suite alongside a running ALFC service
or other tests that own that port. Artifacts and retained failure traces go in
`integration/test-results/`.

## Fixture and isolation

Each scenario copies the current server and common sources to a disposable
directory, links installed dependencies, and writes its own configuration.
The explicit `protocol-fixture.ts` entrypoint replaces only Linux's ACPI and
CPU-tuning adapters through Bun's test module API. It then runs the unchanged
production native queues, fan-control writes and telemetry, capability failure
reporter, WebSocket handlers, atomic persistence, loopback listeners, and shared
HTTP handler. Control commands travel over the child process's standard input;
there are no test-only network endpoints or production environment switches.
The fixture rejects non-Linux execution before loading native services because
only Linux adapters are substituted. It does not import the elevated production
entrypoint. Production permission and startup ordering checks remain in the
server suites.

## Coverage and limits

The browser runs the built production UI against the real IPv4 listener. A
separate PySide process runs the actual QML transport against IPv6, including
the supported `/ws/` alias. The scenarios verify initial state and subscribed
telemetry, bidirectional state broadcasts, independent browser drafts,
correlated success/error replies, disconnection during an admitted paired fan
write, lost acknowledgement handling without replay, isolated permanent native
channel failures, genuine filesystem persistence failure, and restart loading
only durable settings. Restart also verifies that the persisted fan target is
applied to the fake adapter and runtime failure flags are recomputed. Cleanup
checks both BIOS restoration commands, native cleanup, and natural child-process
exit; a process requiring forced termination fails the suite.

This establishes cross-client production protocol behavior with deterministic
hardware. It does not establish a full Plasma shell session, Windows native
execution, firmware compatibility, physical fan rotation, or measured CPU power.
See [ARCHITECTURE.md](../ARCHITECTURE.md#testing-without-hardware) for the full
test-tier map.
