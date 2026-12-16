pragma ComponentBehavior: Bound

import QtQuick
import "WidgetUrls.js" as WidgetUrls
import org.kde.plasma.plasmoid

QtObject {
    id: root

    readonly property string defaultServerUrl: "ws://localhost:5522/ws"
    readonly property string configuredServerUrl: String(Plasmoid.configuration.serverUrl ?? "").trim()
    readonly property string configuredWebUiUrl: String(Plasmoid.configuration.webUiUrl ?? "").trim()
    readonly property bool serverUrlValid: root.isValidWebSocketUrl(root.configuredServerUrl)
    readonly property string configurationError: root.serverUrlValid
        ? ""
        : i18n("Configured Server URL is invalid. It must start with ws:// or wss:// and end with /ws.")
    readonly property string serverUrl: root.serverUrlValid
        ? root.normalizeServerUrl(root.configuredServerUrl)
        : ""
    readonly property string webUiUrl: root.serverUrlValid
        ? root.deriveWebUiUrl(root.serverUrl, root.configuredWebUiUrl)
        : ""
    readonly property int warningTemp: {
        const configured = Number(Plasmoid.configuration.warningTemp ?? 90)
        if (!Number.isFinite(configured)) return 90
        return Math.min(110, Math.max(50, Math.round(configured)))
    }
    readonly property bool compactShowIcon: Boolean(Plasmoid.configuration.compactShowIcon)

    function normalizeServerUrl(value) {
        const trimmed = String(value ?? "").trim()
        return trimmed.length > 0 ? trimmed : root.defaultServerUrl
    }

    function isValidWebSocketUrl(value) {
        return WidgetUrls.isValidWebSocketUrl(value)
    }

    function isValidHttpUrl(value) {
        return WidgetUrls.isValidHttpUrl(value)
    }

    function deriveWebUiUrl(serverUrlVal, configuredWebUiUrlVal) {
        return WidgetUrls.deriveWebUiUrl(
            root.normalizeServerUrl(serverUrlVal), configuredWebUiUrlVal)
    }
}
