#include <obs-module.h>
#ifdef _WIN32
#include <windows.h>
#include <wincred.h>
#pragma comment(lib, "Advapi32.lib")
#elif defined(__APPLE__)
#include <Security/Security.h>
#include <dlfcn.h>
// The login keychain works from a plugin loaded by OBS without access-group entitlements.
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#endif
#include <obs-frontend-api.h>
#include <QAction>
#include <QByteArray>
#include <QComboBox>
#include <QDialog>
#include <QMenu>
#include <QDesktopServices>
#include <QSignalBlocker>
#include <QFile>
#include <QFileDialog>
#include <QFileInfo>
#include <QHBoxLayout>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QImage>
#include <QPixmap>
#include <QLineEdit>
#include <QKeyEvent>
#include <QPlainTextEdit>
#include <QMainWindow>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkProxy>
#include <QNetworkRequest>
#include <QPointer>
#include <QProcess>
#include <QPushButton>
#include <QSettings>
#include <QTextEdit>
#include <QTextDocument>
#include <QTextCursor>
#include <QTimer>
#include <QTemporaryDir>
#include <QRegularExpression>
#include "voice.hpp"
#include <QUrl>
#include <QVBoxLayout>
#include <functional>
#include <memory>
#include <utility>

OBS_DECLARE_MODULE()
MODULE_EXPORT const char *obs_module_name() { return "Live Agent"; }

#include "live-locale.h"
namespace {
QString ui(const char *es, const char *en)
{
    return QString::fromUtf8(live_spanish() ? es : en);
}

const QString origin = QStringLiteral("http://127.0.0.1:47831");
constexpr auto dockId = "marcsoul-live-agent";
QSettings voiceSettings() { return QSettings(QStringLiteral("MarcSoul"), QStringLiteral("LiveAgent")); }
#ifdef __APPLE__
constexpr char wsService[] = "com.marcsoul.live-agent.obs-websocket";
constexpr char wsAccount[] = "default";
#endif

class PromptEdit final : public QPlainTextEdit {
public:
	using QPlainTextEdit::QPlainTextEdit;
	std::function<void()> submit;

protected:
	void keyPressEvent(QKeyEvent *event) override
	{
		const auto key = event->key();
		if ((key == Qt::Key_Return || key == Qt::Key_Enter) &&
		    (event->modifiers() & ~Qt::KeypadModifier) == Qt::NoModifier) {
			event->accept();
			if (!event->isAutoRepeat() && submit)
				submit();
			return;
		}
		QPlainTextEdit::keyPressEvent(event);
	}
};

class Panel final : public QWidget {
public:
	Panel()
	{
		network.setProxy(QNetworkProxy::NoProxy);
		auto *layout = new QVBoxLayout(this);
		log = new QTextEdit(this);
		log->setReadOnly(true);
		layout->addWidget(log);
		status = new QLabel(this);
		status->setWordWrap(true);
		layout->addWidget(status);
		prompt = new PromptEdit(this);
		prompt->setTabChangesFocus(true);
		prompt->setFixedHeight(2 * prompt->fontMetrics().lineSpacing() +
				       2 * prompt->frameWidth() + 2 * int(prompt->document()->documentMargin()) + 4);
		prompt->setPlaceholderText(ui("Pide una escena, un grafismo o escribe /model", "Ask for a scene, a graphic or type /model"));
		layout->addWidget(prompt);
		auto *row = new QHBoxLayout;
		send = new QPushButton(ui("Enviar", "Send"), this);
		attach = new QPushButton(ui("Adjuntar cartel", "Attach poster"), this);
		speak = new QPushButton(ui("Mantén para hablar", "Hold to talk"), this);
		row->addWidget(speak);
		row->addWidget(attach);
		row->addWidget(send);
		layout->addLayout(row);
		connect(speak, &QPushButton::pressed, this, [this] { beginVoice(); });
		connect(speak, &QPushButton::released, this, [this] { endVoice(); });
		voiceHotkey = obs_hotkey_register_frontend("LiveAgent.PushToTalk", live_spanish() ? "Live Agent: Mantener para hablar" : "Live Agent: Hold to talk",
			[](void *data, obs_hotkey_id, obs_hotkey_t *, bool pressed) {
				auto *self = static_cast<Panel *>(data);
				QMetaObject::invokeMethod(self, [self, pressed] {
					if (pressed)
						self->beginVoice(true);
					else
						self->endVoice(true);
				}, Qt::QueuedConnection);
			}, this);
		if (voiceHotkey != OBS_INVALID_HOTKEY_ID)
			obs_frontend_add_save_callback(saveVoiceHotkey, this);

		connect(&transcriber, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
			if (error == QProcess::FailedToStart)
				finishVoice(ui("No se pudo iniciar el transcriptor local.", "Could not start local transcription."));
		});
		connect(&transcriber, &QProcess::finished, this, [this](int code, QProcess::ExitStatus exit) {
			finishVoice(exit == QProcess::NormalExit && code == 0 ? QString{} : ui("Falló la transcripción local.", "Local transcription failed."));
		});
		connect(&transcriber, &QProcess::readyReadStandardOutput, this, [this] { transcriber.readAllStandardOutput(); });
		connect(&transcriber, &QProcess::readyReadStandardError, this, [this] { transcriber.readAllStandardError(); });
		voiceTimeout.setSingleShot(true);
		connect(&voiceTimeout, &QTimer::timeout, &transcriber, &QProcess::kill);
		connect(send, &QPushButton::clicked, this, [this] { submit(); });
		prompt->submit = [this] { submit(); };
		connect(attach, &QPushButton::clicked, this, [this] {
			poster = QFileDialog::getOpenFileName(this, ui("Selecciona el cartel", "Select a poster"), {}, ui("Carteles (*.png *.jpg *.jpeg *.webp)", "Posters (*.png *.jpg *.jpeg *.webp)"));
			status->setText(poster.isEmpty() ? QString{} : QFileInfo(poster).fileName());
		});
		auto *agendaTimer = new QTimer(this);
		connect(agendaTimer, &QTimer::timeout, this, [this] {
			if (runtime.state() == QProcess::Running)
				post("/agent/pulse", {{"password",password}}, [](const QJsonObject &, const QString &) {});
		});
		agendaTimer->start(10000);
		connect(&runtime, &QProcess::readyReadStandardOutput, this, [this] {
			while (runtime.canReadLine()) {
				if (!runtime.readLine().startsWith("Live Agent disponible")) continue;
				post("/agent/version", {}, [this](const QJsonObject &data, const QString &) {
					const auto version = data.value("version").toString();
					if (version.isEmpty()) return;
					auto *notice = new QLabel(ui("Disponible Live Agent %1 · <a href=\"https://github.com/MarcSoul/live-agent-for-obs/releases/latest\">Descargar</a>", "Live Agent %1 available · <a href=\"https://github.com/MarcSoul/live-agent-for-obs/releases/latest\">Download</a>").arg(version.toHtmlEscaped()), this);
					notice->setOpenExternalLinks(true);
					static_cast<QVBoxLayout *>(this->layout())->insertWidget(0, notice);
				});
			}
		});
		connect(&runtime, &QProcess::errorOccurred, this, [this](QProcess::ProcessError) {
			status->setText(ui("Live Agent no pudo iniciar el servicio local.", "Live Agent could not start the local service."));
		});
		connect(&runtime, &QProcess::readyReadStandardError, this, [this] { runtime.readAllStandardError(); });
		status->setText(ui("Conecta tu cuenta en Herramientas → Live Agent: configuración.", "Connect your account under Tools → Live Agent: Settings."));
		QTimer::singleShot(0, this, [this] { ensureRuntime(); });
	}

