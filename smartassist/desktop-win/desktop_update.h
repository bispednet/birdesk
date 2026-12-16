// SPDX-License-Identifier: MIT
// All paths and URLs are controlled by the desktop host, never by WebView2.
#pragma once

#include "release_version.h"
#include <windows.h>
#include <bcrypt.h>
#include <softpub.h>
#include <wincrypt.h>
#include <winhttp.h>
#include <wintrust.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.Collections.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#pragma comment(lib, "windowsapp.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "wintrust.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "version.lib")
#pragma comment(lib, "winhttp.lib")

namespace smartassist::updates {

constexpr DWORD maxCatalog = 64 * 1024;
constexpr DWORD maxSetup = 256 * 1024 * 1024;
constexpr wchar_t host[] = L"rd.bisped.net";
constexpr wchar_t githubHost[] = L"github.com";

enum class Result { available, current, ready, network, catalog, disk, signature };

struct Release {
    std::wstring version;
    std::wstring id;
    std::wstring digest;
    DWORD size = 0;
    bool github = false;
};

inline std::wstring githubPath(const std::wstring& version) {
    return L"/bispednet/birdesk/releases/download/v" + version +
        L"/SmartAssist-Setup-" + version + L"-windows-x64.exe";
}

inline bool acceptsPreview(std::wstring_view current) {
    version_detail::Version installed{};
    return version_detail::parse(current, installed) && !installed.prerelease.empty();
}

inline const wchar_t* catalogPath(std::wstring_view current) {
    return acceptsPreview(current) ? L"/api/latest.php?channel=signed"
                                   : L"/api/latest.php?channel=stable";
}

// Use a real JSON parser. Fields in the other editions or in nested objects
// must never supply a missing property of the Store installer.
inline Result parseCatalog(const std::string& bytes, std::wstring_view current, Release& release) {
    release = {};
    if (bytes.empty() || bytes.size() > maxCatalog || bytes.find('\0') != std::string::npos)
        return Result::catalog;
    try {
        const auto root = winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(bytes));
        if (!root.GetNamedBoolean(L"ok")) return Result::catalog;
        const auto editions = root.GetNamedObject(L"editions");
        if (!editions.HasKey(L"store")) return Result::current;
        const auto store = editions.GetNamedObject(L"store");
        if (store.GetNamedString(L"edition") != L"store" ||
            store.GetNamedString(L"platform") != L"windows" ||
            store.GetNamedString(L"architecture") != L"x86_64" ||
            !store.GetNamedBoolean(L"code_signed")) return Result::catalog;

        const std::wstring version(store.GetNamedString(L"version"));
        version_detail::Version candidate{};
        if (version.empty() || version.size() > 64 || version[0] < '0' || version[0] > '9' ||
            !version_detail::parse(version, candidate)) return Result::catalog;
        const auto channel = store.GetNamedString(L"channel");
        if (channel == L"stable") {
            if (!candidate.prerelease.empty()) return Result::catalog;
        } else if (channel != L"preview" || !acceptsPreview(current)) {
            return Result::catalog;
        }
        const std::wstring filename(store.GetNamedString(L"filename"));
        if (filename != L"SmartAssist-Setup-" + version + L"-windows-x64.exe") return Result::catalog;

        const std::wstring id(store.GetNamedString(L"id"));
        const std::wstring url(store.GetNamedString(L"download_url"));
        constexpr wchar_t valid[] = L"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        if (id.empty() || id.size() > 128 || id.find_first_of(valid) != 0 ||
            id.find_first_not_of(std::wstring(valid) + L"._-") != std::wstring::npos ||
            url != L"../download.php?id=" + id) return Result::catalog;
        const std::wstring digest(store.GetNamedString(L"sha256"));
        const double size = store.GetNamedNumber(L"size_bytes");
        if (digest.size() != 64 || digest.find_first_not_of(L"0123456789abcdef") != std::wstring::npos ||
            !(size >= 1 && size <= maxSetup) || size != static_cast<DWORD>(size)) return Result::catalog;
        switch (CheckRelease(current, version)) {
            case UpdateStatus::upToDate: return Result::current;
            case UpdateStatus::unavailable: return Result::catalog;
            case UpdateStatus::available: {
                // This optional field is a hint from the mirror health check.
                // Rebuild the URL locally. Never accept an arbitrary download host.
                const auto hint = store.GetNamedValue(L"github_url", nullptr);
                const bool github = hint &&
                    hint.ValueType() == winrt::Windows::Data::Json::JsonValueType::String &&
                    std::wstring_view(hint.GetString()) ==
                    std::wstring(L"https://") + githubHost + githubPath(version);
                release = {version, id, digest, static_cast<DWORD>(size), github};
                return Result::available;
            }
        }
    } catch (const winrt::hresult_error&) {
        return Result::catalog;
    }
    return Result::catalog;
}

