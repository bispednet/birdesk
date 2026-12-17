// SPDX-License-Identifier: MIT
// Optional WhatsApp drafting. Only enum values cross the prompt boundary.
// Substitution of customer, ticket, price and shop values stays in SmartAssist.
#pragma once

#include <windows.h>
#include <wincred.h>
#include <winhttp.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <memory>
#include <string>
#include <string_view>

#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "windowsapp.lib")
#pragma comment(lib, "winhttp.lib")

namespace smartassist::drafts {

constexpr std::wstring_view prefix = L"smartassist-wa:";
constexpr wchar_t credential[] = L"BirdeskSmartAssistDesktop:Drafts:gemr.airewardrop.xyz";
constexpr size_t maxKey = 1024, maxResponse = 64 * 1024;
constexpr ULONGLONG maxWait = 15000;
constexpr std::wstring_view fields[] = {L"NOME", L"ID_RPR_NO", L"MODEL", L"DUE", L"SHOP", L"QUOTE"};

struct Scenario { std::wstring_view code; const char* fact; };
constexpr Scenario scenarios[] = {
    {L"ready", "The device is available for collection. Do not say it was repaired."},
    {L"reminder", "Remind the customer their device is still available for collection."},
    {L"final_reminder", "A final reminder that the device is available for collection. No deadlines or consequences."},
    {L"estimate", "Awaiting the customer's response to the estimate. Ask for a reply."},
    {L"parts", "Waiting for spare parts. Do not promise delivery or completion."},
    {L"update", "Ask the customer to contact the shop for an update. Do not describe the device's status."},
    {L"unrepaired", "The device is available for collection without repair. Do not give a reason."}
};

struct Key {
    std::array<char, maxKey> data{};
    size_t size = 0;
    Key() = default;
    Key(const Key&) = delete;
    Key& operator=(const Key&) = delete;
    ~Key() { clear(); }
    void clear() { SecureZeroMemory(data.data(), data.size()); size = 0; }
    template<class Ch> bool assign(std::basic_string_view<Ch> input) {
        clear();
        if (input.size() < 8 || input.size() > data.size() ||
            std::any_of(input.begin(), input.end(), [](Ch c) { return c < 33 || c > 126; })) return false;
        for (auto c : input) data[size++] = static_cast<char>(c);
        return true;
    }
};

struct Request {
    std::wstring action, id;
    bool english = false;
    const char* fact = nullptr;
    unsigned tokens = 0;
};
struct Result {
    const wchar_t* status = L"error";
    bool configured = false;
    std::wstring text;
};

inline bool addToken(unsigned& mask, std::wstring_view name) {
    unsigned bit = 1;
    for (auto field : fields) {
        if (name == field) {
            if (mask & bit) return false;
            mask |= bit;
            return true;
        }
        bit <<= 1;
    }
    return false;
}

inline bool parse(std::wstring_view raw, Request& out, Key& key) {
    if (raw.substr(0, prefix.size()) != prefix) return false;
    raw.remove_prefix(prefix.size());
    const auto verbEnd = raw.find(L':');
    if (verbEnd == raw.npos) return false;
    const auto verb = raw.substr(0, verbEnd);
    if (verb != L"status" && verb != L"save" && verb != L"remove" && verb != L"draft") return false;
    raw.remove_prefix(verbEnd + 1);
    const auto sep = raw.find(L':');
    const auto id = raw.substr(0, sep);
    if (id.empty() || id.size() > 48 || id.find_first_not_of(
            L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") != id.npos) return false;
    out = {std::wstring(verb), std::wstring(id)};
    if (verb == L"status" || verb == L"remove") return sep == raw.npos;
    if (sep == raw.npos) return false;
    raw.remove_prefix(sep + 1);
    if (verb == L"save") return key.assign(raw);
    if (raw.size() > 128 || (raw.substr(0, 3) != L"en:" && raw.substr(0, 3) != L"it:")) return false;
    out.english = raw[0] == L'e';
    raw.remove_prefix(3);
    const auto scenarioEnd = raw.find(L':');
    if (scenarioEnd == raw.npos) return false;
    for (const auto& entry : scenarios)
        if (entry.code == raw.substr(0, scenarioEnd)) out.fact = entry.fact;
    if (!out.fact) return false;
    raw.remove_prefix(scenarioEnd + 1);
    if (raw.empty()) return true;
    for (;;) {
        const auto next = raw.find(L',');
        if (!addToken(out.tokens, raw.substr(0, next))) return false;
        if (next == raw.npos) return true;
        raw.remove_prefix(next + 1);
    }
}

// Nothing from the web message, including the request ID, is interpolated.
// All fragments are ASCII constants and contain no JSON metacharacters.
inline std::string payload(const Request& req) {
    std::string content = req.english ? "Write in English. " : "Write in Italian. ";
    content += req.fact;
    if (!req.tokens) content += " No placeholders.";
    else {
        content += " Include exactly once each of these literal placeholders and no others:";
        unsigned bit = 1;
        for (auto field : fields) {
            if (req.tokens & bit) content += " [" + winrt::to_string(field) + "]";
            bit <<= 1;
        }
    }
    return R"json({"model":"gemini-4-hydrogen","stream":false,"messages":[{"role":"system","content":"Rewrite the given fact as one short, courteous, neutral WhatsApp message from a repair shop to its customer, under 360 characters. Reply with only the message. Do not invent details, names, times, deadlines, promises, reasons or extra claims about repair, pickup or payment. Use only letters, spaces, ordinary punctuation and requested bracketed placeholders. No digits, links, markdown, emojis, currency names or currency symbols. NOME means customer, ID_RPR_NO ticket number, MODEL device, DUE balance due, QUOTE estimated cost, SHOP signature. Amounts already include currency."},{"role":"user","content":")json"
        + content + R"json("}]})json";
}

