// SPDX-License-Identifier: MIT
// Native Windows x64 Desktop Application host for SmartAssist (Win32 + Static WebView2).

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <dwmapi.h>
#include <winhttp.h>
#include <objbase.h>
#include <wincred.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <cwctype>
#include <functional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "WebView2.h"
#include "../../clients/native/flutter/windows/runner/technician_dock.h"
#include "resource.h"
#include "release_version.h"
#include "desktop_update.h"
#include "whatsapp_url.h"
#include "whatsapp_drafts.h"
#include "backup_oauth.h"
#include "easyfatt.h"
#include "receipt_printer.h"

#ifndef SMARTASSIST_VERSION_WSTR
#define SMARTASSIST_VERSION_WSTR L"2.0.0-rc.29"
#endif

namespace {

constexpr wchar_t kMainWindowClass[] = L"BirdeskSmartAssistMainWindow";
constexpr wchar_t kSvcDialogClass[] = L"BirdeskSmartAssistServiceDialog";
constexpr wchar_t kSingleInstanceMutex[] = L"Local\\BirdeskSmartAssistDesktopV2";
constexpr wchar_t kCredTarget[] = L"BirdeskSmartAssistDesktop:Login";

constexpr UINT WM_APP_READY_PROBE = WM_APP + 10;
constexpr UINT WM_APP_SERVICE_DONE = WM_APP + 11;
constexpr UINT WM_APP_BIRDESK_LAUNCH_FAILED = WM_APP + 13;
constexpr UINT WM_APP_CREDENTIAL_CLEAR_FAILED = WM_APP + 14;
constexpr UINT WM_APP_PICK_EASYFATT = WM_APP + 15;
constexpr UINT WM_APP_MANUAL = WM_APP + 16;
constexpr UINT_PTR kSvcRefreshTimerId = 1;

// The workspace print stylesheet displays only the active A4 receipt.
// Share the same action between the File menu and the keyboard shortcut.
constexpr wchar_t kReceiptPrintHandler[] = LR"js(
(() => {
    if (window !== window.top) return;
    window.__smartassistA4 = true;
    window.__smartassistWA = true;
    window.__smartassistOptions = true;
    window.__smartassistHelp = true;
    function printReceipt() {
        const workspace = document.getElementById('workspace');
        if (workspace && !workspace.hidden &&
            workspace.querySelector('#doubleReceiptModal.active #doubleReceiptContent .receipt-half')) {
            if (typeof window.SmartAssistPrint?.printPreview === 'function')
                window.SmartAssistPrint.printPreview();
            else window.print();
            return;
        }
        const message = window.BirdeskI18n?.get?.() === 'en'
            ? 'Open a receipt from Interventions before printing.'
            : 'Apri una ricevuta dalla sezione Interventi prima di stampare.';
        if (workspace && !workspace.hidden && window.BirdeskWorkspace?.notify) {
            window.BirdeskWorkspace.notify(message, 'error');
        } else {
            window.alert(message);
        }
    }
    window.addEventListener('smartassist-print-receipt', printReceipt);
    window.addEventListener('keydown', event => {
        if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p'
            && document.getElementById('workspace')) {
            event.preventDefault();
            if (!event.repeat) printReceipt();
        }
    }, true);
})();
)js";

struct AppConfig {
    std::wstring appDir;
    std::wstring targetUrl = L"http://127.0.0.1:8095/smartassist/";
    std::wstring readyUrl = L"http://127.0.0.1:8095/readyz";
    std::wstring hostHeader = L"127.0.0.1:8095";
    std::wstring storeMode = L"standalone";
    std::wstring serviceName = L"BirdeskStore";
    std::wstring dataDir = L"C:\\ProgramData\\Birdesk\\store";
    bool readyHostUseHttps = false;
    INTERNET_PORT readyPort = 8095;
    std::wstring readyHost = L"127.0.0.1";
    std::wstring readyPath = L"/readyz";
};

AppConfig g_cfg;
HWND g_hwndMain = nullptr;
HWND g_hwndSvcDlg = nullptr;
HFONT g_uiFont = nullptr;
HICON g_appIcon = nullptr;
HBRUSH g_bgBrush = nullptr;
ICoreWebView2Controller* g_controller = nullptr;
ICoreWebView2* g_webview = nullptr;
bool g_darkTheme = true;
bool g_appLoaded = false;
bool g_accountActive = false;
bool g_probeRunning = false;
bool g_serviceActionBusy = false;
// NavigateToString uses about:blank. Only the current, host-generated recovery
// document receives this per-page identifier. Never trust about:blank globally.
std::wstring g_recoveryId;

std::wstring TrimWide(const std::wstring& s) {
    size_t a = 0;
    while (a < s.size() && iswspace(s[a])) ++a;
    size_t b = s.size();
    while (b > a && iswspace(s[b - 1])) --b;
    return s.substr(a, b - a);
}

std::wstring Utf8ToWide(const std::string& utf8) {
    if (utf8.empty()) return {};
    int needed = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), (int)utf8.size(), nullptr, 0);
    if (needed <= 0) return {};
    std::wstring out((size_t)needed, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, utf8.data(), (int)utf8.size(), out.data(), needed);
    return out;
}

