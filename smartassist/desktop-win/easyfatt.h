// SPDX-License-Identifier: MIT
// The web workspace can supply one SmartAssist document, never a path,
// executable, verb, command line or URL.
#pragma once

#include <windows.h>
#include <commdlg.h>
#include <sddl.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <softpub.h>
#include <wincrypt.h>
#include <wintrust.h>
#include <xmllite.h>
#include <winrt/base.h>

#include <algorithm>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#pragma comment(lib, "comdlg32.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "wintrust.lib")
#pragma comment(lib, "xmllite.lib")
#pragma comment(lib, "version.lib")

namespace smartassist::easyfatt {

constexpr std::wstring_view prefix = L"smartassist:easyfatt:";
constexpr size_t maxBytes = 256 * 1024;
constexpr size_t maxEncoded = 4 * ((maxBytes + 2) / 3);

// In addition to the host's origin check, require the exact configured page
// on both the received message and the current top-level webview.
inline bool workspace(std::wstring_view source, std::wstring_view target) {
    auto page = [](std::wstring_view url) {
        return url.substr(0, url.find_first_of(L"?#"));
    };
    return !page(target).empty() && page(source) == page(target);
}

inline bool requestId(std::wstring_view id) {
    return !id.empty() && id.size() <= 40 &&
        id.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-") == id.npos;
}

// Restrict the XML to the subset emitted by core/src/handover.rs. XmlLite
// enforces well-formedness, prohibits DTDs and has no external resolver.
inline bool validDocument(const std::string& xml) {
    constexpr char header[] = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                              "<EasyfattDocuments Creator=\"SmartAssist\"><Documents><Document>";
    if (xml.empty() || xml.size() > maxBytes || xml.compare(0, sizeof(header) - 1, header) ||
        xml.find('\0') != xml.npos ||
        !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, xml.data(), int(xml.size()), nullptr, 0))
        return false;
    winrt::com_ptr<IStream> stream;
    stream.attach(SHCreateMemStream(reinterpret_cast<const BYTE*>(xml.data()), UINT(xml.size())));
    winrt::com_ptr<IXmlReader> reader;
    if (!stream || FAILED(CreateXmlReader(__uuidof(IXmlReader), reader.put_void(), nullptr)) ||
        FAILED(reader->SetProperty(XmlReaderProperty_DtdProcessing, DtdProcessing_Prohibit)) ||
        FAILED(reader->SetProperty(XmlReaderProperty_MaxElementDepth, 8)) ||
        FAILED(reader->SetInput(stream.get()))) return false;

    // Read exactly one handover, preserving the field order from the Rust
    // writer. No attachments, directives, extra documents or arbitrary fields.
    XmlNodeType node{};
    HRESULT hr = S_OK;
    auto next = [&]() {
        do { hr = reader->Read(&node); } while (hr == S_OK && node == XmlNodeType_Whitespace);
        if (hr != S_OK) node = XmlNodeType_None;
        return SUCCEEDED(hr);
    };
    auto at = [&](std::wstring_view field) {
        LPCWSTR key = nullptr;
        return node == XmlNodeType_Element && SUCCEEDED(reader->GetQualifiedName(&key, nullptr)) &&
            key && field == key;
    };
    auto begin = [&](const wchar_t* name, const wchar_t* attribute = nullptr) {
        UINT count = 0;
        if (!at(name) || reader->IsEmptyElement() || FAILED(reader->GetAttributeCount(&count))) return false;
        if (attribute) {
            if (count != 1 || reader->MoveToAttributeByName(attribute, nullptr) != S_OK ||
                reader->MoveToElement() != S_OK) return false;
        } else if (count) return false;
        return next();
    };
    auto end = [&]() { return node == XmlNodeType_EndElement && next(); };
    bool invoice = false;
    auto field = [&](const wchar_t* name, const wchar_t* expected = nullptr, bool allowEmpty = false) {
        if (!begin(name, std::wstring_view(name) == L"VatCode" ? L"Perc" : nullptr)) return false;
        if (allowEmpty && node == XmlNodeType_EndElement) return end();
        LPCWSTR value = nullptr;
        if (node != XmlNodeType_Text || FAILED(reader->GetValue(&value, nullptr)) || !value || !*value)
            return false;
        if (std::wstring_view(name) == L"DocumentType") {
            invoice = wcscmp(value, L"I") == 0;
            if (!invoice && wcscmp(value, L"B")) return false;
        }
        return (!expected || wcscmp(value, expected) == 0) && next() && end();
    };
    if (!next() || node != XmlNodeType_XmlDeclaration || !next() ||
        !begin(L"EasyfattDocuments", L"Creator") || !begin(L"Documents") || !begin(L"Document") ||
        !field(L"DocumentType") || !field(L"Date") || !field(L"CustomerName", nullptr, !invoice)) return false;
    if (invoice) {
        if (at(L"CustomerCode")) {
            if (!field(L"CustomerCode")) return false;
        } else {
            if (!at(L"CustomerVatCode") && !at(L"CustomerFiscalCode")) return false;
            for (auto key : {L"CustomerVatCode", L"CustomerFiscalCode", L"CustomerAddress", L"CustomerCity"})
                if (at(key) && !field(key)) return false;
        }
    }
    if (!field(L"PricesIncludeVat", L"true") || !field(L"Total") ||
        !field(L"DocReference") || !begin(L"Rows")) return false;
    do {
        if (!begin(L"Row") || !field(L"Description") || !field(L"Qty", L"1") ||
            !field(L"Price") || !field(L"VatCode") || !field(L"Stock", L"false") || !end()) return false;
    } while (at(L"Row"));
    return end() && end() && end() && end() && hr == S_FALSE;
}

