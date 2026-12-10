#include <QDirIterator>
#include <QFile>
#include <QHostAddress>
#include <QJSValue>
#include <QList>
#include <QPointer>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQmlListProperty>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QUrl>
#include <QtQml/qqml.h>
#include <QtQuickTest/quicktest.h>

class PlasmoidShell : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject *configuration READ configuration CONSTANT)
    Q_PROPERTY(QString title READ title WRITE setTitle NOTIFY titleChanged)
    Q_PROPERTY(QString icon READ icon WRITE setIcon NOTIFY iconChanged)
    Q_PROPERTY(int formFactor READ formFactor WRITE setFormFactor NOTIFY formFactorChanged)
    Q_PROPERTY(int containmentDisplayHints READ containmentDisplayHints WRITE setContainmentDisplayHints NOTIFY containmentDisplayHintsChanged)
    Q_PROPERTY(int status READ status WRITE setStatus NOTIFY statusChanged)
    Q_PROPERTY(int backgroundHints READ backgroundHints WRITE setBackgroundHints NOTIFY backgroundHintsChanged)
    Q_PROPERTY(int effectiveBackgroundHints READ effectiveBackgroundHints WRITE setEffectiveBackgroundHints NOTIFY effectiveBackgroundHintsChanged)
    Q_PROPERTY(QQmlListProperty<QObject> contextualActions READ contextualActions NOTIFY contextualActionsChanged)
    Q_PROPERTY(QObject *configureAction READ configureAction WRITE setConfigureAction NOTIFY configureActionChanged)

public:
    static PlasmoidShell *s_instance;

    explicit PlasmoidShell(QObject *parent = nullptr) : QObject(parent) {}

    static PlasmoidShell *qmlAttachedProperties(QObject *) {
        Q_ASSERT(s_instance != nullptr);
        QQmlEngine::setObjectOwnership(s_instance, QQmlEngine::CppOwnership);
        return s_instance;
    }

    QObject *configuration() const { return m_configuration; }
    void setConfiguration(QObject *configuration) { m_configuration = configuration; }

    QString title() const { return m_title; }
    void setTitle(const QString &value) {
        if (m_title == value) return;
        m_title = value;
        emit titleChanged();
    }

    QString icon() const { return m_icon; }
    void setIcon(const QString &value) {
        if (m_icon == value) return;
        m_icon = value;
        emit iconChanged();
    }

    int formFactor() const { return m_formFactor; }
    void setFormFactor(int value) {
        if (m_formFactor == value) return;
        m_formFactor = value;
        emit formFactorChanged();
    }

    int containmentDisplayHints() const { return m_containmentDisplayHints; }
    void setContainmentDisplayHints(int value) {
        if (m_containmentDisplayHints == value) return;
        m_containmentDisplayHints = value;
        emit containmentDisplayHintsChanged();
    }

    int status() const { return m_status; }
    void setStatus(int value) {
        if (m_status == value) return;
        m_status = value;
        emit statusChanged();
    }

    int backgroundHints() const { return m_backgroundHints; }
    void setBackgroundHints(int value) {
        if (m_backgroundHints == value) return;
        m_backgroundHints = value;
        emit backgroundHintsChanged();
    }

    int effectiveBackgroundHints() const { return m_effectiveBackgroundHints; }
    void setEffectiveBackgroundHints(int value) {
        if (m_effectiveBackgroundHints == value) return;
        m_effectiveBackgroundHints = value;
        emit effectiveBackgroundHintsChanged();
    }

    QObject *configureAction() const { return m_configureAction; }
    void setConfigureAction(QObject *action) {
        if (m_configureAction == action) return;
        m_configureAction = action;
        emit configureActionChanged();
        emit internalActionsChanged();
    }

    QQmlListProperty<QObject> contextualActions() {
        return QQmlListProperty<QObject>(
            this, nullptr,
            &PlasmoidShell::appendContextualAction,
            &PlasmoidShell::contextualActionCount,
            &PlasmoidShell::contextualActionAt,
            &PlasmoidShell::clearContextualActions);
    }

    Q_INVOKABLE QObject *internalAction(const QString &name) const {
        if (name == QLatin1String("configure")) {
            return m_configureAction;
        }
        return nullptr;
    }

    Q_INVOKABLE void reset() {
        setTitle(QStringLiteral("Aorus Laptop Fan Control"));
        setIcon(QStringLiteral("computer-laptop-symbolic"));
        setFormFactor(2);
        setContainmentDisplayHints(0);
        setStatus(1);
        setBackgroundHints(1);
        setEffectiveBackgroundHints(1);
        setConfigureAction(nullptr);
        if (!m_contextualActions.isEmpty()) {
            m_contextualActions.clear();
            emit contextualActionsChanged();
        }
    }