std::string WideToUtf8(const std::wstring& wide) {
    if (wide.empty()) return {};
    int needed = WideCharToMultiByte(CP_UTF8, 0, wide.data(), (int)wide.size(), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out((size_t)needed, '\0');
    WideCharToMultiByte(CP_UTF8, 0, wide.data(), (int)wide.size(), out.data(), needed, nullptr, nullptr);
    return out;
}

std::string ReadFileUtf8(const std::wstring& path) {
    HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return {};
    LARGE_INTEGER sz{};
    std::string out;
    if (GetFileSizeEx(h, &sz) && sz.QuadPart > 0 && sz.QuadPart <= 1048576) {
        out.resize((size_t)sz.QuadPart);
        DWORD read = 0;
        if (!ReadFile(h, out.data(), (DWORD)out.size(), &read, nullptr)) {
            out.clear();
        } else {
            out.resize(read);
        }
    }
    CloseHandle(h);
    return out;
}

// Minimal JSON string field extractor for local installer-written JSON files.
std::string ExtractJsonStringField(const std::string& json, const char* key) {
    std::string pattern = std::string("\"") + key + "\"";
    size_t pos = json.find(pattern);
    if (pos == std::string::npos) return {};
    pos += pattern.size();
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n' || json[pos] == ':')) ++pos;
    if (pos >= json.size() || json[pos] != '"') return {};
    ++pos;
    std::string out;
    while (pos < json.size()) {
        char c = json[pos++];
        if (c == '"') return out;
        if (c == '\\' && pos < json.size()) {
            char esc = json[pos++];
            switch (esc) {
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                case '/': out.push_back('/'); break;
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                default: out.push_back(esc); break;
            }
        } else {
            out.push_back(c);
        }
    }
    return {};
}

std::wstring HtmlEscape(const std::wstring& s) {
    std::wstring out;
    out.reserve(s.size() + 16);
    for (wchar_t c : s) {
        switch (c) {
            case L'&': out += L"&amp;"; break;
            case L'<': out += L"&lt;"; break;
            case L'>': out += L"&gt;"; break;
            case L'"': out += L"&quot;"; break;
            case L'\'': out += L"&#39;"; break;
            default: out.push_back(c); break;
        }
    }
    return out;
}

std::wstring JsonEscape(const std::wstring& s) {
    std::wstring out;
    out.reserve(s.size() + 8);
    for (wchar_t c : s) {
        if (c == L'\\' || c == L'"') {
            out.push_back(L'\\');
            out.push_back(c);
        } else if (c == L'\n') {
            out += L"\\n";
        } else if (c == L'\r') {
            out += L"\\r";
        } else if (c >= 0x20) {
            out.push_back(c);
        }
    }
    return out;
}

bool ValidateSafeHttpUrl(const std::wstring& url) {
    if (url.empty() || url.size() > 512) return false;
    for (wchar_t c : url) {
        if (c <= 0x20) return false;
    }
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    wchar_t scheme[16]{};
    wchar_t host[256]{};
    wchar_t user[64]{};
    wchar_t extra[256]{};
    uc.lpszScheme = scheme; uc.dwSchemeLength = 16;
    uc.lpszHostName = host; uc.dwHostNameLength = 256;
    uc.lpszUserName = user; uc.dwUserNameLength = 64;
    uc.lpszExtraInfo = extra; uc.dwExtraInfoLength = 256;
    if (!WinHttpCrackUrl(url.c_str(), (DWORD)url.size(), 0, &uc)) return false;
    if (uc.dwUserNameLength > 0) return false;
    std::wstring sc(scheme);
    std::wstring h(host);
    if (sc == L"https") return !h.empty();
    if (sc == L"http") return (h == L"127.0.0.1" || h == L"localhost");
    return false;
}

bool ValidateExternalUrl(const std::wstring& url) {
    if (url.empty() || url.size() > 1024) return false;
    for (wchar_t c : url) {
        if (c <= 0x20) return false;
    }
    if (_wcsnicmp(url.c_str(), L"https://", 8) == 0) return ValidateSafeHttpUrl(url);
    constexpr wchar_t prefix[] = L"birdesk://connection/new/";
    constexpr size_t offset = _countof(prefix) - 1;
    if (_wcsnicmp(url.c_str(), prefix, offset) != 0) return false;
    // Keep the desktop handoff limited to the opaque IDs accepted by SmartAssist.
    return url.size() >= offset + 4 && url.size() <= offset + 64 &&
           url.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-", offset) == std::wstring::npos;
}

bool ParseHttpOrigin(const std::wstring& url, INTERNET_SCHEME& scheme, std::wstring& host, INTERNET_PORT& port) {
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    wchar_t schemeBuf[16]{};
    wchar_t hostBuf[256]{};
    uc.lpszScheme = schemeBuf;
    uc.dwSchemeLength = 16;
    uc.lpszHostName = hostBuf;
    uc.dwHostNameLength = 256;
    if (!WinHttpCrackUrl(url.c_str(), (DWORD)url.size(), 0, &uc)) return false;
    scheme = uc.nScheme;
    host = hostBuf;
    port = uc.nPort;
    return !host.empty() && (scheme == INTERNET_SCHEME_HTTP || scheme == INTERNET_SCHEME_HTTPS);
}

bool IsTrustedSmartAssistOrigin(ICoreWebView2* sender) {
    if (!sender) return false;
    LPWSTR srcRaw = nullptr;
    if (FAILED(sender->get_Source(&srcRaw)) || !srcRaw) return false;
    std::wstring src(srcRaw);
    CoTaskMemFree(srcRaw);

    INTERNET_SCHEME srcScheme = INTERNET_SCHEME_HTTP, cfgScheme = INTERNET_SCHEME_HTTP;
    std::wstring srcHost, cfgHost;
    INTERNET_PORT srcPort = 0, cfgPort = 0;
    if (!ParseHttpOrigin(src, srcScheme, srcHost, srcPort)) return false;
    if (!ParseHttpOrigin(g_cfg.targetUrl, cfgScheme, cfgHost, cfgPort)) return false;
    return srcScheme == cfgScheme && srcPort == cfgPort && _wcsicmp(srcHost.c_str(), cfgHost.c_str()) == 0;
}

bool SaveDesktopCredentials(const std::wstring& username, const std::string& passwordUtf8) {
    if (username.empty() || username.size() > 100 || passwordUtf8.empty() || passwordUtf8.size() > 128) {
        return false;
    }
    CREDENTIALW cred{};
    cred.Type = CRED_TYPE_GENERIC;
    cred.TargetName = const_cast<LPWSTR>(kCredTarget);
    cred.CredentialBlobSize = static_cast<DWORD>(passwordUtf8.size());
    cred.CredentialBlob = reinterpret_cast<LPBYTE>(const_cast<char*>(passwordUtf8.data()));
    cred.Persist = CRED_PERSIST_LOCAL_MACHINE;
    cred.UserName = const_cast<LPWSTR>(username.c_str());
    return CredWriteW(&cred, 0) == TRUE;
}

bool LoadDesktopCredentials(std::wstring& outUser, std::wstring& outPass) {
    outUser.clear();
    outPass.clear();
    PCREDENTIALW pcred = nullptr;
    if (!CredReadW(kCredTarget, CRED_TYPE_GENERIC, 0, &pcred) || !pcred) {
        return false;
    }
    bool ok = false;
    if (pcred->UserName && pcred->CredentialBlob && pcred->CredentialBlobSize > 0 && pcred->CredentialBlobSize <= 128) {
        outUser = pcred->UserName;
        std::string passUtf8(reinterpret_cast<const char*>(pcred->CredentialBlob), pcred->CredentialBlobSize);
        outPass = Utf8ToWide(passUtf8);
        std::fill(passUtf8.begin(), passUtf8.end(), '\0');
        ok = !outUser.empty() && !outPass.empty();
    }
    if (pcred->CredentialBlob && pcred->CredentialBlobSize > 0) {
        SecureZeroMemory(pcred->CredentialBlob, pcred->CredentialBlobSize);
    }
    CredFree(pcred);
    return ok;
}

void ClearDesktopCredentials() {
    if (!CredDeleteW(kCredTarget, CRED_TYPE_GENERIC, 0) && GetLastError() != ERROR_NOT_FOUND) {
        PostMessageW(g_hwndMain, WM_APP_CREDENTIAL_CLEAR_FAILED, 0, 0);
    }
}

#include "technician_workspace.h"

bool HasWhatsAppDesktop() {
    // The Store app registers a protocol without a traditional shell command.
    // Check the effective association, not just whether a package is installed.
    wchar_t appId[256]{};
    DWORD length = _countof(appId);
    if (AssocQueryStringW(ASSOCF_IS_PROTOCOL, ASSOCSTR_APPID, L"whatsapp", nullptr,
                          appId, &length) != S_OK) return false;
    constexpr std::wstring_view family = L"5319275A.WhatsAppDesktop_cv1g1gvanyjgm!";
    return std::wstring_view(appId).substr(0, family.size()) == family;
}

bool OpenChatLink(const std::wstring& link) {
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_FLAG_NO_UI;
    info.hwnd = g_hwndMain;
    info.lpVerb = L"open";
    info.lpFile = link.c_str();
    info.nShow = SW_SHOWNORMAL;
    return ShellExecuteExW(&info) != FALSE;
}

void LaunchBirdeskUri(ICoreWebView2* sender, const std::wstring& url) {
    if (std::wstring_view(url).substr(0, smartassist::kDriveOAuthPrefix.size()) == smartassist::kDriveOAuthPrefix) {
        if (IsTrustedSmartAssistOrigin(sender) && smartassist::IsDriveOAuthLink(url))
            ShellExecuteW(g_hwndMain, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return;
    }
    if (url.compare(0, smartassist::kWhatsAppPrefix.size(), smartassist::kWhatsAppPrefix) == 0) {
        if (!IsTrustedSmartAssistOrigin(sender)) return;
        // A successful shell handoff only opens the draft. The user must
        // confirm the actual send in the workspace.
        if (!smartassist::OpenWhatsAppDraft(url, HasWhatsAppDesktop(), OpenChatLink)) {
            sender->PostWebMessageAsJson(LR"({"type":"whatsapp-launch-failed"})");
        }
        return;
    }
    if (!ValidateExternalUrl(url)) return;
    const bool isBirdesk = _wcsnicmp(url.c_str(), L"birdesk://", 10) == 0;
    if (isBirdesk && !IsTrustedSmartAssistOrigin(sender)) return;
    if (!isBirdesk) {
        ShellExecuteW(g_hwndMain, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return;
    }
    // The local Store bundle works even on a fresh machine with no protocol association.
    bool accepted = OpenBundledTechnician(url);
    if (!accepted && !HasTechnician()) {
        accepted = reinterpret_cast<INT_PTR>(ShellExecuteW(g_hwndMain, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) > 32;
    }
    if (!accepted) {
        std::vector<std::wstring> candidates;
        wchar_t buf[MAX_PATH]{};
        DWORD n = GetEnvironmentVariableW(L"ProgramFiles", buf, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            candidates.push_back(std::wstring(buf, n) + L"\\birdesk\\birdesk.exe");
        }
        n = GetEnvironmentVariableW(L"LOCALAPPDATA", buf, MAX_PATH);
        if (n > 0 && n < MAX_PATH) {
            candidates.push_back(std::wstring(buf, n) + L"\\birdesk\\birdesk.exe");
        }
        for (const auto& exe : candidates) {
            DWORD attrs = GetFileAttributesW(exe.c_str());
            if (attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY)) {
                std::wstring param = L"\"" + url + L"\"";
                HINSTANCE fallback = ShellExecuteW(g_hwndMain, L"open", exe.c_str(), param.c_str(), nullptr, SW_SHOWNORMAL);
                if (reinterpret_cast<INT_PTR>(fallback) > 32) {
                    accepted = true;
                    break;
                }
            }
        }
    }
    // A shell handoff is not a confirmed connection. Do not echo the URI.
    if (IsTrustedSmartAssistOrigin(sender)) {
        sender->PostWebMessageAsJson(accepted
            ? LR"({"type":"birdesk-launch-result","accepted":true})"
            : LR"({"type":"birdesk-launch-result","accepted":false})");
    }
    if (!accepted) {
        // Avoid running a modal dialog inside a WebView2 callback.
        PostMessageW(g_hwndMain, WM_APP_BIRDESK_LAUNCH_FAILED, 0, 0);
    }
}

std::wstring GetLocalAppDataDir() {
    wchar_t* path = nullptr;
    std::wstring res;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &path)) && path) {
        res = path;
        CoTaskMemFree(path);
    } else {
        wchar_t buf[MAX_PATH]{};
        DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", buf, MAX_PATH);
        if (n > 0 && n < MAX_PATH) res.assign(buf, n);
    }
    if (!res.empty()) {
        std::wstring b = res + L"\\Birdesk";
        CreateDirectoryW(b.c_str(), nullptr);
        std::wstring sa = b + L"\\SmartAssist";
        CreateDirectoryW(sa.c_str(), nullptr);
        return sa;
    }
    return g_cfg.appDir;
}