	~Panel() override
	{
		if (voiceHotkey != OBS_INVALID_HOTKEY_ID) {
			obs_frontend_remove_save_callback(saveVoiceHotkey, this);
			obs_hotkey_unregister(voiceHotkey);
		}
		voice.stop();
		transcriber.disconnect(this);
		if (transcriber.state() != QProcess::NotRunning) {
			transcriber.kill();
			transcriber.waitForFinished(2000);
		}
		if (runtime.state() != QProcess::NotRunning) {
			runtime.kill();
			runtime.waitForFinished(2000);
		}
		if (settings)
			delete settings.data();
	}

	void showSettings()
	{
		ensureRuntime();
		if (settings) {
			settings->raise();
			settings->activateWindow();
			return;
		}
		auto *window = static_cast<QMainWindow *>(obs_frontend_get_main_window());
		settings = new QDialog(window);
		settings->setAttribute(Qt::WA_DeleteOnClose);
		settings->setWindowTitle(ui("Live Agent · Configuración", "Live Agent · Settings"));
		auto *layout = new QVBoxLayout(settings);
		auto *help = new QPushButton(ui("Ayuda", "Help"), settings);
		auto *menu = new QMenu(help);
		auto *video = menu->addAction(ui("Ver tutorial de Live Agent en YouTube", "Watch the Live Agent tutorial on YouTube"));
		help->setMenu(menu);
		layout->addWidget(help, 0, Qt::AlignRight);
		connect(video, &QAction::triggered, this, [this] {
			post("/agent/tutorial", {}, [this](const QJsonObject &data, const QString &error) {
				const QUrl url(data.value("url").toString());
				if (error.isEmpty() && url.scheme() == "https" && url.host() == "www.youtube.com") {
					QDesktopServices::openUrl(url);
				} else {
					status->setText(ui("No se pudo abrir el tutorial.", "Could not open the tutorial."));
				}
			});
		});
		auto *account = new QLabel(ui("Comprobando conexión…", "Checking connection…"), settings);
		account->setWordWrap(true);
		layout->addWidget(account);
		layout->addWidget(new QLabel(ui("Contraseña del servidor WebSocket de OBS (puerto 4455)", "OBS WebSocket server password (port 4455)"), settings));
		auto *secret = new QLineEdit(password, settings);
		secret->setEchoMode(QLineEdit::Password);
		layout->addWidget(secret);
		connect(secret, &QLineEdit::textChanged, this, [this](const QString &text) { password = text; });
		connect(secret, &QLineEdit::editingFinished, settings.data(), [this, account] {
			const auto bytes = password.toUtf8();
#ifdef __APPLE__
			SecKeychainItemRef item = nullptr;
			auto result = SecKeychainFindGenericPassword(nullptr, sizeof(wsService) - 1, wsService,
				sizeof(wsAccount) - 1, wsAccount, nullptr, nullptr, &item);
			if (result == errSecSuccess) {
				result = bytes.isEmpty() ? SecKeychainItemDelete(item) :
					SecKeychainItemModifyAttributesAndData(item, nullptr, bytes.size(), bytes.constData());
				CFRelease(item);
			} else if (result == errSecItemNotFound) {
				result = bytes.isEmpty() ? errSecSuccess :
					SecKeychainAddGenericPassword(nullptr, sizeof(wsService) - 1, wsService,
						sizeof(wsAccount) - 1, wsAccount, bytes.size(), bytes.constData(), nullptr);
			}
			if (result != errSecSuccess)
				account->setText(ui("El llavero de macOS no pudo actualizar la contraseña de OBS.", "macOS Keychain could not update the OBS password."));
#else
			if (bytes.isEmpty()) {
				if (!CredDeleteW(L"MarcSoul.LiveAgent.OBSWebSocket", CRED_TYPE_GENERIC, 0) && GetLastError() != ERROR_NOT_FOUND)
					account->setText(ui("Windows no pudo borrar la contraseña guardada.", "Windows could not remove the saved password."));
				return;
			}
			CREDENTIALW credential{};
			wchar_t target[] = L"MarcSoul.LiveAgent.OBSWebSocket";
			credential.Type = CRED_TYPE_GENERIC;
			credential.TargetName = target;
			credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
			credential.CredentialBlobSize = static_cast<DWORD>(bytes.size());
			credential.CredentialBlob = reinterpret_cast<LPBYTE>(const_cast<char *>(bytes.constData()));
			if (!CredWriteW(&credential, 0))
				account->setText(ui("Windows no pudo guardar la contraseña de OBS.", "Windows could not save the OBS password."));
#endif
		});
		auto *microphone = new QComboBox(settings);
		microphone->addItem(ui("Sin entrada de voz", "No voice input"), QString{});
		obs_enum_sources([](void *data, obs_source_t *source) {
			if (obs_source_get_output_flags(source) & OBS_SOURCE_AUDIO) {
				auto *box = static_cast<QComboBox *>(data);
				box->addItem(QString::fromUtf8(obs_source_get_name(source)),
					     QString::fromUtf8(obs_source_get_uuid(source)));
			}
			return true;
		}, microphone);
		microphone->setCurrentIndex(qMax(0, microphone->findData(voiceSettings().value("microphone"))));
		layout->addWidget(new QLabel(ui("Entrada de audio para órdenes de voz", "Audio input for voice commands"), settings));
		layout->addWidget(microphone);
		connect(microphone, &QComboBox::currentIndexChanged, this, [microphone](int) {
			voiceSettings().setValue("microphone", microphone->currentData());
		});
		auto *language = new QComboBox(settings);
		language->addItem(ui("Español", "Spanish"), QStringLiteral("es"));
		language->addItem(ui("English", "English"), QStringLiteral("en"));
		language->addItem(ui("Detección automática", "Auto-detect"), QStringLiteral("auto"));
		language->setCurrentIndex(qMax(0, language->findData(voiceSettings().value("voiceLanguage", ui("es", "en")))));
		layout->addWidget(language);
		connect(language, &QComboBox::currentIndexChanged, this, [language](int) {
			voiceSettings().setValue("voiceLanguage", language->currentData());
		});
		layout->addWidget(new QLabel(ui("Las cuentas gratuitas de ChatGPT no pueden usar Live Agent. Suscripción mínima: ChatGPT Plus.", "Live Agent requires ChatGPT Plus or higher. Free ChatGPT accounts are not supported."), settings));
		auto *login = new QPushButton(ui("Continuar con ChatGPT", "Continue with ChatGPT"), settings);
		auto *logout = new QPushButton(ui("Desconectar", "Disconnect"), settings);
		layout->addWidget(login);
		layout->addWidget(logout);
		auto *hint = new QLabel(ui("Se abre el navegador solo para autorizar la cuenta. Las órdenes con visión pueden enviar una captura del previo a ChatGPT.", "The browser opens only for authorization. Vision commands may send a preview screenshot to ChatGPT."), settings);
		hint->setWordWrap(true);
		layout->addWidget(hint);
		auto *model = new QComboBox(settings);
		auto *reasoning = new QComboBox(settings);
		model->setEnabled(false);
		reasoning->setEnabled(false);
		layout->addWidget(new QLabel(ui("Modelo", "Model"), settings));
		layout->addWidget(model);
		layout->addWidget(new QLabel(ui("Nivel de razonamiento", "Reasoning level"), settings));
		layout->addWidget(reasoning);
		auto *refresh = new QPushButton(ui("Actualizar modelos", "Refresh models"), settings);
		layout->addWidget(refresh);
#if defined(_WIN32) || defined(__APPLE__)
		auto *lan = new QComboBox(settings);
		auto *toggle = new QPushButton(ui("Activar mando móvil", "Enable mobile remote"), settings);
		auto *link = new QLineEdit(settings);
		link->setReadOnly(true);
		link->setPlaceholderText(ui("Enlace para abrir en el móvil", "Link to open on your phone"));
		layout->addWidget(new QLabel(ui("Mando móvil · red local", "Mobile remote · local network"), settings));

		auto *linkRow = new QHBoxLayout;
		linkRow->addWidget(link);
		auto *copy = new QPushButton(ui("Copiar enlace", "Copy link"), settings);
		copy->setEnabled(false);
		linkRow->addWidget(copy);

		connect(link, &QLineEdit::textChanged, copy, [copy](const QString &url){copy->setEnabled(!url.isEmpty());});
		connect(copy, &QPushButton::clicked, link, [link]{link->selectAll(); link->copy();});
		auto *qr = new QLabel(settings);
		qr->setAccessibleName(ui("Código QR de acceso al mando móvil", "Mobile remote access QR code"));
		qr->hide();
		// Keep the code next to the LAN controls to fit smaller laptop screens.
		auto *lanRow = new QHBoxLayout;


		auto *lanControls = new QVBoxLayout;
		lanControls->addWidget(lan);
		lanControls->addWidget(toggle);
		lanControls->addLayout(linkRow);
		lanRow->addLayout(lanControls);
		lanRow->addWidget(qr);
		layout->addLayout(lanRow);
		auto showRemote = [qr=QPointer<QLabel>(qr), box=QPointer<QComboBox>(lan), button=QPointer<QPushButton>(toggle),
				   field=QPointer<QLineEdit>(link)](const QJsonObject &d, const QString &error) {
			if (!qr || !box || !button || !field) return;
			if (d.contains("addresses")) {
				box->clear();
				for (const auto &v : d.value("addresses").toArray()) box->addItem(v.toString());
			}
			if (error.isEmpty()) {
				const auto url=d.value("link").toString();
				field->setText(url);
				const auto rows=d.value("qr").toArray();
				const int n=int(rows.size());
				qr->setVisible(!url.isEmpty() && n>0 && n<=177);
				if (!url.isEmpty() && n>0 && n<=177) {
					QImage code(n+8,n+8,QImage::Format_RGB32);
					code.fill(Qt::white);
					for (int y=0;y<n;y++) {
						const auto row=rows.at(y).toString();
						for (int x=0;x<n && x<row.size();x++)
							if (row.at(x)==QLatin1Char('1')) code.setPixelColor(x+4,y+4,Qt::black);
					}
					qr->setPixmap(QPixmap::fromImage(code.scaled((n+8)*5,(n+8)*5,Qt::IgnoreAspectRatio,Qt::FastTransformation)));
				} else qr->clear();
				field->setToolTip(d.value("fingerprint").toString());
				button->setText(url.isEmpty() ? ui("Activar mando móvil", "Enable mobile remote") : ui("Desactivar mando móvil", "Disable mobile remote"));
				box->setEnabled(url.isEmpty());
			} else field->setPlaceholderText(error);
			button->setEnabled(true);
		};
		toggle->setEnabled(false);
		post("/remote/addresses", {}, showRemote);
		connect(toggle, &QPushButton::clicked, settings.data(), [this,lan,link,toggle,showRemote] {
			toggle->setEnabled(false);
			if (link->text().isEmpty()) post("/remote/start", {{"ip",lan->currentText()},{"password",password}}, showRemote);
			else post("/remote/stop", {}, showRemote);
		});
#endif
		auto *credits = new QLabel(ui("Por ", "By ") + QStringLiteral("MarcSoul · <a href=\"https://marcsoul.com\">marcsoul.com</a>"), settings);
		credits->setOpenExternalLinks(true);
		layout->addWidget(credits);
		QPointer<QComboBox> modelBox(model), reasoningBox(reasoning);
		auto *preferencesStatus = new QLabel(settings);
		preferencesStatus->setWordWrap(true);
		preferencesStatus->setTextFormat(Qt::PlainText);
		layout->addWidget(preferencesStatus);
		QPointer<QLabel> feedback(preferencesStatus);
		auto updatePrefs = [modelBox, reasoningBox, feedback](const QJsonObject &data, const QString &error) {
			if (!modelBox || !reasoningBox || !feedback)
				return;
			if (!error.isEmpty()) {
				feedback->setText(error);
				modelBox->setEnabled(modelBox->count() > 0);
				reasoningBox->setEnabled(reasoningBox->count() > 0);
				return;
			}
			QSignalBlocker blockModel(modelBox.data()), blockReasoning(reasoningBox.data());
			reasoningBox->clear();
			const auto catalog = data.value("models").toArray();
			if (!catalog.isEmpty())
				modelBox->clear();
			for (const auto entry : catalog) {
				const auto item = entry.toObject();
				modelBox->addItem(item.value("label").toString(), item.value("slug").toString());
			}
			const auto levels = data.value("levels").toArray();
			for (const auto entry : levels)
				reasoningBox->addItem(entry.toString(), entry.toString());
			const auto activeModel = data.value("model").toString();
			if (!activeModel.isEmpty() && modelBox->findData(activeModel) < 0)
				modelBox->addItem(activeModel, activeModel);
			modelBox->setCurrentIndex(modelBox->findData(activeModel));
			reasoningBox->setCurrentIndex(reasoningBox->findData(data.value("reasoning").toString()));
			modelBox->setEnabled(modelBox->count() > 0);
			reasoningBox->setEnabled(reasoningBox->count() > 0);
			const auto activeReasoning = data.value("reasoning").toString();
			const auto notice = data.value("catalogError").toString();
			feedback->setText(ui("Modelo activo: %1 · Razonamiento: %2", "Active model: %1 · Reasoning: %2")
				.arg(activeModel.isEmpty() ? ui("sin seleccionar", "none selected") : activeModel, activeReasoning)
				+ (notice.isEmpty() ? QString{} : "\n" + notice));
		};
		auto requestPrefs = [this, modelBox, reasoningBox, updatePrefs](const QJsonObject &payload) {
			if (!modelBox || !reasoningBox)
				return;
			modelBox->setEnabled(false);
			reasoningBox->setEnabled(false);
			post("/auth/preferences", payload, [this, payload, updatePrefs](const QJsonObject &data, const QString &error) {
				if (error == QStringLiteral("Ruta inválida.") || error == QStringLiteral("Invalid route.")) {
					legacyPreferences(payload, updatePrefs);
					return;
				}
				updatePrefs(data, error);
			});
		};
		connect(refresh, &QPushButton::clicked, settings.data(), [requestPrefs] { requestPrefs({}); });
		connect(model, &QComboBox::activated, settings.data(), [model, requestPrefs](int index) {
			requestPrefs({{"model", model->itemData(index).toString()}});
		});
		connect(reasoning, &QComboBox::activated, settings.data(), [reasoning, requestPrefs](int index) {
			requestPrefs({{"reasoning", reasoning->itemData(index).toString()}});
		});
		QPointer<QLabel> label(account);
		auto update = [label, modelBox, reasoningBox, feedback, requestPrefs, wasConnected=std::make_shared<bool>(false)](const QJsonObject &data, const QString &error) mutable {
			if (!label)
				return;
			const bool connected = error.isEmpty() && data.value("connected").toBool();
			if (connected && !*wasConnected)
				requestPrefs({});
			if (!connected && *wasConnected && modelBox && reasoningBox) {
				modelBox->clear();
				reasoningBox->clear();
				modelBox->setEnabled(false);
				reasoningBox->setEnabled(false);
				if (feedback)
					feedback->clear();
			}
			*wasConnected = connected;
			if (!error.isEmpty())
				label->setText(error);
			else if (!data.value("error").toString().isEmpty())
				label->setText(data.value("error").toString());
			else if (data.value("connected").toBool())
				label->setText(ui("Cuenta conectada: %1", "Connected account: %1").arg(data.value("account").toString()));
			else if (data.value("pending").toBool())
				label->setText(ui("Autoriza en el navegador y vuelve a OBS.", "Authorize in your browser and return to OBS."));
			else
				label->setText(ui("ChatGPT sin conectar", "ChatGPT disconnected"));
		};
		connect(login, &QPushButton::clicked, settings.data(), [this, update] { post("/auth/start", {}, update); });
		connect(logout, &QPushButton::clicked, settings.data(), [this, update] { post("/auth/logout", {}, update); });
		auto *poll = new QTimer(settings);
		connect(poll, &QTimer::timeout, settings.data(), [this, update] { post("/auth/status", {}, update); });
		poll->start(2500);
		settings->resize(450, 250);
		settings->show();
		post("/auth/status", {}, update);
	}

private:
	using Result = std::function<void(const QJsonObject &, const QString &)>;
	QNetworkAccessManager network;
	QProcess runtime;
	QPointer<QDialog> settings;
	QTextEdit *log;
	QLabel *status;
	PromptEdit *prompt;
	QPushButton *send;
	QPushButton *attach;
	QPushButton *speak;
	VoiceCapture voice;
	obs_hotkey_id voiceHotkey = OBS_INVALID_HOTKEY_ID;
	bool voiceFromHotkey = false;