using Http = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;

struct Target {
    const wchar_t* server;
    std::wstring path;
};

// Match the server-side verifier. Location contains a short-lived signed query,
// which must remain in memory and must never be shown in diagnostics.
inline bool followAsset(Target& target, DWORD status, unsigned hop, std::wstring_view location) {
    if (std::wstring_view(target.server) == host || hop >= 2 ||
        (status != 302 && status != 303 && status != 307) ||
        location.size() > 8192 || location.substr(0, 8) != L"https://" ||
        std::any_of(location.begin(), location.end(), [](wchar_t c) {
            return c <= 0x20 || c > 0x7e || c == L'\\' || c == L'#';
        })) return false;
    location.remove_prefix(8);
    const auto slash = location.find(L'/');
    if (slash == location.npos || slash + 1 == location.size() || location[slash + 1] == L'/')
        return false;
    for (const auto* server : {L"release-assets.githubusercontent.com", L"objects.githubusercontent.com"}) {
        if (location.substr(0, slash) != server) continue;
        target = {server, std::wstring(location.substr(slash))};
        return true;
    }
    return false;
}

// No automatic redirects, implicit Windows authentication, cookies or Referer.
// Catalog requests and BISPED downloads never follow a redirect.
inline Http openDownload(HINTERNET session, Target target, Http& connection) {
    for (unsigned hop = 0; hop <= 2; ++hop) {
        connection.reset(WinHttpConnect(session, target.server, INTERNET_DEFAULT_HTTPS_PORT, 0));
        if (!connection) break;
        Http request(WinHttpOpenRequest(connection.get(), L"GET", target.path.c_str(), nullptr, WINHTTP_NO_REFERER,
            WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE | WINHTTP_FLAG_REFRESH), WinHttpCloseHandle);
        DWORD disable = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
        if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disable, sizeof(disable)) ||
            !WinHttpSendRequest(request.get(), WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
            !WinHttpReceiveResponse(request.get(), nullptr)) break;
        DWORD status = 0, len = sizeof(status);
        if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                WINHTTP_HEADER_NAME_BY_INDEX, &status, &len, WINHTTP_NO_HEADER_INDEX)) break;
        if (status == 200) return request;
        wchar_t location[8193]{};
        len = sizeof(location);
        if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX,
                location, &len, WINHTTP_NO_HEADER_INDEX) ||
            !followAsset(target, status, hop, {location, len / sizeof(wchar_t)})) break;
    }
    return Http(nullptr, WinHttpCloseHandle);
}

// Bound the response independently of Content-Length. The setup must also
// match the exact expected size and digest after locking it for verification.
template <typename Sink>
inline Result fetch(Target target, DWORD expected, Sink sink) {
    Http session(WinHttpOpen(L"SmartAssistDesktop/2.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 5000, 5000, 8000, 15000))
        return Result::network;
    Http connection(nullptr, WinHttpCloseHandle);
    Http request = openDownload(session.get(), std::move(target), connection);
    if (!request) return Result::network;
    DWORD size = 0, len = sizeof(size);
    if (WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX, &size, &len, WINHTTP_NO_HEADER_INDEX) &&
        (expected ? size != expected : size > maxCatalog)) return expected ? Result::signature : Result::catalog;
    const auto deadline = GetTickCount64() + (expected ? 300000 : 30000);
    const auto limit = expected ? expected : maxCatalog;
    std::array<char, 32768> chunk{};
    DWORD total = 0;
    while (GetTickCount64() < deadline) {
        DWORD got = 0;
        if (!WinHttpReadData(request.get(), chunk.data(), static_cast<DWORD>(chunk.size()), &got))
            return Result::network;
        if (got == 0) return total && (!expected || total == expected) ? Result::ready : Result::network;
        if (got > limit - total) return expected ? Result::signature : Result::catalog;
        if (!sink(chunk.data(), got)) return Result::disk;
        total += got;
    }
    return Result::network;
}

inline Result check(std::wstring_view current, Release& release) {
    std::string bytes;
    const auto status = fetch({host, catalogPath(current)}, 0,
        [&](const char* chunk, DWORD got) { bytes.append(chunk, got); return true; });
    return status == Result::ready ? parseCatalog(bytes, current, release) : status;
}

inline bool matchesDigest(HANDLE file, const Release& release) {
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart != release.size ||
        !SetFilePointerEx(file, {}, nullptr, FILE_BEGIN)) return false;
    BCRYPT_HASH_HANDLE hash = nullptr;
    if (BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &hash, nullptr, 0, nullptr, 0, 0) < 0) return false;
    std::unique_ptr<void, decltype(&BCryptDestroyHash)> guard(hash, BCryptDestroyHash);
    std::array<BYTE, 32768> buffer{};
    DWORD got = 0;
    for (;;) {
        if (!ReadFile(file, buffer.data(), static_cast<DWORD>(buffer.size()), &got, nullptr)) return false;
        if (!got) break;
        if (BCryptHashData(hash, buffer.data(), got, 0) < 0) return false;
    }
    BYTE digest[32]{};
    if (BCryptFinishHash(hash, digest, sizeof(digest), 0) < 0) return false;
    constexpr wchar_t hex[] = L"0123456789abcdef";
    std::wstring actual;
    for (auto byte : digest) {
        actual += hex[byte >> 4];
        actual += hex[byte & 15];
    }
    return actual == release.digest;
}