// A per-Windows-user event capability. It cannot open SmartAssist or read any
// records. Replace atomically so concurrent Technician launches see a complete key.
bool WriteLocalTimeKey(const std::wstring& value) {
    const auto dir = GetLocalAppDataDir();
    if (dir.empty() || dir == g_cfg.appDir) return false;
    const auto file = dir + L"\\local-time.key";
    if (value == L"clear") {
        return DeleteFileW(file.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND;
    }
    if (value.size() != 64 || value.find_first_not_of(L"0123456789abcdef") != std::wstring::npos)
        return false;
    const auto temp = file + L"." + std::to_wstring(GetCurrentProcessId()) + L"." + std::to_wstring(GetTickCount64());
    HANDLE out = CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (out == INVALID_HANDLE_VALUE) return false;
    std::string bytes = WideToUtf8(value);
    if (bytes.size() != 64) { CloseHandle(out); DeleteFileW(temp.c_str()); return false; }
    DWORD written = 0;
    bool ok = WriteFile(out, bytes.data(), 64, &written, nullptr) && written == 64;
    SecureZeroMemory(&bytes[0], bytes.size());
    CloseHandle(out);
    if (ok && MoveFileExW(temp.c_str(), file.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
        return true;
    DeleteFileW(temp.c_str());
    return false;
}

void LoadConfig() {
    wchar_t exePath[MAX_PATH]{};
    DWORD n = GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    if (n > 0 && n < MAX_PATH) {
        PathRemoveFileSpecW(exePath);
        g_cfg.appDir = exePath;
    }

    std::string launchJson = ReadFileUtf8(g_cfg.appDir + L"\\launch.json");
    if (!launchJson.empty()) {
        std::wstring url = TrimWide(Utf8ToWide(ExtractJsonStringField(launchJson, "url")));
        if (ValidateSafeHttpUrl(url)) {
            g_cfg.targetUrl = url;
        }
    }

    std::string instJson = ReadFileUtf8(g_cfg.appDir + L"\\installation.json");
    if (!instJson.empty()) {
        std::wstring mode = TrimWide(Utf8ToWide(ExtractJsonStringField(instJson, "store_mode")));
        if (!mode.empty()) g_cfg.storeMode = mode;
        std::wstring svc = TrimWide(Utf8ToWide(ExtractJsonStringField(instJson, "service")));
        if (!svc.empty()) g_cfg.serviceName = svc;
        std::wstring dd = TrimWide(Utf8ToWide(ExtractJsonStringField(instJson, "data_dir")));
        if (!dd.empty()) g_cfg.dataDir = dd;
        std::wstring pub = TrimWide(Utf8ToWide(ExtractJsonStringField(instJson, "public_url")));
        if (ValidateSafeHttpUrl(pub)) {
            URL_COMPONENTS uc{};
            uc.dwStructSize = sizeof(uc);
            wchar_t host[256]{};
            uc.lpszHostName = host; uc.dwHostNameLength = 256;
            if (WinHttpCrackUrl(pub.c_str(), (DWORD)pub.size(), 0, &uc)) {
                g_cfg.hostHeader = host;
                if ((uc.nScheme == INTERNET_SCHEME_HTTPS && uc.nPort != 443) ||
                    (uc.nScheme == INTERNET_SCHEME_HTTP && uc.nPort != 80)) {
                    g_cfg.hostHeader += L":" + std::to_wstring(uc.nPort);
                }
            }
        }
    }

    // Local store daemon always binds 127.0.0.1:8095 in SmartAssist setup.
    // Even in network mode, probe 127.0.0.1:8095 with the configured Host header.
    URL_COMPONENTS tc{};
    tc.dwStructSize = sizeof(tc);
    wchar_t thost[256]{};
    tc.lpszHostName = thost; tc.dwHostNameLength = 256;
    if (WinHttpCrackUrl(g_cfg.targetUrl.c_str(), (DWORD)g_cfg.targetUrl.size(), 0, &tc)) {
        if (_wcsicmp(thost, L"127.0.0.1") == 0 || _wcsicmp(thost, L"localhost") == 0) {
            g_cfg.readyHost = L"127.0.0.1";
            g_cfg.readyPort = tc.nPort ? tc.nPort : 8095;
            g_cfg.readyHostUseHttps = (tc.nScheme == INTERNET_SCHEME_HTTPS);
            g_cfg.hostHeader = std::wstring(thost) + L":" + std::to_wstring(g_cfg.readyPort);
        }
    }
}

void ApplyTitleBarTheme(HWND hwnd, bool dark) {
    if (!hwnd) return;
    BOOL useDark = dark ? TRUE : FALSE;
    DwmSetWindowAttribute(hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &useDark, sizeof(useDark));
    DwmSetWindowAttribute(hwnd, 19 /* legacy Win10 1809 fallback */, &useDark, sizeof(useDark));
}

enum class ServiceStateKind {
    Unknown,
    NotInstalled,
    Stopped,
    Starting,
    Stopping,
    Running
};

struct ServiceStatusInfo {
    ServiceStateKind kind = ServiceStateKind::Unknown;
    std::wstring label = L"Sconosciuto";
};

ServiceStatusInfo QueryOwnedServiceStatus() {
    ServiceStatusInfo info;
    SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (!scm) {
        info.label = L"Accesso ai servizi non disponibile";
        return info;
    }
    SC_HANDLE svc = OpenServiceW(scm, g_cfg.serviceName.c_str(), SERVICE_QUERY_STATUS);
    if (!svc) {
        DWORD err = GetLastError();
        CloseServiceHandle(scm);
        if (err == ERROR_SERVICE_DOES_NOT_EXIST) {
            info.kind = ServiceStateKind::NotInstalled;
            info.label = L"Servizio non installato";
        } else {
            info.label = L"Stato non leggibile";
        }
        return info;
    }
    SERVICE_STATUS_PROCESS ssp{};
    DWORD needed = 0;
    if (QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&ssp), sizeof(ssp), &needed)) {
        switch (ssp.dwCurrentState) {
            case SERVICE_RUNNING:
                info.kind = ServiceStateKind::Running;
                info.label = L"In esecuzione";
                break;
            case SERVICE_STOPPED:
                info.kind = ServiceStateKind::Stopped;
                info.label = L"Fermo";
                break;
            case SERVICE_START_PENDING:
                info.kind = ServiceStateKind::Starting;
                info.label = L"Avvio in corso...";
                break;
            case SERVICE_STOP_PENDING:
                info.kind = ServiceStateKind::Stopping;
                info.label = L"Arresto in corso...";
                break;
            default:
                info.kind = ServiceStateKind::Unknown;
                info.label = L"Transizione...";
                break;
        }
    }
    CloseServiceHandle(svc);
    CloseServiceHandle(scm);
    return info;
}

bool ProbeLocalStoreReady(int timeoutMs) {
    HINTERNET session = WinHttpOpen(L"SmartAssistDesktop/2.0", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return false;
    WinHttpSetTimeouts(session, timeoutMs, timeoutMs, timeoutMs, timeoutMs);
    HINTERNET conn = WinHttpConnect(session, g_cfg.readyHost.c_str(), g_cfg.readyPort, 0);
    bool ready = false;
    if (conn) {
        DWORD flags = g_cfg.readyHostUseHttps ? WINHTTP_FLAG_SECURE : 0;
        HINTERNET req = WinHttpOpenRequest(conn, L"GET", g_cfg.readyPath.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
        if (req) {
            std::wstring hdr = L"Host: " + g_cfg.hostHeader + L"\r\n";
            if (WinHttpSendRequest(req, hdr.c_str(), (DWORD)hdr.size(), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
                WinHttpReceiveResponse(req, nullptr)) {
                DWORD status = 0;
                DWORD statusLen = sizeof(status);
                if (WinHttpQueryHeaders(req, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusLen, WINHTTP_NO_HEADER_INDEX) &&
                    status == 200) {
                    std::string body;
                    DWORD avail = 0;
                    while (WinHttpQueryDataAvailable(req, &avail) && avail > 0) {
                        std::string chunk(avail, '\0');
                        DWORD got = 0;
                        if (!WinHttpReadData(req, chunk.data(), avail, &got) || got == 0) break;
                        chunk.resize(got);
                        body += chunk;
                        if (body.size() > 4096) break;
                    }
                    if (body.find("\"ready\":true") != std::string::npos || body.find("\"ready\": true") != std::string::npos) {
                        ready = true;
                    }
                }
            }
            WinHttpCloseHandle(req);
        }
        WinHttpCloseHandle(conn);
    }
    WinHttpCloseHandle(session);
    return ready;
}

std::wstring PowerShell64Path() {
    wchar_t sysDir[MAX_PATH]{};
    UINT n = GetSystemDirectoryW(sysDir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) return L"powershell.exe";
    return std::wstring(sysDir) + L"\\WindowsPowerShell\\v1.0\\powershell.exe";
}

// Requests from the WebView are confirmed in the workspace itself.
bool ConfirmServiceInterruption(HWND owner, bool restart) {
    if (g_serviceActionBusy) return false;
    const wchar_t* message = restart
        ? L"Riavviare il servizio SmartAssist?\n\nIl gestionale si ricaricher\u00E0. Salva prima le modifiche su tutte le postazioni del negozio."
        : L"Fermare il servizio SmartAssist?\n\nIl gestionale rester\u00E0 indisponibile per tutte le postazioni fino al prossimo avvio del servizio. Salva prima le modifiche.";
    return MessageBoxW(owner, message, L"SmartAssist - Servizio Windows",
                       MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) == IDYES;
}

void NavigateToSplash(const std::wstring& message);

void RunServiceActionAsync(const std::wstring& actionName) {
    if (g_serviceActionBusy) return;
    g_serviceActionBusy = true;
    if (!g_recoveryId.empty()) {
        NavigateToSplash(L"Operazione in corso. Se Windows chiede conferma, autorizza la modifica del servizio.");
    }
    std::wstring script = g_cfg.appDir + L"\\manage-native.ps1";
    std::wstring args = L"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script +
                        L"\" -Action " + actionName + L" -Profile store -AppDir \"" + g_cfg.appDir + L"\" -ShowErrors";
    std::wstring psExe = PowerShell64Path();
    std::wstring workDir = g_cfg.appDir;

    std::thread([actionName, psExe, args, workDir]() {
        SHELLEXECUTEINFOW sei{};
        sei.cbSize = sizeof(sei);
        sei.fMask = SEE_MASK_NOCLOSEPROCESS;
        sei.hwnd = g_hwndMain;
        sei.lpVerb = L"runas";
        sei.lpFile = psExe.c_str();
        sei.lpParameters = args.c_str();
        sei.lpDirectory = workDir.c_str();
        sei.nShow = SW_HIDE;

        DWORD exitCode = 1;
        if (ShellExecuteExW(&sei)) {
            if (sei.hProcess) {
                const DWORD wait = WaitForSingleObject(sei.hProcess, 300000);
                if (wait == WAIT_OBJECT_0) GetExitCodeProcess(sei.hProcess, &exitCode);
                else exitCode = wait == WAIT_TIMEOUT ? ERROR_TIMEOUT : GetLastError();
                CloseHandle(sei.hProcess);
            } else {
                exitCode = 0;
            }
        } else {
            exitCode = GetLastError();
        }
        WPARAM kind = (actionName == L"Start") ? 1 : (actionName == L"Restart" ? 2 : 3);
        if (g_hwndMain) PostMessageW(g_hwndMain, WM_APP_SERVICE_DONE, kind, (LPARAM)exitCode);
    }).detach();
}

void NavigateToSplash(const std::wstring& message) {
    if (!g_webview) return;
    g_recoveryId.clear();
    g_appLoaded = false;
    std::wstring html =
        L"<!DOCTYPE html><html lang='it'><head><meta charset='UTF-8'><style>"
        L"*{box-sizing:border-box;margin:0;padding:0}"
        L"body{background:#0A0A0F;color:#EEEDF0;font-family:'Segoe UI',system-ui,sans-serif;height:100vh;display:flex;align-items:center;justify-content:center;}"
        L".card{width:460px;max-width:90vw;background:#161626;border:1px solid rgba(255,255,255,.12);border-top:3px solid #D11920;border-radius:14px;padding:34px 32px;text-align:center;box-shadow:0 24px 64px rgba(0,0,0,.55)}"
        L".logo{font-size:22px;font-weight:800;letter-spacing:-.03em;margin-bottom:6px}"
        L".logo span{color:#D11920}"
        L".sub{font-size:13px;color:#A2A2B4;line-height:1.5;margin-bottom:24px}"
        L".spinner{width:34px;height:34px;border:3px solid rgba(255,255,255,.12);border-top-color:#D11920;border-radius:50%;margin:0 auto 16px;animation:spin .85s linear infinite}"
        L"@keyframes spin{to{transform:rotate(360deg)}}"
        L"</style></head><body><div class='card'>"
        L"<div class='spinner'></div>"
        L"<div class='logo'>Smart<span>Assist</span></div>"
        L"<div class='sub' role='status'>" + HtmlEscape(message) + L"</div>"
        L"</div></body></html>";
    g_webview->NavigateToString(html.c_str());
}

std::wstring RecoveryPage(const ServiceStatusInfo& svc, const std::wstring& feedback, const std::wstring& pageId) {
    const bool stopped = svc.kind == ServiceStateKind::Stopped;
    const bool missing = svc.kind == ServiceStateKind::NotInstalled;
    const std::wstring hint = stopped
        ? L"Avvia il servizio su questo PC. Se Windows chiede conferma, autorizza l'avvio."
        : missing ? L"Verifica di essere sul PC del negozio che ospita SmartAssist e ripara l'installazione."
                  : L"Il gestionale non risponde ancora. Riprova la connessione o controlla il servizio Windows.";
    return
        L"<!DOCTYPE html><html lang='it'><head><meta charset='UTF-8'><style>"
        L"*{box-sizing:border-box;margin:0;padding:0}"
        L"body{background:#0A0A0F;color:#EEEDF0;font-family:'Segoe UI',system-ui,sans-serif;height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}"
        L".card{width:540px;max-width:95vw;background:#161626;border:1px solid rgba(255,255,255,.14);border-top:3px solid #D11920;border-radius:14px;padding:34px;box-shadow:0 24px 64px rgba(0,0,0,.55)}"
        L"h1{font-size:22px;font-weight:700;margin-bottom:10px}"
        L"p{font-size:13.5px;color:#A2A2B4;line-height:1.6;margin-bottom:18px}"
        L".info{background:#10101C;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:14px 16px;font-size:12.5px;margin-bottom:22px;line-height:1.8}"
        L".info strong{color:#fff}"
        L".actions{display:flex;flex-wrap:wrap;gap:10px}"
        L"button{border:0;border-radius:8px;padding:11px 16px;font-size:13px;font-weight:600;cursor:pointer}"
        L".primary{background:#D11920;color:#fff}.primary:hover{background:#B01419}"
        L".secondary{background:#232338;color:#EEEDF0;border:1px solid rgba(255,255,255,.14)}.secondary:hover{background:#2D2D46}"
        L"button:disabled{opacity:.55;cursor:progress}#feedback{margin:14px 0 0;color:#ffdb9c}#feedback:empty{margin:0}"
        L"</style></head><body><div class='card'>"
        L"<h1>SmartAssist " + std::wstring(stopped ? L"&middot; servizio fermo" : L"non disponibile") + L"</h1>"
        L"<p>" + HtmlEscape(hint) + L"</p>"
        L"<div class='info'>"
        L"<div><strong>Stato servizio Windows (" + HtmlEscape(g_cfg.serviceName) + L"):</strong> " + HtmlEscape(svc.label) + L"</div>"
        L"<div><strong>Modalit&agrave;</strong> " + HtmlEscape(g_cfg.storeMode) + L"</div>"
        L"<div><strong>Indirizzo:</strong> " + HtmlEscape(g_cfg.targetUrl) + L"</div>"
        L"</div>"
        L"<div class='actions'>"
        L"<button class='primary' id='btnStart'" + (stopped || svc.kind == ServiceStateKind::Unknown ? std::wstring() : L" hidden") + L">Avvia servizio SmartAssist</button>"
        L"<button class='" + std::wstring(stopped ? L"secondary" : L"primary") + L"' id='btnRetry'>Riprova connessione</button>"
        L"<button class='secondary' id='btnMgr'>Gestione servizio Windows</button>"
        L"</div><p id='feedback' role='status' aria-live='polite'>" + HtmlEscape(feedback) + L"</p></div>"
        L"<script>(()=>{const page='" + pageId + LR"js(';
        const status=document.getElementById('feedback');
        const buttons=document.querySelectorAll('button');
        let timer;
        function reset(text) {
            clearTimeout(timer);
            buttons.forEach(b=>b.disabled=false);
            status.textContent=text;
        }
        function fallback() {
            reset('Comando senza risposta. Usa il menu Servizio > Stato e Gestione Servizio.');
        }
        window.chrome?.webview?.addEventListener('message', e=>{
            if(e.data==='service-dialog') reset('');
        });
        function send(action, text) {
            buttons.forEach(b=>b.disabled=true);
            status.textContent=text;
            timer=setTimeout(fallback, 4000);
            try { window.chrome.webview.postMessage('recovery:'+page+':'+action); }
            catch { fallback(); }
        }
        document.getElementById('btnStart').onclick=()=>send('start','Avvio del servizio in corso…');
        document.getElementById('btnRetry').onclick=()=>send('retry','Verifica della connessione in corso…');
        document.getElementById('btnMgr').onclick=()=>send('dialog','Apertura della gestione servizio…');
        })();</script></body></html>)js";
}

void ShowServiceDialog();

void NavigateToRecoveryScreen(const std::wstring& feedback = {}) {
    if (!g_webview) return;
    g_appLoaded = false;
    GUID id{};
    wchar_t text[40]{};
    if (SUCCEEDED(CoCreateGuid(&id)) && StringFromGUID2(id, text, _countof(text))) {
        g_recoveryId = text;
        const auto html = RecoveryPage(QueryOwnedServiceStatus(), feedback, g_recoveryId);
        if (SUCCEEDED(g_webview->NavigateToString(html.c_str()))) return;
    }
    g_recoveryId.clear();
    ShowServiceDialog();
}

void StartReadinessProbe(int maxWaitMs) {
    if (g_probeRunning) return;
    g_probeRunning = true;
    NavigateToSplash(L"Connessione al servizio SmartAssist in corso…");
    std::thread([maxWaitMs]() {
        ULONGLONG start = GetTickCount64();
        bool ok = false;
        while (true) {
            if (ProbeLocalStoreReady(1500)) {
                ok = true;
                break;
            }
            if ((int)(GetTickCount64() - start) >= maxWaitMs) break;
            Sleep(400);
        }
        if (g_hwndMain) {
            PostMessageW(g_hwndMain, WM_APP_READY_PROBE, ok ? 1 : 0, 0);
        }
    }).detach();
}

void ExecWebScript(const std::wstring& js) {
    if (!g_webview || !g_appLoaded) return;
    g_webview->ExecuteScript(js.c_str(), nullptr);
}

void UpdateServiceDialogStatus() {
    if (!g_hwndSvcDlg) return;
    ServiceStatusInfo svc = QueryOwnedServiceStatus();
    SetDlgItemTextW(g_hwndSvcDlg, IDC_SVC_STATUS_VAL, svc.label.c_str());
    EnableWindow(GetDlgItem(g_hwndSvcDlg, IDC_SVC_START), !g_serviceActionBusy && svc.kind != ServiceStateKind::Running && svc.kind != ServiceStateKind::NotInstalled);
    EnableWindow(GetDlgItem(g_hwndSvcDlg, IDC_SVC_RESTART), !g_serviceActionBusy && svc.kind != ServiceStateKind::NotInstalled);
    EnableWindow(GetDlgItem(g_hwndSvcDlg, IDC_SVC_STOP), !g_serviceActionBusy && svc.kind == ServiceStateKind::Running);
}

LRESULT CALLBACK SvcDialogProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            ApplyTitleBarTheme(hwnd, g_darkTheme);
            auto addLabel = [&](const wchar_t* text, int x, int y, int w, int h, int id = 0) {
                HWND ctl = CreateWindowExW(0, L"STATIC", text, WS_CHILD | WS_VISIBLE | SS_LEFT, x, y, w, h, hwnd, reinterpret_cast<HMENU>((INT_PTR)id), nullptr, nullptr);
                if (g_uiFont) SendMessageW(ctl, WM_SETFONT, (WPARAM)g_uiFont, TRUE);
                return ctl;
            };
            auto addBtn = [&](const wchar_t* text, int x, int y, int w, int h, int id, bool def = false) {
                HWND ctl = CreateWindowExW(0, L"BUTTON", text, WS_CHILD | WS_VISIBLE | WS_TABSTOP | (def ? BS_DEFPUSHBUTTON : BS_PUSHBUTTON), x, y, w, h, hwnd, reinterpret_cast<HMENU>((INT_PTR)id), nullptr, nullptr);
                if (g_uiFont) SendMessageW(ctl, WM_SETFONT, (WPARAM)g_uiFont, TRUE);
                return ctl;
            };

            addLabel(L"Servizio Windows:", 20, 20, 140, 20);
            addLabel(L"Verifica...", 170, 20, 290, 20, IDC_SVC_STATUS_VAL);

            addLabel(L"Modalit\u00E0 negozio:", 20, 48, 140, 20);
            addLabel(g_cfg.storeMode.c_str(), 170, 48, 290, 20, IDC_SVC_MODE_VAL);

            addLabel(L"Indirizzo locale:", 20, 76, 140, 20);
            addLabel(g_cfg.targetUrl.c_str(), 170, 76, 290, 20, IDC_SVC_URL_VAL);

            addLabel(L"Cartella dati:", 20, 104, 140, 20);
            addLabel(g_cfg.dataDir.c_str(), 170, 104, 290, 36, IDC_SVC_DATA_VAL);

            addBtn(L"Avvia servizio", 20, 156, 130, 32, IDC_SVC_START, true);
            addBtn(L"Riavvia servizio", 160, 156, 130, 32, IDC_SVC_RESTART);
            addBtn(L"Ferma servizio", 300, 156, 130, 32, IDC_SVC_STOP);

            addBtn(L"Apri cartella dati", 20, 200, 150, 30, IDC_SVC_OPEN_DATA);
            addBtn(L"Aggiorna stato", 180, 200, 120, 30, IDC_SVC_REFRESH);
            addBtn(L"Chiudi", 340, 200, 90, 30, IDC_SVC_CLOSE);

            SetTimer(hwnd, kSvcRefreshTimerId, 1500, nullptr);
            return 0;
        }
        case WM_TIMER:
            if (wParam == kSvcRefreshTimerId) UpdateServiceDialogStatus();
            return 0;
        case WM_COMMAND: {
            int id = LOWORD(wParam);
            if (id == IDC_SVC_START) { RunServiceActionAsync(L"Start"); UpdateServiceDialogStatus(); }
            else if (id == IDC_SVC_RESTART || id == IDC_SVC_STOP) {
                const bool restart = id == IDC_SVC_RESTART;
                if (ConfirmServiceInterruption(hwnd, restart)) {
                    RunServiceActionAsync(restart ? L"Restart" : L"Stop");
                    UpdateServiceDialogStatus();
                }
            }
            else if (id == IDC_SVC_REFRESH) { UpdateServiceDialogStatus(); }
            else if (id == IDC_SVC_OPEN_DATA) {
                ShellExecuteW(hwnd, L"open", g_cfg.dataDir.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
            } else if (id == IDC_SVC_CLOSE || id == IDCANCEL) {
                DestroyWindow(hwnd);
            }
            return 0;
        }
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            KillTimer(hwnd, kSvcRefreshTimerId);
            g_hwndSvcDlg = nullptr;
            if (g_hwndMain) {
                EnableWindow(g_hwndMain, TRUE);
                SetForegroundWindow(g_hwndMain);
            }
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void ShowServiceDialog() {
    if (g_hwndSvcDlg) {
        SetForegroundWindow(g_hwndSvcDlg);
        return;
    }
    WNDCLASSW wc{};
    wc.lpfnWndProc = SvcDialogProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_BTNFACE + 1);
    wc.lpszClassName = kSvcDialogClass;
    wc.hIcon = g_appIcon;
    RegisterClassW(&wc);

    RECT rc{0, 0, 480, 252};
    DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU;
    AdjustWindowRectEx(&rc, style, FALSE, WS_EX_DLGMODALFRAME);
    int w = rc.right - rc.left;
    int h = rc.bottom - rc.top;
    RECT parentRc{};
    GetWindowRect(g_hwndMain, &parentRc);
    int x = parentRc.left + ((parentRc.right - parentRc.left) - w) / 2;
    int y = parentRc.top + ((parentRc.bottom - parentRc.top) - h) / 2;

    EnableWindow(g_hwndMain, FALSE);
    g_hwndSvcDlg = CreateWindowExW(
        WS_EX_DLGMODALFRAME, kSvcDialogClass, L"SmartAssist - Servizio Windows",
        style, x, y, w, h, g_hwndMain, nullptr, GetModuleHandleW(nullptr), nullptr);
    if (!g_hwndSvcDlg) {
        EnableWindow(g_hwndMain, TRUE);
        MessageBoxW(g_hwndMain, L"Impossibile aprire la gestione del servizio Windows.", L"SmartAssist", MB_OK | MB_ICONWARNING);
        return;
    }
    UpdateServiceDialogStatus();
    ShowWindow(g_hwndSvcDlg, SW_SHOW);
}