	static void saveVoiceHotkey(obs_data_t *config, bool saving, void *data)
	{
		const auto id = static_cast<Panel *>(data)->voiceHotkey;
		constexpr auto key = "liveAgentVoiceHotkey";
		if (saving) {
			auto *bindings = obs_hotkey_save(id);
			if (bindings) {
				obs_data_set_array(config, key, bindings);
				obs_data_array_release(bindings);
			}
		} else {
			auto *bindings = obs_data_get_array(config, key);
			obs_hotkey_load(id, bindings);
			if (bindings)
				obs_data_array_release(bindings);
		}
	}

	std::unique_ptr<QTemporaryDir> voiceFiles;
	QProcess transcriber;
	QTimer voiceTimeout;

	QString password = [] {
#ifdef __APPLE__
		UInt32 size = 0;
		void *data = nullptr;
		if (SecKeychainFindGenericPassword(nullptr, sizeof(wsService) - 1, wsService,
			sizeof(wsAccount) - 1, wsAccount, &size, &data, nullptr) != errSecSuccess)
			return QString{};
		const auto text = QString::fromUtf8(static_cast<const char *>(data), size);
		SecKeychainItemFreeContent(nullptr, data);
#else
		PCREDENTIALW credential = nullptr;
		if (!CredReadW(L"MarcSoul.LiveAgent.OBSWebSocket", CRED_TYPE_GENERIC, 0, &credential))
			return QString{};
		const auto text = QString::fromUtf8(reinterpret_cast<const char *>(credential->CredentialBlob), credential->CredentialBlobSize);
		CredFree(credential);
#endif
		return text;
	}();
	QString poster;
	bool busy = false;

