#pragma once
#include <QXmlStreamReader>
#include <QtNetwork>
using Obj = QJsonObject;
using Arr = QJsonArray;
using Val = QJsonValue;
using BytesHandler = std::function<void(QByteArray, int)>;
using Handler = std::function<void(Val, int)>;
inline QString sid(Val x) { return x.toVariant().toString(); }
inline QString artists(const Obj &x) {
    QStringList names;
    for (Val a : x["artists"].toArray())
        names << a["name"].toString();
    return names.join(", ");
}
inline bool trusted(QUrl u) {
    auto h = u.host();
    return u.isValid() && u.scheme() == "https" && u.port() == -1 && u.userInfo().isEmpty() &&
           (h.endsWith(".yandex.net") || h.endsWith(".yandex.ru") || h.endsWith(".yandex.com"));
}
inline QString art(const Obj &row, int size = 100) {
    QString uri = row["coverUri"].toString(row["cover"].toObject()["uri"].toString());
    if (uri.isEmpty())
        return {};
    if (!uri.startsWith("https://"))
        uri.prepend("https://");
    return uri.replace("%%", QString::number(size) + "x" + QString::number(size));
}
struct Api {
    QNetworkAccessManager net;
    QByteArray token;
    int epoch = 0;
    void reset() {
        ++epoch;
        token.fill(0);
        token.clear();
        net.clearAccessCache();
    }
    void get(QUrl u, BytesHandler cb, int limit = 3000000, QByteArray body = {}, bool auth = false,
             bool form = false) {
        if (!trusted(u) && !(u.scheme() == "https" && u.host() == "lrclib.net")) {
            cb({}, 400);
            return;
        }
        QNetworkRequest req(u);
        if (u.host().startsWith("avatars."))
            req.setAttribute(QNetworkRequest::Http2AllowedAttribute, false);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        req.setTransferTimeout(15000);
        req.setRawHeader("User-Agent", "QuvysDesktop/1.0");
        if (auth && u.host() == "api.music.yandex.net" && !token.isEmpty())
            req.setRawHeader("Authorization", "OAuth " + token);
        if (!body.isEmpty())
            req.setHeader(QNetworkRequest::ContentTypeHeader,
                          form ? "application/x-www-form-urlencoded" : "application/json");
        auto r = body.isEmpty() ? net.get(req) : net.post(req, body);
        r->setReadBufferSize(limit + 1);
        QObject::connect(r, &QNetworkReply::readyRead, r, [=] {
            if (r->bytesAvailable() > limit)
                r->abort();
        });
        int gen = epoch;
        QObject::connect(r, &QNetworkReply::finished, r, [=] {
            r->deleteLater();
            if (gen != epoch)
                return;
            int code = r->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            if (r->error() || code != 200) {
                cb({}, code && code != 200 ? code : 502);
                return;
            }
            cb(r->readAll(), 0);
        });
    }
    void call(QString path, Handler cb, QUrlQuery query = {}, QByteArray body = {}, bool form = false) {
        QUrl u("https://api.music.yandex.net" + path);
        u.setQuery(query);
        get(
            u,
            [=](QByteArray data, int err) {
                auto obj = QJsonDocument::fromJson(data).object();
                cb(obj["result"], err ? err : obj.contains("result") ? 0 : 502);
            },
            16000000, body, true, form);
    }
    void audio(QString id, BytesHandler cb) {
        if (!QRegularExpression("^[0-9]{1,20}(:[0-9]{1,20})?$").match(id).hasMatch()) {
            cb({}, 400);
            return;
        }
        call("/tracks/" + id + "/download-info", [=](Val v, int e) {
            if (e) {
                cb({}, e);
                return;
            }
            Obj best;
            for (Val x : v.toArray()) {
                if (x["codec"] != "mp3" || (!token.isEmpty() && x["preview"].toBool()))
                    continue;
                if (best.isEmpty() || x["bitrateInKbps"].toInt() > best["bitrateInKbps"].toInt())
                    best = x.toObject();
            }
            QUrl manifest(best["downloadInfoUrl"].toString());
            if (!trusted(manifest)) {
                cb({}, 404);
                return;
            }
            get(
                manifest,
                [=](QByteArray xml, int err) {
                    if (err) {
                        cb({}, err);
                        return;
                    }
                    QXmlStreamReader reader(xml);
                    QMap<QString, QString> fields;
                    while (!reader.atEnd()) {
                        reader.readNext();
                        if (reader.isStartElement()) {
                            QString key = reader.name().toString();
                            if (key == "host" || key == "path" || key == "ts" || key == "s")
                                fields[key] = reader.readElementText();
                        }
                    }
                    auto host = fields["host"], path = fields["path"], ts = fields["ts"];
                    if (reader.hasError() || !path.startsWith('/') || ts.isEmpty() || fields["s"].isEmpty() ||
                        !QRegularExpression("^[a-zA-Z0-9.-]+$").match(host).hasMatch()) {
                        cb({}, 502);
                        return;
                    }
                    auto signature = QCryptographicHash::hash(
                                         ("XGRlBW9FXlekgbPrRHuSiA" + path.mid(1) + fields["s"]).toUtf8(),
                                         QCryptographicHash::Md5)
                                         .toHex();
                    QUrl stream("https://" + host + "/get-mp3/" + signature + "/" + ts + path);
                    if (!trusted(stream)) {
                        cb({}, 400);
                        return;
                    }
                    get(stream, cb, 64000000);
                },
                65536);
        });
    }
};