signals:
    void titleChanged();
    void iconChanged();
    void formFactorChanged();
    void containmentDisplayHintsChanged();
    void statusChanged();
    void backgroundHintsChanged();
    void effectiveBackgroundHintsChanged();
    void contextualActionsChanged();
    void configureActionChanged();
    void activated();
    void secondaryActivated();
    void internalActionsChanged();

private:
    static void appendContextualAction(QQmlListProperty<QObject> *list, QObject *action) {
        auto *self = qobject_cast<PlasmoidShell *>(list->object);
        if (!self || !action) return;
        self->m_contextualActions.append(action);
        QObject::connect(action, &QObject::destroyed, self, [self](QObject *dead) {
            if (self->m_contextualActions.removeAll(dead) > 0) {
                emit self->contextualActionsChanged();
            }
        });
        emit self->contextualActionsChanged();
    }

    static qsizetype contextualActionCount(QQmlListProperty<QObject> *list) {
        auto *self = qobject_cast<PlasmoidShell *>(list->object);
        return self ? self->m_contextualActions.size() : 0;
    }

    static QObject *contextualActionAt(QQmlListProperty<QObject> *list, qsizetype index) {
        auto *self = qobject_cast<PlasmoidShell *>(list->object);
        return (self && index >= 0 && index < self->m_contextualActions.size())
            ? self->m_contextualActions.at(index)
            : nullptr;
    }

    static void clearContextualActions(QQmlListProperty<QObject> *list) {
        auto *self = qobject_cast<PlasmoidShell *>(list->object);
        if (!self || self->m_contextualActions.isEmpty()) return;
        self->m_contextualActions.clear();
        emit self->contextualActionsChanged();
    }

    QObject *m_configuration = nullptr;
    QPointer<QObject> m_configureAction;
    QString m_title = QStringLiteral("Aorus Laptop Fan Control");
    QString m_icon = QStringLiteral("computer-laptop-symbolic");
    int m_formFactor = 2;
    int m_containmentDisplayHints = 0;
    int m_status = 1;
    int m_backgroundHints = 1;
    int m_effectiveBackgroundHints = 1;
    QList<QObject *> m_contextualActions;
};

PlasmoidShell *PlasmoidShell::s_instance = nullptr;

QML_DECLARE_TYPE(PlasmoidShell)
QML_DECLARE_TYPEINFO(PlasmoidShell, QML_HAS_ATTACHED_PROPERTIES)

class Setup : public QObject {
    Q_OBJECT
    Q_PROPERTY(int connections READ connections NOTIFY connectionsChanged)
    QTemporaryDir staged;
    QTcpServer *silentServer = nullptr;
    PlasmoidShell *plasmoidShell = nullptr;
    int silentConnections = 0;

public:
    Setup() {
        // Only the shell-owned heading and attached applet APIs are replaced.
        // All controls, layouts, forms and editor rendering use distro plugins.
        const QString source = QStringLiteral(ALFC_TEST_SOURCE);
        const QString ui = source + "/package/contents/ui";
        QDirIterator entries(ui, QDir::Files);
        while (entries.hasNext()) {
            const QString path = entries.next();
            if (!QFile::copy(path, staged.path() + "/" + entries.fileName()))
                qFatal("Cannot stage widget component: %s", qPrintable(path));
        }
        QFile::remove(staged.path() + "/WidgetHeading.qml");
        if (!QFile::copy(source + "/tests/fixtures/WidgetHeading.qml", staged.path() + "/WidgetHeading.qml"))
            qFatal("Cannot stage the documented shell heading fixture");
    }

