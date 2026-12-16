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
    readonly property bool activityMatchesSettings: backend == null
        || backend.activityMatchesSettings !== false
    readonly property bool staleActivity: hasTelemetrySnapshot && !hasActivity
        && fanControlAvailable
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
    readonly property int horizontalPanelDetailsWidth: Kirigami.Units.gridUnit * 9
    readonly property int horizontalPanelMaxWidth: Kirigami.Units.gridUnit * 16
    readonly property bool horizontalSingleLineExpected: !iconOnly
        && !verticalPanel
        && height > 0
        && height < primaryMetrics.boundingRect.height
            + secondaryMetrics.boundingRect.height
            + Kirigami.Units.smallSpacing * 2
    readonly property int computedHorizontalTextWidth: Math.ceil(
        horizontalSingleLineExpected
            ? (Math.max(primaryMetrics.advanceWidth, primaryMetrics.boundingRect.width)
                + Kirigami.Units.smallSpacing
                + Math.max(secondaryMetrics.advanceWidth, secondaryMetrics.boundingRect.width))
            : Math.max(
                primaryMetrics.advanceWidth,
                primaryMetrics.boundingRect.width,
                secondaryMetrics.advanceWidth,
                secondaryMetrics.boundingRect.width))
    readonly property int horizontalPanelPreferredWidth: Math.max(
        horizontalPanelDetailsWidth,
        Math.min(
            horizontalPanelMaxWidth,
            panelIconSize + Kirigami.Units.smallSpacing * 3 + computedHorizontalTextWidth))
    readonly property int horizontalPanelPreferredHeight: compactPanelExtent
    readonly property int verticalPanelPreferredWidth: compactPanelExtent
    readonly property int verticalPanelPreferredHeight: Kirigami.Units.gridUnit * 6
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
    // sensorFailure is absent on protocol 1.0 servers — treated as false
    readonly property bool sensorFailure: hasTelemetrySnapshot
        && safeActivity.sensorFailure === true
    readonly property bool criticalThermalOverride: hasTelemetrySnapshot
        && !sensorFailure
        && Math.max(safeActivity.avgCPUTemp, safeActivity.avgGPUTemp) >= 95
    readonly property bool fixedSensorOverride: hasTelemetrySnapshot
        && activityMatchesSettings
        && fixedModeEnabled
        && sensorFailure
        && Math.round(safeActivity.target) > safeState.fixedPercentage
        && (safeState.fixedPercentage === 0 || Math.round(safeActivity.target) === 100)
    readonly property bool fixedCriticalOverride: hasTelemetrySnapshot
        && activityMatchesSettings
        && fixedModeEnabled
        && !sensorFailure
        && safeActivity.target === 100
        && safeState.fixedPercentage !== 100
        && Math.max(safeActivity.avgCPUTemp, safeActivity.avgGPUTemp) >= 90
    readonly property bool fixedOverrideActive: (criticalThermalOverride || fixedSensorOverride || fixedCriticalOverride)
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

        if (!protocolCompatible) {
            return i18n("Protocol %1", protocolVersion)
        }

        if (!hasState) {
            return i18n("Syncing")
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
            // The backend can override a fixed preset: at critical temperatures
            // (including the latched 90-94°C release band), or on sensor failure
            // (fixed 0% fails hot, or a latched emergency remains at 100%). Show
            // the commanded target only for those actual override conditions,
            // not transient mismatches while a preset or mode awaits telemetry.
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

    TextMetrics {
        id: primaryMetrics

        font: {
            const base = Kirigami.Theme.defaultFont
            return base.pixelSize > 0
                ? Qt.font({ family: base.family, pixelSize: base.pixelSize, bold: true })
                : Qt.font({
                    family: base.family,
                    pointSize: base.pointSize > 0 ? base.pointSize : 10,
                    bold: true
                })
        }
        text: compactRoot.primaryText
    }

    TextMetrics {
        id: secondaryMetrics

        font: Kirigami.Theme.smallFont
        text: compactRoot.secondaryText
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
    Layout.minimumWidth: verticalPanel
        ? -1
        : (iconOnly ? Kirigami.Units.iconSizes.small : compactPanelExtent)
    Layout.minimumHeight: verticalPanel
        ? (iconOnly ? Kirigami.Units.iconSizes.small : compactPanelExtent)
        : -1
    Layout.preferredWidth: iconOnly
        ? Math.max(compactPanelExtent, height)
        : (verticalPanel
            ? verticalPanelPreferredWidth
            : horizontalPanelPreferredWidth)
    Layout.preferredHeight: iconOnly
        ? Math.max(compactPanelExtent, width)
        : (verticalPanel
            ? verticalPanelPreferredHeight
            : horizontalPanelPreferredHeight)
    Layout.maximumWidth: iconOnly
        ? Infinity
        : (verticalPanel ? Infinity : horizontalPanelMaxWidth)
    Layout.maximumHeight: iconOnly
        ? Infinity
        : (verticalPanel ? verticalPanelPreferredHeight : Infinity)

    function handlePointerActivation(button) {
        if (button === Qt.MiddleButton) {
            if (typeof Plasmoid.secondaryActivated === "function") {
                Plasmoid.secondaryActivated()
            } else {
                compactRoot.plasmoidItem.toggleFanMode()
            }
            return
        }

        if (button === Qt.LeftButton) {
            compactRoot.plasmoidItem.expanded = !activationArea.wasExpanded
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

    Rectangle {
        objectName: "compactFocusIndicator"

        anchors.fill: parent
        radius: Kirigami.Units.smallSpacing
        color: Qt.alpha(Kirigami.Theme.focusColor, 0.14)
        border.width: 1
        border.color: Kirigami.Theme.focusColor
        visible: compactRoot.activeFocus
        z: 99
    }

    MouseArea {
        id: activationArea
        objectName: "compactActivationArea"

        property bool wasExpanded: false

        anchors.fill: parent
        z: 100
        acceptedButtons: Qt.LeftButton | Qt.MiddleButton
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onPressed: wasExpanded = compactRoot.plasmoidItem.expanded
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
                    activationArea.wasExpanded = true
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
                id: compactIcon
                objectName: "compactOnlyIcon"

                anchors.centerIn: parent
                width: Kirigami.Units.iconSizes.roundedIconSize(
                    Math.min(parent.width, parent.height))
                height: width
                source: Plasmoid.icon
                active: compactRoot.hasActivity
                    || activationArea.containsMouse
                    || compactRoot.activeFocus
            }

            Loader {
                anchors.right: compactIcon.right
                anchors.top: compactIcon.top
                anchors.margins: 0
                sourceComponent: statusBadge
            }
        }
    }

    Component {
        id: horizontalComponent

        Item {
            id: horizontalContent
            objectName: "compactHorizontalContent"

            readonly property bool singleLine: height > 0
                && height < primaryLabel.implicitHeight
                    + secondaryLabel.implicitHeight
                    + Kirigami.Units.smallSpacing * 2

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
                    Layout.alignment: Qt.AlignVCenter

                    Kirigami.Icon {
                        anchors.centerIn: parent
                        width: compactRoot.panelIconSize
                        height: compactRoot.panelIconSize
                        source: Plasmoid.icon
                        active: compactRoot.hasActivity
                            || activationArea.containsMouse
                            || compactRoot.activeFocus
                    }

                    Loader {
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 0
                        sourceComponent: statusBadge
                    }
                }

                GridLayout {
                    Layout.fillWidth: true
                    Layout.alignment: Qt.AlignVCenter
                    columns: horizontalContent.singleLine ? 2 : 1
                    columnSpacing: Kirigami.Units.smallSpacing
                    rowSpacing: 0

                    PlasmaComponents.Label {
                        id: primaryLabel
                        text: compactRoot.primaryText
                        font.bold: true
                        Layout.fillWidth: !horizontalContent.singleLine
                        elide: Text.ElideRight
                    }

                    PlasmaComponents.Label {
                        id: secondaryLabel
                        text: compactRoot.secondaryText
                        color: compactRoot.isCritical
                            ? Kirigami.Theme.negativeTextColor
                            : (compactRoot.isWarm
                                ? Kirigami.Theme.neutralTextColor
                                : Kirigami.Theme.disabledTextColor)
                        font: Kirigami.Theme.smallFont
                        Layout.fillWidth: true
                        Layout.alignment: Qt.AlignVCenter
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
                            || compactRoot.activeFocus
                    }

                    Loader {
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 0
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