// Lightweight COM handler template without WRL dependency.
template <typename Interface, typename... Args>
class ComCallback final : public Interface {
public:
    using Func = std::function<HRESULT(Args...)>;
    explicit ComCallback(Func fn) : fn_(std::move(fn)) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == __uuidof(Interface)) {
            *ppv = static_cast<Interface*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refCount_; }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG n = --refCount_;
        if (n == 0) delete this;
        return n;
    }

    HRESULT STDMETHODCALLTYPE Invoke(Args... args) override {
        return fn_(args...);
    }

private:
    ~ComCallback() = default;
    std::atomic<ULONG> refCount_{1};
    Func fn_;
};

template <typename Interface, typename... Args, typename Fn>
Interface* MakeComCallback(Fn&& fn) {
    return new ComCallback<Interface, Args...>(std::forward<Fn>(fn));
}

void ResizeWebView() {
    if (!g_controller || !g_hwndMain) return;
    RECT bounds{};
    GetClientRect(g_hwndMain, &bounds);
    g_controller->put_Bounds(bounds);
}

enum class RecoveryCommand { Start, Retry, Dialog };

void HandleRecoveryCommand(RecoveryCommand command) {
    switch (command) {
        case RecoveryCommand::Start: RunServiceActionAsync(L"Start"); break;
        case RecoveryCommand::Retry: StartReadinessProbe(5000); break;
        case RecoveryCommand::Dialog:
            g_webview->PostWebMessageAsString(L"service-dialog");
            ShowServiceDialog();
            break;
    }
}

