pragma ComponentBehavior: Bound

import QtQuick

FocusScope {
    id: root

    // Omarchy v4.0.4–v4.6.0 custom-QML-module injection contract.
    property var bar: null
    property string moduleName: "alfc"
    property var settings: ({})
    property bool ready: false
    property bool destroying: false
    readonly property bool tooltipHovered: visible && opacity > 0 && mouseArea.containsMouse
    readonly property bool vertical: bar ? bar.vertical : false
    readonly property string endpoint: settings && typeof settings.serverUrl === "string"
        ? settings.serverUrl : "ws://127.0.0.1:5522/ws"
    readonly property bool supportedEndpoint: /^ws:\/\/(localhost|127\.0\.0\.1|\[::1\]):5522\/ws\/?$/.exec(endpoint)?.[0] === endpoint
    readonly property string webUrl: supportedEndpoint
        ? endpoint.replace(/^ws:/, "http:").replace(/\/ws\/?$/, "/") : "http://127.0.0.1:5522/"
    readonly property var connection: backend
    readonly property bool criticalTemperature: (backend.status === "online" || backend.status === "unconfirmed")
        && backend.activity != null
        && Math.max(backend.activity.avgCPUTemp, backend.activity.avgGPUTemp) >= 95
    readonly property bool isUrgent: backend.status === "restart"
        || backend.status === "sensors"
        || backend.status === "protocol"
        || backend.status === "configuration"
        || criticalTemperature
    // Injected only by the headless test harness; production uses Qt's desktop
    // URL opener in this unprivileged session, without invoking a shell.
    property var openUrl: function(url) { return Qt.openUrlExternally(url) }
    readonly property string statusText: {
        switch (backend.status) {
        case "configuration": return qsTr("Check settings")
        case "offline": return qsTr("Offline")
        case "protocol": return qsTr("Protocol error")
        case "restart": return qsTr("Restart required")
        case "unavailable": return qsTr("Unavailable")
        case "stale": return qsTr("Stale")
        case "sensors": return qsTr("Sensor failure")
        case "unconfirmed": return qsTr("Unconfirmed")
        case "online": return Math.round(backend.activity.appliedSpeed) + "%"
        default: return qsTr("Waiting")
        }
    }
    readonly property string tooltipText: {
        let text = qsTr("ALFC: %1").arg(statusText)
        if (backend.state != null) {
            text += "\n" + (backend.state.doFixedSpeed
                ? qsTr("Mode: Fixed %1%").arg(Math.round(backend.state.fixedPercentage))
                : qsTr("Mode: Automatic"))
        }
        if (backend.status === "online") {
            text += "\n" + qsTr("CPU %1 °C · GPU %2 °C")
                .arg(Math.round(backend.activity.avgCPUTemp)).arg(Math.round(backend.activity.avgGPUTemp))
            if (backend.activity != null
                    && Math.max(backend.activity.avgCPUTemp, backend.activity.avgGPUTemp) >= 95)
                text += "\n" + qsTr("Critical temperature: fans at 100% emergency speed.")
            text += "\n" + qsTr("Last acknowledged fan command; physical rotation is not measured.")
        } else if (backend.status === "unconfirmed") {
            if (backend.activity != null) {
                text += "\n" + qsTr("CPU %1 °C · GPU %2 °C · target %3%")
                    .arg(Math.round(backend.activity.avgCPUTemp))
                    .arg(Math.round(backend.activity.avgGPUTemp))
                    .arg(Math.round(backend.activity.target))
                if (Math.max(backend.activity.avgCPUTemp, backend.activity.avgGPUTemp) >= 95)
                    text += "\n" + qsTr("Critical temperature: requesting 100% emergency target (unconfirmed).")
            }
            text += "\n" + qsTr("The latest fan write could not be confirmed; physical rotation is not measured.")
        } else if (backend.status === "restart") {
            text += "\n" + qsTr("Restart the ALFC service to retry the failed native channel.")
        } else if (backend.status === "sensors") {
            if (backend.activity != null && backend.activity.appliedSpeed != null) {
                text += "\n" + qsTr("Last acknowledged fan command %1% (target %2%).")
                    .arg(Math.round(backend.activity.appliedSpeed))
                    .arg(Math.round(backend.activity.target))
                text += "\n" + qsTr("Temperatures are stale; physical rotation is not measured.")
            } else {
                text += "\n" + qsTr("Current temperatures and fan output cannot be confirmed.")
            }
        } else if (backend.status === "stale") {
            text += "\n" + qsTr("Current temperatures and fan output cannot be confirmed.")
        } else if (backend.status === "configuration") {
            text += "\n" + qsTr("Use a loopback ALFC WebSocket endpoint on port 5522.")
        }
        return text + "\n" + qsTr("Open ALFC in your browser")
    }

    implicitWidth: vertical ? (bar ? bar.barSize : 28) : label.implicitWidth + 16
    implicitHeight: bar ? bar.barSize : 28
    activeFocusOnTab: true
    Accessible.role: Accessible.Button
    Accessible.name: qsTr("Open ALFC: %1").arg(statusText)
    Accessible.description: tooltipText
    Accessible.onPressAction: root.launch()

    function activate() {
        if (!root.destroying) root.ready = true
    }

    function launch() {
        if (root.bar) root.bar.hideTooltip(root)
        root.openUrl(root.webUrl)
    }

    Backend {
        id: backend
        active: root.ready
        serverUrl: root.supportedEndpoint ? root.endpoint : ""
    }

    Rectangle {
        anchors.fill: parent
        color: "transparent"
        border.width: root.activeFocus ? 1 : 0
        border.color: root.bar ? root.bar.foreground : "white"
        radius: 3
    }

    Text {
        id: label
        objectName: "statusLabel"
        anchors.centerIn: parent
        text: root.vertical ? "A" : "ALFC " + root.statusText
        textFormat: Text.PlainText
        color: root.isUrgent
            ? (root.bar && root.bar.urgent ? root.bar.urgent : (root.bar ? root.bar.foreground : "white"))
            : (root.bar ? root.bar.foreground : "white")
        font.family: root.bar ? root.bar.fontFamily : "monospace"
        font.pixelSize: Math.max(8, Math.min(24, Math.round(root.implicitHeight * 0.46)))
    }

    MouseArea {
        id: mouseArea
        objectName: "mouseArea"
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: root.launch()
        onEntered: if (root.bar) root.bar.showTooltip(root, root.tooltipText)
        onExited: if (root.bar) root.bar.hideTooltip(root)
    }
    onTooltipTextChanged: if (root.bar && root.tooltipHovered) root.bar.showTooltip(root, root.tooltipText)
    onVisibleChanged: if (!visible && root.bar) root.bar.hideTooltip(root)
    Keys.onReturnPressed: function(event) { root.launch(); event.accepted = true }
    Keys.onSpacePressed: function(event) { root.launch(); event.accepted = true }
    Component.onCompleted: Qt.callLater(root.activate)
    Component.onDestruction: {
        root.destroying = true
        if (root.bar) root.bar.hideTooltip(root)
    }
}