	void ensureRuntime()
	{
		if (runtime.state() != QProcess::NotRunning)
			return;
#ifdef __APPLE__
		Dl_info module{};
		if (!dladdr(&dockId, &module)) {
			status->setText(ui("No se pudo localizar el plugin Live Agent.", "Could not locate the Live Agent plugin."));
			return;
		}
		const auto bin = QFileInfo(QString::fromUtf8(module.dli_fname)).absolutePath();
		const auto root = bin + "/../Resources/live-agent";
		const auto exe = bin + "/node";
#else
		const QSettings installation(QStringLiteral("HKEY_LOCAL_MACHINE\\Software\\MarcSoul\\LiveAgent"), QSettings::NativeFormat);
		const auto root = installation.value("InstallDir").toString();
		const auto exe = root + "/runtime/node.exe";
#endif
		if (root.isEmpty() || !QFileInfo::exists(exe)) {
			status->setText(ui("Reinstala Live Agent. No se encuentra el entorno de ejecución.", "Runtime missing. Reinstall Live Agent."));
			return;
		}
		runtime.setWorkingDirectory(root);
		runtime.setProgram(exe);
		runtime.setArguments({root + "/server.mjs", ui("--lang=es", "--lang=en")});
#ifdef _WIN32
		runtime.setCreateProcessArgumentsModifier([](QProcess::CreateProcessArguments *args) {
			args->flags |= 0x08000000; // CREATE_NO_WINDOW
		});
#endif
		runtime.start();
	}