inline bool decodeDocument(std::wstring_view data, std::string& xml) {
    if (data.empty() || data.size() > maxEncoded || data.size() % 4) return false;
    auto payload = data;
    for (int i = 0; i < 2 && payload.back() == L'='; ++i) payload.remove_suffix(1);
    if (payload.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+/") != payload.npos)
        return false;
    DWORD size = DWORD(data.size() / 4 * 3 - (data.size() - payload.size()));
    if (!size || size > maxBytes) return false;
    xml.resize(size);
    return CryptStringToBinaryW(data.data(), DWORD(data.size()), CRYPT_STRING_BASE64 | CRYPT_STRING_STRICT,
        reinterpret_cast<BYTE*>(xml.data()), &size, nullptr, nullptr) && size == xml.size() && validDocument(xml);
}

using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;

inline bool fixedPath(const std::wstring& path) {
    return path.size() > 3 && path.size() < MAX_PATH && path[1] == L':' && path[2] == L'\\' &&
        path.find_first_of(L"\":/<>|?*", 2) == path.npos &&
        GetDriveTypeW(path.substr(0, 3).c_str()) == DRIVE_FIXED;
}

// Hold the handle without FILE_SHARE_DELETE until the handoff completes.
inline Handle lockPath(const std::wstring& path, bool directory) {
    Handle file(nullptr, CloseHandle);
    if (!fixedPath(path)) return file;
    HANDLE raw = CreateFileW(path.c_str(), directory ? FILE_READ_ATTRIBUTES : GENERIC_READ,
        directory ? FILE_SHARE_READ | FILE_SHARE_WRITE : FILE_SHARE_READ, nullptr, OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | (directory ? FILE_FLAG_BACKUP_SEMANTICS : 0), nullptr);
    if (raw == INVALID_HANDLE_VALUE) return file;
    file.reset(raw);
    BY_HANDLE_FILE_INFORMATION info{};
    wchar_t actual[MAX_PATH + 5]{};
    DWORD size = GetFinalPathNameByHandleW(raw, actual, _countof(actual), FILE_NAME_NORMALIZED);
    if (!size || size >= _countof(actual) || _wcsicmp(actual, (L"\\\\?\\" + path).c_str()) ||
        !GetFileInformationByHandle(raw, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        bool(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != directory ||
        (!directory && info.nNumberOfLinks != 1)) file.reset();
    return file;
}

inline bool publisher(std::wstring_view name) {
    std::wstring normalized;
    for (wchar_t c : name) {
        if (c == L' ' || c == L'.') continue;
        if (c >= L'A' && c <= L'Z') c = wchar_t(c - L'A' + L'a');
        normalized += c;
    }
    return normalized == L"daneasoftsrl" || normalized == L"teamsystemspa";
}

inline bool signedByVendor(HANDLE file, const std::wstring& path) {
    GUID action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    WINTRUST_FILE_INFO info{sizeof(info)};
    info.pcwszFilePath = path.c_str();
    info.hFile = file;
    WINTRUST_DATA trust{sizeof(trust)};
    trust.dwUIChoice = WTD_UI_NONE;
    trust.dwUnionChoice = WTD_CHOICE_FILE;
    trust.pFile = &info;
    trust.dwStateAction = WTD_STATEACTION_VERIFY;
    trust.dwProvFlags = WTD_CACHE_ONLY_URL_RETRIEVAL | WTD_DISABLE_MD2_MD4;
    bool valid = false;
    if (WinVerifyTrust(nullptr, &action, &trust) == ERROR_SUCCESS) {
        auto* data = WTHelperProvDataFromStateData(trust.hWVTStateData);
        auto* signer = data ? WTHelperGetProvSignerFromChain(data, 0, FALSE, 0) : nullptr;
        auto* cert = signer ? WTHelperGetProvCertFromChain(signer, 0) : nullptr;
        wchar_t name[256]{};
        if (cert && cert->pCert && CertGetNameStringW(cert->pCert, CERT_NAME_ATTR_TYPE, 0,
            const_cast<char*>(szOID_ORGANIZATION_NAME), name, _countof(name)) > 1)
            valid = publisher(name);
    }
    trust.dwStateAction = WTD_STATEACTION_CLOSE;
    WinVerifyTrust(nullptr, &action, &trust);
    return valid;
}

inline bool easyfattProduct(const std::wstring& path) {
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
    wchar_t query[100]{};
    swprintf_s(query, L"\\StringFileInfo\\%04x%04x\\ProductName", language.lang, language.codepage);
    return VerQueryValueW(bytes.data(), query, &data, &length) && data && length &&
        StrStrIW(static_cast<const wchar_t*>(data), L"Easyfatt");
}

constexpr wchar_t configKey[] = L"Software\\Birdesk\\SmartAssist";
constexpr wchar_t configValue[] = L"EasyfattPath";

struct Application {
    std::wstring path;
    Handle file{nullptr, CloseHandle};
    bool invalid = false;
    bool custom = false;

    bool select(const std::wstring& candidate) {
        if (_wcsicmp(PathFindFileNameW(candidate.c_str()), L"Easyfatt.exe")) return false;
        auto locked = lockPath(candidate, false);
        if (!locked) return false;
        if (!signedByVendor(locked.get(), candidate) || !easyfattProduct(candidate)) {
            invalid = true;
            return false;
        }
        file = std::move(locked);
        path = candidate;
        return true;
    }

    // Resolve only the executable. Never execute the association command
    // string, pass through registry switches or ask the shell to open .xml.
    void detect() {
        wchar_t value[MAX_PATH]{};
        DWORD length = sizeof(value);
        LSTATUS result = RegGetValueW(HKEY_CURRENT_USER, configKey, configValue,
            RRF_RT_REG_SZ, nullptr, value, &length);
        if (result != ERROR_FILE_NOT_FOUND && result != ERROR_PATH_NOT_FOUND) {
            custom = true;
            if (result != ERROR_SUCCESS || !select(value)) invalid = true;
            return;
        }
        length = _countof(value);
        if (AssocQueryStringW(ASSOCF_NOFIXUPS, ASSOCSTR_EXECUTABLE, L".DefXml", L"open",
            value, &length) == S_OK && select(value)) return;
        for (auto view : {RRF_SUBKEY_WOW6432KEY, RRF_SUBKEY_WOW6464KEY}) {
            length = sizeof(value);
            if (RegGetValueW(HKEY_LOCAL_MACHINE,
                L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Easyfatt.exe", nullptr,
                RRF_RT_REG_SZ | view, nullptr, value, &length) == ERROR_SUCCESS && select(value)) return;
        }
        for (int location : {CSIDL_PROGRAM_FILESX86, CSIDL_PROGRAM_FILES}) {
            if (SHGetFolderPathW(nullptr, location, nullptr, SHGFP_TYPE_CURRENT, value) == S_OK &&
                select(std::wstring(value) + L"\\Danea Easyfatt\\Easyfatt.exe")) return;
        }
    }

    const wchar_t* status() const { return file ? L"ready" : invalid ? L"invalid" : L"missing"; }

    bool launch(const std::wstring& document) const {
        if (!file) return false;
        auto command = L"\"" + path + L"\" \"" + document + L"\"";
        const auto workingDir = path.substr(0, path.rfind(L'\\'));
        STARTUPINFOW startup{sizeof(startup)};
        PROCESS_INFORMATION process{};
        if (!CreateProcessW(path.c_str(), command.data(), nullptr, nullptr, FALSE, 0,
            nullptr, workingDir.c_str(), &startup, &process)) return false;
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
        return true; // Windows accepted the launch. Import is confirmed in Danea.
    }
};

inline const wchar_t* pick(HWND owner) {
    wchar_t path[MAX_PATH]{};
    OPENFILENAMEW dialog{sizeof(dialog)};
    dialog.hwndOwner = owner;
    dialog.lpstrTitle = L"Seleziona Danea Easyfatt";
    dialog.lpstrFilter = L"Danea Easyfatt (Easyfatt.exe)\0Easyfatt.exe\0";
    dialog.lpstrFile = path;
    dialog.nMaxFile = _countof(path);
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_DONTADDTORECENT;
    if (!GetOpenFileNameW(&dialog)) return CommDlgExtendedError() ? L"error" : L"cancelled";
    Application chosen;
    if (!chosen.select(path)) return L"invalid";
    return RegSetKeyValueW(HKEY_CURRENT_USER, configKey, configValue, REG_SZ, path,
        DWORD((wcslen(path) + 1) * sizeof(wchar_t))) == ERROR_SUCCESS ? L"ready" : L"error";
}

inline bool reset() {
    LSTATUS result = RegDeleteKeyValueW(HKEY_CURRENT_USER, configKey, configValue);
    return result == ERROR_SUCCESS || result == ERROR_FILE_NOT_FOUND || result == ERROR_PATH_NOT_FOUND;
}

inline std::wstring draftFolder(bool create) {
    PWSTR local = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local)) || !local) return {};
    std::wstring path(local);
    CoTaskMemFree(local);
    for (const auto* part : {L"\\Birdesk", L"\\SmartAssist", L"\\Easyfatt"}) {
        path += part;
        if (create && !CreateDirectoryW(path.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS)
            return {};
        if (!lockPath(path, true)) return {};
    }
    return path;
}

// Easyfatt can delegate opening to another process. Keep a successful
// handoff available across process exit and remove only our own old copies.
inline void purge(const std::wstring& folder) {
    auto directory = lockPath(folder, true);
    if (!directory) return;
    FILETIME now{};
    GetSystemTimeAsFileTime(&now);
    auto ticks = [](FILETIME t) { return (ULONGLONG(t.dwHighDateTime) << 32) | t.dwLowDateTime; };
    const auto cutoff = ticks(now) - 24ull * 60 * 60 * 10000000;
    WIN32_FIND_DATAW entry{};
    HANDLE search = FindFirstFileW((folder + L"\\SA-{*}.DefXml").c_str(), &entry);
    if (search == INVALID_HANDLE_VALUE) return;
    do {
        const std::wstring name(entry.cFileName);
        GUID id{};
        if (!(entry.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) &&
            name.size() == 48 && name.substr(0, 4) == L"SA-{" && name.substr(40) == L"}.DefXml" &&
            SUCCEEDED(CLSIDFromString(name.substr(3, 38).c_str(), &id)) &&
            ticks(entry.ftLastWriteTime) < cutoff) DeleteFileW((folder + L"\\" + name).c_str());
    } while (FindNextFileW(search, &entry));
    FindClose(search);
}

template<typename Launch>
inline bool handoff(const std::wstring& folder, const std::string& xml, Launch launch) {
    auto directory = lockPath(folder, true);
    GUID id{};
    wchar_t guid[40]{};
    if (!directory || folder.size() + 49 >= MAX_PATH || FAILED(CoCreateGuid(&id)) ||
        !StringFromGUID2(id, guid, _countof(guid))) return false;
    const auto path = folder + L"\\SA-" + guid + L".DefXml";
    PSECURITY_DESCRIPTOR descriptor = nullptr;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
        L"D:P(A;;FA;;;SY)(A;;FA;;;OW)", SDDL_REVISION_1, &descriptor, nullptr)) return false;
    SECURITY_ATTRIBUTES security{sizeof(security), descriptor, FALSE};
    HANDLE output = CreateFileW(path.c_str(), GENERIC_WRITE, 0, &security, CREATE_NEW,
        FILE_ATTRIBUTE_NOT_CONTENT_INDEXED, nullptr);
    LocalFree(descriptor);
    if (output == INVALID_HANDLE_VALUE) return false;
    DWORD written = 0;
    bool ok = WriteFile(output, xml.data(), DWORD(xml.size()), &written, nullptr) &&
        written == xml.size() && FlushFileBuffers(output);
    CloseHandle(output);
    if (ok && launch(path)) return true;
    DeleteFileW(path.c_str());
    return false;
}

}  // namespace smartassist::easyfatt