inline bool validText(std::wstring_view text, unsigned expected, const Key& key) {
    if (text.empty() || text.size() > 360 || !key.size ||
        std::search(text.begin(), text.end(), key.data.begin(), key.data.begin() + key.size) != text.end())
        return false;
    constexpr std::wstring_view letters = L"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZàèéìòùÀÈÉÌÒÙ";
    constexpr std::wstring_view punctuation = L" ,;:.!?'-’\r\n";
    unsigned found = 0, count = 0;
    for (size_t i = 0; i < text.size(); ++i) {
        const auto c = text[i];
        if (c == L'[') {
            const auto end = text.find(L']', i + 1);
            if (end == text.npos || !addToken(found, text.substr(i + 1, end - i - 1))) return false;
            i = end;
        } else if (letters.find(c) != letters.npos) {
            ++count;
        } else if (punctuation.find(c) == punctuation.npos ||
                   ((c == L'.' || c == L':') && i + 1 < text.size() &&
                    std::wstring_view(L" \r\n").find(text[i+1]) == text.npos)) {
            return false;
        }
    }
    if (count < 8 || found != expected) return false;
    std::wstring lower(text);
    CharLowerBuffW(lower.data(), static_cast<DWORD>(lower.size()));
    for (auto banned : {L"http", L"www", L"eur", L"dollar", L"pound"})
        if (lower.find(banned) != lower.npos) return false;
    return true;
}

inline Result decode(const std::string& bytes, const Request& req, const Key& key) {
    if (bytes.empty() || bytes.size() > maxResponse || bytes.find('\0') != bytes.npos)
        return {L"invalid", true};
    try {
        const auto root = winrt::Windows::Data::Json::JsonObject::Parse(winrt::to_hstring(bytes));
        const auto choice = root.GetNamedArray(L"choices").GetObjectAt(0);
        const auto message = choice.GetNamedObject(L"message");
        if (choice.GetNamedString(L"finish_reason", L"stop") != L"stop" ||
            message.GetNamedString(L"role", L"assistant") != L"assistant") return {L"invalid", true};
        std::wstring text(message.GetNamedString(L"content"));
        if (validText(text, req.tokens, key)) return {L"ok", true, std::move(text)};
    } catch (const winrt::hresult_error&) { /* Malformed responses stay local. */ }
    return {L"invalid", true};
}