// Query the signer of the signature that Windows actually verified, not a
// separate certificate embedded alongside it. Require a valid timestamp.
inline bool trustedSigner(HANDLE file, const std::wstring& path, bool cacheOnly = false) {
    GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    WINTRUST_FILE_INFO info{sizeof(info)};
    info.pcwszFilePath = path.c_str();
    info.hFile = file;
    WINTRUST_DATA trust{sizeof(trust)};
    trust.dwUIChoice = WTD_UI_NONE;
    trust.dwUnionChoice = WTD_CHOICE_FILE;
    trust.pFile = &info;
    trust.dwStateAction = WTD_STATEACTION_VERIFY;
    trust.fdwRevocationChecks = WTD_REVOKE_WHOLECHAIN;
    trust.dwProvFlags = WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT | WTD_DISABLE_MD2_MD4;
    if (cacheOnly) trust.dwProvFlags |= WTD_CACHE_ONLY_URL_RETRIEVAL;
    bool valid = false;
    if (WinVerifyTrust(nullptr, &action, &trust) == ERROR_SUCCESS) {
        auto* data = WTHelperProvDataFromStateData(trust.hWVTStateData);
        auto* signer = data ? WTHelperGetProvSignerFromChain(data, 0, FALSE, 0) : nullptr;
        auto* cert = signer ? WTHelperGetProvCertFromChain(signer, 0) : nullptr;
        if (cert && cert->pCert && signer->csCounterSigners && signer->pasCounterSigners &&
            signer->pasCounterSigners[0].dwError == ERROR_SUCCESS) {
            wchar_t name[256]{};
            constexpr wchar_t expected[] = L"BISP&D S.R.L.";
            const auto length = CertGetNameStringW(cert->pCert, CERT_NAME_ATTR_TYPE, 0,
                const_cast<char*>(szOID_COMMON_NAME), name, _countof(name));
            valid = length == _countof(expected) && wcscmp(name, expected) == 0;
        }
    }
    trust.dwStateAction = WTD_STATEACTION_CLOSE;
    WinVerifyTrust(nullptr, &action, &trust);
    return valid;
}

inline bool matchesSetup(const std::wstring& path, const std::wstring& version) {
    DWORD ignored = 0;
    DWORD size = GetFileVersionInfoSizeW(path.c_str(), &ignored);
    if (!size || size > 1024 * 1024) return false;
    std::vector<BYTE> bytes(size);
    if (!GetFileVersionInfoW(path.c_str(), 0, size, bytes.data())) return false;
    struct Translation { WORD lang, codepage; };
    void* data = nullptr;
    UINT length = 0;
    if (!VerQueryValueW(bytes.data(), L"\\VarFileInfo\\Translation", &data, &length) ||
        !data || length < sizeof(Translation)) return false;
    const auto language = *static_cast<const Translation*>(data);
    auto field = [&](const wchar_t* key) -> std::wstring {
        wchar_t query[100]{};
        swprintf_s(query, L"\\StringFileInfo\\%04x%04x\\%ls", language.lang, language.codepage, key);
        if (!VerQueryValueW(bytes.data(), query, &data, &length) || !data || !length) return {};
        std::wstring value(static_cast<const wchar_t*>(data), length);
        // Inno Setup pads the version strings with spaces.
        while (!value.empty() && (value.back() == L' ' || !value.back())) value.pop_back();
        return value;
    };
    return field(L"ProductName") == L"SmartAssist" && field(L"ProductVersion") == version;
}