// A WebView fullscreen element normally fills only the client area. Keep
// the normal placement (including a maximised window) for Esc and shutdown.
bool g_workspaceFullscreen = false;
WINDOWPLACEMENT g_normalPlacement{};
LONG_PTR g_normalStyle = 0;
HMENU g_normalMenu = nullptr;

void SetWorkspaceFullscreen(bool enter) {
    HWND hwnd = g_hwndMain;
    if (!hwnd || enter == g_workspaceFullscreen) return;
    if (enter) {
        MONITORINFO info{};
        info.cbSize = sizeof(info);
        g_normalPlacement.length = sizeof(g_normalPlacement);
        if (!GetWindowPlacement(hwnd, &g_normalPlacement) ||
            !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &info)) return;
        g_workspaceFullscreen = true;
        g_normalMenu = GetMenu(hwnd);
        if (IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        g_normalStyle = GetWindowLongPtrW(hwnd, GWL_STYLE);
        SetMenu(hwnd, nullptr);
        SetWindowLongPtrW(hwnd, GWL_STYLE, g_normalStyle & ~static_cast<LONG_PTR>(WS_OVERLAPPEDWINDOW));
        const RECT& r = info.rcMonitor;
        SetWindowPos(hwnd, HWND_TOP, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_FRAMECHANGED);
    } else {
        g_workspaceFullscreen = false;
        SetWindowLongPtrW(hwnd, GWL_STYLE, g_normalStyle);
        SetMenu(hwnd, g_normalMenu);
        SetWindowPlacement(hwnd, &g_normalPlacement);
        SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
            SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
    ResizeWebView();
}

#include "update_workspace.h"

namespace easyfatt = smartassist::easyfatt;
bool g_easyfattPickRequested = false;

bool IsWorkspacePage(ICoreWebView2* sender) {
    if (!IsTrustedSmartAssistOrigin(sender)) return false;
    LPWSTR current = nullptr;
    const bool match = SUCCEEDED(sender->get_Source(&current)) && current &&
        easyfatt::workspace(current, g_cfg.targetUrl);
    CoTaskMemFree(current);
    return match;
}

bool IsActiveWorkspace(ICoreWebView2* sender) {
    return g_accountActive && IsWorkspacePage(sender);
}

#include "manual_workspace.h"
#include "receipt_workspace.h"
#include "draft_workspace.h"

// Menu visibility follows the signed-in workspace. It never grants access:
// openOptionsTab and the service still enforce the operator's permissions.
constexpr UINT kOptionsIndex = 2;
constexpr std::wstring_view kOptionsPrefix = L"smartassist-options:";
constexpr std::wstring_view kLegacyTabs = L"general,account,users,archive,audit";

HMENU WorkspaceMenuBar() {
    return g_workspaceFullscreen ? g_normalMenu : GetMenu(g_hwndMain);
}

void SetOptionTabs(std::wstring_view tabs) {
    HMENU bar = WorkspaceMenuBar();
    HMENU optMenu = bar ? GetSubMenu(bar, kOptionsIndex) : nullptr;
    if (!optMenu) return;
    while (GetMenuItemCount(optMenu) > 0) {
        if (!DeleteMenu(optMenu, 0, MF_BYPOSITION)) return;
    }
    // Match whole keys only. Menu text and commands always come from the host.
    const auto list = tabs.size() <= 128 ? L"," + std::wstring(tabs) + L"," : std::wstring();
    const auto has = [&](const wchar_t* key) { return list.find(key) != list.npos; };
    if (has(L",general,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_GENERAL, L"&Postazione");
    if (has(L",whatsapp,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_WHATSAPP, L"&WhatsApp");
    if (has(L",account,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_ACCOUNT, L"&Account e sicurezza");
    if (GetMenuItemCount(optMenu) > 0 && (has(L",shop,") || has(L",checkout,") || has(L",users,") ||
                                        has(L",archive,") || has(L",audit,")))
        AppendMenuW(optMenu, MF_SEPARATOR, 0, nullptr);
    if (has(L",shop,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_SHOP, L"&Laboratorio");
    if (has(L",checkout,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_CHECKOUT, L"&Cassa e fatture");
    if (has(L",users,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_USERS, L"&Utenti");
    if (has(L",archive,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_ARCHIVE, L"A&rchivio e servizio");
    if (has(L",audit,")) AppendMenuW(optMenu, MF_STRING, IDM_OPT_AUDIT, L"Registro a&ttivit\u00E0");
    EnableMenuItem(bar, kOptionsIndex, MF_BYPOSITION | (GetMenuItemCount(optMenu) ? MF_ENABLED : MF_GRAYED));
    if (!g_workspaceFullscreen) DrawMenuBar(g_hwndMain);
}

void EasyfattResult(const wchar_t* action, const wchar_t* status, bool custom,
                    std::wstring_view id = {}) {
    // action/status are local constants. Only the constrained request ID is echoed.
    if (!g_webview || (!id.empty() && !easyfatt::requestId(id))) return;
    const auto json = std::wstring(L"{\"type\":\"easyfatt\",\"action\":\"") + action +
        L"\",\"status\":\"" + status + L"\",\"id\":\"" + std::wstring(id) +
        L"\",\"custom\":" + (custom ? L"true}" : L"false}");
    g_webview->PostWebMessageAsJson(json.c_str());
}

void EasyfattMessage(std::wstring_view request) {
    if (request == L"pick") {
        // A modal picker must run after WebView2 has returned from this callback.
        if (!g_easyfattPickRequested)
            g_easyfattPickRequested = PostMessageW(g_hwndMain, WM_APP_PICK_EASYFATT, 0, 0) != FALSE;
        if (!g_easyfattPickRequested) EasyfattResult(L"pick", L"error", false);
        return;
    }
    easyfatt::Application app;
    if (request == L"status" || request == L"reset") {
        bool reset = request == L"reset";
        bool ok = !reset || easyfatt::reset();
        app.detect();
        EasyfattResult(reset ? L"reset" : L"status", ok ? app.status() : L"error", app.custom);
        return;
    }
    if (request.substr(0, 5) != L"open:") return;
    request.remove_prefix(5);
    const auto split = request.find(L':');
    const auto id = request.substr(0, split);
    if (split == request.npos || !easyfatt::requestId(id)) return;
    std::string xml;
    const bool valid = easyfatt::decodeDocument(request.substr(split + 1), xml);
    if (valid) app.detect();
    const wchar_t* result = valid ? app.status() : L"invalid";
    if (app.file) {
        const auto folder = easyfatt::draftFolder(true);
        easyfatt::purge(folder);
        const bool launched = easyfatt::handoff(folder, xml,
            [&](const std::wstring& draft) { return app.launch(draft); });
        result = launched ? L"opened" : L"error";
    }
    if (!xml.empty()) SecureZeroMemory(xml.data(), xml.size());
    EasyfattResult(L"open", result, app.custom, id);
}

void SetupWebViewHandlers(void (*onRecovery)(RecoveryCommand) = HandleRecoveryCommand,
                          void (*onReceipt)(std::wstring_view) = receipt::message,
                          drafts::api::Services draftServices = drafts::api::Services()) {
    if (!g_webview) return;

    ICoreWebView2Settings* settings = nullptr;
    if (SUCCEEDED(g_webview->get_Settings(&settings)) && settings) {
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_IsWebMessageEnabled(TRUE);
        settings->put_IsBuiltInErrorPageEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(TRUE);
        settings->Release();
    }

    EventRegistrationToken tok{};
    manual::bindShortcut();
    g_webview->add_NavigationStarting(
        MakeComCallback<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs*>(
            [](ICoreWebView2* sender, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                if (g_waitUntil || g_technician) RestoreWorkspace();
                LPWSTR uri = nullptr;
                if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                    std::wstring u(uri);
                    CoTaskMemFree(uri);
                    if (_wcsnicmp(u.c_str(), L"birdesk://", 10) == 0) {
                        args->put_Cancel(TRUE);
                        LaunchBirdeskUri(sender, u);
                    }
                }
                return S_OK;
            }),
        &tok);

    // Reset on a new document, including F5. A cancelled external launch
    // leaves the current document and its account menu untouched.
    g_webview->add_ContentLoading(
        MakeComCallback<ICoreWebView2ContentLoadingEventHandler, ICoreWebView2*, ICoreWebView2ContentLoadingEventArgs*>(
            [](ICoreWebView2*, ICoreWebView2ContentLoadingEventArgs*) -> HRESULT {
                g_accountActive = false;
                SetOptionTabs({});
                g_easyfattPickRequested = false;
                receipt::reset();
                drafts::reset();
                return S_OK;
            }),
        &tok);
    g_webview->add_ContainsFullScreenElementChanged(
        MakeComCallback<ICoreWebView2ContainsFullScreenElementChangedEventHandler, ICoreWebView2*, IUnknown*>(
            [](ICoreWebView2* sender, IUnknown*) -> HRESULT {
                BOOL full = FALSE;
                if (SUCCEEDED(sender->get_ContainsFullScreenElement(&full)))
                    SetWorkspaceFullscreen(full && g_appLoaded && IsTrustedSmartAssistOrigin(sender));
                return S_OK;
            }),
        &tok);
    g_webview->add_DocumentTitleChanged(
        MakeComCallback<ICoreWebView2DocumentTitleChangedEventHandler, ICoreWebView2*, IUnknown*>(
            [](ICoreWebView2* sender, IUnknown*) -> HRESULT {
                LPWSTR title = nullptr;
                if (SUCCEEDED(sender->get_DocumentTitle(&title)) && title) {
                    std::wstring t(title);
                    CoTaskMemFree(title);
                    if (!t.empty() && g_hwndMain && g_appLoaded) {
                        SetWindowTextW(g_hwndMain, t.c_str());
                    }
                }
                return S_OK;
            }),
        &tok);

    g_webview->add_NewWindowRequested(
        MakeComCallback<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs*>(
            [](ICoreWebView2* sender, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                LPWSTR uri = nullptr;
                if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                    std::wstring u(uri);
                    CoTaskMemFree(uri);
                    LaunchBirdeskUri(sender, u);
                }
                args->put_Handled(TRUE);
                return S_OK;
            }),
        &tok);

    g_webview->add_WebMessageReceived(
        MakeComCallback<ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs*>(
            [onRecovery, onReceipt, draftServices](ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                LPWSTR raw = nullptr;
                if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw) {
                    if (wcsncmp(raw, manual::prefix.data(), manual::prefix.size()) == 0) {
                        manual::message(sender, args, raw);
                        CoTaskMemFree(raw);
                        return S_OK;
                    }
                    const bool isDraft = wcsncmp(raw, drafts::api::prefix.data(), drafts::api::prefix.size()) == 0;
                    const bool isOptions = wcsncmp(raw, kOptionsPrefix.data(), kOptionsPrefix.size()) == 0;
                    if (isOptions || isDraft || wcsncmp(raw, easyfatt::prefix.data(), easyfatt::prefix.size()) == 0 ||
                        wcsncmp(raw, receipt::api::prefix.data(), receipt::api::prefix.size()) == 0) {
                        LPWSTR source = nullptr;
                        if (SUCCEEDED(args->get_Source(&source)) && source &&
                            easyfatt::workspace(source, g_cfg.targetUrl) && IsActiveWorkspace(sender)) {
                            if (isOptions) SetOptionTabs(raw + kOptionsPrefix.size());
                            else if (isDraft) drafts::message(raw, draftServices);
                            else if (wcsncmp(raw, easyfatt::prefix.data(), easyfatt::prefix.size()) == 0)
                                EasyfattMessage(raw + easyfatt::prefix.size());
                            else onReceipt(raw);
                        }
                        CoTaskMemFree(source);
                        SecureZeroMemory(raw, wcslen(raw) * sizeof(wchar_t));
                        CoTaskMemFree(raw);
                        return S_OK;
                    }
                    constexpr std::wstring_view updatePrefix = L"smartassist:update:";
                    if (wcsncmp(raw, updatePrefix.data(), updatePrefix.size()) == 0) {
                        LPWSTR source = nullptr;
                        if (SUCCEEDED(args->get_Source(&source)) && source &&
                            IsTrustedSmartAssistOrigin(sender) &&
                            std::wstring_view(source).substr(0, g_cfg.targetUrl.size()) == g_cfg.targetUrl) {
                            updater::message(raw + updatePrefix.size());
                        }
                        CoTaskMemFree(source);
                        CoTaskMemFree(raw);
                        return S_OK;
                    }
                    if (wcscmp(raw, L"smartassist:capabilities") == 0) {
                        CoTaskMemFree(raw);
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            sender->PostWebMessageAsString(HasTechnician()
                                ? L"smartassist:desktop+technician" : L"smartassist:desktop");
                        }
                        return S_OK;
                    }
                    if (wcsncmp(raw, L"local-time:", 11) == 0) {
                        LPWSTR source = nullptr;
                        const bool local = SUCCEEDED(args->get_Source(&source)) && source &&
                            std::wstring(source).find(L"http://127.0.0.1:8095/smartassist/") == 0 &&
                            IsTrustedSmartAssistOrigin(sender);
                        CoTaskMemFree(source);
                        const bool ok = local && WriteLocalTimeKey(raw + 11);
                        SecureZeroMemory(raw, wcslen(raw) * sizeof(wchar_t));
                        CoTaskMemFree(raw);
                        sender->PostWebMessageAsString(ok ? L"local-time:ok" : L"local-time:error");
                        return S_OK;
                    }
                    if (wcsncmp(raw, L"recovery:", 9) == 0) {
                        const std::wstring request(raw);
                        CoTaskMemFree(raw);
                        if (g_recoveryId.empty() || g_appLoaded || g_probeRunning || g_serviceActionBusy) return S_OK;
                        LPWSTR source = nullptr;
                        if (FAILED(args->get_Source(&source)) || !source) return S_OK;
                        const bool local = wcscmp(source, L"about:blank") == 0;
                        CoTaskMemFree(source);
                        if (!local) return S_OK;
                        const std::wstring prefix = L"recovery:" + g_recoveryId + L":";
                        if (request == prefix + L"start") onRecovery(RecoveryCommand::Start);
                        else if (request == prefix + L"retry") onRecovery(RecoveryCommand::Retry);
                        else if (request == prefix + L"dialog") onRecovery(RecoveryCommand::Dialog);
                        return S_OK;
                    }
                    std::string json = WideToUtf8(raw);
                    CoTaskMemFree(raw);
                    std::string type = ExtractJsonStringField(json, "type");
                    if (type == "theme") {
                        std::string val = ExtractJsonStringField(json, "value");
                        g_darkTheme = (val != "light");
                        ApplyTitleBarTheme(g_hwndMain, g_darkTheme);
                        ApplyTitleBarTheme(g_hwndSvcDlg, g_darkTheme);
                    } else if (type == "technician") {
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            const auto action = ExtractJsonStringField(json, "action");
                            if (action == "open") ShowTechnician(ExtractJsonStringField(json, "language") == "en");
                            if (action == "return") RestoreWorkspace();
                        }
                    } else if (type == "service") {
                        if (!IsTrustedSmartAssistOrigin(sender)) return S_OK;
                        std::string action = ExtractJsonStringField(json, "action");
                        if (action == "start") RunServiceActionAsync(L"Start");
                        else if (action == "restart") RunServiceActionAsync(L"Restart");
                        else if (action == "stop") RunServiceActionAsync(L"Stop");
                        else if (action == "dialog") ShowServiceDialog();
                    } else if (type == "open-external") {
                        std::wstring u = Utf8ToWide(ExtractJsonStringField(json, "url"));
                        LaunchBirdeskUri(sender, u);
                    } else if (type == "session-active" || type == "session-ended") {
                        // The workspace owns the session and its logout.
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            const bool wasActive = g_accountActive;
                            g_accountActive = type == "session-active";
                            if (g_accountActive && !wasActive && IsActiveWorkspace(sender))
                                SetOptionTabs(kLegacyTabs); // Replaced by the RC28 list immediately after login.
                            if (!g_accountActive) {
                                SetOptionTabs({});
                                g_easyfattPickRequested = false;
                                receipt::reset();
                                drafts::reset();
                            }
                        }
                    } else if (type == "creds-save") {
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            std::wstring uname = Utf8ToWide(ExtractJsonStringField(json, "username"));
                            std::string pwUtf8 = ExtractJsonStringField(json, "password");
                            SaveDesktopCredentials(uname, pwUtf8);
                            std::fill(pwUtf8.begin(), pwUtf8.end(), '\0');
                        }
                    } else if (type == "creds-clear") {
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            ClearDesktopCredentials();
                        }
                    } else if (type == "creds-get") {
                        if (IsTrustedSmartAssistOrigin(sender)) {
                            std::wstring u, p;
                            std::wstring js;
                            if (LoadDesktopCredentials(u, p)) {
                                js = L"window.BirdeskAuth?.__applySavedCredentials?.({username:\"" +
                                     JsonEscape(u) + L"\",password:\"" + JsonEscape(p) + L"\"});";
                            } else {
                                js = L"window.BirdeskAuth?.__applySavedCredentials?.(null);";
                            }
                            sender->ExecuteScript(js.c_str(), nullptr);
                            std::fill(p.begin(), p.end(), L'\0');
                        } else if (sender) {
                            sender->ExecuteScript(L"window.BirdeskAuth?.__applySavedCredentials?.(null);", nullptr);
                        }
                    }
                    std::fill(json.begin(), json.end(), '\0');
                }
                return S_OK;
            }),
        &tok);

    g_webview->add_NavigationCompleted(
        MakeComCallback<ICoreWebView2NavigationCompletedEventHandler, ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*>(
            [](ICoreWebView2* sender, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
                BOOL success = FALSE;
                args->get_IsSuccess(&success);
                // A cancelled external launch leaves the workspace open.
                COREWEBVIEW2_WEB_ERROR_STATUS status{};
                if (!success && SUCCEEDED(args->get_WebErrorStatus(&status)) &&
                    status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) {
                    return S_OK;
                }
                LPWSTR uri = nullptr;
                std::wstring currentUri;
                if (SUCCEEDED(sender->get_Source(&uri)) && uri) {
                    currentUri = uri;
                    CoTaskMemFree(uri);
                }
                if (currentUri.rfind(L"http", 0) == 0) {
                    if (success) {
                        g_recoveryId.clear();
                        g_appLoaded = true;
                    } else {
                        NavigateToRecoveryScreen();
                    }
                }
                return S_OK;
            }),
        &tok);
}

// Register one bootstrap before the first navigation, including a fast
// loopback startup. The workspace can also query the host over WebMessage.
void StartDesktopWorkspace() {
    std::wstring script =
        L"window.__BIRDESK_DESKTOP_APP__ = true;"
        L"window.__SMARTASSIST_UPDATES__ = true;"
        L"window.__BIRDESK_EASYFATT__ = true;"
        L"if (document.documentElement) { document.documentElement.classList.add('desktop-app'); }"
        L"else { document.addEventListener('DOMContentLoaded', function() { if (document.documentElement) document.documentElement.classList.add('desktop-app'); }, { once: true }); }";
    if (HasTechnician()) script += L"window.__BIRDESK_TECHNICIAN__ = true;";
    script += kReceiptPrintHandler;
    auto ready = []() {
        if (g_webview && !g_appLoaded && IsWindow(g_hwndMain))
            StartReadinessProbe(QueryOwnedServiceStatus().kind == ServiceStateKind::Stopped ? 0 : 15000);
    };
    auto done = MakeComCallback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler, HRESULT, LPCWSTR>(
        [ready](HRESULT, LPCWSTR) -> HRESULT { ready(); return S_OK; });
    const HRESULT hr = g_webview->AddScriptToExecuteOnDocumentCreated(script.c_str(), done);
    done->Release();
    if (FAILED(hr)) ready();
}

void InitWebView(HWND hwnd) {
    std::wstring udf = GetLocalAppDataDir() + L"\\WebView2";
    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, udf.c_str(), nullptr,
        MakeComCallback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment*>(
            [hwnd](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
                if (FAILED(result) || !env) {
                    int btn = MessageBoxW(
                        hwnd,
                        L"Per aprire SmartAssist Desktop serve Microsoft Edge WebView2 Runtime.\n\nVuoi aprire la pagina ufficiale Microsoft per installarlo ora?",
                        L"SmartAssist - Componente WebView2 richiesto",
                        MB_YESNO | MB_ICONWARNING);
                    if (btn == IDYES) {
                        ShellExecuteW(hwnd, L"open", L"https://developer.microsoft.com/microsoft-edge/webview2/", nullptr, nullptr, SW_SHOWNORMAL);
                    }
                    return S_OK;
                }
                env->CreateCoreWebView2Controller(
                    hwnd,
                    MakeComCallback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller*>(
                        [](HRESULT hrCtrl, ICoreWebView2Controller* ctrl) -> HRESULT {
                            if (FAILED(hrCtrl) || !ctrl) return S_OK;
                            g_controller = ctrl;
                            g_controller->AddRef();
                            g_controller->get_CoreWebView2(&g_webview);
                            ResizeWebView();
                            g_controller->put_IsVisible(TRUE);
                            SetupWebViewHandlers();
                            StartDesktopWorkspace();
                            return S_OK;
                        }));
                return S_OK;
            }));
    if (FAILED(hr)) {
        MessageBoxW(hwnd, L"Impossibile inizializzare l'ambiente WebView2.", L"SmartAssist", MB_OK | MB_ICONERROR);
    }
}

void BuildMainMenu(HWND hwnd) {
    HMENU bar = CreateMenu();

    HMENU fileMenu = CreatePopupMenu();
    AppendMenuW(fileMenu, MF_STRING, IDM_FILE_NEW_INTAKE, L"&Nuovo ingresso apparato\tAlt+N");
    AppendMenuW(fileMenu, MF_STRING, IDM_FILE_PRINT, L"&Stampa ricevuta aperta\tCtrl+P");
    AppendMenuW(fileMenu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(fileMenu, MF_STRING, IDM_FILE_RELOAD, L"&Ricarica\tF5");
    AppendMenuW(fileMenu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(fileMenu, MF_STRING, IDM_FILE_LOGOUT, L"&Esci dall\u2019account");
    AppendMenuW(fileMenu, MF_STRING, IDM_FILE_EXIT, L"&Chiudi SmartAssist\tAlt+F4");

    HMENU viewMenu = CreatePopupMenu();
    AppendMenuW(viewMenu, MF_STRING, IDM_VIEW_REPAIRS, L"&Interventi");
    AppendMenuW(viewMenu, MF_STRING, IDM_VIEW_CUSTOMERS, L"&Clienti");
    AppendMenuW(viewMenu, MF_STRING, IDM_VIEW_REMOTE, L"&Teleassistenza");
    AppendMenuW(viewMenu, MF_STRING, IDM_VIEW_REPORTS, L"&Report laboratorio");

    HMENU optMenu = CreatePopupMenu();

    HMENU svcMenu = CreatePopupMenu();
    AppendMenuW(svcMenu, MF_STRING, IDM_SVC_MANAGER, L"&Stato e Gestione Servizio...");
    AppendMenuW(svcMenu, MF_STRING, IDM_SVC_RESTART, L"&Riavvia servizio SmartAssist");
    AppendMenuW(svcMenu, MF_STRING, IDM_SVC_DATADIR, L"Apri &cartella dati");

    HMENU helpMenu = CreatePopupMenu();
    AppendMenuW(helpMenu, MF_STRING, IDM_HELP_MANUAL, L"&Manuale\tF1");
    AppendMenuW(helpMenu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(helpMenu, MF_STRING, IDM_HELP_UPDATES, L"&Verifica aggiornamenti...");
    AppendMenuW(helpMenu, MF_STRING, IDM_HELP_ABOUT, L"&Informazioni su SmartAssist");

    AppendMenuW(bar, MF_POPUP, reinterpret_cast<UINT_PTR>(fileMenu), L"&File");
    AppendMenuW(bar, MF_POPUP, reinterpret_cast<UINT_PTR>(viewMenu), L"&Gestionale");
    AppendMenuW(bar, MF_POPUP | MF_GRAYED, reinterpret_cast<UINT_PTR>(optMenu), L"&Opzioni");
    AppendMenuW(bar, MF_POPUP, reinterpret_cast<UINT_PTR>(svcMenu), L"&Servizio");
    AppendMenuW(bar, MF_POPUP, reinterpret_cast<UINT_PTR>(helpMenu), L"&Aiuto");

    SetMenu(hwnd, bar);
}

void SaveWindowPlacement(HWND hwnd) {
    WINDOWPLACEMENT wp{};
    wp.length = sizeof(wp);
    if (!GetWindowPlacement(hwnd, &wp)) return;
    std::wstring ini = GetLocalAppDataDir() + L"\\window.ini";
    WritePrivateProfileStringW(L"Window", L"Left", std::to_wstring(wp.rcNormalPosition.left).c_str(), ini.c_str());
    WritePrivateProfileStringW(L"Window", L"Top", std::to_wstring(wp.rcNormalPosition.top).c_str(), ini.c_str());
    WritePrivateProfileStringW(L"Window", L"Width", std::to_wstring(wp.rcNormalPosition.right - wp.rcNormalPosition.left).c_str(), ini.c_str());
    WritePrivateProfileStringW(L"Window", L"Height", std::to_wstring(wp.rcNormalPosition.bottom - wp.rcNormalPosition.top).c_str(), ini.c_str());
    WritePrivateProfileStringW(L"Window", L"Maximized", (wp.showCmd == SW_SHOWMAXIMIZED) ? L"1" : L"0", ini.c_str());
}

void LoadWindowBounds(int& x, int& y, int& w, int& h, bool& maximized) {
    w = 1360; h = 860;
    RECT wa{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &wa, 0);
    x = wa.left + ((wa.right - wa.left) - w) / 2;
    y = wa.top + ((wa.bottom - wa.top) - h) / 2;
    maximized = false;

    std::wstring ini = GetLocalAppDataDir() + L"\\window.ini";
    int sw = GetPrivateProfileIntW(L"Window", L"Width", 0, ini.c_str());
    int sh = GetPrivateProfileIntW(L"Window", L"Height", 0, ini.c_str());
    int sx = GetPrivateProfileIntW(L"Window", L"Left", x, ini.c_str());
    int sy = GetPrivateProfileIntW(L"Window", L"Top", y, ini.c_str());
    int sm = GetPrivateProfileIntW(L"Window", L"Maximized", 0, ini.c_str());
    if (sw >= 960 && sh >= 640) {
        RECT testRc{sx, sy, sx + sw, sy + sh};
        if (MonitorFromRect(&testRc, MONITOR_DEFAULTTONULL) != nullptr) {
            x = sx; y = sy; w = sw; h = sh;
        }
    }
    maximized = (sm == 1);
}

LRESULT CALLBACK MainWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    if (msg && msg == birdesk_dock::ReturnMessage()) {
        RestoreWorkspace();
        SetForegroundWindow(hwnd);
        return 0;
    }
    switch (msg) {
        case WM_CREATE:
            BuildMainMenu(hwnd);
            ApplyTitleBarTheme(hwnd, g_darkTheme);
            InitWebView(hwnd);
            return 0;
        case WM_SIZE:
            ResizeWebView();
            LayoutTechnician();
            return 0;
        case WM_TIMER:
            if (wParam == kDockTimer) CheckTechnician();
            if (wParam == updater::refreshTimer) updater::check(false);
            if (wParam == updater::jobTimer) updater::poll();
            if (wParam == updater::installTimer) updater::pollInstall();
            if (wParam == receipt::probeTimer) receipt::poll();
            if (wParam == drafts::pollTimer) drafts::poll();
            return 0;
        case WM_SETFOCUS:
            if (Docked()) return 0;
            if (g_controller) g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            return 0;
        case WM_KEYDOWN:
            if (wParam == VK_F1 && manual::shortcutEnabled()) {
                if (!(lParam & (1L << 30))) PostMessageW(hwnd, WM_APP_MANUAL, 0, 0);
                return 0;
            }
            break;
        case WM_APP_MANUAL:
            if (!g_waitUntil && !g_technician && !updater::confirming) manual::open();
            return 0;
        case WM_GETMINMAXINFO: {
            auto* mmi = reinterpret_cast<MINMAXINFO*>(lParam);
            mmi->ptMinTrackSize.x = 960;
            mmi->ptMinTrackSize.y = 640;
            return 0;
        }
        case WM_INITMENUPOPUP:
            if (!HIWORD(lParam) && LOWORD(lParam) == 0) {
                EnableMenuItem(reinterpret_cast<HMENU>(wParam), IDM_FILE_LOGOUT,
                    MF_BYCOMMAND | (g_accountActive && g_appLoaded ? MF_ENABLED : MF_GRAYED));
            }
            break;
        case WM_COMMAND: {
            if (updater::confirming) return 0;
            // Opening documentation must not undock a running Technician.
            if (LOWORD(wParam) != IDM_HELP_MANUAL && (g_waitUntil || g_technician) &&
                !RestoreWorkspace(LOWORD(wParam) == kSeparateTechnician)) return 0;
            if (LOWORD(wParam) == kReturnToStore || LOWORD(wParam) == kSeparateTechnician) return 0;
            if (LOWORD(wParam) >= IDM_OPT_GENERAL && LOWORD(wParam) <= IDM_OPT_CHECKOUT) {
                const auto options = GetSubMenu(WorkspaceMenuBar(), kOptionsIndex);
                if (!options || !IsActiveWorkspace(g_webview) ||
                    GetMenuState(options, LOWORD(wParam), MF_BYCOMMAND) == static_cast<UINT>(-1)) return 0;
            }
            switch (LOWORD(wParam)) {
                case IDM_FILE_NEW_INTAKE: ExecWebScript(L"window.openWizard?.();"); break;
                case IDM_FILE_PRINT:
                    ExecWebScript(L"window.dispatchEvent(new Event('smartassist-print-receipt'));");
                    break;
                case IDM_FILE_RELOAD:
                    if (g_appLoaded && g_webview) g_webview->Reload();
                    else StartReadinessProbe(5000);
                    break;
                case IDM_FILE_LOGOUT:
                    if (g_accountActive && IsTrustedSmartAssistOrigin(g_webview)) {
                        ExecWebScript(L"if (window.BirdeskAuth?.user) window.BirdeskAuth.logout();");
                    }
                    break;
                case IDM_FILE_EXIT: PostMessageW(hwnd, WM_CLOSE, 0, 0); break;
                case IDM_VIEW_REPAIRS: ExecWebScript(L"window.BirdeskWorkspace?.switchView('repairs');"); break;
                case IDM_VIEW_CUSTOMERS: ExecWebScript(L"window.BirdeskWorkspace?.switchView('customers');"); break;
                case IDM_VIEW_REPORTS: ExecWebScript(L"window.BirdeskWorkspace?.switchView('reports');"); break;
                case IDM_VIEW_REMOTE: ExecWebScript(L"window.BirdeskWorkspace?.switchView('remote');"); break;
                case IDM_OPT_GENERAL: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('general');"); break;
                case IDM_OPT_WHATSAPP: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('whatsapp');"); break;
                case IDM_OPT_ACCOUNT: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('account');"); break;
                case IDM_OPT_SHOP: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('shop');"); break;
                case IDM_OPT_CHECKOUT: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('checkout');"); break;
                case IDM_OPT_USERS: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('users');"); break;
                case IDM_OPT_ARCHIVE: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('archive');"); break;
                case IDM_OPT_AUDIT: ExecWebScript(L"window.BirdeskWorkspace?.openOptionsTab('audit');"); break;
                case IDM_SVC_MANAGER: ShowServiceDialog(); break;
                case IDM_SVC_RESTART:
                    if (ConfirmServiceInterruption(hwnd, true)) RunServiceActionAsync(L"Restart");
                    break;
                case IDM_SVC_DATADIR: ShellExecuteW(hwnd, L"open", g_cfg.dataDir.c_str(), nullptr, nullptr, SW_SHOWNORMAL); break;
                case IDM_HELP_MANUAL: manual::open(); break;
                case IDM_HELP_UPDATES: updater::check(true); break;
                case IDM_HELP_ABOUT: {
                    std::wstring msgText = L"SmartAssist Desktop v" + std::wstring(SMARTASSIST_VERSION_WSTR) +
                        L"\nGestionale laboratorio e assistenza tecnica\n\n"
                        L"Modalit\u00E0: " + g_cfg.storeMode + L"\n"
                        L"Servizio locale: " + g_cfg.serviceName + L"\n"
                        L"Indirizzo: " + g_cfg.targetUrl;
                    MessageBoxW(hwnd, msgText.c_str(), L"Informazioni su SmartAssist", MB_OK | MB_ICONINFORMATION);
                    break;
                }
            }
            return 0;
        }
        case WM_APP_READY_PROBE:
            g_probeRunning = false;
            if (g_serviceActionBusy) return 0;
            if (wParam == 1 && g_webview) {
                if (FAILED(g_webview->Navigate(g_cfg.targetUrl.c_str()))) NavigateToRecoveryScreen();
            } else {
                NavigateToRecoveryScreen(L"Connessione non riuscita. Controlla lo stato del servizio e riprova.");
            }
            return 0;
        case WM_APP_SERVICE_DONE:
            g_serviceActionBusy = false;
            UpdateServiceDialogStatus();
            if (lParam != ERROR_SUCCESS) {
                const bool cancelled = lParam == ERROR_CANCELLED;
                const std::wstring reason = cancelled ? L"Operazione annullata. Puoi riprovare e confermare la richiesta di Windows."
                    : lParam == ERROR_TIMEOUT ? L"Tempo di attesa terminato. Controlla lo stato prima di riprovare."
                    : L"Operazione non completata (codice " + std::to_wstring(lParam) + L"). Verifica lo stato del servizio e riprova.";
                if (!g_appLoaded && !g_probeRunning) NavigateToRecoveryScreen(reason);
                if (g_appLoaded || g_hwndSvcDlg || g_probeRunning) {
                    MessageBoxW(g_hwndSvcDlg ? g_hwndSvcDlg : hwnd, reason.c_str(),
                        L"SmartAssist - Servizio Windows", MB_OK | (cancelled ? MB_ICONINFORMATION : MB_ICONWARNING));
                }
            } else if (wParam == 1 || wParam == 2) {
                StartReadinessProbe(15000);
            } else {
                NavigateToRecoveryScreen(L"Servizio arrestato. Puoi riavviarlo da questa schermata.");
            }
            return 0;
        case WM_APP_CREDENTIAL_CLEAR_FAILED:
            MessageBoxW(hwnd,
                L"Windows non ha potuto rimuovere le credenziali salvate. L'accesso automatico potrebbe restare attivo. "
                L"Verifica le credenziali di SmartAssist in Gestione credenziali di Windows prima di lasciare la postazione.",
                L"SmartAssist", MB_OK | MB_ICONWARNING);
            return 0;
        case WM_APP_BIRDESK_LAUNCH_FAILED:
            MessageBoxW(hwnd,
                L"Impossibile avviare Birdesk Technician automaticamente.\n\nApri o installa Birdesk Technician su questo PC e riprova.",
                L"SmartAssist - Teleassistenza", MB_OK | MB_ICONWARNING);
            return 0;
        case WM_APP_PICK_EASYFATT:
            if (g_easyfattPickRequested && IsActiveWorkspace(g_webview)) {
                const wchar_t* result = easyfatt::pick(hwnd);
                if (g_easyfattPickRequested && IsActiveWorkspace(g_webview)) {
                    easyfatt::Application app;
                    app.detect();
                    EasyfattResult(L"pick", result, app.custom);
                }
            }
            g_easyfattPickRequested = false;
            return 0;
        case updater::confirmMessage: updater::confirm(); return 0;
        case updater::launchMessage: updater::launch(); return 0;
        case updater::installAck: updater::acknowledge(wParam); return 0;
        case WM_CLOSE:
            if (updater::confirming) return 0;
            if (!RestoreWorkspace()) {
                MessageBoxW(hwnd, L"Attendi che Technician risponda e riprova.", L"SmartAssist", MB_OK | MB_ICONINFORMATION);
                return 0;
            }
            SetWorkspaceFullscreen(false);
            SaveWindowPlacement(hwnd);
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            receipt::reset();
            drafts::reset();
            if (g_controller) { g_controller->Close(); g_controller->Release(); g_controller = nullptr; }
            if (g_webview) { g_webview->Release(); g_webview = nullptr; }
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

void PrintCliText(const std::string& text) {
    HANDLE hOut = GetStdHandle(STD_OUTPUT_HANDLE);
    if (hOut == INVALID_HANDLE_VALUE || hOut == nullptr) {
        if (AttachConsole(ATTACH_PARENT_PROCESS)) {
            hOut = GetStdHandle(STD_OUTPUT_HANDLE);
        }
    }
    if (hOut != INVALID_HANDLE_VALUE && hOut != nullptr) {
        DWORD written = 0;
        WriteFile(hOut, text.data(), (DWORD)text.size(), &written, nullptr);
    }
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int nCmdShow) {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            if (_wcsicmp(argv[i], L"--help") == 0 || _wcsicmp(argv[i], L"-h") == 0 || wcscmp(argv[i], L"/?") == 0) {
                PrintCliText(
                    "SmartAssist Desktop Host " + WideToUtf8(SMARTASSIST_VERSION_WSTR) + "\n"
                    "Usage: SmartAssist.exe [--help | --version]\n"
                    "Opens the local or LAN SmartAssist desktop workspace.\n");
                LocalFree(argv);
                return 0;
            }
            if (_wcsicmp(argv[i], L"--version") == 0 || _wcsicmp(argv[i], L"-v") == 0) {
                PrintCliText("SmartAssist " + WideToUtf8(SMARTASSIST_VERSION_WSTR) + "\n");
                LocalFree(argv);
                return 0;
            }
        }
        LocalFree(argv);
    }

    HANDLE mutex = CreateMutexW(nullptr, FALSE, kSingleInstanceMutex);
    if (mutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND existing = FindWindowW(kMainWindowClass, nullptr);
        if (existing) {
            PostMessageW(existing, birdesk_dock::ReturnMessage(), 0, 0);
            if (IsIconic(existing)) ShowWindow(existing, SW_RESTORE);
            SetForegroundWindow(existing);
        }
        CloseHandle(mutex);
        return 0;
    }

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    LoadConfig();
    smartassist::easyfatt::purge(smartassist::easyfatt::draftFolder(false));

    NONCLIENTMETRICSW ncm{};
    ncm.cbSize = sizeof(ncm);
    if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(ncm), &ncm, 0)) {
        g_uiFont = CreateFontIndirectW(&ncm.lfMessageFont);
    }
    g_appIcon = LoadIconW(hInstance, MAKEINTRESOURCEW(IDI_SMARTASSIST));
    g_bgBrush = CreateSolidBrush(RGB(10, 10, 15));

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = MainWndProc;
    wc.hInstance = hInstance;
    wc.hIcon = g_appIcon;
    wc.hIconSm = g_appIcon;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = g_bgBrush;
    wc.lpszClassName = kMainWindowClass;
    RegisterClassExW(&wc);

    int x = CW_USEDEFAULT, y = CW_USEDEFAULT, w = 1360, h = 860;
    bool maximized = false;
    LoadWindowBounds(x, y, w, h, maximized);

    g_hwndMain = CreateWindowExW(
        0, kMainWindowClass, L"SmartAssist - Gestionale",
        WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, x, y, w, h,
        nullptr, nullptr, hInstance, nullptr);

    if (!g_hwndMain) {
        if (mutex) CloseHandle(mutex);
        CoUninitialize();
        return 1;
    }

    ShowWindow(g_hwndMain, maximized ? SW_SHOWMAXIMIZED : nCmdShow);
    UpdateWindow(g_hwndMain);
    updater::check(false);
    SetTimer(g_hwndMain, updater::refreshTimer, 6 * 60 * 60 * 1000, nullptr);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        if (g_hwndSvcDlg && IsDialogMessageW(g_hwndSvcDlg, &msg)) continue;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    if (g_bgBrush) DeleteObject(g_bgBrush);
    if (g_uiFont) DeleteObject(g_uiFont);
    if (mutex) CloseHandle(mutex);
    CoUninitialize();
    return (int)msg.wParam;
}
