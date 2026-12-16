import QtQuick
import QtTest
import QtWebSockets
import "./module" as Alfc
import "./module/Protocol.js" as Protocol

Item {
    id: fixture
    width: 640
    height: 480

    property var peers: []
    property var handlers: []
    property int subscriptions: 0
    property int writes: 0
    property int connections: 0
    property bool autoState: true
    property bool replyPings: true
    // run_tests.py supplies an ephemeral real TCP peer that sends no handshake.
    readonly property string silentEndpoint: "@ALFC_SILENT_HANDSHAKE_ENDPOINT@"

    function snapshot() {
        return { protocolVersion: "1.1", cpuFanTable: [[40,30],[90,100]],
            gpuFanTable: [[40,30],[90,100]], doFixedSpeed: false,
            fixedPercentage: 50, gpuBoost: false, pl1: 37, pl2: 106,
            isFanControlAvailable: true, isGpuBoostAvailable: true,
            isCpuTuningAvailable: true }
    }
    function activity() {
        return { avgCPUTemp: 51, avgGPUTemp: 63, appliedSpeed: 35, target: 40 }
    }
    function push(peer, kind, data) { peer.sendTextMessage(JSON.stringify({ kind: kind, data: data })) }
    function lastPeer() { return peers[peers.length - 1] }
    function endpoint() { return String(server.url).replace(/\/?$/, "/ws") }

    WebSocketServer {
        id: server
        host: "127.0.0.1"
        port: 0
        listen: true
        accept: true
        onClientConnected: function(peer) {
            fixture.peers = fixture.peers.concat([peer])
            fixture.connections += 1
            fixture.handlers = fixture.handlers.concat([handler.createObject(fixture, { peer: peer })])
            if (fixture.autoState) fixture.push(peer, "state", fixture.snapshot())
        }
    }
    Component {
        id: handler
        Connections {
            required property var peer
            target: peer
            function onTextMessageReceived(message) {
                if (message === "ping") {
                    if (fixture.replyPings) peer.sendTextMessage("pong")
                    return
                }
                const payload = JSON.parse(message)
                if (payload.kind === "registeractivitysocket") fixture.subscriptions += 1
                else fixture.writes += 1
            }
        }
    }
    Component { id: backendComponent; Alfc.Backend {} }
    Component { id: widgetComponent; Alfc.Widget {} }

    TestCase {
        id: tests
        name: "OmarchyStatus"
        when: windowShown
        property var backend: null
        property var extra: null
        property var launched: []

        function init() {
            fixture.autoState = true
            fixture.replyPings = true
            fixture.subscriptions = 0
            fixture.connections = 0
            fixture.writes = 0
            launched = []
            server.listen = true
            server.accept = true
            backend = createTemporaryObject(backendComponent, fixture, { serverUrl: fixture.endpoint() })
            verify(backend !== null)
            tryCompare(backend, "ready", true)
            tryCompare(fixture, "subscriptions", 1)
        }
        function cleanup() {
            if (backend) backend.destroy()
            if (extra) extra.destroy()
            backend = null
            extra = null
            wait(10)
            compare(fixture.writes, 0)
            for (const connection of fixture.handlers) connection.destroy()
            for (const peer of fixture.peers) peer.active = false
            fixture.handlers = []
            fixture.peers = []
        }
        function test_initialWaitingAndTelemetry() {
            compare(backend.status, "waiting")
            compare(backend.activity, null)
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            compare(backend.activity.appliedSpeed, 35)
            backend.activityAt -= backend.staleTimeout
            backend.expectedSince -= backend.staleTimeout
            backend.tick()
            compare(backend.status, "stale")
        }
        function test_stateAndPongsNeverRefreshTelemetry() {
            const expected = backend.expectedSince
            backend.expectedSince -= backend.staleTimeout
            const expired = backend.expectedSince
            fixture.push(fixture.lastPeer(), "state", fixture.snapshot())
            fixture.lastPeer().sendTextMessage("pong")
            fixture.push(fixture.lastPeer(), "fancontrolactivity", { avgCPUTemp: null })
            wait(30)
            backend.tick()
            verify(expected > expired)
            compare(backend.expectedSince, expired)
            compare(backend.status, "stale")
            compare(backend.activity, null)
        }
        function test_invalidBoundaryAndRecovery() {
            fixture.lastPeer().sendTextMessage("invalid json")
            fixture.lastPeer().sendTextMessage("[]")
            fixture.push(fixture.lastPeer(), "state", { protocolVersion: "2.0" })
            tryCompare(backend, "status", "protocol")
            verify(!backend.ready)
            fixture.push(fixture.lastPeer(), "state", fixture.snapshot())
            tryCompare(backend, "ready", true)
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            fixture.push(fixture.lastPeer(), "fancontrolactivity", { avgCPUTemp: "<b>bad</b>" })
            const oversized = fixture.snapshot()
            oversized.fixedPercentage = 99
            oversized.padding = "x".repeat(backend.maximumMessageCodeUnits)
            verify(Protocol.isState(oversized))
            const previousPong = backend.pongAt
            wait(1)
            fixture.push(fixture.lastPeer(), "state", oversized)
            // WebSocket text messages are ordered. Observe the following pong
            // before asserting rejection, even on a slow component runner.
            fixture.lastPeer().sendTextMessage("pong")
            tryVerify(function() { return backend.pongAt > previousPong })
            compare(backend.status, "online")
            compare(backend.activity.avgCPUTemp, 51)
            compare(backend.state.fixedPercentage, 50)
        }
        function test_protocolErrorAfterReadyStartsNewSnapshotGrace() {
            const peer = fixture.lastPeer()
            const subscriptions = fixture.subscriptions
            backend.openedAt -= backend.snapshotTimeout * 2
            fixture.push(peer, "state", { protocolVersion: "2.0" })
            tryCompare(backend, "status", "protocol")
            verify(!backend.ready)
            const firstDeadline = backend.openedAt
            verify(Math.abs(firstDeadline - Date.now()) < 1000)
            backend.tick()
            verify(!backend.reconnectPending)
            wait(20)
            fixture.push(peer, "state", { protocolVersion: "2.0" })
            const previousPong = backend.pongAt
            peer.sendTextMessage("pong")
            tryVerify(function() { return backend.pongAt > previousPong })
            compare(backend.openedAt, firstDeadline)
            verify(!backend.reconnectPending)
            fixture.push(peer, "state", fixture.snapshot())
            tryCompare(backend, "ready", true)
            compare(backend.status, "waiting")
            fixture.push(peer, "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            compare(fixture.subscriptions, subscriptions)
        }
        function test_largeValidProductionSnapshot() {
            const state = fixture.snapshot()
            state.gpuFanTable = [[40,15],[83,100]]
            state.gpuBoost = true
            state.fixedPercentage = 67
            // A valid 16-point CPU curve: non-decreasing speeds, reaching
            // 100% by 90°C. The old 6,110-entry table is invalid under the
            // current fan-table rules, so it can no longer stand in for a
            // large payload.
            state.cpuFanTable = []
            for (let index = 0; index < 16; index++)
                state.cpuFanTable.push([index * 6, Math.min(100, index * 7)])
            // The state envelope exceeds the 64 KiB inbound-request cap only
            // through additive forward-compatible fields: protocol 1.x state
            // may gain fields, and isState ignores unknown ones by design.
            // This padding stands in for those fields at a fixed total size.
            const targetLength = 65734
            const unpadded = JSON.stringify({kind: "state", data: state})
            state.padding = "x".repeat(targetLength - unpadded.length - ",\"padding\":\"\"".length)
            verify(Protocol.isState(state))
            // A valid curve request (at most 16 points per table) is far
            // below the 64 KiB inbound cap; the cap binds invalid or
            // oversized requests, not state responses.
            const request = JSON.stringify({kind: "fantable",
                data: {cpu: state.cpuFanTable, gpu: state.gpuFanTable}})
            const utf8Bytes = encodeURIComponent(request).replace(/%[A-F0-9]{2}/g, "x").length
            verify(utf8Bytes < 65536)
            const snapshot = JSON.stringify({kind: "state", data: state})
            compare(snapshot.length, targetLength)
            verify(snapshot.length < backend.maximumMessageCodeUnits)
            fixture.lastPeer().sendTextMessage(snapshot)
            tryVerify(function() { return backend.state.cpuFanTable.length === 16 })
            compare(backend.state.fixedPercentage, 67)
            verify(backend.ready)
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
        }
        function test_failuresAreDistinctFromZero() {
            const packet = fixture.activity()
            packet.appliedSpeed = 0
            fixture.push(fixture.lastPeer(), "fancontrolactivity", packet)
            tryCompare(backend, "status", "online")
            packet.appliedSpeed = null
            fixture.push(fixture.lastPeer(), "fancontrolactivity", packet)
            tryCompare(backend, "status", "unconfirmed")
            packet.sensorFailure = true
            fixture.push(fixture.lastPeer(), "fancontrolactivity", packet)
            tryCompare(backend, "status", "sensors")
            backend.activityAt -= backend.staleTimeout
            backend.expectedSince -= backend.staleTimeout
            backend.tick()
            compare(backend.status, "stale")
        }
        function test_capabilityLossAndRestart() {
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            const state = fixture.snapshot()
            state.isFanControlAvailable = false
            fixture.push(fixture.lastPeer(), "state", state)
            tryCompare(backend, "status", "unavailable")
            compare(backend.expectedSince, 0)
            verify(!backend.currentActivity)
            state.restartRequired = true
            fixture.push(fixture.lastPeer(), "state", state)
            tryCompare(backend, "status", "restart")
            fixture.push(fixture.lastPeer(), "state", fixture.snapshot())
            tryCompare(backend, "status", "waiting")
            verify(!backend.currentActivity)
            verify(!backend.stale)
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
        }
        function test_disconnectRestartAndNoReplay() {
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            fixture.lastPeer().active = false
            tryCompare(backend, "ready", false)
            compare(backend.activity, null)
            tryCompare(backend, "ready", true, 4000)
            tryCompare(fixture, "subscriptions", 2)
            compare(backend.status, "waiting")
            fixture.lastPeer().active = false
            tryCompare(fixture, "subscriptions", 3, 4000)
            compare(fixture.writes, 0)
        }
        function test_backendAbsentThenLateStartup() {
            server.accept = false
            backend.reconnect()
            tryCompare(backend, "reconnectDelay", 2000)
            verify(!backend.ready)
            verify(backend.reconnectDelay <= 30000)
            server.accept = true
            tryCompare(backend, "ready", true, 4000)
            tryCompare(fixture, "subscriptions", 2)
            compare(backend.reconnectDelay, 1000)
        }
        function test_sleepResumeRetiresOldSession() {
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(backend, "status", "online")
            backend.previousTick -= backend.heartbeatTimeout + 1
            backend.tick()
            verify(!backend.ready)
            compare(backend.activity, null)
            tryCompare(fixture, "subscriptions", 2, 4000)
            compare(backend.status, "waiting")
        }
        function test_missingPongsReconnect() {
            fixture.replyPings = false
            backend.pongAt -= backend.heartbeatTimeout + 1
            backend.tick()
            verify(!backend.ready)
            tryCompare(fixture, "subscriptions", 2, 4000)
        }
        function test_missingSnapshotReconnect() {
            fixture.autoState = false
            backend.reconnect()
            tryCompare(fixture, "subscriptions", 2, 4000)
            verify(!backend.ready)
            compare(backend.reconnectDelay, 2000)
            backend.openedAt -= backend.snapshotTimeout + 1
            backend.tick()
            fixture.autoState = true
            tryCompare(fixture, "subscriptions", 3, 5000)
            tryCompare(backend, "ready", true, 4000)
            compare(backend.reconnectDelay, 1000)
        }
        function test_silentHandshakeReconnectsAndRecovers_data() {
            return [{ tag: "deadline", clockJump: false }, { tag: "clock-jump", clockJump: true }]
        }
        function test_silentHandshakeReconnectsAndRecovers(data) {
            backend.snapshotTimeout = data.clockJump ? 10000 : 100
            backend.serverUrl = fixture.silentEndpoint
            // Exercise repeated attempts against the real silent TCP peer,
            // rather than returning to a valid endpoint after one timeout.
            // Qt 6.12 can retain Connecting across the second activation.
            const expectedDelays = [2000, 4000]
            for (let attempt = 0; attempt < 2; attempt++) {
                tryCompare(backend, "reconnectPending", false, 4000)
                verify(!backend.ready)
                verify(backend.connectingAt > 0)
                verify(backend.previousTick > 0)
                compare(backend.reconnectDelay, expectedDelays[attempt])
                if (data.clockJump) {
                    backend.previousTick = Date.now() + 1000
                    backend.tick()
                }
                tryCompare(backend, "reconnectPending", true, 2000)
                compare(backend.reconnectDelay, expectedDelays[attempt])
            }
            backend.serverUrl = fixture.endpoint()
            tryCompare(backend, "ready", true, 4000)
            compare(backend.status, "waiting")
            compare(backend.reconnectDelay, 1000)
        }
        function test_twoClientsAndDestruction() {
            extra = createTemporaryObject(backendComponent, fixture, { serverUrl: fixture.endpoint() })
            verify(extra !== null)
            tryCompare(extra, "ready", true)
            tryCompare(fixture, "subscriptions", 2)
            for (const peer of fixture.peers) fixture.push(peer, "fancontrolactivity", fixture.activity())
            tryCompare(extra, "status", "online")
            tryCompare(backend, "status", "online")
            const previousPeer = fixture.lastPeer()
            extra.destroy()
            extra = null
            tryCompare(previousPeer, "status", WebSocket.Closed)
            const count = fixture.connections
            wait(1200)
            compare(fixture.connections, count)
            verify(backend.ready)
        }
        function test_endpointValidation_data() {
            return [
                { tag: "remote", url: "ws://example.com:5522/ws" },
                { tag: "credentials", url: "ws://user@localhost:5522/ws" },
                { tag: "shell", url: "ws://localhost:5522/ws;touch bad" },
                { tag: "newline", url: "ws://localhost:5522/ws\n" },
                { tag: "query", url: "ws://localhost:5522/ws?x=1" }
            ]
        }
        function test_endpointValidation(data) {
            backend.serverUrl = data.url
            compare(backend.validEndpoint, false)
            compare(backend.status, "configuration")
            verify(!backend.reconnectPending)
        }
        function test_widgetTooltipNotesCriticalTemperatureOverride() {
            // Instantiate with an invalid external endpoint so the widget never
            // opens port 5522 (which may be held by a running backend), then
            // point its internal connection at the ephemeral fixture server.
            const widget = createTemporaryObject(widgetComponent, fixture, {
                width: 200, height: 28,
                settings: { serverUrl: "ws://invalid.example:5522/ws" }
            })
            verify(widget !== null)
            tests.extra = widget
            const beforeConnections = fixture.connections
            widget.connection.serverUrl = fixture.endpoint()
            tryCompare(widget.connection, "ready", true)
            tryCompare(fixture, "connections", beforeConnections + 1)
            fixture.push(fixture.lastPeer(), "fancontrolactivity", {
                avgCPUTemp: 96, avgGPUTemp: 70, appliedSpeed: 100, target: 100
            })
            tryCompare(widget.connection, "status", "online")
            verify(widget.tooltipText.indexOf("Critical temperature") >= 0)
            verify(widget.tooltipText.indexOf("100% emergency speed") >= 0)
            verify(widget.tooltipText.indexOf("Mode: Automatic") >= 0)

            fixture.push(fixture.lastPeer(), "state", {
                protocolVersion: "1.1",
                cpuFanTable: [[40, 20], [90, 90]],
                gpuFanTable: [[40, 20], [90, 90]],
                fixedPercentage: 55,
                doFixedSpeed: true,
                gpuBoost: false,
                pl1: 45,
                pl2: 65,
                isFanControlAvailable: true
            })
            fixture.push(fixture.lastPeer(), "fancontrolactivity", {
                avgCPUTemp: 96, avgGPUTemp: 72, appliedSpeed: null, target: 100
            })
            tryCompare(widget.connection, "status", "unconfirmed")
            verify(widget.tooltipText.indexOf("Mode: Fixed 55%") >= 0)
            verify(widget.tooltipText.indexOf("Critical temperature") >= 0)
            verify(widget.tooltipText.indexOf("requesting 100% emergency target (unconfirmed)") >= 0)
            verify(widget.tooltipText.indexOf("fans at 100% emergency speed") < 0)
            verify(widget.tooltipText.indexOf("latest fan write could not be confirmed") >= 0)

            fixture.push(fixture.lastPeer(), "fancontrolactivity", {
                avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 100, target: 100, sensorFailure: true
            })
            tryCompare(widget.connection, "status", "sensors")
            verify(widget.tooltipText.indexOf("Last acknowledged fan command 100% (target 100%)") >= 0)
        }

        function test_widgetLaunchKeyboardLayoutAndEscaping() {
            extra = createTemporaryObject(widgetComponent, fixture, {
                width: 200, height: 28,
                openUrl: function(url) { tests.launched = tests.launched.concat([url]); return true }
            })
            verify(extra !== null)
            extra.forceActiveFocus()
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Space)
            compare(launched.length, 2)
            compare(launched[0], "http://127.0.0.1:5522/")
            extra.settings = { serverUrl: "ws://[::1]:5522/ws/" }
            compare(extra.webUrl, "http://[::1]:5522/")
            extra.settings = { serverUrl: "ws://localhost:5522/ws;$(touch bad)<b>" }
            compare(extra.supportedEndpoint, false)
            compare(extra.connection.status, "configuration")
            verify(extra.tooltipText.indexOf("<b>") < 0)
            compare(extra.webUrl, "http://127.0.0.1:5522/")
            extra.bar = { vertical: true, barSize: 28, foreground: "white", fontFamily: "monospace",
                hideTooltip: function(_target) {}, showTooltip: function(_target, _text) {} }
            compare(extra.implicitWidth, 28)
            compare(extra.implicitHeight, 28)
        }

        function test_widgetDeferredConnectTooltipHoveredAndUrgentStyling() {
            let shown = []
            let hidden = []
            let events = []
            // Models upstream Omarchy Bar.qml targetTooltipHovered(target).
            function targetTooltipHovered(target) {
                return target !== null && target.tooltipHovered === true
            }
            const mockBar = {
                vertical: false,
                barSize: 48,
                foreground: "#ffffff",
                urgent: "#ff4444",
                fontFamily: "monospace",
                showTooltip: function(target, text) {
                    if (!targetTooltipHovered(target)) return
                    shown.push({ target: target, text: text })
                    events.push("show")
                },
                hideTooltip: function(target) {
                    hidden.push(target)
                    events.push("hide")
                }
            }

            const beforeConnections = fixture.connections
            const widget = createTemporaryObject(widgetComponent, fixture, {
                x: 20, y: 20, width: 200, height: 48,
                bar: mockBar,
                settings: { serverUrl: "ws://invalid.example:5522/ws" },
                openUrl: function(url) {
                    events.push("launch:" + url)
                    tests.launched = tests.launched.concat([url])
                    return true
                }
            })
            verify(widget !== null)
            tests.extra = widget

            // Initial WebSocket connect is deferred via Qt.callLater so Bar.qml's
            // settings injection takes effect before opening the first socket.
            compare(widget.ready, false)
            compare(fixture.connections, beforeConnections)
            widget.connection.serverUrl = fixture.endpoint()
            tryCompare(widget, "ready", true)
            tryCompare(widget.connection, "ready", true)
            tryCompare(fixture, "connections", beforeConnections + 1)

            const label = findChild(widget, "statusLabel")
            verify(label !== null)
            // Scaled barSize=48 raises pixelSize cleanly above the old 14px cap.
            compare(label.font.pixelSize, 22)

            // Normal online telemetry uses bar.foreground.
            fixture.push(fixture.lastPeer(), "fancontrolactivity", fixture.activity())
            tryCompare(widget.connection, "status", "online")
            compare(widget.isUrgent, false)
            compare(label.color, Qt.color("#ffffff"))

            // Hover triggers tooltipHovered and showTooltip via Bar.qml contract.
            compare(widget.tooltipHovered, false)
            mouseMove(widget, widget.width / 2, widget.height / 2)
            tryCompare(widget, "tooltipHovered", true)
            verify(targetTooltipHovered(widget))
            verify(shown.length >= 1)
            compare(shown[shown.length - 1].text, widget.tooltipText)

            // Critical temperature (>= 95°C) switches to bar.urgent and updates hovered tooltip.
            const shownBeforeCritical = shown.length
            fixture.push(fixture.lastPeer(), "fancontrolactivity", {
                avgCPUTemp: 96, avgGPUTemp: 70, appliedSpeed: 100, target: 100
            })
            tryCompare(widget, "isUrgent", true)
            compare(label.color, Qt.color("#ff4444"))
            verify(shown.length > shownBeforeCritical)
            verify(shown[shown.length - 1].text.indexOf("Critical temperature") >= 0)

            // Hiding the widget clears tooltipHovered and invokes hideTooltip.
            const hiddenBeforeHide = hidden.length
            widget.visible = false
            compare(widget.tooltipHovered, false)
            verify(!targetTooltipHovered(widget))
            verify(hidden.length > hiddenBeforeHide)

            // Re-showing, hovering, and clicking hides the tooltip before launching.
            // Move to a distinct non-null coordinate outside the widget first so
            // Qt 6.12 does not deduplicate a move to the previous hover point.
            widget.visible = true
            mouseMove(fixture, 5, 5)
            mouseMove(widget, widget.width / 2, widget.height / 2)
            tryCompare(widget, "tooltipHovered", true)
            const eventsBeforeClick = events.length
            mouseClick(widget, widget.width / 2, widget.height / 2)
            const clickEvents = events.slice(eventsBeforeClick)
            const hideIdx = clickEvents.indexOf("hide")
            const launchIdx = clickEvents.indexOf("launch:http://127.0.0.1:5522/")
            verify(hideIdx >= 0)
            verify(launchIdx > hideIdx)

            // Verify remaining urgent states: sensors, restart, protocol, configuration.
            fixture.push(fixture.lastPeer(), "fancontrolactivity", {
                avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 40, target: 40, sensorFailure: true
            })
            tryCompare(widget.connection, "status", "sensors")
            compare(widget.isUrgent, true)
            compare(label.color, Qt.color("#ff4444"))

            const restartState = fixture.snapshot()
            restartState.restartRequired = true
            fixture.push(fixture.lastPeer(), "state", restartState)
            tryCompare(widget.connection, "status", "restart")
            compare(widget.isUrgent, true)
            compare(label.color, Qt.color("#ff4444"))

            fixture.push(fixture.lastPeer(), "state", { protocolVersion: "2.0" })
            tryCompare(widget.connection, "status", "protocol")
            compare(widget.isUrgent, true)
            compare(label.color, Qt.color("#ff4444"))

            // Fallback to bar.foreground when bar.urgent is absent.
            widget.bar = { vertical: false, barSize: 28, foreground: "#cccccc", fontFamily: "monospace",
                hideTooltip: function(_target) {}, showTooltip: function(_target, _text) {} }
            compare(label.color, Qt.color("#cccccc"))

            // Configuration error is urgent when bar.urgent is defined.
            widget.bar = mockBar
            widget.connection.serverUrl = "ws://example.com:5522/ws"
            tryCompare(widget.connection, "status", "configuration")
            compare(widget.isUrgent, true)
            compare(label.color, Qt.color("#ff4444"))
        }
    }
}
