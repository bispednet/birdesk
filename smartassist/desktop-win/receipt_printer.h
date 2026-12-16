// SPDX-License-Identifier: MIT
// Only names returned by this computer's installed printer inventory may be
// passed to a driver. No automatic/default target and no raw spool commands.
#pragma once

#include <windows.h>
#include <winspool.h>
#include <algorithm>
#include <string>
#include <string_view>
#include <vector>

#pragma comment(lib, "winspool.lib")

namespace smartassist::a4 {

constexpr std::wstring_view prefix = L"smartassist-a4:";

struct Request {
    std::wstring id, printer;
    bool print = false;
};

inline bool parse(std::wstring_view text, Request& result) {
    if (text.substr(0, prefix.size()) != prefix) return false;
    text.remove_prefix(prefix.size());
    const bool print = text.substr(0, 6) == L"print:";
    if (!print && text.substr(0, 5) != L"list:") return false;
    text.remove_prefix(print ? 6 : 5);
    const auto sep = text.find(L':');
    if (print != (sep != text.npos)) return false;
    const auto id = text.substr(0, sep);
    if (id.empty() || id.size() > 48 ||
        id.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz") != id.npos)
        return false;
    const auto queue = print ? text.substr(sep + 1) : std::wstring_view{};
    if (queue.size() > 512) return false;
    result = {std::wstring(id), std::wstring(queue), print};
    return true;
}

inline bool allowedName(std::wstring_view name) {
    if (name.empty() || name.size() > 512 || name.find_first_not_of(L" ") == name.npos ||
        std::any_of(name.begin(), name.end(), [](wchar_t c) { return c < L' ' || c == 127; })) return false;
    // Also inspect the driver name when printing to catch renamed queues.
    std::wstring lower(name);
    CharLowerBuffW(lower.data(), static_cast<DWORD>(lower.size()));
    for (auto part : {L"pdf", L"onenote", L"xps", L"fax", L"print to file", L"stampa su file",
                      L"fp-81", L"fp-90", L"ql-", L"labelwriter", L"fiscal"}) {
        if (lower.find(part) != lower.npos) return false;
    }
    return true;
}

inline bool supportedQueue(const PRINTER_INFO_2W& info) {
    constexpr DWORD unavailable = PRINTER_STATUS_PAUSED | PRINTER_STATUS_ERROR | PRINTER_STATUS_OFFLINE |
        PRINTER_STATUS_PENDING_DELETION | PRINTER_STATUS_NOT_AVAILABLE | PRINTER_STATUS_PAPER_OUT |
        PRINTER_STATUS_PAPER_JAM | PRINTER_STATUS_DOOR_OPEN | PRINTER_STATUS_USER_INTERVENTION;
    if ((info.Attributes & (PRINTER_ATTRIBUTE_FAX | PRINTER_ATTRIBUTE_WORK_OFFLINE)) ||
        (info.Status & unavailable) || !info.pDriverName || !allowedName(info.pDriverName) ||
        !info.pPortName || !*info.pPortName) return false;
    for (auto value : {L"FILE:", L"PORTPROMPT:", L"NUL:", L"NUL", L"XPSPORT:", L"SHRFAX:"}) {
        if (!_wcsicmp(info.pPortName, value)) return false;
    }
    return true;
}

// The driver may fall back to its default paper size for unsupported media.
// Check the queue before requesting custom 210 x 297 mm in WebView2.
inline bool hasA4(const std::wstring& installed) {
    HANDLE handle = nullptr;
    if (!OpenPrinterW(const_cast<LPWSTR>(installed.c_str()), &handle, nullptr)) return false;
    struct Close { HANDLE h; ~Close() { ClosePrinter(h); } } close{handle};
    DWORD bytes = 0;
    GetPrinterW(handle, 2, nullptr, 0, &bytes);
    if (bytes < sizeof(PRINTER_INFO_2W) || bytes > 4 * 1024 * 1024) return false;
    std::vector<BYTE> buffer(bytes);
    if (!GetPrinterW(handle, 2, buffer.data(), bytes, &bytes)) return false;
    const auto& info = *reinterpret_cast<const PRINTER_INFO_2W*>(buffer.data());
    if (!supportedQueue(info)) return false;
    const auto* mode = info.pDevMode;
    if (mode && (mode->dmFields & DM_PAPERSIZE) && mode->dmPaperSize == DMPAPER_A4) return true;
    const int count = DeviceCapabilitiesW(installed.c_str(), info.pPortName, DC_PAPERS, nullptr, nullptr);
    if (count <= 0 || count > 65536) return false;
    // DC_PAPERS writes WORD identifiers with no buffer length argument. Reserve
    // the whole identifier domain even if the driver changes its reported count.
    std::vector<WORD> sizes(65536);
    if (DeviceCapabilitiesW(installed.c_str(), info.pPortName, DC_PAPERS,
                            reinterpret_cast<LPWSTR>(sizes.data()), nullptr) != count) return false;
    const auto end = sizes.begin() + count;
    return std::find(sizes.begin(), end, DMPAPER_A4) != end;
}

struct Probe {
    const wchar_t* status = L"error";
    std::vector<std::wstring> printers;
};

inline Probe probe(const Request& request) {
    constexpr DWORD flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    DWORD bytes = 0, count = 0;
    if (!EnumPrintersW(flags, nullptr, 4, nullptr, 0, &bytes, &count) &&
        GetLastError() != ERROR_INSUFFICIENT_BUFFER) return {};
    if (bytes > 8 * 1024 * 1024) return {};
    std::vector<BYTE> buffer(bytes);
    if (bytes && !EnumPrintersW(flags, nullptr, 4, buffer.data(), bytes, &bytes, &count)) return {};
    const auto* queues = reinterpret_cast<const PRINTER_INFO_4W*>(buffer.data());
    if (count > buffer.size() / sizeof(PRINTER_INFO_4W)) return {};
    Probe result{request.print ? L"unavailable" : L"ok", {}};
    for (DWORD i = 0; i < count; ++i) {
        const auto& q = queues[i];
        if (!q.pPrinterName || (q.Attributes & PRINTER_ATTRIBUTE_FAX) || !allowedName(q.pPrinterName)) continue;
        if (request.print) {
            if (request.printer == q.pPrinterName) {
                if (hasA4(q.pPrinterName)) result.status = L"ok";
                break;
            }
        } else result.printers.emplace_back(q.pPrinterName);
    }
    return result;
}

inline std::wstring reply(const Request& request, const wchar_t* status, const std::vector<std::wstring>& printers = {}) {
    std::wstring json = L"{\"type\":\"smartassist-a4\",\"action\":\"";
    json += request.print ? L"print" : L"list";
    json += L"\",\"id\":\"" + request.id + L"\",\"status\":\"" + status + L"\",\"printers\":[";
    bool first = true;
    for (const auto& queue : printers) {
        if (!allowedName(queue)) continue;
        if (!first) json += L',';
        first = false;
        json += L'"';
        for (auto c : queue) {
            if (c == L'\\' || c == L'"') json += L'\\';
            json += c;
        }
        json += L'"';
    }
    return json + L"]}";
}

} // namespace smartassist::a4
