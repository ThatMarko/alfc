pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts

import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasmoid

PlasmoidItem {
    id: root

    width: Kirigami.Units.gridUnit * 44
    height: Kirigami.Units.gridUnit * 30

    WidgetSettings {
        id: widgetSettings
    }

    readonly property alias backend: backendConnection
    readonly property bool inTray: Boolean(
        Plasmoid.containmentDisplayHints
        & PlasmaCore.Types.ContainmentForcesSquarePlasmoids
    )
    readonly property bool inPanel: !inTray && (
        Plasmoid.formFactor === PlasmaCore.Types.Horizontal
        || Plasmoid.formFactor === PlasmaCore.Types.Vertical
    )
    readonly property bool isPlanar: !inTray && !inPanel
    readonly property bool iconOnlyCompact: !root.isPlanar
        && (root.inTray || widgetSettings.compactShowIcon)
    readonly property string webUiUrl: widgetSettings.webUiUrl
    readonly property int warningTemp: widgetSettings.warningTemp
    readonly property bool hasState: backendConnection.hasState
    readonly property bool protocolCompatible: backendConnection.protocolCompatible
    readonly property bool hasActivity: backendConnection.hasFreshActivity
    readonly property bool hasTelemetrySnapshot: backendConnection.hasActivity
    readonly property bool telemetryUnavailable: backendConnection.initialActivityTimedOut
    readonly property var backendState: hasState ? backendConnection.latestState : null
    readonly property bool restartRequired: backendState != null && backendState.restartRequired === true
    readonly property var activity: hasActivity ? backendConnection.latestActivity : null
    readonly property var telemetryActivity: hasTelemetrySnapshot
        ? backendConnection.latestActivity
        : null
    readonly property bool fanControlAvailable: backendState == null
        || backendState.isFanControlAvailable !== false
    readonly property bool isFixedMode: backendState != null
        && backendState.doFixedSpeed === true
    readonly property bool isOverheating: telemetryActivity != null
        && (Math.round(telemetryActivity.avgCPUTemp) >= warningTemp
            || Math.round(telemetryActivity.avgGPUTemp) >= warningTemp)
    // sensorFailure is absent on protocol 1.0 servers — treated as false
    readonly property bool sensorFailure: telemetryActivity != null
        && telemetryActivity.sensorFailure === true
    readonly property bool isWarm: telemetryActivity != null && !root.isOverheating
        && (Math.round(telemetryActivity.avgCPUTemp) >= warningTemp - 10
            || Math.round(telemetryActivity.avgGPUTemp) >= warningTemp - 10)

    function tempColor(value) {
        if (value >= root.warningTemp) {
            return Kirigami.Theme.negativeTextColor
        }
        if (value >= root.warningTemp - 10) {
            return Kirigami.Theme.neutralTextColor
        }
        return Kirigami.Theme.textColor
    }

    Plasmoid.title: i18n("Aorus Laptop Fan Control")
    Plasmoid.backgroundHints: PlasmaCore.Types.DefaultBackground
        | PlasmaCore.Types.ConfigurableBackground
    activationTogglesExpanded: true

    switchWidth: (root.inPanel || root.inTray) ? -1 : Kirigami.Units.gridUnit * 22
    switchHeight: (root.inPanel || root.inTray) ? -1 : Kirigami.Units.gridUnit * 20

    Plasmoid.status: {
        if (root.isOverheating || root.sensorFailure) {
            return PlasmaCore.Types.NeedsAttentionStatus
        }

        if (backendConnection.isConnected
                || root.restartRequired
                || root.telemetryUnavailable
                || !root.protocolCompatible
                || widgetSettings.configurationError.length > 0) {
            return PlasmaCore.Types.ActiveStatus
        }

        return PlasmaCore.Types.PassiveStatus
    }
    Plasmoid.icon: {
        if (widgetSettings.configurationError.length > 0) {
            return "dialog-error-symbolic"
        }

        if (!root.protocolCompatible) {
            return "dialog-error-symbolic"
        }

        if (!backendConnection.isConnected) {
            return "network-disconnect-symbolic"
        }

        if (root.isOverheating) {
            return "dialog-warning-symbolic"
        }

        if (root.sensorFailure || root.restartRequired) {
            return "dialog-error-symbolic"
        }

        if (root.telemetryUnavailable) {
            return "dialog-warning-symbolic"
        }

        return "computer-laptop-symbolic"
    }

    preferredRepresentation: (root.inPanel || root.inTray)
        ? compactRepresentation
        : (Plasmoid.formFactor === PlasmaCore.Types.Application
            ? fullRepresentation
            : null)

    toolTipMainText: Plasmoid.title
    toolTipTextFormat: Text.PlainText
    BackendToolTip {
        id: backendToolTip
        backend: root.isPlanar ? null : backendConnection
        active: !root.isPlanar
        configurationError: widgetSettings.configurationError
    }

    toolTipSubText: backendToolTip.text

    Loader {
        id: toolTipLoader

        visible: false
        active: !root.isPlanar

        sourceComponent: Item {
            Layout.maximumWidth: Kirigami.Units.gridUnit * 22
            implicitWidth: Math.min(tipLayout.implicitWidth, Kirigami.Units.gridUnit * 22)
                + Kirigami.Units.mediumSpacing * 2
            implicitHeight: tipLayout.implicitHeight + Kirigami.Units.mediumSpacing * 2

            ColumnLayout {
                id: tipLayout
                anchors.fill: parent
                anchors.margins: Kirigami.Units.mediumSpacing
                spacing: Kirigami.Units.smallSpacing

                RowLayout {
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.smallSpacing

                    PlasmaComponents.Label {
                        text: Plasmoid.title
                        font.bold: true
                        Layout.fillWidth: true
                    }

                    Rectangle {
                        Layout.preferredWidth: Kirigami.Units.smallSpacing * 1.5
                        Layout.preferredHeight: Layout.preferredWidth
                        radius: Layout.preferredWidth / 2
                        color: (root.isOverheating || root.sensorFailure || root.restartRequired
                                || !root.protocolCompatible
                                || widgetSettings.configurationError.length > 0)
                            ? Kirigami.Theme.negativeTextColor
                            : (root.isWarm || root.telemetryUnavailable || !root.fanControlAvailable
                                ? Kirigami.Theme.neutralTextColor
                                : (backendConnection.isConnected
                                    ? Kirigami.Theme.positiveTextColor
                                    : Kirigami.Theme.disabledTextColor))
                    }
                }

                RowLayout {
                    visible: root.hasActivity && !root.sensorFailure
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.mediumSpacing

                    PlasmaComponents.Label {
                        text: root.activity != null
                            ? i18n("CPU: %1\u00B0C", Math.round(root.activity.avgCPUTemp))
                            : ""
                        color: root.activity != null
                            ? root.tempColor(Math.round(root.activity.avgCPUTemp))
                            : Kirigami.Theme.textColor
                        font.bold: true
                    }

                    PlasmaComponents.Label {
                        text: root.activity != null
                            ? i18n("GPU: %1\u00B0C", Math.round(root.activity.avgGPUTemp))
                            : ""
                        color: root.activity != null
                            ? root.tempColor(Math.round(root.activity.avgGPUTemp))
                            : Kirigami.Theme.textColor
                        font.bold: true
                    }

                    PlasmaComponents.Label {
                        text: root.activity != null
                            ? (root.activity.appliedSpeed != null
                                ? i18n("Fan: %1%", Math.round(root.activity.appliedSpeed))
                                : i18n("Target: %1%", Math.round(root.activity.target)))
                            : ""
                        color: Kirigami.Theme.textColor
                    }
                }

                PlasmaComponents.Label {
                    visible: !root.hasActivity || root.sensorFailure || root.restartRequired
                        || backendConnection.lastRequestError.length > 0
                        || widgetSettings.configurationError.length > 0
                    text: root.toolTipSubText
                    textFormat: Text.PlainText
                    color: widgetSettings.configurationError.length > 0
                        || root.sensorFailure || root.restartRequired
                        ? Kirigami.Theme.negativeTextColor
                        : Kirigami.Theme.disabledTextColor
                    font: Kirigami.Theme.smallFont
                    wrapMode: Text.WordWrap
                    Layout.fillWidth: true
                    Layout.maximumWidth: Kirigami.Units.gridUnit * 22
                }

                PlasmaComponents.Label {
                    text: widgetSettings.configurationError.length > 0
                        ? i18n("Open widget settings to configure a valid Server URL.")
                        : !root.hasState || !root.protocolCompatible
                            ? i18n("Fan controls are waiting for a compatible backend.")
                            : !root.fanControlAvailable
                                ? i18n("Fan control is unavailable on this system.")
                                : root.isFixedMode
                                    ? i18n("Fixed Mode (%1%) \u2022 Middle-click to switch to Auto",
                                        root.backendState.fixedPercentage)
                                    : i18n("Auto Mode (Curves) \u2022 Middle-click to switch to Fixed")
                    color: Kirigami.Theme.disabledTextColor
                    font: Kirigami.Theme.smallFont
                    wrapMode: Text.WordWrap
                    Layout.fillWidth: true
                    Layout.maximumWidth: Kirigami.Units.gridUnit * 22
                }
            }
        }
    }

    toolTipItem: toolTipLoader.item

    BackendConnection {
        id: backendConnection

        serverUrl: widgetSettings.serverUrl
    }

    function openWebUi() {
        if (root.webUiUrl.length === 0) {
            return
        }

        Qt.openUrlExternally(root.webUiUrl)
    }

    function toggleFanMode() {
        if (!root.hasState || !root.protocolCompatible
                || !root.fanControlAvailable || backendConnection.modeRequestPending) {
            return
        }

        backendConnection.setFixedMode(!root.isFixedMode)
    }

    Connections {
        target: Plasmoid
        ignoreUnknownSignals: true

        function onSecondaryActivated() {
            root.toggleFanMode()
        }
    }

    function reconnectBackend() {
        backendConnection.reconnect()
    }

    compactRepresentation: CompactRepresentation {
        backend: backendConnection
        plasmoidItem: root
        iconOnly: root.iconOnlyCompact
        warningTemp: root.warningTemp
    }

    fullRepresentation: FullRepresentation {
        backend: backendConnection
        plasmoidItem: root
        webUiUrl: root.webUiUrl
        isPlanar: root.isPlanar
        inTray: root.inTray
        warningTemp: root.warningTemp
        configurationError: widgetSettings.configurationError
    }

    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: root.isFixedMode
                ? i18nc("@action", "Switch to Auto Mode")
                : i18nc("@action", "Switch to Fixed Mode")
            icon.name: "speedometer"
            enabled: root.hasState
                && root.protocolCompatible
                && root.fanControlAvailable
                && !backendConnection.modeRequestPending
            onTriggered: root.toggleFanMode()
        },
        PlasmaCore.Action {
            text: i18nc("@action", "Reconnect Backend")
            icon.name: "view-refresh"
            onTriggered: root.reconnectBackend()
        },
        PlasmaCore.Action {
            text: i18nc("@action", "Open Web UI")
            icon.name: "internet-web-browser"
            priority: PlasmaCore.Action.HighPriority
            enabled: root.webUiUrl.length > 0
            onTriggered: root.openWebUi()
        }
    ]
}
