#include "api.h"
#include "audio.h"
#include "vault.h"
#include <QtWidgets>
#include <cmath>
#include <random>
using Fn = std::function<void()>;
QString clockText(int ms) { return QString("%1:%2").arg(ms / 60000).arg(ms / 1000 % 60, 2, 10, QChar('0')); }
QLabel *label(QString text, int size = 14, bool bold = false) {
    auto l = new QLabel(text);
    l->setTextFormat(Qt::PlainText);
    QFont f = l->font();
    f.setPixelSize(size);
    f.setBold(bold);
    l->setFont(f);
    return l;
}
QPushButton *button(QString title, Fn fn, QString style = "") {
    auto b = new QPushButton(title);
    b->setCursor(Qt::PointingHandCursor);
    b->setObjectName(style);
    QObject::connect(b, &QPushButton::clicked, b, fn);
    return b;
}
QSlider *slider(int max, int val) {
    auto s = new QSlider(Qt::Horizontal);
    s->setRange(0, max);
    s->setValue(val);
    return s;
}
class Aurora : public QWidget {
  public:
    double phase = 0, level = 0;
    QColor accent = "#ffac22";
    Aurora() {
        setMinimumHeight(190);
        setSizePolicy(QSizePolicy::Expanding, QSizePolicy::Preferred);
    }
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        p.setRenderHint(QPainter::Antialiasing);
        const int w = width(), h = height();
        QPainterPath clip;
        clip.addRoundedRect(rect(), 24, 24);
        p.setClipPath(clip);
        p.fillRect(rect(), QColor("#100c16"));
        QRadialGradient glow(w * .72, h * .45, w * .6);
        QColor a = accent;
        a.setAlpha(100);
        glow.setColorAt(0, a);
        glow.setColorAt(1, Qt::transparent);
        p.fillRect(rect(), glow);
        QLinearGradient g(0, 0, w, 0);
        g.setColorAt(0, QColor("#7431fc"));
        g.setColorAt(.32, QColor("#f12985"));
        g.setColorAt(.7, accent);
        g.setColorAt(1, QColor("#fff7a4"));
        for (int i = 0; i < 68; i++) {
            double t = i / 67.;
            QPainterPath path;
            for (int x = 0; x <= w + 6; x += 6) {
                double r = double(x) / w;
                double y = h * (.53 + .15 * std::cos(r * 7 + t * 4 + phase) +
                                (.19 + level * .12) * std::sin(r * 10 - t * 3 + phase * .6) +
                                .13 * std::cos(r * 5 + phase * .4));
                if (x)
                    path.lineTo(x, y);
                else
                    path.moveTo(x, y);
            }
            p.setOpacity(.12 + .45 * std::pow(t, 4));
            p.setPen(QPen(QBrush(g), 1.25));
            p.drawPath(path);
        }
        p.setOpacity(1);
        QLinearGradient shade(0, 0, w, 0);
        shade.setColorAt(0, QColor(6, 3, 12, 228));
        shade.setColorAt(.56, QColor(8, 3, 14, 24));
        shade.setColorAt(1, Qt::transparent);
        p.fillRect(rect(), shade);
    }
};
class TrackDelegate : public QStyledItemDelegate {
  public:
    using QStyledItemDelegate::QStyledItemDelegate;
    void paint(QPainter *p, const QStyleOptionViewItem &o, const QModelIndex &idx) const override {
        p->save();
        p->setRenderHint(QPainter::Antialiasing);
        QRect box = o.rect;
        bool active = o.state & QStyle::State_Selected;
        if (active || (o.state & QStyle::State_MouseOver)) {
            p->setPen(Qt::NoPen);
            p->setBrush(QColor(active ? "#201d11" : "#151518"));
            p->drawRoundedRect(box, 10, 10);
        }
        int y = box.center().y(), x = box.left() + 9;
        QPainterPath clip;
        clip.addRoundedRect(QRectF(x, y - 21, 42, 42), 8, 8);
        p->save();
        p->setClipPath(clip);
        qvariant_cast<QIcon>(idx.data(Qt::DecorationRole)).paint(p, QRect(x, y - 21, 42, 42));
        p->restore();
        QFont font = o.font;
        font.setPixelSize(15);
        font.setBold(true);
        p->setFont(font);
        QString artist = idx.data(Qt::UserRole + 1).toString();
        int w = qMax(10, box.width() - 150);
        p->setPen(QColor(active ? "#ffdb34" : "#ffffff"));
        p->drawText(QRect(x + 55, y - (artist.isEmpty() ? 11 : 21), w, 22), Qt::AlignVCenter,
                    p->fontMetrics().elidedText(idx.data(Qt::UserRole).toString(), Qt::ElideRight, w));
        font.setBold(false);
        font.setPixelSize(13);
        p->setFont(font);
        p->setPen(QColor("#a3a3ae"));
        p->drawText(QRect(x + 55, y + 1, w, 21), Qt::AlignVCenter,
                    p->fontMetrics().elidedText(artist, Qt::ElideRight, w));
        p->drawText(box.adjusted(0, 0, -15, 0), Qt::AlignVCenter | Qt::AlignRight,
                    idx.data(Qt::UserRole + 2).toString());
        p->restore();
    }
};
class Player : public QWidget {
  public:
    Api api;
    Audio audio;
    QSettings cfg;
    QStackedLayout *pages = new QStackedLayout(this);
    QWidget *mainPage = new QWidget, *intro = new QWidget, *full = new QWidget;
    Aurora *hero = new Aurora, *welcome = new Aurora;
    QLabel *title = label("Для тебя", 24, true), *notice = label("", 13),
           *now = label("Выбери трек", 15, true), *by = label("Quvys Music", 13), *cover = new QLabel;
    QLabel *elapsed = label("0:00", 12), *total = label("0:00", 12), *fullName = label("", 26, true),
           *fullArt = new QLabel;
    QListWidget *list = new QListWidget, *lyrics = new QListWidget;
    QLineEdit *query = new QLineEdit, *secret = new QLineEdit;
    QComboBox *category = new QComboBox;
    QCheckBox *remember = new QCheckBox("Сохранить в системном хранилище");
    QLabel *step = label("", 13, true), *headline = label("", 32, true), *description = label("", 16),
           *error = label("", 13);
    QPushButton *advance, *back, *skip, *account, *play, *like, *dislike, *repeat, *mix, *widePlay,
        *waveButton;
    QSlider *volume = slider(100, 65), *timeline = slider(1, 0);
    QSystemTrayIcon *tray = nullptr;
    QTimer tick;
    QElapsedTimer lastPaint;
    QVector<Obj> queue, rows;
    QSet<QString> liked, banned;
    QString uid, name, radio, batch, mode = "home", cachedId, lastSearch;
    QByteArray cached;
    int index = -1, generation = 0, view = 0, stage = 0, failures = 0, cycle = 1, pageNo = 0;
    bool random = false, busy = false, fetching = false, testing = false, mini = false, continuing = false;
    QVector<int> stamps;
    QJsonObject found;
    QStringList favIds;
    QStringList seeds = {"user:onyourwave"};
    QPixmap logo = QPixmap(":/assets/quvys.png");
    QRect previous;
    explicit Player(bool test) : testing(test) {
        setWindowTitle("Quvys Music");
        setWindowIcon(QIcon(logo));
        resize(1140, 760);
        pages->setContentsMargins(0, 0, 0, 0);
        pages->addWidget(intro);
        pages->addWidget(mainPage);
        pages->addWidget(full);
        buildIntro();
        buildMain();
        buildFull();
        tick.setInterval(100);
        connect(&tick, &QTimer::timeout, this, [this] { updatePlayer(); });
        lastPaint.start();
        volume->setValue(cfg.value("volume", 65).toInt());
        gain();
        auto shortcut = [this](QKeySequence k, Fn f) {
            auto sc = new QShortcut(k, this);
            connect(sc, &QShortcut::activated, this, [this, f] {
                if (pages->currentWidget() != intro && !qobject_cast<QLineEdit *>(focusWidget()))
                    f();
            });
        };
        shortcut(Qt::Key_Space, [this] { toggle(); });
        shortcut(Qt::Key_MediaTogglePlayPause, [this] { toggle(); });
        shortcut(Qt::Key_MediaNext, [this] { next(); });
        shortcut(Qt::Key_MediaPrevious, [this] { prev(); });
        shortcut(Qt::Key_Escape, [this] {
            if (mini)
                setMini();
            else {
                showNormal();
                pages->setCurrentWidget(mainPage);
            }
        });
        shortcut(QKeySequence("Ctrl+F"), [this] { query->setFocus(); });
        if (!testing && QSystemTrayIcon::isSystemTrayAvailable()) {
            tray = new QSystemTrayIcon(windowIcon(), this);
            auto menu = new QMenu(this);
            menu->addAction("Открыть", this, [this] {
                showNormal();
                raise();
                activateWindow();
            });
            menu->addAction("Пауза / Продолжить", this, [this] { toggle(); });
            menu->addAction("Следующий", this, [this] { next(); });
            menu->addAction("Выйти", qApp, &QApplication::quit);
            tray->setContextMenu(menu);
            connect(tray, &QSystemTrayIcon::activated, this, [this](auto) {
                showNormal();
                raise();
            });
            tray->show();
        }
        if (!testing && cfg.value("saved", false).toBool() && Vault::access(Vault::Read, api.token)) {
            remember->setChecked(true);
            wizard(3);
            login(true);
        } else if (!testing && cfg.value("started", false).toBool())
            home();
        else
            wizard(0);
    }
    void buildIntro() {
        auto l = new QVBoxLayout(intro);
        l->setContentsMargins(54, 35, 54, 38);
        auto top = new QHBoxLayout;
        auto icon = new QLabel;
        icon->setPixmap(logo.scaledToWidth(40, Qt::SmoothTransformation));
        top->addWidget(icon);
        top->addWidget(label(" Quvys Music", 22, true));
        top->addStretch();
        skip = button("У меня есть токен  →", [this] { wizard(3); }, "quiet");
        top->addWidget(skip);
        l->addLayout(top);
        l->addSpacing(25);
        l->addWidget(welcome, 1);
        auto inner = new QVBoxLayout(welcome);
        inner->setContentsMargins(40, 28, 40, 28);
        inner->addStretch();
        inner->addWidget(label("QUVYS    /    DESKTOP", 13, true));
        inner->addWidget(label("Включи своё.", 48, true));
        inner->addStretch();
        l->addSpacing(16);
        l->addWidget(step);
        step->setStyleSheet("color:#ffdc38");
        l->addWidget(headline);
        description->setWordWrap(true);
        description->setStyleSheet("color:#c3c2ca");
        l->addWidget(description);
        secret->setEchoMode(QLineEdit::Password);
        secret->setPlaceholderText("Личный OAuth-токен Яндекс Музыки");
        connect(secret, &QLineEdit::returnPressed, this, [this] {
            if (advance->isEnabled())
                login();
        });
        l->addWidget(secret);
        l->addWidget(remember);
        l->addWidget(error);
        error->setStyleSheet("color:#ff956f");
        auto nav = new QHBoxLayout;
        back = button("Назад", [this] { wizard(stage - 1); });
        nav->addWidget(back);
        nav->addWidget(button(
            "Слушать фрагменты",
            [this] {
                api.reset();
                secret->clear();
                back->setEnabled(true);
                home();
            },
            "quiet"));
        nav->addStretch();
        advance = button(
            "Дальше  →",
            [this] {
                if (stage == 3)
                    login();
                else
                    wizard(stage + 1);
            },
            "primary");
        nav->addWidget(advance);
        l->addLayout(nav);
    }
    void wizard(int n) {
        if (pages->currentWidget() != intro && !audio.paused()) {
            audio.pause(true);
            tick.stop();
            buttons();
        }
        stage = n;
        pages->setCurrentWidget(intro);
        error->clear();
        QStringList heads = {"Музыка на твоём компьютере", "Как защищён вход", "Подготовь доступ",
                             "Подключи Яндекс Музыку"};
        QStringList body = {
            "Слушай фрагменты без входа или подключи личную коллекцию, плейлисты и «Мою волну». Это "
            "независимый клиент.",
            "Ключ отправляется по HTTPS только на api.music.yandex.net. По умолчанию он остаётся в памяти "
            "приложения. Для текстов песен LRCLIB получает название трека и исполнителя по твоему запросу.",
            "Нужен собственный OAuth-токен с разрешением Яндекс Музыки. Если у тебя уже есть такой токен, "
            "скопируй только его значение. Не используй пароль, Client ID или код подтверждения. Без токена "
            "можно слушать фрагменты.",
            "Вставь токен и нажми «Подключить». Если Яндекс отклонит доступ, проверь срок действия и права "
            "токена. Выйти можно по кнопке профиля."};
        headline->setText(heads[n]);
        description->setText(body[n]);
        step->setText(QString("ШАГ  0%1   /   04").arg(n + 1));
        skip->setVisible(n < 3);
        back->setVisible(n > 0);
        secret->setVisible(n == 3);
        remember->setVisible(n == 3);
        advance->setText(n == 3 ? "Подключить" : "Дальше  →");
        advance->setEnabled(true);
        if (n == 3)
            secret->setFocus();
        else
            secret->clear();
    }
    void login(bool restore = false) {
        if (!restore) {
            api.reset();
            api.token = secret->text().trimmed().toUtf8();
            secret->clear();
        }
        if (!QRegularExpression("^[A-Za-z0-9._~+/-]{25,2048}={0,2}$")
                 .match(QString::fromLatin1(api.token))
                 .hasMatch()) {
            api.reset();
            error->setText("Проверь формат OAuth-токена.");
            return;
        }
        advance->setEnabled(false);
        back->setEnabled(false);
        error->setText("Проверяем доступ…");
        api.call("/account/status", [this, restore](Val v, int e) {
            advance->setEnabled(true);
            back->setEnabled(true);
            uid = sid(v["account"]["uid"]);
            if (e || !QRegularExpression("^[0-9]+$").match(uid).hasMatch()) {
                uid.clear();
                api.reset();
                error->setText(e == 401 || e == 403 ? "Яндекс отклонил доступ к Музыке."
                                                    : "Не удалось проверить аккаунт. Попробуй ещё раз.");
                return;
            }
            stop();
            name = v["account"]["displayName"].toString(v["account"]["login"].toString("Профиль"));
            bool saved = remember->isChecked() && (restore || Vault::access(Vault::Write, api.token));
            cfg.setValue("saved", saved);
            home();
            ratings();
            if (remember->isChecked() && !saved)
                notice->setText("Хранилище недоступно. Вход действует до закрытия.");
        });
    }
    void logout() {
        if (uid.isEmpty()) {
            wizard(0);
            return;
        }
        if (QMessageBox::question(this, "Quvys Music", "Отключить аккаунт и удалить сохранённый ключ?") !=
            QMessageBox::Yes)
            return;
        if (cfg.value("saved").toBool() && !Vault::access(Vault::Erase, api.token))
            QMessageBox::warning(this, "Хранилище", "Не удалось удалить ключ из системного хранилища.");
        cfg.remove("saved");
        api.reset();
        remember->setChecked(false);
        uid.clear();
        name.clear();
        liked.clear();
        banned.clear();
        favIds.clear();
        stop();
        query->clear();
        found = {};
        lyrics->clear();
        fullArt->clear();
        fullName->clear();
        home();
    }
    QWidget *side = new QWidget, *content = new QWidget, *bottom = new QWidget;
    void buildMain() {
        auto root = new QVBoxLayout(mainPage);
        root->setSpacing(0);
        root->setContentsMargins(0, 0, 0, 0);
        auto body = new QHBoxLayout;
        root->addLayout(body, 1);
        body->addWidget(side);
        body->addWidget(content, 1);
        side->setFixedWidth(202);
        side->setObjectName("panel");
        auto nav = new QVBoxLayout(side);
        nav->setContentsMargins(15, 26, 15, 20);
        auto brand = new QHBoxLayout;
        auto icon = new QLabel;
        icon->setPixmap(logo.scaledToWidth(34, Qt::SmoothTransformation));
        brand->addWidget(icon);
        brand->addWidget(label("Quvys", 23, true));
        brand->addStretch();
        nav->addLayout(brand);
        nav->addSpacing(26);
        auto item = [&](QString text, Fn fn) {
            auto b = button(text, fn, "nav");
            nav->addWidget(b);
        };
        item("⌂    Главная", [this] { home(); });
        item("♡    Мне нравится", [this] { favorites(); });
        item("♫    Плейлисты", [this] { library(); });
        item("≡    Очередь", [this] {
            display("Очередь", queue, "queue");
            list->setCurrentRow(index);
        });
        nav->addSpacing(22);
        auto sub = label("   УПРАВЛЕНИЕ", 11, true);
        sub->setStyleSheet("color:#84848a");
        nav->addWidget(sub);
        item("+    По ссылке", [this] { addLink(); });
        item("↕    Эквалайзер", [this] { equalizer(); });
        item("▣    Мини-плеер", [this] { setMini(); });
        nav->addStretch();
        if (QSystemTrayIcon::isSystemTrayAvailable())
            item("В трей", [this] {
                if (tray)
                    hide();
            });
        item("ⓘ    Как войти", [this] {
            if (uid.isEmpty())
                wizard(0);
            else
                QMessageBox::information(this, "Quvys",
                                         "Аккаунт уже подключён. Для выхода нажми на имя профиля.");
        });
        auto col = new QVBoxLayout(content);
        col->setContentsMargins(26, 20, 30, 12);
        col->setSpacing(14);
        auto top = new QHBoxLayout;
        query->setPlaceholderText("Поиск треков, альбомов и артистов");
        query->setClearButtonEnabled(true);
        query->setMaxLength(140);
        connect(query, &QLineEdit::returnPressed, this, [this] { search(); });
        top->addWidget(query, 1);
        top->addWidget(button("Найти", [this] { search(); }));
        top->addStretch();
        account = button("Подключить", [this] { logout(); });
        top->addWidget(account);
        col->addLayout(top);
        col->addWidget(hero);
        auto hv = new QVBoxLayout(hero);
        hv->setContentsMargins(30, 18, 24, 20);
        hv->addStretch();
        auto small = label("ПЕРСОНАЛЬНОЕ РАДИО", 11, true);
        small->setStyleSheet("color:#ffdc38");
        hv->addWidget(small);
        hv->addWidget(label("Моя волна", 40, true));
        auto controls = new QHBoxLayout;
        waveButton = button("▶   Слушать", [this] { wave(false); }, "primary");
        controls->addWidget(waveButton);
        controls->addWidget(button("Настроить", [this] { settings(); }));
        controls->addStretch();
        hv->addLayout(controls);
        hv->addStretch();
        auto heading = new QHBoxLayout;
        heading->addWidget(title, 1);
        title->setMinimumWidth(60);
        heading->addWidget(category);
        category->addItems({"Треки", "Артисты", "Альбомы", "Плейлисты"});
        category->hide();
        connect(category, &QComboBox::activated, this, [this] { searchRows(); });
        col->addLayout(heading);
        col->addWidget(list, 1);
        list->setItemDelegate(new TrackDelegate(list));
        list->setMouseTracking(true);
        list->setIconSize(QSize(44, 44));
        list->setSpacing(2);
        connect(list, &QListWidget::itemClicked, this,
                [this](QListWidgetItem *item) { select(list->row(item)); });
        auto enter = new QShortcut(Qt::Key_Return, list);
        enter->setContext(Qt::WidgetShortcut);
        connect(enter, &QShortcut::activated, this, [this] { select(list->currentRow()); });
        notice->setStyleSheet("color:#aaa9b2");
        notice->setMinimumWidth(40);
        col->addWidget(notice);
        root->addWidget(bottom);
        bottom->setObjectName("panel");
        auto foot = new QVBoxLayout(bottom);
        foot->setContentsMargins(16, 6, 16, 12);
        auto progress = new QHBoxLayout;
        progress->addWidget(elapsed);
        progress->addWidget(timeline, 1);
        progress->addWidget(total);
        foot->addLayout(progress);
        connect(timeline, &QSlider::sliderReleased, this, [this] { audio.seek(timeline->value()); });
        auto bar = new QHBoxLayout;
        foot->addLayout(bar);
        cover->setFixedSize(52, 52);
        cover->setPixmap(logo.scaledToWidth(48, Qt::SmoothTransformation));
        bar->addWidget(cover);
        auto text = new QVBoxLayout;
        now->setMinimumWidth(40);
        by->setMinimumWidth(40);
        by->setStyleSheet("color:#aaa9b2");
        text->addWidget(now);
        text->addWidget(by);
        bar->addLayout(text, 2);
        auto ctrl = [&](QString s, QString tip, Fn f, QString kind = "tool") {
            auto b = button(s, f, kind);
            b->setToolTip(tip);
            bar->addWidget(b);
            return b;
        };
        dislike = ctrl("⊘", "Не нравится", [this] { rate(false); });
        like = ctrl("♡", "Нравится", [this] { rate(true); });
        mix = ctrl("⇄", "Перемешать", [this] {
            random = !random;
            mix->setChecked(random);
            cached.clear();
        });
        mix->setCheckable(true);
        ctrl("◀|", "Предыдущий", [this] { prev(); });
        play = ctrl("▶", "Воспроизведение / пауза", [this] { toggle(); }, "round");
        ctrl("|▶", "Следующий", [this] { next(); });
        repeat = ctrl("↻", "Повтор очереди / трека / выключен", [this] {
            cycle = (cycle + 1) % 3;
            repeat->setText(cycle == 2 ? "↻¹" : "↻");
            repeat->setChecked(cycle != 0);
        });
        repeat->setCheckable(true);
        repeat->setChecked(true);
        bar->addStretch(1);
        ctrl("Тт", "Текст и обложка", [this] { showLyrics(); });
        volume->setFixedWidth(92);
        bar->addWidget(volume);
        connect(volume, &QSlider::valueChanged, this, [this] {
            cfg.setValue("volume", volume->value());
            gain();
        });
        ctrl("⤢", "Режим мини-плеера", [this] { setMini(); });
    }
    void setMini() {
        pages->setCurrentWidget(mainPage);
        if (!mini)
            previous = geometry();
        mini = !mini;
        side->setVisible(!mini);
        content->setVisible(!mini);
        for (QWidget *w : QList<QWidget *>{volume, dislike, mix, repeat})
            w->setVisible(!mini);
        setWindowFlag(Qt::WindowStaysOnTopHint, mini);
        showNormal();
        if (mini)
            resize(520, 115);
        else
            setGeometry(previous);
    }
    void buildFull() {
        auto l = new QVBoxLayout(full);
        l->setContentsMargins(45, 28, 45, 34);
        l->addWidget(button("←    Назад",
                            [this] {
                                pages->setCurrentWidget(mainPage);
                                showNormal();
                            }),
                     0, Qt::AlignLeft);
        auto row = new QHBoxLayout;
        l->addLayout(row, 1);
        auto album = new QVBoxLayout;
        row->addLayout(album, 1);
        album->addStretch();
        album->addWidget(fullArt, 0, Qt::AlignCenter);
        fullName->setAlignment(Qt::AlignCenter);
        fullName->setWordWrap(true);
        album->addWidget(fullName);
        album->addStretch();
        row->addWidget(lyrics, 1);
        lyrics->setWordWrap(true);
        auto actions = new QHBoxLayout;
        actions->addStretch();
        actions->addWidget(button("◀|", [this] { prev(); }));
        widePlay = button("▶", [this] { toggle(); }, "round");
        actions->addWidget(widePlay);
        actions->addWidget(button("|▶", [this] { next(); }));
        actions->addStretch();
        l->addLayout(actions);
        connect(lyrics, &QListWidget::itemClicked, this, [this](QListWidgetItem *item) {
            int i = lyrics->row(item);
            if (i >= 0 && i < stamps.size())
                audio.seek(stamps[i]);
        });
    }
    void showLyrics() {
        if (index < 0)
            return;
        if (mini)
            setMini();
        pages->setCurrentWidget(full);
        showFullScreen();
        lyrics->clear();
        stamps.clear();
        auto r = queue[index];
        fullName->setText(r["title"].toString() + "\n" + artists(r));
        lyrics->addItem("Ищем текст…");
        QUrl u("https://lrclib.net/api/get");
        u.setQuery(QUrlQuery{{"track_name", r["title"].toString()}, {"artist_name", artists(r)}});
        int g = generation;
        api.get(u, [=](QByteArray data, int) {
            if (g != generation)
                return;
            lyrics->clear();
            auto obj = QJsonDocument::fromJson(data).object();
            auto synced = obj["syncedLyrics"].toString();
            QRegularExpression stamp(R"(^\[(\d+):(\d+\.\d+)\]\s*(.*))");
            for (auto line : synced.split('\n')) {
                auto m = stamp.match(line);
                if (!m.hasMatch())
                    continue;
                stamps << int(60000 * m.captured(1).toInt() + 1000 * m.captured(2).toDouble());
                lyrics->addItem(m.captured(3));
            }
            if (!lyrics->count())
                lyrics->addItems(obj["plainLyrics"].toString("Текст не найден").split('\n'));
        });
    }
    void home() {
        secret->clear();
        cfg.setValue("started", true);
        pages->setCurrentWidget(mainPage);
        query->clear();
        account->setText(uid.isEmpty() ? "Подключить" : name + "   ·   Выйти");
        waveButton->setText(uid.isEmpty() ? "Подключить Музыку" : "▶   Слушать");
        loadPlaylist("/playlist/653a7ef1-2f03-2fe0-b023-a29e03228246", true);
    }
    void display(QString heading, QVector<Obj> data, QString type) {
        ++view;
        mode = type;
        rows = data;
        title->setText(heading);
        hero->setVisible(type == "home");
        category->setVisible(type == "search");
        list->clear();
        int key = view;
        int n = 0;
        for (auto r : data) {
            QString who = artists(r);
            if (who.isEmpty())
                who = r["owner"].toObject()["name"].toString();
            QString text = r.value("title").toString(r.value("name").toString());
            if (!who.isEmpty())
                text += "   ·   " + who;
            int ms = r["durationMs"].toInt();
            if (ms)
                text += "     " + clockText(ms);
            auto it = new QListWidgetItem(QIcon(logo), text, list);
            it->setData(Qt::UserRole, r.value("title").toString(r.value("name").toString()));
            it->setData(Qt::UserRole + 1, who);
            it->setData(Qt::UserRole + 2, ms ? clockText(ms) : QString());
            it->setSizeHint(QSize(0, 53));
            it->setToolTip(text);
            auto url = art(r);
            int i = n++;
            if (!url.isEmpty() && i < 45)
                api.get(
                    QUrl(url),
                    [=](QByteArray b, int e) {
                        if (testing && i < 5)
                            fprintf(stderr, "COVER %d HTTP_ERROR %d BYTES %d\n", i, e, int(b.size()));
                        if (view != key || e)
                            return;
                        QPixmap pm;
                        if (pm.loadFromData(b) && list->item(i))
                            list->item(i)->setIcon(QIcon(pm));
                    },
                    600000);
        }
        notice->setText(data.isEmpty() ? "Пока ничего нет"
                                       : (uid.isEmpty() ? "Гостевой режим   ·   Доступны фрагменты"
                                                        : QString("В списке  ·  %1").arg(data.size())));
    }
    void problem(int e) {
        notice->setText(e == 401 || e == 403
                            ? "Яндекс не разрешил доступ. Проверь профиль."
                            : QString("Не удалось загрузить данные (%1). Попробуй ещё раз.").arg(e));
    }
    QVector<Obj> tracks(Arr a) {
        QVector<Obj> out;
        for (auto v : a) {
            Obj r = v.toObject();
            if (r.contains("track"))
                r = r["track"].toObject();
            if (!r["title"].toString().isEmpty() && !sid(r["id"]).isEmpty() && r["available"].toBool(true))
                out << r;
        }
        return out;
    }
    void search(int page = 0) {
        auto q = query->text().trimmed();
        if (q.isEmpty())
            return;
        int key = ++view;
        notice->setText("Ищем…");
        lastSearch = q;
        pageNo = page;
        api.call("/search",
                 [=](Val v, int e) {
                     if (key != view)
                         return;
                     if (e) {
                         problem(e);
                         return;
                     }
                     found = v.toObject();
                     if (!page)
                         category->setCurrentIndex(0);
                     searchRows();
                 },
                 {{"text", q}, {"type", "all"}, {"page", QString::number(page)}});
    }
    void searchRows() {
        int k = category->currentIndex();
        QString type = QStringList{"tracks", "artists", "albums", "playlists"}[k];
        auto section = found[type].toObject();
        auto a = section["results"].toArray();
        QVector<Obj> data;
        if (!k)
            data = tracks(a);
        else
            for (auto x : a)
                data << x.toObject();
        if ((pageNo + 1) * section["perPage"].toInt(20) < section["total"].toInt())
            data << Obj{{"title", "Следующая страница  →"}, {"more", true}};
        display("Поиск  ·  " + lastSearch, data, "search");
    }
    void select(int i) {
        if (i < 0 || i >= rows.size())
            return;
        const auto r = rows[i];
        int k = mode == "search" ? category->currentIndex() : 0;
        if (r.contains("fav")) {
            favorites(r["fav"].toInt());
            return;
        }
        if (r["more"].toBool()) {
            search(pageNo + 1);
            return;
        }
        if (mode == "library" || k == 3) {
            QString path = r["path"].toString();
            if (path.isEmpty())
                path = "/users/" + sid(r["owner"].toObject()["uid"]) + "/playlists/" + sid(r["kind"]);
            loadPlaylist(path);
            return;
        }
        if (k == 1 || k == 2) {
            int key = ++view;
            auto id = sid(r["id"]);
            api.call(k == 2 ? "/albums/" + id + "/with-tracks" : "/artists/" + id + "/tracks",
                     [=](Val v, int e) {
                         if (key != view)
                             return;
                         if (e) {
                             problem(e);
                             return;
                         }
                         auto a = v["tracks"].toArray();
                         for (auto vol : v["volumes"].toArray())
                             for (auto x : vol.toArray())
                                 a.append(x);
                         display(r.value("title").toString(r.value("name").toString()), tracks(a), "tracks");
                     });
            return;
        }
        if (mode != "queue" && mode != "wave") {
            continuing = false;
            waveMode = false;
            radio.clear();
            batch.clear();
            queue = rows;
            if (!queue.isEmpty() && (queue.last()["more"].toBool() || queue.last().contains("fav")))
                queue.removeLast();
        }
        if (mode == "wave")
            queue = rows;
        failures = 0;
        start(i);
    }
    void loadPlaylist(QString path, bool featured = false) {
        int key = ++view;
        notice->setText("Загружаем плейлист…");
        api.call(path, [=](Val v, int e) {
            if (key != view)
                return;
            if (e) {
                problem(e);
                return;
            }
            display(featured ? "В центре внимания" : v["title"].toString(), tracks(v["tracks"].toArray()),
                    featured ? "home" : "tracks");
        });
    }
    void addLink() {
        QString link =
            QInputDialog::getText(this, "Добавить плейлист", "Ссылка на плейлист Яндекс Музыки").trimmed();
        if (link.isEmpty())
            return;
        auto path = QUrl(link).path();
        auto m = QRegularExpression("^/playlists/((?:ps\\.)?[a-f0-9-]{36})/?$").match(path);
        if (m.hasMatch())
            path = "/playlist/" + m.captured(1);
        else if (!QRegularExpression("^/users/[a-zA-Z0-9._-]+/playlists/[0-9]+$").match(path).hasMatch()) {
            notice->setText("Проверь ссылку на плейлист.");
            return;
        }
        auto links = cfg.value("links").toStringList();
        if (!links.contains(path))
            links << path;
        cfg.setValue("links", links);
        loadPlaylist(path);
    }
    void library() {
        QVector<Obj> items;
        for (auto p : cfg.value("links").toStringList())
            items << Obj{{"path", p}, {"title", "По ссылке  ·  " + p.section('/', -1)}};
        display("Плейлисты", items, "library");
        if (uid.isEmpty())
            return;
        int key = view;
        api.call("/users/" + uid + "/playlists/list", [=](Val v, int e) mutable {
            if (view != key)
                return;
            if (e) {
                problem(e);
                return;
            }
            for (auto r : v.toArray())
                items << r.toObject();
            display("Плейлисты", items, "library");
        });
    }
    void ratings() {
        for (bool positive : {true, false})
            api.call("/users/" + uid + (positive ? "/likes/tracks" : "/dislikes/tracks"), [=](Val v, int e) {
                if (e)
                    return;
                auto &set = positive ? liked : banned;
                set.clear();
                if (positive)
                    favIds.clear();
                for (Val t : v["library"]["tracks"].toArray()) {
                    QString id = sid(t["id"]);
                    set.insert(id);
                    if (positive)
                        favIds << id;
                }
                buttons();
            });
    }
    void favorites(int startAt = 0) {
        if (uid.isEmpty()) {
            wizard(0);
            return;
        }
        if (favIds.isEmpty()) {
            display("Мне нравится", {}, "tracks");
            return;
        }
        int key = ++view;
        api.call("/tracks",
                 [=](Val v, int e) {
                     if (key != view)
                         return;
                     if (e) {
                         problem(e);
                         return;
                     }
                     auto data = tracks(v.toArray());
                     if (startAt + 50 < favIds.size())
                         data << Obj{{"title", "Ещё  →"}, {"fav", startAt + 50}};
                     display("Мне нравится", data, "tracks");
                 },
                 {{"track-ids", favIds.mid(startAt, 50).join(',')}});
    }
    void buttons() {
        auto id = index >= 0 && index < queue.size() ? sid(queue[index]["id"]) : QString();
        like->setText(liked.contains(id) ? "♥" : "♡");
        dislike->setStyleSheet(banned.contains(id) ? "color:#ffda25" : "");
        play->setText(audio.paused() ? "▶" : "Ⅱ");
        widePlay->setText(play->text());
    }
    void rate(bool positive) {
        if (uid.isEmpty()) {
            wizard(0);
            return;
        }
        if (index < 0)
            return;
        auto id = sid(queue[index]["id"]);
        bool remove = (positive ? liked : banned).contains(id);
        api.call(
            "/users/" + uid + (positive ? "/likes" : "/dislikes") + "/tracks/" +
                (remove ? "remove" : "add-multiple"),
            [=](Val, int e) {
                if (e) {
                    problem(e);
                    return;
                }
                auto &target = positive ? liked : banned;
                if (remove)
                    target.remove(id);
                else
                    target.insert(id);
                if (positive) {
                    favIds.removeAll(id);
                    if (!remove)
                        favIds.prepend(id);
                }
                buttons();
                feedback((remove ? QString("un") : "") + (positive ? "like" : "dislike"));
                if (!positive && !remove)
                    next();
            },
            {}, "track-ids=" + QUrl::toPercentEncoding(id), true);
    }
    void settings() {
        QDialog dlg(this);
        dlg.setWindowTitle("Настроить волну");
        auto f = new QFormLayout(&dlg);
        auto box = [&](QString text, QStringList choices, QStringList keys) {
            auto b = new QComboBox;
            for (int i = 0; i < choices.size(); ++i)
                b->addItem(choices[i], keys[i]);
            b->setCurrentIndex(cfg.value(text, 0).toInt());
            f->addRow(text, b);
            return b;
        };
        auto mood = box("Настроение", {"Любое", "Весёлое", "Энергичное", "Спокойное", "Грустное"},
                        {"", "fun", "active", "calm", "sad"});
        auto lang = box("Язык", {"Любой", "Русский", "Иностранный", "Без слов"},
                        {"", "russian", "not-russian", "without-words"});
        auto div = box("Подборка", {"Любая", "Любимое", "Незнакомое", "Популярное"},
                       {"", "favorite", "discover", "popular"});
        auto genre = box("Жанр", {"Все", "Рок", "Поп", "Электроника", "Рэп", "Джаз"},
                         {"", "rock", "pop", "electronics", "rap", "jazz"});
        f->addRow(button("Включить", [&] { dlg.accept(); }, "primary"));
        if (!dlg.exec())
            return;
        seeds = QStringList{genre->currentIndex() ? "genre:" + genre->currentData().toString()
                                                  : QString("user:onyourwave")};
        auto add = [&](QComboBox *b, QString key, QString prefix) {
            cfg.setValue(key, b->currentIndex());
            if (b->currentIndex() && !prefix.isEmpty())
                seeds << prefix + ":" + b->currentData().toString();
        };
        add(mood, "Настроение", "settingMoodEnergy");
        add(lang, "Язык", "settingLanguage");
        add(div, "Подборка", "settingDiversity");
        add(genre, "Жанр", "");
        cfg.setValue("seeds", seeds);
        wave(false);
    }
    bool waveMode = false;
    void wave(bool more) {
        if (uid.isEmpty()) {
            wizard(0);
            return;
        }
        if (continuing)
            return;
        if (!more) {
            stop();
            waveMode = true;
            display("Моя волна", {}, "wave");
        }
        continuing = true;
        notice->setText("Собираем волну…");
        seeds = cfg.value("seeds", seeds).toStringList();
        Arr ids;
        if (more)
            for (int j = std::max(0, int(queue.size()) - 15); j < queue.size(); ++j)
                ids.append(sid(queue[j]["id"]));
        Obj body{{"queue", ids}};
        if (radio.isEmpty()) {
            body["seeds"] = Arr::fromStringList(seeds);
            body["includeTracksInResponse"] = true;
        }
        int gen = generation;
        api.call(
            radio.isEmpty()
                ? "/rotor/session/new"
                : "/rotor/session/" + QString::fromLatin1(QUrl::toPercentEncoding(radio)) + "/tracks",
            [=](Val v, int e) {
                continuing = false;
                if (gen != generation || !waveMode)
                    return;
                auto data = tracks(v["sequence"].toArray());
                if (e || data.isEmpty()) {
                    problem(e ? e : 404);
                    audio.pause(true);
                    buttons();
                    tick.stop();
                    return;
                }
                radio = v["radioSessionId"].toString(radio);
                batch = v["batchId"].toString();
                queue = data;
                display("Моя волна", queue, "wave");
                if (!more)
                    feedback("radioStarted");
                start(0);
            },
            {}, QJsonDocument(body).toJson(QJsonDocument::Compact));
    }
    void feedback(QString type) {
        if (!waveMode || radio.isEmpty())
            return;
        Obj event{{"type", type}, {"timestamp", QDateTime::currentDateTimeUtc().toString(Qt::ISODateWithMs)}};
        if (type != "radioStarted" && index >= 0 && index < queue.size())
            event["trackId"] = sid(queue[index]["id"]);
        if (type == "skip" || type == "trackFinished" || type == "dislike")
            event["totalPlayedSeconds"] = audio.position() / 1000.;
        Obj data{{"event", event}, {"batchId", batch}, {"from", "radio-mobile-user-onyourwave"}};
        api.call(
            "/rotor/session/" + QString::fromLatin1(QUrl::toPercentEncoding(radio)) + "/feedback",
            [](Val, int) {}, {}, QJsonDocument(data).toJson(QJsonDocument::Compact));
    }
    void gain() {
        auto g = [this](QString key) { return float(std::pow(10., cfg.value(key, 0).toInt() / 20.)); };
        audio.gain(volume->value() / 100.f, g("Низкие"), g("Средние"), g("Высокие"));
    }
    void equalizer() {
        QDialog dlg(this);
        dlg.setMinimumWidth(390);
        dlg.setWindowTitle("Эквалайзер");
        auto f = new QFormLayout(&dlg);
        for (QString key : QStringList{"Низкие", "Средние", "Высокие"}) {
            auto s = slider(24, 12 + cfg.value(key, 0).toInt());
            auto value = label(QString::number(s->value() - 12) + " дБ");
            auto row = new QHBoxLayout;
            row->addWidget(s);
            row->addWidget(value);
            f->addRow(key, row);
            connect(s, &QSlider::valueChanged, &dlg, [=](int n) {
                cfg.setValue(key, n - 12);
                value->setText(QString::number(n - 12) + " дБ");
                gain();
            });
        }
        auto cross = new QCheckBox("Плавная смена треков  ·  2 с");
        cross->setChecked(cfg.value("cross", true).toBool());
        f->addRow(cross);
        connect(cross, &QCheckBox::toggled, &dlg, [this](bool on) { cfg.setValue("cross", on); });
        f->addRow(button("Сбросить", [&] {
            for (auto s : dlg.findChildren<QSlider *>())
                s->setValue(12);
        }));
        dlg.exec();
    }
    void stop() {
        ++generation;
        audio.stop();
        tick.stop();
        busy = fetching = continuing = waveMode = false;
        radio.clear();
        batch.clear();
        queue.clear();
        index = -1;
        failures = 0;
        cached.clear();
        cachedId.clear();
        now->setText("Выбери трек");
        by->clear();
        cover->setPixmap(logo.scaledToWidth(48));
        timeline->setValue(0);
        elapsed->setText("0:00");
        total->setText("0:00");
        buttons();
    }
    void start(int i, int attempt = 0, bool fade = false) {
        if (i < 0 || i >= queue.size())
            return;
        int g = ++generation;
        busy = true;
        fetching = false;
        index = i;
        Obj row = queue[i];
        auto id = sid(row["id"]);
        if (!fade)
            audio.stop();
        now->setText(row["title"].toString());
        by->setText(artists(row));
        buttons();
        notice->setText(attempt ? QString("Повтор %1 из 3…").arg(attempt) : "Загрузка…");
        if (mode == "queue" || mode == "wave")
            list->setCurrentRow(i);
        auto done = [=](QByteArray data, int e) {
            if (g != generation)
                return;
            if (e || !audio.load(std::move(data), fade)) {
                if (attempt < 3 && e != 401 && e != 403) {
                    QTimer::singleShot(450 * (attempt + 1), this, [=] {
                        if (g == generation)
                            start(i, attempt + 1);
                    });
                    return;
                }
                busy = false;
                if (e == 401 || e == 403 || ++failures >= queue.size()) {
                    audio.stop();
                    tick.stop();
                    buttons();
                    problem(e ? e : 502);
                    return;
                }
                next();
                return;
            }
            busy = false;
            failures = 0;
            buttons();
            feedback("trackStarted");
            tick.start();
            notice->setText(uid.isEmpty() ? "Фрагмент   ·   Для полных треков нужен доступ к Музыке"
                                          : "Сейчас играет   ·   " + artists(row));
            if (pages->currentWidget() == full)
                showLyrics();
            if (testing) {
                fprintf(stderr, "PLAYBACK_MS %d\n", audio.duration());
                QTimer::singleShot(850, this, [this] {
                    fprintf(stderr, "POSITION_MS %d\n", audio.position());
                    qApp->exit(audio.position() > 0 ? 0 : 4);
                });
            }
        };
        if (!attempt) {
            cover->setPixmap(logo.scaledToWidth(48));
            fullArt->setPixmap(logo.scaledToWidth(300));
            auto u = art(row, 400);
            if (!u.isEmpty())
                api.get(QUrl(u), [=](QByteArray b, int e) {
                    if (g != generation || e)
                        return;
                    QPixmap pm;
                    if (!pm.loadFromData(b))
                        return;
                    cover->setPixmap(pm.scaledToWidth(52, Qt::SmoothTransformation));
                    fullArt->setPixmap(pm.scaledToWidth(360, Qt::SmoothTransformation));
                    auto c = pm.toImage()
                                 .scaled(1, 1, Qt::IgnoreAspectRatio, Qt::SmoothTransformation)
                                 .pixelColor(0, 0);
                    hero->accent = QColor::fromHsv(std::max(0, c.hue()), 195, 255);
                    hero->update();
                });
        }
        if (cachedId == id && !cached.isEmpty()) {
            auto b = std::move(cached);
            cached.clear();
            done(b, 0);
        } else {
            cached.clear();
            api.audio(id, done);
        }
    }
    void next(bool natural = false) {
        if (queue.isEmpty() || continuing)
            return;
        if (!busy)
            feedback(natural ? "trackFinished" : "skip");
        int i = index + 1;
        if (cycle == 2 && natural)
            i = index;
        else if (random && queue.size() > 1 && failures == 0)
            i = (index + 1 + QRandomGenerator::global()->bounded(int(queue.size() - 1))) % queue.size();
        if (i >= queue.size()) {
            if (waveMode) {
                wave(true);
                return;
            }
            if (!cycle && natural) {
                audio.pause(true);
                buttons();
                tick.stop();
                return;
            }
            i = 0;
        }
        start(i, 0, natural && cfg.value("cross", true).toBool() && !audio.ended());
    }
    void prev() {
        if (index >= 0)
            start(index ? index - 1 : queue.size() - 1);
    }
    void toggle() {
        if (busy)
            return;
        if (index < 0) {
            if (!rows.isEmpty())
                select(0);
            return;
        }
        if (audio.ended() || !audio.duration()) {
            start(index);
            return;
        }
        audio.pause(!audio.paused());
        buttons();
        if (audio.paused())
            tick.stop();
        else
            tick.start();
    }
    void updatePlayer() {
        int pos = audio.position(), duration = audio.duration();
        if (!timeline->isSliderDown()) {
            timeline->setRange(0, duration);
            timeline->setValue(pos);
        }
        elapsed->setText(clockText(pos));
        total->setText(clockText(duration));
        if (hero->isVisible() && !isMinimized()) {
            hero->phase += .045;
            hero->level = audio.level();
            hero->update();
        }
        if (pages->currentWidget() == full && !stamps.isEmpty()) {
            int k = int(std::upper_bound(stamps.begin(), stamps.end(), pos) - stamps.begin()) - 1;
            if (k >= 0 && k != lyrics->currentRow()) {
                lyrics->setCurrentRow(k);
                lyrics->scrollToItem(lyrics->item(k), QAbstractItemView::PositionAtCenter);
            }
        }
        if (busy || continuing || audio.paused())
            return;
        if (!random && cycle != 2 && index + 1 < queue.size() && duration - pos <= 14000 && !fetching &&
            cached.isEmpty()) {
            fetching = true;
            int g = generation;
            auto id = sid(queue[index + 1]["id"]);
            api.audio(id, [=](QByteArray b, int) {
                if (g == generation) {
                    cachedId = id;
                    cached = b;
                }
            });
        }
        if (audio.ended() || (!cached.isEmpty() && !random && cycle != 2 && duration - pos < 1950 &&
                              cfg.value("cross", true).toBool()))
            next(true);
    }
};
int main(int argc, char **argv) {
    QApplication app(argc, argv);
    app.setApplicationName("Quvys Music");
    app.setOrganizationName("Quvys");
    const auto args = app.arguments();
    bool test = args.contains("--smoke") || args.contains("--render");
    if (test) {
        app.setApplicationName("QuvysTest");
        QSettings().clear();
    }
    QFontDatabase::addApplicationFont(":/assets/Manrope.ttf");
    QFont font("Manrope");
    font.setPixelSize(14);
    font.setWeight(QFont::Medium);
    app.setFont(font);
    app.setStyle("Fusion");
    app.setStyleSheet(R"(
        QWidget {background:#000;color:#f8f8fa;}
        QLabel,QCheckBox {background:transparent;}
        QWidget#panel {background:#0d0d0f;}
        QLineEdit,QComboBox {border:1px solid #2d2d31;border-radius:16px;background:#19191c;padding:11px 16px;selection-background-color:#886918;}
        QLineEdit:focus {border:1px solid #fbd537;}
        QPushButton {border:none;background:#202023;border-radius:17px;padding:10px 16px;font-weight:700;}
        QPushButton:hover {background:#353539;}
        QPushButton#nav {text-align:left;background:transparent;padding:12px 10px;color:#ceced2;}
        QPushButton#nav:hover,QPushButton#quiet:hover {background:#222226;color:white;}
        QPushButton#quiet {background:transparent;color:#c5c4c9;}
        QPushButton#primary,QPushButton#round {background:#ffda33;color:#080808;border-radius:21px;padding:12px 21px;}
        QPushButton#primary:hover,QPushButton#round:hover {background:#ffe97a;}
        QPushButton#round {min-width:44px;max-width:44px;min-height:44px;max-height:44px;padding:0;font-size:20px;}
        QPushButton#tool {padding:6px;min-width:23px;background:transparent;font-size:18px;}
        QPushButton#tool:hover,QPushButton#tool:checked {color:#ffda33;}
        QPushButton:disabled {color:#85858b;}
        QListWidget {border:0;outline:0;background:#000;selection-background-color:#222;}
        QListWidget::item {border-radius:11px;padding:5px 10px;}
        QListWidget::item:hover {background:#171719;}
        QListWidget::item:selected {color:#ffdb34;background:#1f1b0d;}
        QSlider::groove:horizontal {height:4px;border-radius:2px;background:#39393e;}
        QSlider::sub-page:horizontal {background:#ffda33;border-radius:2px;}
        QSlider::handle:horizontal {width:12px;height:12px;margin:-4px 0;border-radius:6px;background:#ffda33;}
        QScrollBar:vertical {background:#000;width:7px;}
        QScrollBar::handle:vertical {background:#343437;border-radius:3px;min-height:32px;}
        QScrollBar::add-line:vertical,QScrollBar::sub-line:vertical {height:0;}
        QMenu::item {padding:9px 16px;} QMenu::item:selected {background:#262629;}
    )");
    Player p(test);
    if (!test && p.pages->currentWidget() == p.intro)
        p.showMaximized();
    else
        p.show();
    if (test) {
        p.volume->setValue(0);
        if (args.contains("--render"))
            p.grab().save("welcome.png");
        p.home();
        auto poll = new QTimer(&p);
        QObject::connect(poll, &QTimer::timeout, &p, [&p, poll, args] {
            if (p.rows.isEmpty())
                return;
            poll->stop();
            if (args.contains("--render")) {
                QTimer::singleShot(6500, &p, [&p] {
                    p.grab().save("desktop.png");
                    qApp->quit();
                });
            } else {
                fprintf(stderr, "PLAYLIST %d\n", int(p.rows.size()));
                p.select(0);
            }
        });
        poll->start(200);
        QTimer::singleShot(32000, &p, [&p] {
            qWarning() << p.notice->text();
            qApp->exit(2);
        });
    }
    return app.exec();
}