	void request(const QString &route, const QByteArray &contentType, const QByteArray &body, Result callback)
	{
		QNetworkRequest req{QUrl(origin + route)};
		req.setRawHeader("X-Live-Agent-Panel", "native");
		req.setRawHeader("Origin", origin.toUtf8());
		req.setRawHeader("Content-Type", contentType);
		req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
		// Planning may run twice if the selected model rejects the preview image.
		req.setTransferTimeout(route == "/plan" || route == "/apply" ? 420000 : 45000);
		auto *reply = network.post(req, body);
		connect(reply, &QNetworkReply::finished, this, [reply, callback = std::move(callback)] {
			const auto data = QJsonDocument::fromJson(reply->readAll()).object();
			QString error;
			if (reply->error() != QNetworkReply::NoError)
				error = data.value("error").toString(reply->errorString());
			reply->deleteLater();
			callback(data, error);
		});
	}

	void post(const QString &route, const QJsonObject &body, Result callback)
	{
		request(route, "application/json", QJsonDocument(body).toJson(QJsonDocument::Compact), std::move(callback));
	}

	void legacyPreferences(const QJsonObject &changes, Result callback)
	{
		auto command = [this](const QString &text, Result result) {
			post("/plan", {{"prompt", text}}, std::move(result));
		};
		auto refresh = [command, callback] {
			command("/model", [command, callback](const QJsonObject &catalog, const QString &modelError) {
				command("/reasoning", [callback, catalog, modelError](const QJsonObject &reasoning, const QString &error) {
					const QString modelPrefix = "Modelo activo: ";
					const QString reasoningPrefix = "Razonamiento: ";
					const auto modelLines = catalog.value("message").toString().split('\n');
					const auto reasoningLines = reasoning.value("message").toString().split('\n');
					if (!error.isEmpty() || !reasoningLines.value(0).startsWith(reasoningPrefix)) {
						callback({}, ui("Un servicio antiguo de Live Agent ocupa el puerto 47831. Cierra OBS y cualquier ventana de Live Agent iniciada manualmente. Después vuelve a abrir OBS.", "An older Live Agent service is using port 47831. Close OBS and any manually opened Live Agent windows, then reopen OBS."));
						return;
					}
					QJsonArray models, levels;
					for (qsizetype i = 1; i < modelLines.size(); ++i) {
						const auto slug = modelLines[i].section(QStringLiteral(" · "), 0, 0).trimmed();
						const auto label = modelLines[i].section(QStringLiteral(" · "), 1).trimmed();
						if (!slug.isEmpty())
							models.append(QJsonObject{{"slug", slug}, {"label", label.isEmpty() ? slug : label}});
					}
					const auto options = reasoningLines.value(1).section(':', 1).split(',', Qt::SkipEmptyParts);
					for (const auto &option : options)
						levels.append(option.trimmed());
					callback({{"models", models}, {"levels", levels},
						{"model", modelLines.value(0).startsWith(modelPrefix) ? modelLines.value(0).mid(modelPrefix.size()) : QString{}},
						{"reasoning", reasoningLines.value(0).mid(reasoningPrefix.size())},
						{"catalogError", modelError.isEmpty() ? ui("Servicio anterior detectado. Reinicia OBS y cierra las instancias antiguas de Live Agent para usar la versión instalada.", "Older service detected. Restart OBS and close older Live Agent instances to use the installed version.") : modelError}}, {});
				});
			});
		};
		if (changes.isEmpty()) {
			refresh();
			return;
		}
		const auto model = changes.value("model").toString();
		const auto text = model.isEmpty() ? "/reasoning " + changes.value("reasoning").toString() : "/model " + model;
		command(text, [refresh, callback](const QJsonObject &, const QString &error) {
			if (error.isEmpty())
				refresh();
			else
				callback({}, error);
		});
	}

