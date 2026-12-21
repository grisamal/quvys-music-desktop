#pragma once
#include <QtCore>
#ifdef Q_OS_WIN
#include <windows.h>
#include <wincred.h>
#elif defined(Q_OS_MACOS)
#include <Security/Security.h>
#endif
namespace Vault {
enum Op { Read, Write, Erase };
inline bool access(Op op, QByteArray &data) {
#ifdef Q_OS_WIN
    wchar_t target[] = L"QuvysDesktop.YandexMusic";
    if (op == Erase)
        return CredDeleteW(target, CRED_TYPE_GENERIC, 0) || GetLastError() == ERROR_NOT_FOUND;
    if (op == Read) {
        PCREDENTIALW c = nullptr;
        if (!CredReadW(target, CRED_TYPE_GENERIC, 0, &c))
            return false;
        data = QByteArray(reinterpret_cast<char *>(c->CredentialBlob), c->CredentialBlobSize);
        CredFree(c);
        return true;
    }
    CREDENTIALW c{};
    c.Type = CRED_TYPE_GENERIC;
    c.TargetName = target;
    c.Persist = CRED_PERSIST_LOCAL_MACHINE;
    c.CredentialBlobSize = DWORD(data.size());
    c.CredentialBlob = reinterpret_cast<LPBYTE>(data.data());
    return CredWriteW(&c, 0);
#elif defined(Q_OS_MACOS)
    const char service[] = "QuvysDesktop", account[] = "YandexMusic";
    UInt32 len = 0;
    void *bytes = nullptr;
    SecKeychainItemRef item = nullptr;
    auto status = SecKeychainFindGenericPassword(nullptr, sizeof(service) - 1, service, sizeof(account) - 1,
                                                 account, &len, &bytes, &item);
    if (status == errSecItemNotFound && op == Write)
        return SecKeychainAddGenericPassword(nullptr, sizeof(service) - 1, service, sizeof(account) - 1,
                                             account, data.size(), data.constData(), nullptr) == 0;
    if (status != 0)
        return op == Erase && status == errSecItemNotFound;
    if (op == Read)
        data = QByteArray(static_cast<char *>(bytes), len);
    if (op == Erase)
        status = SecKeychainItemDelete(item);
    if (op == Write)
        status = SecKeychainItemModifyAttributesAndData(item, nullptr, data.size(), data.constData());
    SecKeychainItemFreeContent(nullptr, bytes);
    CFRelease(item);
    return status == 0;
#else
    QProcess p;
    QStringList args;
    if (op == Write)
        args << "store" << "--label=Quvys Music Desktop";
    else
        args << (op == Read ? "lookup" : "clear");
    args << "application" << "org.quvys.desktop" << "account" << "music";
    p.start("/usr/bin/secret-tool", args);
    if (!p.waitForStarted(1500))
        return false;
    if (op == Write)
        p.write(data);
    p.closeWriteChannel();
    if (!p.waitForFinished(10000) || p.exitCode() != 0)
        return false;
    if (op == Read)
        data = p.readAllStandardOutput().trimmed();
    return true;
#endif
}
} // namespace Vault
