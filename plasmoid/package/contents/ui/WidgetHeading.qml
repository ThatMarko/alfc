pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Templates as T

import org.kde.plasma.components as PlasmaComponents
import org.kde.plasma.extras as PlasmaExtras

PlasmaExtras.BasicPlasmoidHeading {
    id: headingRoot

    required property string webUiUrl
    property var plasmoidItem: null
    property bool showPinButton: false

    PlasmaComponents.ToolButton {
        Accessible.name: i18n("Open web interface")
        icon.name: "internet-web-browser"
        display: T.AbstractButton.IconOnly
        enabled: headingRoot.webUiUrl.length > 0
        onClicked: Qt.openUrlExternally(headingRoot.webUiUrl)
        PlasmaComponents.ToolTip {
            text: i18n("Open the web interface")
        }
    }

    PlasmaComponents.ToolButton {
        id: pinButton

        visible: headingRoot.showPinButton && headingRoot.plasmoidItem !== null
        checkable: true
        checked: headingRoot.plasmoidItem !== null
            && !headingRoot.plasmoidItem.hideOnWindowDeactivate
        icon.name: "window-pin"
        display: T.AbstractButton.IconOnly
        Accessible.name: i18n("Keep Open")
        onToggled: {
            if (headingRoot.plasmoidItem !== null) {
                headingRoot.plasmoidItem.hideOnWindowDeactivate = !checked
            }
        }
        PlasmaComponents.ToolTip {
            text: i18n("Keep Open")
        }
    }
}