	void append(const QString &line)
	{
		log->moveCursor(QTextCursor::End);
		log->insertPlainText(line + "\n\n");
		log->ensureCursorVisible();
	}

	void done(const QString &error = {})
	{
		busy = false;
		send->setEnabled(true);
		attach->setEnabled(true);
		speak->setEnabled(true);
		status->setText(error);
		prompt->setFocus();
	}

	void submit()
	{
		const QString text = prompt->toPlainText().trimmed();
		if (busy || text.isEmpty())
			return;
		ensureRuntime();
		busy = true;
		send->setEnabled(false);
		attach->setEnabled(false);
		speak->setEnabled(false);
		prompt->clear();
		append(ui("Tú: %1", "You: %1").arg(text));
		status->setText(ui("Consultando…", "Working…"));
		if (poster.isEmpty() || text.startsWith('/')) {
			plan(text);
			return;
		}
		QFile file(poster);
		if (!file.open(QIODevice::ReadOnly) || file.size() > 8 * 1024 * 1024) {
			done(ui("No se pudo abrir el cartel o supera los 8 MB.", "Could not open the poster or it exceeds 8 MB."));
			return;
		}
		const auto ext = QFileInfo(poster).suffix().toLower();
		const QByteArray type = ext == "png" ? "image/png" : ext == "webp" ? "image/webp" : "image/jpeg";
		request("/graphic-assets", type, file.readAll(), [this, text](const QJsonObject &data, const QString &error) {
			if (!error.isEmpty()) {
				done(error);
				return;
			}
			poster.clear();
			plan(text, false, data.value("url").toString());
		});
	}

