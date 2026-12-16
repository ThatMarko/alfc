pragma ComponentBehavior: Bound

import QtQuick
import QtWebSockets
import "Protocol.js" as Protocol

// Read-only protocol client. Protocol.js is installed from the existing shared
// QML guards in plasmoid/package/contents/ui; there is no hardware access here.
Item {
    id: root

    property string serverUrl: "ws://127.0.0.1:5522/ws"
    property bool active: true
    readonly property bool validEndpoint: endpointAllowed(serverUrl)
    readonly property bool connected: socket.status === WebSocket.Open
    readonly property bool ready: connected && state !== null
    readonly property bool monitoring: ready && state.isFanControlAvailable !== false
    readonly property bool stale: {
        root.clockTick
        return monitoring && expectedSince > 0
            && Date.now() - Math.max(expectedSince, activityAt) >= staleTimeout
    }
    readonly property string status: {
        if (!validEndpoint) return "configuration"
        if (!connected) return "offline"
        if (protocolError) return "protocol"
        if (!ready) return "waiting"
        if (state.restartRequired === true) return "restart"
        if (!monitoring) return "unavailable"
        if (stale) return "stale"
        if (activity === null || !currentActivity) return "waiting"
        if (activity.sensorFailure === true) return "sensors"
        if (activity.appliedSpeed === null) return "unconfirmed"
        return "online"
    }

    property var state: null
    property var activity: null
    property bool currentActivity: false
    property bool protocolError: false
    property real activityAt: 0
    property real expectedSince: 0
    property real connectingAt: 0
    property real openedAt: 0
    property real pongAt: 0
    property real pingAt: 0
    property real previousTick: 0
    property int clockTick: 0
    property int reconnectDelay: 1000
    property int staleTimeout: 10000
    property int heartbeatInterval: 25000
    property int heartbeatTimeout: 60000
    property int snapshotTimeout: 10000
    property bool stopping: false
    readonly property bool reconnectPending: retry.running
    readonly property int maximumMessageCodeUnits: 1024 * 1024

    onServerUrlChanged: {
        if (!root.active) {
            retry.stop()
            root.clearSession()
            socket.active = false
            return
        }
        reconnect(true)
    }

    onActiveChanged: {
        if (!root.active) {
            retry.stop()
            root.clearSession()
            socket.active = false
        } else if (!root.stopping && root.endpointAllowed(root.serverUrl)) {
            retry.stop()
            root.reconnectDelay = 1000
            socket.active = false
            root.connectingAt = Date.now()
            root.previousTick = root.connectingAt
            socket.active = true
        }
    }

    function endpointAllowed(url) {
        const match = /^ws:\/\/(localhost|127\.0\.0\.1|\[::1\]):([0-9]+)\/ws\/?$/.exec(url)
        return match !== null && match[0] === url
            && Number(match[2]) >= 1 && Number(match[2]) <= 65535
    }

    function clearSession() {
        root.state = null
        root.activity = null
        root.currentActivity = false
        root.protocolError = false
        root.activityAt = 0
        root.expectedSince = 0
        root.connectingAt = 0
        root.openedAt = 0
        root.pongAt = 0
        root.pingAt = 0
        root.previousTick = 0
    }

    function reconnect(resetBackoff) {
        retry.stop()
        root.clearSession()
        socket.active = false
        if (resetBackoff !== false) root.reconnectDelay = 1000
        if (root.active && !root.stopping && root.endpointAllowed(root.serverUrl)) retry.start()
    }

    function disconnected() {
        root.clearSession()
        if (root.active && !root.stopping && root.endpointAllowed(root.serverUrl) && !retry.running) retry.start()
    }

    function receive(message) {
        if (message === "pong") {
            root.pongAt = Date.now()
            return
        }
        // Inbound requests are capped at 64 KiB, but a state response may
        // exceed that: the envelope adds settings/capability fields, and
        // additive 1.x state fields can grow it further. Keep a separate
        // bounded response budget, measured in JS UTF-16 code units. It accepts
        // every message within the server's 1 MiB UTF-8 outbound budget because
        // a string's UTF-16 unit count never exceeds its UTF-8 byte count.
        if (message.length > root.maximumMessageCodeUnits) return
        let envelope
        try { envelope = JSON.parse(message) } catch (_error) { return }
        if (!Protocol.isRecord(envelope)) return
        if (envelope.kind === "state") {
            if (!Protocol.isState(envelope.data)) {
                // An invalid snapshot after a ready session starts a fresh
                // readiness grace period; repeated invalid snapshots while
                // not ready must not extend that deadline.
                if (root.ready) root.openedAt = Date.now()
                root.state = null
                root.activity = null
                root.currentActivity = false
                root.protocolError = true
                return
            }
            root.protocolError = false
            root.reconnectDelay = 1000
            root.state = envelope.data
            if (envelope.data.isFanControlAvailable === false) {
                root.expectedSince = 0
                root.currentActivity = false
            } else if (root.expectedSince === 0) {
                root.expectedSince = Date.now()
            }
        } else if (envelope.kind === "fancontrolactivity" && root.monitoring
                   && Protocol.isActivity(envelope.data)) {
            root.activity = envelope.data
            root.activityAt = Date.now()
            root.currentActivity = true
        }
    }

    function tick() {
        const now = Date.now()
        root.clockTick = (root.clockTick + 1) % 2147483647
        // A long pause (including sleep/resume) needs a new snapshot and
        // subscription. Backward clock adjustments also retire this session.
        if (root.previousTick > 0 && (now - root.previousTick > root.heartbeatTimeout
                                      || now < root.previousTick)) {
            root.reconnect(false)
            return
        }
        root.previousTick = now
        // TCP can connect without the peer ever finishing its WebSocket
        // handshake. Bound that phase too; Open-only watchdogs never run then.
        if (socket.status === WebSocket.Connecting) {
            if (root.connectingAt > 0 && now - root.connectingAt >= root.snapshotTimeout)
                root.reconnect(false)
            return
        }
        if (!root.connected) return
        if (now - root.pongAt >= root.heartbeatTimeout
                || (!root.ready && now - root.openedAt >= root.snapshotTimeout)) {
            root.reconnect(false)
            return
        }
        if (now - root.pingAt >= root.heartbeatInterval) {
            socket.sendTextMessage("ping")
            root.pingAt = now
        }
    }

    WebSocket {
        id: socket
        // Validate at the actual transport boundary too: property bindings can
        // update in a different order during a live settings change.
        url: root.endpointAllowed(root.serverUrl) ? root.serverUrl : ""
        active: root.active && root.validEndpoint
        onStatusChanged: {
            if (socket.status === WebSocket.Connecting) {
                root.connectingAt = Date.now()
                root.previousTick = root.connectingAt
            } else if (socket.status === WebSocket.Open) {
                retry.stop()
                root.connectingAt = 0
                root.openedAt = Date.now()
                root.pongAt = root.openedAt
                root.pingAt = root.openedAt
                root.previousTick = root.openedAt
                socket.sendTextMessage('{"kind":"registeractivitysocket"}')
            } else if (socket.status === WebSocket.Closed || socket.status === WebSocket.Error) {
                root.disconnected()
            }
        }
        onTextMessageReceived: function(message) { root.receive(message) }
    }

    Timer {
        id: retry
        interval: root.reconnectDelay
        repeat: false
        onTriggered: {
            if (!root.active || root.stopping || !root.validEndpoint) return
            root.reconnectDelay = Math.min(30000, root.reconnectDelay * 2)
            socket.active = false
            // Qt can retain Connecting across cancellation/reactivation and
            // omit another status notification. Each attempt owns a clock.
            root.connectingAt = Date.now()
            root.previousTick = root.connectingAt
            socket.active = true
        }
    }

    Timer {
        interval: 1000
        repeat: true
        running: root.connected || socket.status === WebSocket.Connecting
        onTriggered: root.tick()
    }

    Component.onDestruction: {
        root.stopping = true
        retry.stop()
        socket.active = false
    }
}