// A protected, local, non-reparse path. Keep directory and read-only file
// handles open without FILE_SHARE_DELETE through confirmation and ShellExecute.
// The write handle is closed BEFORE verification. Validate only the locked file.
struct Installer {
    std::wstring folder;
    std::wstring path;
    HANDLE directory = INVALID_HANDLE_VALUE;
    HANDLE file = INVALID_HANDLE_VALUE;
    bool launched = false;
    Installer() = default;
    Installer(const Installer&) = delete;
    Installer& operator=(const Installer&) = delete;
    ~Installer() {
        if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
        if (directory != INVALID_HANDLE_VALUE) {
            if (!launched && !path.empty()) DeleteFileW(path.c_str());
            CloseHandle(directory);
        }
    }

    static bool matchesPath(HANDLE handle, const std::wstring& name) {
        wchar_t actual[1024]{};
        const auto length = GetFinalPathNameByHandleW(handle, actual, _countof(actual), FILE_NAME_NORMALIZED);
        return length && length < _countof(actual) && _wcsicmp(actual, (L"\\\\?\\" + name).c_str()) == 0;
    }

    bool prepare(const std::wstring& base) {
        if (base.size() < 3 || base.size() > MAX_PATH - 40 || base[1] != L':' || base[2] != L'\\' ||
            GetDriveTypeW(base.substr(0, 3).c_str()) != DRIVE_FIXED) return false;
        folder = base + L"\\Updates";
        if (!CreateDirectoryW(folder.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) return false;
        directory = CreateFileW(folder.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
            OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
        BY_HANDLE_FILE_INFORMATION attributes{};
        if (directory == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(directory, &attributes) ||
            (attributes.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
            !(attributes.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || !matchesPath(directory, folder))
            return false;
        path = folder + L"\\SmartAssist-Setup.exe";
        // Only the last setup can remain after a successful handoff. Never reuse
        // or execute that copy, even when it happens to have the expected name.
        return DeleteFileW(path.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND;
    }

    bool lockAndVerify(const Release& release, bool cacheOnly = false) {
        file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
        BY_HANDLE_FILE_INFORMATION attributes{};
        return file != INVALID_HANDLE_VALUE && GetFileInformationByHandle(file, &attributes) &&
            !(attributes.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) &&
            attributes.nNumberOfLinks == 1 && matchesPath(file, path) && matchesDigest(file, release) &&
            trustedSigner(file, path, cacheOnly) && matchesSetup(path, release.version);
    }
};

template <typename Transfer>
inline Result downloadFrom(Target target, const Release& release, Installer& setup, std::atomic<int>& percent,
                           Transfer& transfer) {
    percent = 0;
    HANDLE writer = CreateFileW(setup.path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (writer == INVALID_HANDLE_VALUE) return Result::disk;
    std::unique_ptr<void, decltype(&CloseHandle)> guard(writer, CloseHandle);
    DWORD total = 0;
    const auto status = transfer(std::move(target), release.size,
        [&](const char* chunk, DWORD got) {
            DWORD written = 0;
            if (!WriteFile(writer, chunk, got, &written, nullptr) || written != got) return false;
            total += got;
            percent = static_cast<int>(99ull * total / release.size);
            return true;
        });
    if (status != Result::ready) return status;
    if (!FlushFileBuffers(writer)) return Result::disk;
    guard.reset();
    return setup.lockAndVerify(release) ? Result::ready : Result::signature;
}

template <typename Transfer>
inline Result downloadWith(const std::wstring& base, const Release& release, Installer& setup,
                           std::atomic<int>& percent, Transfer transfer) {
    if (!setup.prepare(base)) return Result::disk;
    if (release.github) {
        const auto first = downloadFrom({githubHost, githubPath(release.version)}, release, setup, percent, transfer);
        if (first != Result::network && first != Result::signature) return first;
        // A transfer can fail after writing some bytes or after opening the
        // verification handle. Start the one local retry on a new file.
        if (setup.file != INVALID_HANDLE_VALUE) {
            CloseHandle(setup.file);
            setup.file = INVALID_HANDLE_VALUE;
        }
        if (!DeleteFileW(setup.path.c_str())) return Result::disk;
    }
    return downloadFrom({host, L"/download.php?id=" + release.id}, release, setup, percent, transfer);
}

inline Result download(const std::wstring& base, const Release& release, Installer& setup, std::atomic<int>& percent) {
    return downloadWith(base, release, setup, percent, [](Target target, DWORD expected, auto sink) {
        return fetch(std::move(target), expected, sink);
    });
}

}  // namespace smartassist::updates
