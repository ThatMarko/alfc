pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts

import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasmoid

Item {
    id: compactRoot

    required property var backend
    required property PlasmoidItem plasmoidItem
    property bool iconOnly: false
    property int warningTemp: 90

    readonly property bool hasState: backend != null && backend.hasState
    readonly property bool hasActivity: backend != null && backend.hasFreshActivity
    readonly property bool hasTelemetrySnapshot: backend != null && backend.hasActivity
    readonly property bool staleActivity: hasTelemetrySnapshot && !hasActivity
    readonly property bool telemetryUnavailable: backend != null
        && backend.initialActivityTimedOut
    readonly property int staleActivitySeconds: staleActivity
        ? Math.ceil(backend.activityAgeMs / 1000)
        : 0
    readonly property bool isConnecting: backend != null && backend.isConnecting
    readonly property bool isDisconnected: backend == null || !backend.isConnected
    readonly property bool protocolCompatible: backend == null
        || backend.protocolCompatible !== false
    readonly property string protocolVersion: backend != null
        && typeof backend.protocolVersion === "string"
        ? backend.protocolVersion
        : ""
    readonly property bool verticalPanel: Plasmoid.formFactor === PlasmaCore.Types.Vertical
        && !iconOnly
    readonly property int panelIconSize: Math.round(
        Kirigami.Units.iconSizes.smallMedium)
    readonly property int compactPanelExtent: panelIconSize + Kirigami.Units.smallSpacing * 2
    readonly property int horizontalPanelPreferredWidth: Kirigami.Units.gridUnit * 12
    readonly property int horizontalPanelPreferredHeight: compactPanelExtent
    readonly property int verticalPanelPreferredWidth: compactPanelExtent
    readonly property int verticalPanelPreferredHeight: Kirigami.Units.gridUnit * 6
    readonly property int horizontalPanelDetailsWidth: Kirigami.Units.gridUnit * 9
    readonly property int verticalPanelDetailsHeight: Kirigami.Units.gridUnit * 6
    readonly property var safeState: hasState ? backend.latestState : ({
        doFixedSpeed: false,
        fixedPercentage: 0,
        isFanControlAvailable: true
    })
    readonly property var safeActivity: hasTelemetrySnapshot ? backend.latestActivity : ({
        avgCPUTemp: 0,
        avgGPUTemp: 0,
        appliedSpeed: null,
        target: 0
    })
    readonly property bool fixedModeEnabled: hasState
        && safeState.doFixedSpeed === true
    readonly property bool fanControlAvailable: hasState
        ? safeState.isFanControlAvailable !== false
        : true
    readonly property bool isCritical: hasTelemetrySnapshot
        && (Math.round(safeActivity.avgCPUTemp) >= warningTemp
            || Math.round(safeActivity.avgGPUTemp) >= warningTemp)
    readonly property bool isWarm: hasTelemetrySnapshot && !isCritical
        && (Math.round(safeActivity.avgCPUTemp) >= warningTemp - 10
            || Math.round(safeActivity.avgGPUTemp) >= warningTemp - 10)
    readonly property bool isWarning: isCritical || isWarm
    // sensorFailure is absent on protocol 1.0 servers — treated as false
    readonly property bool sensorFailure: hasTelemetrySnapshot
        && safeActivity.sensorFailure === true
    readonly property bool criticalThermalOverride: hasTelemetrySnapshot
        && !sensorFailure
        && Math.max(safeActivity.avgCPUTemp, safeActivity.avgGPUTemp) >= 95
    readonly property bool fixedSensorOverride: hasTelemetrySnapshot
        && fixedModeEnabled
        && sensorFailure
        && Math.round(safeActivity.target) > safeState.fixedPercentage
        && (safeState.fixedPercentage === 0 || Math.round(safeActivity.target) === 100)
    readonly property bool fixedOverrideActive: (criticalThermalOverride || fixedSensorOverride)
        && Math.round(safeActivity.target) !== safeState.fixedPercentage
    readonly property bool restartRequired: hasState && safeState.restartRequired === true
    readonly property bool showHorizontalPanelDetails: !iconOnly
        && !verticalPanel
        && width >= horizontalPanelDetailsWidth
    readonly property bool showVerticalPanelDetails: !iconOnly
        && verticalPanel
        && height >= verticalPanelDetailsHeight
    readonly property string primaryText: {
        if (isDisconnected) {
            return i18n("ALFC")
        }

        if (!protocolCompatible) {
            return i18n("Unsupported")
        }

        if (restartRequired) {
            return i18n("Restart ALFC")
        }

        if (!hasTelemetrySnapshot) {
            if (!fanControlAvailable) {
                return i18n("No fan control")
            }
            return telemetryUnavailable ? i18n("No telemetry") : i18n("Waiting")
        }

        if (sensorFailure) {
            return i18n("Sensor error")
        }

        return i18n("%1°C / %2°C",
            Math.round(safeActivity.avgCPUTemp),
            Math.round(safeActivity.avgGPUTemp))
    }
    readonly property string secondaryText: {
        if (isDisconnected) {
            return isConnecting ? i18n("Connecting") : i18n("Offline")
        }

        if (!hasState) {
            return i18n("Syncing")
        }

        if (!protocolCompatible) {
            return i18n("Protocol %1", protocolVersion)
        }

        if (!fanControlAvailable) {
            return i18n("Unavailable")
        }

        if (staleActivity) {
            return i18n("Stale %1s", staleActivitySeconds)
        }

        if (telemetryUnavailable) {
            return i18n("Telemetry unavailable")
        }

        if (fixedModeEnabled) {
            // The backend can override a fixed preset: at or above 95°C, or
            // a failed sensor with fixed 0%. Show the commanded target only
            // for those actual override conditions, not transient mismatches
            // while a new preset or mode change awaits the next telemetry tick.
            if (fixedOverrideActive) {
                return i18n("Fixed %1% — override %2%",
                    safeState.fixedPercentage, Math.round(safeActivity.target))
            }
            return i18n("Fixed %1%", safeState.fixedPercentage)
        }

        if (hasTelemetrySnapshot) {
            return i18n("Auto %1%", Math.round(safeActivity.target))
        }

        return i18n("Auto")
    }

    clip: true
    activeFocusOnTab: true

    Keys.onPressed: event => {
        compactRoot.handleKeyboardActivation(event)
    }

    Accessible.name: Plasmoid.title
    Accessible.description: plasmoidItem.toolTipSubText ?? ""
    Accessible.role: Accessible.Button
    Accessible.onPressAction: Plasmoid.activated()

    implicitWidth: iconOnly
        ? compactPanelExtent
        : (verticalPanel
            ? verticalPanelPreferredWidth
            : horizontalPanelPreferredWidth)
    implicitHeight: iconOnly
        ? compactPanelExtent
        : (verticalPanel
            ? verticalPanelPreferredHeight
            : horizontalPanelPreferredHeight)

    Layout.fillHeight: !verticalPanel
    Layout.fillWidth: verticalPanel
    Layout.minimumWidth: verticalPanel ? -1 : compactPanelExtent
    Layout.minimumHeight: verticalPanel ? compactPanelExtent : -1
    Layout.preferredWidth: iconOnly
        ? compactPanelExtent
        : (verticalPanel
            ? verticalPanelPreferredWidth
            : horizontalPanelPreferredWidth)
    Layout.preferredHeight: iconOnly
        ? compactPanelExtent
        : (verticalPanel
            ? verticalPanelPreferredHeight
            : horizontalPanelPreferredHeight)
    Layout.maximumWidth: verticalPanel
        ? Infinity
        : (iconOnly ? compactPanelExtent : horizontalPanelPreferredWidth)
    Layout.maximumHeight: verticalPanel
        ? (iconOnly ? compactPanelExtent : verticalPanelPreferredHeight)
        : Infinity

    function handlePointerActivation(button) {
        if (button === Qt.MiddleButton) {
            Plasmoid.secondaryActivated()
            return
        }

        if (button === Qt.LeftButton) {
            Plasmoid.activated()
        }
    }

    function handleKeyboardActivation(event) {
        switch (event.key) {
        case Qt.Key_Space:
        case Qt.Key_Enter:
        case Qt.Key_Return:
        case Qt.Key_Select:
            Plasmoid.activated()
            event.accepted = true
            break
        }
    }

    Loader {
        id: contentLoader

        anchors.fill: parent
        sourceComponent: compactRoot.iconOnly
            ? iconOnlyComponent
            : (compactRoot.verticalPanel
                ? (compactRoot.showVerticalPanelDetails
                    ? verticalComponent
                    : iconOnlyComponent)
                : (compactRoot.showHorizontalPanelDetails
                    ? horizontalComponent
                    : iconOnlyComponent))
    }

    MouseArea {
        id: activationArea

        anchors.fill: parent
        z: 100
        acceptedButtons: Qt.LeftButton | Qt.MiddleButton
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: mouse => compactRoot.handlePointerActivation(mouse.button)
    }

    Loader {
        anchors.fill: parent

        active: compactRoot.plasmoidItem.expandedOnDragHover

        sourceComponent: DropArea {
            anchors.fill: parent

            onEntered: dropTimer.restart()
            onExited: dropTimer.stop()

            Timer {
                id: dropTimer

                interval: 250
                onTriggered: {
                    compactRoot.plasmoidItem.expanded = true
                }
            }
        }
    }

    Component {
        id: statusBadge

        Rectangle {
            width: Kirigami.Units.smallSpacing * 2
            height: width
            radius: width / 2
            color: compactRoot.isCritical || compactRoot.restartRequired || compactRoot.sensorFailure
                || !compactRoot.protocolCompatible
                ? Kirigami.Theme.negativeTextColor
                : (compactRoot.isWarm || !compactRoot.fanControlAvailable
                    ? Kirigami.Theme.neutralTextColor
                    : (compactRoot.staleActivity || compactRoot.telemetryUnavailable
                        ? Kirigami.Theme.neutralTextColor
                        : (compactRoot.isDisconnected
                        ? Kirigami.Theme.disabledTextColor
                        : Kirigami.Theme.positiveTextColor)))
            border.width: 1
            border.color: Qt.alpha(Kirigami.Theme.backgroundColor, 0.85)
        }
    }

    Component {
        id: iconOnlyComponent

        Item {
            implicitWidth: compactRoot.panelIconSize
            implicitHeight: compactRoot.panelIconSize

            Kirigami.Icon {
                anchors.centerIn: parent
                width: compactRoot.panelIconSize
                height: compactRoot.panelIconSize
                source: Plasmoid.icon
                active: compactRoot.hasActivity || activationArea.containsMouse
            }

            Loader {
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: -Kirigami.Units.smallSpacing / 3
                sourceComponent: statusBadge
            }
        }
    }

    Component {
        id: horizontalComponent

        Item {
            implicitWidth: row.implicitWidth + Kirigami.Units.smallSpacing * 2
            implicitHeight: row.implicitHeight + Kirigami.Units.smallSpacing * 2
            clip: true

            RowLayout {
                id: row

                anchors.fill: parent
                anchors.margins: Kirigami.Units.smallSpacing
                spacing: Kirigami.Units.smallSpacing

                Item {
                    Layout.preferredWidth: compactRoot.panelIconSize
                    Layout.preferredHeight: compactRoot.panelIconSize

                    Kirigami.Icon {
                        anchors.centerIn: parent
                        width: compactRoot.panelIconSize
                        height: compactRoot.panelIconSize
                        source: Plasmoid.icon
                        active: compactRoot.hasActivity
                            || activationArea.containsMouse
                    }

                    Loader {
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: -Kirigami.Units.smallSpacing / 3
                        sourceComponent: statusBadge
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0

                    PlasmaComponents.Label {
                        text: compactRoot.primaryText
                        font.bold: true
                        Layout.fillWidth: true
                        elide: Text.ElideRight
                    }

                    PlasmaComponents.Label {
                        text: compactRoot.secondaryText
                        color: compactRoot.isCritical
                            ? Kirigami.Theme.negativeTextColor
                            : (compactRoot.isWarm
                                ? Kirigami.Theme.neutralTextColor
                                : Kirigami.Theme.disabledTextColor)
                        font: Kirigami.Theme.smallFont
                        Layout.fillWidth: true
                        elide: Text.ElideRight
                    }
                }
            }
        }
    }

    Component {
        id: verticalComponent

        Item {
            implicitWidth: compactRoot.panelIconSize + Kirigami.Units.smallSpacing * 2
            implicitHeight: column.implicitHeight + Kirigami.Units.smallSpacing * 2
            clip: true

            ColumnLayout {
                id: column

                anchors.fill: parent
                anchors.margins: Kirigami.Units.smallSpacing
                spacing: 0

                Item {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.preferredWidth: compactRoot.panelIconSize
                    Layout.preferredHeight: compactRoot.panelIconSize

                    Kirigami.Icon {
                        anchors.centerIn: parent
                        width: compactRoot.panelIconSize
                        height: compactRoot.panelIconSize
                        source: Plasmoid.icon
                        active: compactRoot.hasActivity
                            || activationArea.containsMouse
                    }

                    Loader {
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: -Kirigami.Units.smallSpacing / 3
                        sourceComponent: statusBadge
                    }
                }

                PlasmaComponents.Label {
                    text: compactRoot.hasActivity && !compactRoot.sensorFailure
                        && !compactRoot.restartRequired && compactRoot.protocolCompatible
                        ? i18n("%1°C", Math.round(compactRoot.safeActivity.avgCPUTemp))
                        : compactRoot.primaryText
                    font.bold: true
                    horizontalAlignment: Text.AlignHCenter
                    Layout.fillWidth: true
                    elide: Text.ElideRight
                }

                PlasmaComponents.Label {
                    text: compactRoot.secondaryText
                    color: compactRoot.isCritical
                        ? Kirigami.Theme.negativeTextColor
                        : (compactRoot.isWarm
                            ? Kirigami.Theme.neutralTextColor
                            : Kirigami.Theme.disabledTextColor)
                    font: Kirigami.Theme.smallFont
                    horizontalAlignment: Text.AlignHCenter
                    Layout.fillWidth: true
                    elide: Text.ElideRight
                }
            }
        }
    }
}