	void beginVoice(bool hotkey = false)
	{
		if (busy || voice.active())
			return;
		const auto uuid = voiceSettings().value("microphone").toString().toUtf8();
		if (uuid.isEmpty() || !voice.start(uuid)) {
			status->setText(ui("Selecciona una entrada de voz activa en Herramientas → Live Agent: configuración.", "Select an active voice input under Tools → Live Agent: Settings."));
			return;
		}
		voiceFromHotkey = hotkey;
		busy = true;
		send->setEnabled(false);
		attach->setEnabled(false);
		status->setText(ui("Escuchando… suelta para enviar (máximo 20 s).", "Listening… release to send (20 s max)."));
	}

	void endVoice(bool hotkey = false)
	{
		if (!voice.active() || voiceFromHotkey != hotkey)
			return;
		voice.stop();
		if (!voice.hasSpeech()) {
			done(ui("No se detectó una orden de voz.", "No voice command detected."));
			return;
		}
		ensureRuntime();
		const auto runtimePath = QFileInfo(runtime.program()).absolutePath();
		const auto assets = runtime.workingDirectory() + "/voice";
#ifdef _WIN32
		const auto executable = runtimePath + "/whisper-cli.exe";
		transcriber.setCreateProcessArgumentsModifier([](QProcess::CreateProcessArguments *args) {
			args->flags |= 0x08000000;
		});
#else
		const auto executable = runtimePath + "/whisper-cli";
#endif
		const auto model = assets + "/ggml-base-q5_1.bin";
		if (!QFileInfo(executable).isFile() || !QFileInfo(model).isFile()) {
			done(ui("Falta el transcriptor o el modelo de voz. Reinstala Live Agent.", "Transcriber or voice model missing. Reinstall Live Agent."));
			return;
		}
		voiceFiles = std::make_unique<QTemporaryDir>();
		if (!voiceFiles->isValid() || !voice.writeWave(voiceFiles->filePath("command.wav"))) {
			finishVoice(ui("No se pudo preparar el audio para transcribir.", "Could not prepare audio for transcription."));
			return;
		}
		status->setText(ui("Transcribiendo en este equipo…", "Transcribing locally…"));
		speak->setEnabled(false);
		transcriber.setProcessChannelMode(QProcess::SeparateChannels);
		transcriber.setWorkingDirectory(voiceFiles->path());
		voiceTimeout.start(30000);
		transcriber.start(executable, {"-m", model, "-f", "command.wav", "-of", "command",
			 "-otxt", "-nt", "-ng", "-l", voiceSettings().value("voiceLanguage", ui("es", "en")).toString()});
	}

