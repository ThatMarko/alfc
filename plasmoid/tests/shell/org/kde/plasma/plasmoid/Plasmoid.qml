import QtQuick
import QtCore

// Tracked shell-boundary fixture instantiated by runner.cpp for the
// Settings-backed Plasmoid.configuration model and default shell properties.
QtObject {
    property QtObject configuration: Settings {
        location: "file://" + alfcSettingsFile
        category: "General"
        property string serverUrl: ""
        property string webUiUrl: ""
        property int warningTemp: 90
        property bool compactShowIcon: false
    }
    property string title: "Aorus Laptop Fan Control"
    property string icon: "computer-laptop-symbolic"
    property int formFactor: 2
    property int containmentDisplayHints: 0
    property int status: 1
    property int backgroundHints: 1
    property int effectiveBackgroundHints: 1
    property list<QtObject> contextualActions
    property int toolTipTextFormat: Text.AutoText
    property bool hideOnWindowDeactivate: true
    signal activated()
    signal secondaryActivated()
    signal internalActionsChanged()
    property var configureAction: null
    function internalAction(name) {
        if (name === "configure") {
            return configureAction
        }
        return null
    }
}