    int connections() const { return silentConnections; }

signals:
    void connectionsChanged();

public slots:
    void qmlEngineAvailable(QQmlEngine *engine) {
        if (!silentServer) {
            silentServer = new QTcpServer(this);
            connect(silentServer, &QTcpServer::newConnection, this, [this]() {
                while (silentServer->hasPendingConnections()) {
                    auto *socket = silentServer->nextPendingConnection();
                    socket->setParent(silentServer);
                    connect(socket, &QTcpSocket::readyRead, socket, [socket]() { socket->readAll(); });
                    connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
                    socket->readAll();
                    ++silentConnections;
                    emit connectionsChanged();
                }
            });
            if (!silentServer->listen(QHostAddress::LocalHost, 0))
                qFatal("Cannot listen for silent WebSocket handshakes: %s", qPrintable(silentServer->errorString()));
        }
        // Accept TCP requests without sending an HTTP/WebSocket handshake.
        // QObject ownership closes outstanding sockets with the test setup.
        engine->globalObject().setProperty("alfcSilentHandshakeEndpoint", QStringLiteral("ws://127.0.0.1:%1/ws").arg(silentServer->serverPort()));
        QQmlEngine::setObjectOwnership(this, QQmlEngine::CppOwnership);
        engine->globalObject().setProperty("alfcSilentHandshakeProbe", engine->newQObject(this));
        const QString source = QStringLiteral(ALFC_TEST_SOURCE);
        engine->addImportPath(source + "/tests/shell");
        engine->globalObject().setProperty("alfcTestTier", "components");
        engine->globalObject().setProperty("alfcComponentUi", staged.path());
        engine->globalObject().setProperty("alfcSettingsFile", staged.path() + "/settings.ini");
        const auto translate = engine->evaluate("(function(message) { for (let i = 1; i < arguments.length; ++i) message = message.replace('%' + i, String(arguments[i])); return message; })");
        engine->globalObject().setProperty("i18n", translate);
        const auto contextual = engine->evaluate("(function(context, message) { for (let i = 2; i < arguments.length; ++i) message = message.replace('%' + (i - 1), String(arguments[i])); return message; })");
        engine->globalObject().setProperty("i18nc", contextual);
        engine->globalObject().setProperty("i18nd", contextual);

        static bool typesRegistered = false;
        if (!typesRegistered) {
            qmlRegisterUncreatableType<PlasmoidShell>(
                "org.kde.plasma.plasmoid", 2, 0, "Plasmoid",
                QStringLiteral("Plasmoid is an attached property"));
            qmlRegisterType(
                QUrl::fromLocalFile(source + "/tests/shell/org/kde/plasma/plasmoid/PlasmoidItem.qml"),
                "org.kde.plasma.plasmoid", 2, 0, "PlasmoidItem");
            typesRegistered = true;
        }
        delete plasmoidShell;
        plasmoidShell = new PlasmoidShell(this);
        PlasmoidShell::s_instance = plasmoidShell;
        QQmlEngine::setObjectOwnership(plasmoidShell, QQmlEngine::CppOwnership);

        QQmlComponent shellComponent(
            engine,
            QUrl::fromLocalFile(source + "/tests/shell/org/kde/plasma/plasmoid/Plasmoid.qml"));
        if (shellComponent.isError())
            qFatal("Cannot load Plasmoid shell fixture: %s", qPrintable(shellComponent.errorString()));
        QObject *shellObject = shellComponent.create();
        if (!shellObject)
            qFatal("Cannot instantiate Plasmoid shell fixture");
        shellObject->setParent(plasmoidShell);
        QQmlEngine::setObjectOwnership(shellObject, QQmlEngine::CppOwnership);
        QObject *configObject = shellObject->property("configuration").value<QObject *>();
        if (!configObject)
            qFatal("Plasmoid shell fixture missing configuration property");
        plasmoidShell->setConfiguration(configObject);
    }
};

QUICK_TEST_MAIN_WITH_SETUP(alfc_widget_components, Setup)
#include "runner.moc"
