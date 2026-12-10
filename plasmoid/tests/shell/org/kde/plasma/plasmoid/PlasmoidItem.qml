import QtQuick
Item {
    property bool expanded: false
    property bool expandedOnDragHover: false
    property bool activationTogglesExpanded: false
    property bool hideOnWindowDeactivate: true
    property int switchWidth: -1
    property int switchHeight: -1
    property Component compactRepresentation: null
    property Component fullRepresentation: null
    property Component preferredRepresentation: null
    property string toolTipMainText: ""
    property string toolTipSubText: "ALFC test tooltip"
    property int toolTipTextFormat: Text.AutoText
    property Item toolTipItem: null
}