	void finishVoice(const QString &error)
	{
		voiceTimeout.stop();
		QString text;
		if (error.isEmpty() && voiceFiles) {
			QFile transcript(voiceFiles->filePath("command.txt"));
			if (transcript.open(QIODevice::ReadOnly))
				text = QString::fromUtf8(transcript.read(8192)).simplified();
			transcript.close();
		}
		voiceFiles.reset();
		if (!error.isEmpty()) {
			done(error);
			return;
		}
		text.remove(QRegularExpression(QStringLiteral(R"(\[[^\]]*\]|\([^)]*\))")));
		text = text.simplified();
		if (!text.contains(QRegularExpression(QStringLiteral("\\p{L}"))) || text.size() > 2000) {
			done(ui("No se entendió una orden de voz.", "Could not understand the voice command."));
			return;
		}
		append(ui("Tú (voz): %1", "You (voice): %1").arg(text));
		status->setText(ui("Consultando…", "Working…"));
		plan(text, true);
	}

	void plan(const QString &text, bool spoken = false, const QString &posterUrl = {})
	{
		QJsonObject payload{{"password", password}, {"prompt", text}, {"spoken", spoken}, {"inspectPreview", "auto"}};
		if (!posterUrl.isEmpty())
			payload.insert("posterUrl", posterUrl);
		post("/plan", payload, [this, text](const QJsonObject &data, const QString &error) {
			if (!error.isEmpty()) {
				done(error);
				return;
			}
			append(data.value("message").toString());
			const auto id = data.value("id").toString();
			if (id.isEmpty()) {
				done();
				return;
			}

			const auto steps = data.value("steps").toArray();

			status->setText(ui("Aplicando cambios en OBS…", "Applying changes in OBS…"));
			post("/apply", {{"password", password}, {"id", id}}, [this, steps, text](const QJsonObject &result, const QString &applyError) {
				if (!applyError.isEmpty()) {
					done(applyError);
					return;
				}
				append(result.value("message").toString());
				const auto preview = result.value("state").toObject().value("preview").toString();
				QJsonArray sources;
				for (const auto entry : steps) {
					const auto step = entry.toObject();
					if (step.value("scene").toString() == preview && !step.value("source").toString().isEmpty())
						sources.append(step.value("source"));
				}
				if (preview.isEmpty() || sources.isEmpty()) {
					done();
					return;
				}
				status->setText(ui("Comprobando el grafismo en previo…", "Checking the graphic in Preview…"));
				post("/plan", {{"password",password},{"prompt",ui("Revisa visualmente el resultado en Previo y corrige el encuadre o el diseño del grafismo generado si ves un problema concreto. Encargo original: ", "Check Preview and fix any specific framing or design problems. Original request: ") + text},
					       {"inspectPreview",true},{"visualReview",true},{"expectedPreview",preview},{"reviewSources",sources}},
				     [this](const QJsonObject &review, const QString &reviewError) {
					     if (reviewError.isEmpty())
						     append(ui("Revisión: %1", "Review: %1").arg(review.value("message").toString()));
					     const auto fix = review.value("id").toString();
					     if (!reviewError.isEmpty() || fix.isEmpty()) {
						     done(reviewError);
						     return;
					     }
					     post("/apply", {{"password",password},{"id",fix}}, [this](const QJsonObject &result, const QString &error) {
						     if (error.isEmpty()) append(ui("Ajuste visual: %1", "Visual adjustment: %1").arg(result.value("message").toString()));
						     done(error);
					     });
				     });
			});
		});
	}
};

QPointer<Panel> panel;
QPointer<QAction> connectionAction;
}

#ifdef __APPLE__
extern "C" bool live_agent_register_transition(void);
extern "C" void live_agent_register_vendor(void);
void obs_module_post_load() { live_agent_register_vendor(); }
#endif

bool obs_module_load()
{
	panel = new Panel;
	if (!obs_frontend_add_dock_by_id(dockId, "Live Agent", panel.data())) {
		delete panel.data();
		return false;
	}
	connectionAction = static_cast<QAction *>(obs_frontend_add_tools_menu_qaction(live_spanish() ? "Live Agent: configuración" : "Live Agent: Settings"));
	if (connectionAction)
		QObject::connect(connectionAction, &QAction::triggered, panel.data(), [] { if (panel) panel->showSettings(); });
	#ifdef __APPLE__
	live_agent_register_transition();
	#endif
	return true;
}

void obs_module_unload()
{
	delete connectionAction.data();
	obs_frontend_remove_dock(dockId);
	if (panel)
		delete panel.data();
}