// Dedicated generic credential, local to this Windows user's profile on this PC.
// Never enumerate credentials or fall back to the desktop login credential.
inline Result storage(const Request& req, Key& key) {
    if (req.action == L"save") {
        CREDENTIALW item{};
        item.Type = CRED_TYPE_GENERIC;
        item.TargetName = const_cast<LPWSTR>(credential);
        item.UserName = const_cast<LPWSTR>(L"SmartAssist");
        item.Persist = CRED_PERSIST_LOCAL_MACHINE;
        item.CredentialBlob = reinterpret_cast<LPBYTE>(key.data.data());
        item.CredentialBlobSize = static_cast<DWORD>(key.size);
        if (!key.size || !CredWriteW(&item, 0)) return {};
        return {L"ok", true};
    }
    if (req.action == L"remove") {
        if (!CredDeleteW(credential, CRED_TYPE_GENERIC, 0) && GetLastError() != ERROR_NOT_FOUND) return {};
        return {L"ok", false};
    }
    PCREDENTIALW item = nullptr;
    if (!CredReadW(credential, CRED_TYPE_GENERIC, 0, &item))
        return GetLastError() == ERROR_NOT_FOUND ? Result{L"ok", false} : Result{};
    if (!item) return {};
    bool loaded = false;
    if (item->CredentialBlob) {
        loaded = key.assign(std::string_view(reinterpret_cast<const char*>(item->CredentialBlob),
                                             item->CredentialBlobSize));
        SecureZeroMemory(item->CredentialBlob, item->CredentialBlobSize);
    }
    CredFree(item);
    return loaded ? Result{L"ok", true} : Result{};
}

struct Deadline {
    std::atomic<bool> cancelled{false};
    ULONGLONG until = GetTickCount64() + maxWait;
    bool expired() const { return cancelled.load() || GetTickCount64() >= until; }
};

inline const wchar_t* post(const std::string& body, const Key& key, const Deadline& deadline, std::string& bytes) {
    using Http = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
    Http session(WinHttpOpen(L"SmartAssist", WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 3000, 3000, 3000, 10000)) return L"unavailable";
    Http conn(WinHttpConnect(session.get(), L"gemr.airewardrop.xyz", INTERNET_DEFAULT_HTTPS_PORT, 0),
        WinHttpCloseHandle);
    if (!conn) return L"unavailable";
    Http request(WinHttpOpenRequest(conn.get(), L"POST", L"/v1/chat/completions", nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE), WinHttpCloseHandle);
    DWORD disabled = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
    if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled)))
        return L"unavailable";
    auto failure = [] { return GetLastError() == ERROR_WINHTTP_TIMEOUT ? L"timeout" : L"unavailable"; };
    if (deadline.expired()) return L"timeout";
    {
        constexpr std::wstring_view base = L"Content-Type: application/json\r\nAuthorization: Bearer ";
        std::array<wchar_t, base.size() + maxKey> headers{};
        std::copy(base.begin(), base.end(), headers.begin());
        std::copy_n(key.data.begin(), key.size, headers.begin() + base.size());
        const auto size = static_cast<DWORD>(body.size());
        const auto sent = WinHttpSendRequest(request.get(), headers.data(), static_cast<DWORD>(base.size() + key.size),
            const_cast<char*>(body.data()), size, size, 0);
        SecureZeroMemory(headers.data(), sizeof(headers));
        if (!sent) return failure();
    }
    if (!WinHttpReceiveResponse(request.get(), nullptr)) return failure();
    DWORD status = 0, len = sizeof(status);
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX, &status, &len, WINHTTP_NO_HEADER_INDEX)) return failure();
    if (status == 401 || status == 403) return L"unauthorized";
    if (status != 200) return L"unavailable";
    for (;;) {
        if (deadline.expired()) return L"timeout";
        char part[4096];
        DWORD read = 0;
        if (!WinHttpReadData(request.get(), part, sizeof(part), &read)) return failure();
        if (!read) return L"ok";
        if (read > maxResponse - bytes.size()) return L"invalid";
        bytes.append(part, read);
    }
}

struct Services {
    decltype(&storage) vault = storage;
    decltype(&post) send = post;
};

inline Result process(const Request& req, Key& key, const Deadline& deadline, Services services) {
    if (deadline.expired()) return {L"timeout"};
    auto result = services.vault(req, key);
    if (req.action != L"draft" || wcscmp(result.status, L"ok") != 0) return result;
    if (!result.configured || !key.size) return {L"missing"};
    if (deadline.expired()) return {L"timeout", true};
    std::string response;
    const auto status = services.send(payload(req), key, deadline, response);
    if (deadline.expired()) return {L"timeout", true};
    if (wcscmp(status, L"ok") != 0) return {status, true};
    return decode(response, req, key);
}

} // namespace smartassist::drafts
