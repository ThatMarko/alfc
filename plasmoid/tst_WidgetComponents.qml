import QtQuick
import QtQuick.Layouts
import QtTest
import QtWebSockets

Item {
    id: fixture
    width: 900
    height: 900
    property var full: null
    property var shell: null
    property var compact: null
    property var mainPeer: null

    Component {
        id: mainWsServerComponent
        // Construct with listen: true so QQmlWebSocketServer binds its
        // ephemeral port inside componentComplete() before m_componentCompleted
        // flips to true (avoiding Qt's setPort() re-entrancy closing the server).
        WebSocketServer {
            host: "127.0.0.1"
            port: 0
            listen: true
            accept: true
            onClientConnected: function (webSocket) {
                fixture.mainPeer = webSocket
            }
        }
    }

    QtObject {
        id: backend
        property bool ready: true
        property bool hasState: true
        property bool isConnected: true
        property bool isConnecting: false
        property bool hasActivity: false
        property bool hasFreshActivity: false
        property bool initialActivityTimedOut: false
        property int activityAgeMs: 0
        property bool modeRequestPending: false
        property bool protocolCompatible: true
        property bool activityMatchesSettings: true
        property string protocolVersion: "1.1"
        property string lastError: ""
        property string lastRequestError: ""
        property string url: "ws://first.example/ws"
        property var latestActivity: null
        property var latestState: ({})
        property var calls: []
        signal requestFinished(string requestId, bool ok, string errorMessage, var message)
        function command(kind, value) {
            const id = kind + "-" + calls.length
            calls = calls.concat([{kind: kind, value: value, id: id}])
            return id
        }
        function setFixedMode(value) { return command("mode", value) }
        function setFixedPercentage(value) { return command("fixed", value) }
        function setGpuBoost(value) { return command("boost", value) }
        function applyTune(pl1, pl2) { return command("tune", [pl1, pl2]) }
        function setFanTables(cpu, gpu) { return command("curves", [cpu, gpu]) }
        function reconnect() { command("reconnect", null) }
    }

    TestCase {
        name: "WidgetComponents_ShellBoundary"
        when: windowShown

        function state(changes) {
            return Object.assign({protocolVersion: "1.1", doFixedSpeed: false,
                fixedPercentage: 50, pl1: 37, pl2: 106, gpuBoost: false,
                isFanControlAvailable: true, isCpuTuningAvailable: true,
                isGpuBoostAvailable: true, restartRequired: false,
                cpuFanTable: [[40, 30], [90, 100]], gpuFanTable: [[40, 30], [90, 100]]}, changes)
        }

        function component(name, properties) {
            const definition = Qt.createComponent("file://" + alfcComponentUi + "/" + name + ".qml")
            compare(definition.status, Component.Ready, definition.errorString())
            const item = createTemporaryObject(definition, fixture, properties || {})
            verify(item !== null, definition.errorString())
            return item
        }

        function initTestCase() {
            if (alfcTestTier === "qt-only") return
            // Import failure must fail this required tier, including installed
            // plugin loader/ABI failures. There is no skip in this tier.
            fixture.shell = Qt.createQmlObject('import QtQuick; import org.kde.plasma.plasmoid; QtObject { property var api: Plasmoid }', fixture)
        }

        function init() {
            if (alfcTestTier === "qt-only") skip("Explicit Qt-only tier; real Plasma/Kirigami controls run in the required component job.")
            backend.calls = []
            backend.isConnected = true
            backend.ready = true
            backend.hasState = true
            backend.hasActivity = false
            backend.hasFreshActivity = false
            backend.initialActivityTimedOut = false
            backend.protocolCompatible = true
            backend.activityMatchesSettings = true
            backend.latestActivity = null
            backend.url = "ws://first.example/ws"
            backend.latestState = state({})
            fixture.full = component("FullRepresentation", {backend: backend,
                webUiUrl: "http://localhost:5522", isPlanar: false,
                warningTemp: 90, width: 700, height: 850})
            waitForRendering(fixture.full)
        }

        function cleanup() {
            // Temporary objects are destroyed by QtTest, removing the real
            // component Connections, loaders and feedback timers each case.
            fixture.full = null
            fixture.compact = null
            fixture.mainPeer = null
            if (fixture.shell !== null) {
                fixture.shell.api.reset()
                fixture.shell.api.configuration.serverUrl = ""
                fixture.shell.api.configuration.webUiUrl = ""
                fixture.shell.api.configuration.warningTemp = 90
                fixture.shell.api.configuration.compactShowIcon = false
            }
        }

        function test_pendingOperationsAreIndependentAndCorrelated() {
            fixture.full.requestMode("fixed")
            fixture.full.requestFixedPercentage()
            fixture.full.requestTune()
            verify(fixture.full.modeBusy)
            verify(fixture.full.fixedBusy)
            verify(fixture.full.tuningBusy)
            backend.requestFinished("another-client", true, "", null)
            verify(fixture.full.modeBusy)
            backend.requestFinished(fixture.full.pendingFixedRequestId, false, "Disk full", null)
            verify(!fixture.full.fixedBusy)
            verify(fixture.full.modeBusy)
            verify(fixture.full.tuningBusy)
            verify(fixture.full.feedbackText.indexOf("Disk full") !== -1)
        }

        function test_pendingBoostUsesRealAccessibleControl() {
            const control = findChild(fixture.full, "gpuBoostSwitch")
            verify(control !== null)
            compare(control.Accessible.name, "GPU boost")
            control.clicked()
            verify(fixture.full.boostBusy)
            verify(!control.enabled)
            fixture.full.requestFixedPercentage()
            verify(fixture.full.fixedBusy)
            backend.requestFinished(fixture.full.pendingBoostRequestId, false, "Unavailable", null)
            verify(!fixture.full.boostBusy)
            verify(fixture.full.fixedBusy)
        }

        function test_disconnectRetiresRequestsWithoutReplay() {
            fixture.full.requestMode("fixed")
            fixture.full.requestFixedPercentage()
            const id = fixture.full.pendingModeRequestId
            backend.isConnected = false
            verify(!fixture.full.modeBusy)
            verify(!fixture.full.fixedBusy)
            verify(fixture.full.feedbackText.indexOf("Connection lost") !== -1)
            backend.requestFinished(id, true, "", null)
            backend.isConnected = true
            compare(backend.calls.length, 2)
            verify(!fixture.full.modeBusy)
        }

        function test_unrelatedAuthoritativeFieldsPreserveDrafts() {
            fixture.full.draftFixedPercentage = "63"
            fixture.full.fixedDraftDirty = true
            fixture.full.draftPl1 = "45"
            fixture.full.pl1DraftDirty = true
            backend.latestState = state({gpuBoost: true})
            compare(fixture.full.draftFixedPercentage, "63")
            compare(fixture.full.draftPl1, "45")
        }

        function test_changedAuthoritativeFieldResynchronizesOnlyThatDraft() {
            fixture.full.draftFixedPercentage = "63"
            fixture.full.fixedDraftDirty = true
            fixture.full.draftPl1 = "45"
            fixture.full.pl1DraftDirty = true
            const field = findChild(fixture.full, "fixedPercentageField")
            field.forceActiveFocus()
            field.text = "63"
            backend.latestState = state({fixedPercentage: 72})
            compare(fixture.full.draftFixedPercentage, "72")
            compare(field.text, "72")
            verify(!fixture.full.fixedDraftDirty)
            compare(fixture.full.draftPl1, "45")
            verify(fixture.full.pl1DraftDirty)
        }

        function test_newEndpointLoadsItsOwnDrafts() {
            fixture.full.draftFixedPercentage = "63"
            fixture.full.fixedDraftDirty = true
            fixture.full.requestFixedPercentage()
            const interrupted = fixture.full.pendingFixedRequestId
            verify(fixture.full.fixedBusy)
            backend.isConnected = false
            verify(!fixture.full.fixedBusy)
            backend.url = "ws://second.example/ws"
            backend.latestState = state({fixedPercentage: 80, pl1: 40})
            backend.isConnected = true
            compare(fixture.full.draftFixedPercentage, "80")
            compare(fixture.full.draftPl1, "40")
            verify(!fixture.full.fixedDraftDirty)
            backend.requestFinished(interrupted, true, "", null)
            compare(fixture.full.draftFixedPercentage, "80")
            compare(backend.calls.length, 1)
        }

        function test_capabilityLossBlocksOnlyAffectedRequests() {
            backend.latestState = state({isFanControlAvailable: false, restartRequired: true})
            fixture.full.requestMode("fixed")
            fixture.full.requestFixedPercentage()
            compare(backend.calls.length, 0)
            fixture.full.requestTune()
            compare(backend.calls.length, 1)
            verify(fixture.full.restartRequired)
            compare(fixture.full.connectionSummaryText, "Fan control unavailable")
        }

        function test_tuneDraftRejectsOutOfRangeLimits_data() {
            return [
                {tag: "zero-pl1", pl1: "0", pl2: "106"},
                {tag: "below-floor-pl1", pl1: "14", pl2: "106"},
                {tag: "above-ceiling-pl1", pl1: "116", pl2: "120"},
                {tag: "above-ceiling-pl2", pl1: "37", pl2: "151"},
                {tag: "pl1-above-pl2", pl1: "100", pl2: "90"}
            ]
        }

        function test_tuneDraftRejectsOutOfRangeLimits(data) {
            fixture.full.draftPl1 = data.pl1
            fixture.full.draftPl2 = data.pl2
            verify(!fixture.full.tuneDraftValid)
            fixture.full.requestTune()
            compare(backend.calls.length, 0)
            verify(!findChild(fixture.full, "applyTuneButton").enabled)
        }

        function test_tuneDraftAcceptsBoundaryLimits_data() {
            return [
                {tag: "floors", pl1: "15", pl2: "15"},
                {tag: "ceilings", pl1: "115", pl2: "150"}
            ]
        }

        function test_tuneDraftAcceptsBoundaryLimits(data) {
            fixture.full.draftPl1 = data.pl1
            fixture.full.draftPl2 = data.pl2
            verify(fixture.full.tuneDraftValid)
            verify(findChild(fixture.full, "applyTuneButton").enabled)
            fixture.full.requestTune()
            compare(backend.calls.length, 1)
            compare(backend.calls[0].kind, "tune")
        }

        function test_criticalThermalOverrideSurfacedOnFanTile() {
            backend.latestActivity = {avgCPUTemp: 96, avgGPUTemp: 70, appliedSpeed: 100, target: 100}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            verify(fixture.full.criticalThermalOverride)
            const tile = findChild(fixture.full, "fanMetricTile")
            verify(tile !== null)
            verify(tile.subtitle.indexOf("Emergency") >= 0)
            verify(tile.subtitle.indexOf("100%") >= 0)
        }

        function test_compactFixedModeShowsOverrideTarget() {
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 0})
            backend.latestActivity = {avgCPUTemp: 96, avgGPUTemp: 70, appliedSpeed: 100, target: 100}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            const item = makeCompact()
            compare(item.secondaryText, "Fixed 0% — override 100%")

            // Fixed 0% with sensor failure also shows the backend fail-hot override.
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 80, target: 80, sensorFailure: true}
            compare(item.secondaryText, "Fixed 0% — override 80%")

            // A latched critical emergency (100%) retained across sensor failure
            // with a nonzero fixed preset also surfaces as an override.
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 30})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 100, target: 100, sensorFailure: true}
            compare(item.secondaryText, "Fixed 30% — override 100%")

            // The backend latches emergency until temperatures drop below 90°C,
            // so the 90–94°C release band must still show the override.
            backend.latestActivity = {avgCPUTemp: 92, avgGPUTemp: 70, appliedSpeed: 100, target: 100, sensorFailure: false}
            compare(item.secondaryText, "Fixed 30% — override 100%")

            // Ordinary preset or mode updates arriving before the next telemetry
            // tick must not flash a false override label.
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 70})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 50, target: 50, sensorFailure: false}
            compare(item.secondaryText, "Fixed 70%")
        }

        function test_fullFixedOverrideShowsFailHotAndCriticalStates() {
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 0})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 80, target: 80, sensorFailure: true}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            verify(fixture.full.fixedOverrideActive)
            const modeTile = findChild(fixture.full, "modeMetricTile")
            const hint = findChild(fixture.full, "modePolicyHint")
            verify(modeTile !== null)
            verify(hint !== null)
            compare(modeTile.subtitle, "Stored speed 0% — override 80%")
            verify(hint.text.indexOf("sensor-failure policy") >= 0)
            verify(hint.text.indexOf("80%") >= 0)

            backend.latestActivity = {avgCPUTemp: 96, avgGPUTemp: 70, appliedSpeed: 100, target: 100, sensorFailure: false}
            verify(fixture.full.fixedOverrideActive)
            verify(modeTile.subtitle.indexOf("override 100%") >= 0)
            verify(hint.text.indexOf("critical temperatures") >= 0)

            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 30})
            backend.latestActivity = {avgCPUTemp: 92, avgGPUTemp: 70, appliedSpeed: 100, target: 100, sensorFailure: false}
            verify(fixture.full.fixedOverrideActive)
            verify(modeTile.subtitle.indexOf("override 100%") >= 0)

            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 70})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 50, target: 50, sensorFailure: false}
            verify(!fixture.full.fixedOverrideActive)
            compare(modeTile.subtitle, "Stored speed 70%")
            verify(hint.text.indexOf("stays locked") >= 0)
        }

        function test_staleActivityDoesNotClaimSettingsDependentOverrides() {
            backend.latestState = state({doFixedSpeed: false, fixedPercentage: 100})
            backend.latestActivity = {avgCPUTemp: 92, avgGPUTemp: 70, appliedSpeed: 100, target: 100, sensorFailure: false}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            backend.activityMatchesSettings = false
            const item = makeCompact()
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 30})
            compare(item.secondaryText, "Fixed 30%")
            verify(!fixture.full.fixedOverrideActive)
            compare(findChild(fixture.full, "modeMetricTile").subtitle, "Stored speed 30%")

            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 100, target: 100, sensorFailure: true}
            compare(item.secondaryText, "Fixed 30%")
            verify(!fixture.full.fixedOverrideActive)

            backend.latestActivity = {avgCPUTemp: 92, avgGPUTemp: 70, appliedSpeed: 100, target: 100, sensorFailure: false}
            backend.activityMatchesSettings = true
            compare(item.secondaryText, "Fixed 30% — override 100%")
            verify(fixture.full.fixedOverrideActive)
        }

        function test_unavailableFanControlMarksCachedReadingsLastKnown() {
            backend.latestActivity = {avgCPUTemp: 55, avgGPUTemp: 60, appliedSpeed: 50, target: 50}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            backend.latestState = state({isFanControlAvailable: false})
            backend.hasFreshActivity = false
            waitForRendering(fixture.full)
            compare(fixture.full.connectionSummaryText, "Fan control unavailable")
            verify(fixture.full.hasTelemetrySnapshot)
            verify(!fixture.full.staleActivity)
            verify(fixture.full.lastKnownUnavailable)
            verify(!findChild(fixture.full, "staleTelemetryMessage").visible)
            const cpuTile = findChild(fixture.full, "cpuMetricTile")
            const gpuTile = findChild(fixture.full, "gpuMetricTile")
            verify(cpuTile.value.indexOf("55") >= 0)
            verify(gpuTile.value.indexOf("60") >= 0)
            verify(cpuTile.subtitle.indexOf("Last known") >= 0)
            verify(cpuTile.subtitle.indexOf("Stale") < 0)
            verify(gpuTile.subtitle.indexOf("Last known") >= 0)
            verify(gpuTile.subtitle.indexOf("Stale") < 0)
        }

        function test_compactUnsupportedProtocolShowsProtocolSecondary() {
            backend.protocolCompatible = false
            backend.protocolVersion = "2.0"
            backend.hasState = false
            const item = makeCompact()
            compare(item.primaryText, "Unsupported")
            compare(item.secondaryText, "Protocol 2.0")
        }

        function test_modePolicyHintReflectsSensorFailurePolicies() {
            backend.latestState = state({doFixedSpeed: true, fixedPercentage: 50})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 50, target: 50, sensorFailure: true}
            backend.hasActivity = true
            backend.hasFreshActivity = true
            const hint = findChild(fixture.full, "modePolicyHint")
            verify(hint.text.indexOf("retains the configured fan speed") >= 0)

            backend.latestState = state({doFixedSpeed: false})
            backend.latestActivity = {avgCPUTemp: 60, avgGPUTemp: 55, appliedSpeed: 100, target: 100, sensorFailure: true}
            verify(hint.text.indexOf("sensor-failure policy") >= 0)
            verify(hint.text.indexOf("100%") >= 0)
        }

        function test_missingStaleFailedAndUnconfirmedTelemetry() {
            compare(fixture.full.connectionSummaryText, "Connected, waiting for telemetry")
            backend.initialActivityTimedOut = true
            compare(fixture.full.connectionSummaryText, "Telemetry unavailable")
            backend.initialActivityTimedOut = false
            backend.latestActivity = {avgCPUTemp: 55, avgGPUTemp: 60, appliedSpeed: null, target: 50}
            backend.hasActivity = true
            backend.activityAgeMs = 12500
            compare(fixture.full.connectionSummaryText, "Telemetry stale")
            compare(fixture.full.safeActivity.appliedSpeed, null)
            backend.hasFreshActivity = true
            compare(fixture.full.connectionSummaryText, "Live telemetry")
            backend.latestActivity = Object.assign({}, backend.latestActivity, {sensorFailure: true})
            compare(fixture.full.connectionSummaryText, "Sensor error")
            const fanTile = findChild(fixture.full, "fanMetricTile")
            verify(fanTile !== null)
            compare(fanTile.subtitle, "Sensor error — target 50%")
        }

        function test_fixedFieldHasKeyboardNameAndAcceptsKeyboardApply() {
            const field = findChild(fixture.full, "fixedPercentageField")
            verify(field !== null)
            compare(field.Accessible.name, "Fixed fan speed percentage")
            field.forceActiveFocus()
            verify(field.activeFocus)
            keyClick(Qt.Key_A, Qt.ControlModifier)
            keyClick(Qt.Key_6)
            keyClick(Qt.Key_1)
            keyClick(Qt.Key_Return)
            compare(backend.calls[0].kind, "fixed")
            compare(backend.calls[0].value, 61)
        }

        function makeCompact() {
            const definition = Qt.createQmlObject('import QtQuick; import org.kde.plasma.plasmoid; PlasmoidItem {}', fixture)
            fixture.compact = component("CompactRepresentation", {backend: backend,
                plasmoidItem: definition, width: 250, height: 40})
            return fixture.compact
        }

        function test_compactStatesAndKeyboardActivation() {
            const item = makeCompact()
            const activation = createTemporaryQmlObject('import QtTest; SignalSpy {}', fixture)
            activation.target = fixture.shell.api
            activation.signalName = "activated"
            compare(item.primaryText, "Waiting")
            backend.initialActivityTimedOut = true
            compare(item.primaryText, "No telemetry")
            backend.latestState = state({restartRequired: true})
            compare(item.primaryText, "Restart ALFC")
            item.forceActiveFocus()
            keyClick(Qt.Key_Space)
            compare(activation.count, 1)
            backend.isConnected = false
            compare(item.primaryText, "ALFC")
            compare(item.secondaryText, "Offline")
        }

        function test_compactPanelAndDesktopWidths() {
            const item = makeCompact()
            item.width = 32
            verify(!item.showHorizontalPanelDetails)
            item.width = 600
            verify(item.showHorizontalPanelDetails)
            item.iconOnly = true
            verify(!item.showHorizontalPanelDetails)
            item.iconOnly = false
            // Actual PlasmaCore enum; the shell fixture only owns formFactor.
            fixture.shell.api.formFactor = 3
            verify(item.verticalPanel)
            item.height = 400
            verify(item.showVerticalPanelDetails)
            fixture.shell.api.formFactor = 2
        }

        function test_narrowAndDesktopFullLayouts() {
            fixture.full.width = 400
            verify(!fixture.full.isWide)
            fixture.full.isPlanar = true
            fixture.full.width = 900
            verify(fixture.full.isWide)
            fixture.full.setFeedback("A long translated diagnostic. ".repeat(30), "error")
            waitForRendering(fixture.full)
            verify(fixture.full.implicitWidth >= 0)
        }

        function textEditorIn(item) {
            if (typeof item.getText === "function") return item
            for (const child of item.children || []) {
                const found = textEditorIn(child)
                if (found !== null) return found
            }
            return null
        }

        function test_backendErrorMarkupRemainsLiteralText() {
            const diagnostic = "PERSISTENCE_ERROR: <b>Disk full</b> & <path>\nA  B"
            const notice = component("InlineStatusMessage", {
                width: 600, messageText: diagnostic, tone: "error"
            })
            waitForRendering(notice)
            const textEditor = textEditorIn(notice)
            verify(textEditor !== null)
            // Qt's rich-text document represents rendered line breaks with
            // Unicode line/paragraph separators; compare their text semantics.
            compare(textEditor.getText(0, textEditor.length).replace(/[\u2028\u2029]/g, "\n"), diagnostic)
        }

        function test_configAliasesValidationAndSettingsUpdates() {
            const config = component("ConfigGeneral", {width: 500})
            config.cfg_serverUrl = "ws://[::1]:5522/ws/"
            config.cfg_webUiUrl = ""
            config.cfg_warningTemp = 100
            config.cfg_compactShowIcon = true
            verify(config.serverUrlValid)
            compare(config.derivedWebUiUrl, "http://[::1]:5522")
            config.cfg_serverUrl = "file:///etc/passwd"
            verify(!config.serverUrlValid)
            config.cfg_serverUrl = "ws://localhost:5522/ws"
            config.cfg_webUiUrl = "javascript:alert(1)"
            verify(!config.webUiUrlValid)
            const settings = component("WidgetSettings", {})
            fixture.shell.api.configuration.serverUrl = " ws://[::1]:5522/ws "
            fixture.shell.api.configuration.warningTemp = config.cfg_warningTemp
            fixture.shell.api.configuration.compactShowIcon = config.cfg_compactShowIcon
            compare(settings.serverUrl, "ws://[::1]:5522/ws")
            compare(settings.warningTemp, 100)
            fixture.shell.api.configuration.warningTemp = 10
            compare(component("WidgetSettings", {}).warningTemp, 50)
            fixture.shell.api.configuration.warningTemp = 200
            compare(component("WidgetSettings", {}).warningTemp, 110)
            // Restore the valid value before flushing; the out-of-range writes
            // above only test read-side clamping and must not be persisted.
            fixture.shell.api.configuration.warningTemp = config.cfg_warningTemp
            verify(settings.compactShowIcon)
            // Settings batches notified-property writes; sync alone flushes
            // QSettings, not the still-pending property-write timer.
            tryVerify(function() {
                return String(fixture.shell.api.configuration.value("serverUrl", "")).trim()
                    === "ws://[::1]:5522/ws"
            })
            fixture.shell.api.configuration.sync()
            // A fresh real QSettings reader verifies stored adapter values.
            // Plasma's KConfig dialog remains a session gate.
            const reloaded = createTemporaryQmlObject('import QtCore; Settings { location: "file://" + alfcSettingsFile; category: "General"; property string serverUrl: ""; property int warningTemp: 90; property bool compactShowIcon: false }', fixture)
            reloaded.sync()
            compare(reloaded.serverUrl.trim(), "ws://[::1]:5522/ws")
            compare(reloaded.warningTemp, 100)
            verify(reloaded.compactShowIcon)
            compare(findChild(config, "serverUrlField").Accessible.name, "Server URL")
            compare(findChild(config, "webUiUrlField").Accessible.name, "Web interface URL")
        }

        function test_configGeneralInvalidUrlGuardAndSettingsError() {
            const config = component("ConfigGeneral", {width: 500})
            const serverField = findChild(config, "serverUrlField")
            const webField = findChild(config, "webUiUrlField")
            verify(serverField !== null)
            verify(webField !== null)

            serverField.text = "ws://[::1]:5522/ws/"
            verify(config.serverUrlValid)
            compare(config.cfg_serverUrl, "ws://[::1]:5522/ws/")

            serverField.text = "http://invalid-host"
            verify(!config.serverUrlValid)
            compare(serverField.text, "http://invalid-host")
            compare(config.cfg_serverUrl, "ws://[::1]:5522/ws/")

            webField.text = "http://localhost:3000"
            verify(config.webUiUrlValid)
            compare(config.cfg_webUiUrl, "http://localhost:3000")

            webField.text = "javascript:alert(1)"
            verify(!config.webUiUrlValid)
            compare(webField.text, "javascript:alert(1)")
            compare(config.cfg_webUiUrl, "http://localhost:3000")

            const settings = component("WidgetSettings", {})
            fixture.shell.api.configuration.serverUrl = "http://bad"
            verify(!settings.serverUrlValid)
            compare(settings.serverUrl, "")
            verify(settings.configurationError.length > 0)

            fixture.full.configurationError = settings.configurationError
            const placeholder = findChild(fixture.full, "statusPlaceholder")
            verify(placeholder !== null && placeholder.visible)
            compare(placeholder.helpfulAction.text, "Configure Widget")
        }

        function test_compactPanelClickToCloseAndAdaptiveLayout() {
            const item = makeCompact()
            waitForRendering(item)
            const plasmoidItem = item.plasmoidItem
            verify(!plasmoidItem.expanded)

            mouseClick(item, item.width / 2, item.height / 2, Qt.LeftButton)
            verify(plasmoidItem.expanded)

            // Simulate Plasma closing the popup on window deactivation between
            // press and release; clicking the panel button must keep it closed.
            mousePress(item, item.width / 2, item.height / 2, Qt.LeftButton)
            plasmoidItem.expanded = false
            mouseRelease(item, item.width / 2, item.height / 2, Qt.LeftButton)
            verify(!plasmoidItem.expanded)

            item.width = 260
            item.height = 28
            waitForRendering(item)
            const horizontal = findChild(item, "compactHorizontalContent")
            verify(horizontal !== null)
            verify(horizontal.singleLine)

            item.height = 64
            waitForRendering(item)
            verify(!horizontal.singleLine)

            item.iconOnly = true
            compare(item.Layout.maximumWidth, Infinity)
            compare(item.Layout.maximumHeight, Infinity)

            item.forceActiveFocus()
            const focusIndicator = findChild(item, "compactFocusIndicator")
            verify(focusIndicator !== null && focusIndicator.visible)
        }

        function test_mainPlacementsAndRepresentationSwitching() {
            // Invalid URL keeps BackendConnection idle during placement checks.
            fixture.shell.api.configuration.serverUrl = "http://idle-for-placement-test"
            const mainItem = component("main", {})
            verify(mainItem.width > 0)
            verify(mainItem.height > 0)
            compare(mainItem.toolTipTextFormat, Text.PlainText)

            // Desktop (Planar)
            fixture.shell.api.formFactor = 0
            fixture.shell.api.containmentDisplayHints = 0
            verify(mainItem.isPlanar)
            verify(!mainItem.inPanel)
            verify(!mainItem.inTray)
            compare(mainItem.preferredRepresentation, null)
            verify(mainItem.switchWidth > 0)
            verify(mainItem.switchHeight > 0)
            compare(mainItem.toolTipItem, null)
            compare(mainItem.toolTipSubText, "")

            // Horizontal Panel
            fixture.shell.api.formFactor = 2
            fixture.shell.api.containmentDisplayHints = 0
            verify(mainItem.inPanel)
            verify(!mainItem.inTray)
            verify(!mainItem.isPlanar)
            compare(mainItem.preferredRepresentation, mainItem.compactRepresentation)
            compare(mainItem.switchWidth, -1)
            compare(mainItem.switchHeight, -1)
            verify(mainItem.toolTipItem !== null)

            // Thick Horizontal Panel (>128px) never inline-expands
            mainItem.width = 240
            mainItem.height = 180
            verify(mainItem.inPanel)
            compare(mainItem.preferredRepresentation, mainItem.compactRepresentation)
            compare(mainItem.switchWidth, -1)
            compare(mainItem.switchHeight, -1)

            // Vertical Panel
            fixture.shell.api.formFactor = 3
            fixture.shell.api.containmentDisplayHints = 0
            verify(mainItem.inPanel)
            verify(!mainItem.inTray)
            verify(!mainItem.isPlanar)
            compare(mainItem.preferredRepresentation, mainItem.compactRepresentation)
            compare(mainItem.switchWidth, -1)
            compare(mainItem.switchHeight, -1)

            // Panel System Tray
            fixture.shell.api.formFactor = 2
            fixture.shell.api.containmentDisplayHints = 2
            verify(mainItem.inTray)
            verify(!mainItem.inPanel)
            verify(!mainItem.isPlanar)
            verify(mainItem.iconOnlyCompact)
            compare(mainItem.preferredRepresentation, mainItem.compactRepresentation)
            compare(mainItem.switchWidth, -1)
            compare(mainItem.switchHeight, -1)

            // Desktop System Tray (Planar + ContainmentForcesSquarePlasmoids)
            fixture.shell.api.formFactor = 0
            fixture.shell.api.containmentDisplayHints = 2
            verify(mainItem.inTray)
            verify(!mainItem.inPanel)
            verify(!mainItem.isPlanar)
            verify(mainItem.iconOnlyCompact)
            compare(mainItem.preferredRepresentation, mainItem.compactRepresentation)
            compare(mainItem.switchWidth, -1)
            compare(mainItem.switchHeight, -1)

            // Application / plasmawindowed
            fixture.shell.api.formFactor = 4
            fixture.shell.api.containmentDisplayHints = 0
            verify(mainItem.isPlanar)
            verify(!mainItem.inPanel)
            verify(!mainItem.inTray)
            compare(mainItem.preferredRepresentation, mainItem.fullRepresentation)

            // Contextual actions: no duplicate Configure Widget, HighPriority Open Web UI, distinct icon
            compare(fixture.shell.api.contextualActions.length, 3)
            compare(fixture.shell.api.contextualActions[0].icon.name, "speedometer")
            compare(fixture.shell.api.contextualActions[1].icon.name, "view-refresh")
            compare(fixture.shell.api.contextualActions[2].text, "Open Web UI")
            compare(fixture.shell.api.contextualActions[2].priority, 256)
        }

        function test_mainStatusAttentionNarrowing() {
            const wsServer = createTemporaryObject(mainWsServerComponent, fixture)
            verify(wsServer !== null)
            verify(wsServer.listen)
            verify(wsServer.port > 0)
            const endpoint = String(wsServer.url).replace(/\/$/, "") + "/ws"
            fixture.shell.api.configuration.serverUrl = endpoint
            const mainItem = component("main", {})

            tryVerify(function () { return fixture.mainPeer !== null }, 3000)
            fixture.mainPeer.sendTextMessage(JSON.stringify({ kind: "state", data: state({}) }))
            tryCompare(mainItem.backend, "ready", true, 3000)
            compare(fixture.shell.api.status, 2)
            compare(fixture.shell.api.icon, "computer-laptop-symbolic")

            // Persistent degraded states stay ActiveStatus (2), never NeedsAttentionStatus (3).
            fixture.mainPeer.sendTextMessage(JSON.stringify({
                kind: "state", data: state({ restartRequired: true })
            }))
            tryCompare(mainItem, "restartRequired", true)
            compare(fixture.shell.api.status, 2)

            fixture.mainPeer.sendTextMessage(JSON.stringify({ kind: "state", data: state({}) }))
            tryCompare(mainItem, "restartRequired", false)
            mainItem.backend.activityStaleTimeout = 100
            tryCompare(mainItem, "telemetryUnavailable", true, 2500)
            compare(fixture.shell.api.status, 2)

            fixture.mainPeer.sendTextMessage(JSON.stringify({
                kind: "state", data: state({ protocolVersion: "2.0" })
            }))
            tryCompare(mainItem, "protocolCompatible", false)
            compare(fixture.shell.api.status, 2)

            // Restore healthy state and verify acute emergencies trigger NeedsAttentionStatus (3).
            mainItem.backend.activityStaleTimeout = 10000
            fixture.mainPeer.sendTextMessage(JSON.stringify({ kind: "state", data: state({}) }))
            tryCompare(mainItem.backend, "ready", true)

            fixture.mainPeer.sendTextMessage(JSON.stringify({
                kind: "fancontrolactivity",
                data: { avgCPUTemp: 92, avgGPUTemp: 65, appliedSpeed: 100, target: 100, sensorFailure: false }
            }))
            tryCompare(mainItem, "isOverheating", true)
            compare(fixture.shell.api.status, 3)

            fixture.mainPeer.sendTextMessage(JSON.stringify({
                kind: "fancontrolactivity",
                data: { avgCPUTemp: 55, avgGPUTemp: 55, appliedSpeed: 100, target: 100, sensorFailure: true }
            }))
            tryCompare(mainItem, "sensorFailure", true)
            compare(fixture.shell.api.status, 3)

            fixture.mainPeer.sendTextMessage(JSON.stringify({
                kind: "fancontrolactivity",
                data: { avgCPUTemp: 55, avgGPUTemp: 55, appliedSpeed: 40, target: 40, sensorFailure: false }
            }))
            tryCompare(mainItem, "sensorFailure", false)
            verify(!mainItem.isOverheating)
            compare(fixture.shell.api.status, 2)

            fixture.mainPeer.active = false
            wsServer.listen = false
            tryCompare(mainItem.backend, "isConnected", false, 3000)
            compare(fixture.shell.api.status, 1)
        }

        function test_fixedSpeedInlineHintAndDesktopBackgroundOpacity() {
            const hint = findChild(fixture.full, "fixedSpeedHint")
            verify(hint !== null)
            verify(!hint.visible)
            fixture.full.draftFixedPercentage = "150"
            verify(!fixture.full.fixedDraftValid)
            verify(hint.visible)
            fixture.full.draftFixedPercentage = "50"
            verify(fixture.full.fixedDraftValid)
            verify(!hint.visible)

            const card = component("SectionCard", {title: "Card", width: 300})
            const tile = component("MetricTile", {label: "CPU", value: "50°C", width: 150})
            fixture.shell.api.formFactor = 0
            fixture.shell.api.effectiveBackgroundHints = 1
            verify(!card.translucentDesktopSurface)
            verify(!tile.translucentDesktopSurface)
            fixture.shell.api.effectiveBackgroundHints = 0
            verify(card.translucentDesktopSurface)
            verify(tile.translucentDesktopSurface)
            fixture.shell.api.effectiveBackgroundHints = 4
            verify(card.translucentDesktopSurface)
            verify(tile.translucentDesktopSurface)
        }
    }
}
