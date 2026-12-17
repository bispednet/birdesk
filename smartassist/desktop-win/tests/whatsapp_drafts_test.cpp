// SPDX-License-Identifier: MIT
// C++17 with the desktop SDK. Both Credential Manager and HTTPS are replaced
// with in-memory doubles. This test never enumerates or reads real credentials.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../whatsapp_drafts.h"
#include <cstdio>

namespace {
namespace api = smartassist::drafts;
#define CHECK(test) do { if (!(test)) { std::fprintf(stderr, "FAIL line %d\n", __LINE__); return 1; } } while(false)

int requests = 0;
bool saved = false;
std::string sent;
const wchar_t* network = L"ok";

api::Result vault(const api::Request& r, api::Key& key) {
    if (r.action == L"save") saved = key.size == 32;
    else if (r.action == L"remove") saved = false;
    else if (saved) {
        const std::string dummy(32, 'z');
        key.assign(std::string_view(dummy));
    }
    return {L"ok", saved};
}
const wchar_t* post(const std::string& body, const api::Key&, const api::Deadline&, std::string& response) {
    ++requests;
    sent = body;
    response = R"({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"Buongiorno [NOME], il dispositivo è disponibile per il ritiro. [SHOP]"}}]})";
    return network;
}

api::Result command(std::wstring_view raw, bool cancel = false) {
    api::Request req;
    api::Key key;
    api::Deadline deadline;
    deadline.cancelled.store(cancel);
    if (!api::parse(raw, req, key)) return {L"invalid"};
    return api::process(req, key, deadline, {vault, post});
}

int run() {
    using winrt::Windows::Data::Json::JsonObject;
    for (auto raw : {L"smartassist-wa:status:test:more", L"smartassist-wa:remove:x:other",
                     L"smartassist-wa:read:key", L"smartassist-wa:save:x:", L"smartassist-wa:save:x:abc\r\npayload",
                     L"smartassist-wa:save:x:spaces forbidden", L"smartassist-wa:draft:bad-id:it:ready:",
                     L"smartassist-wa:draft:x:it:ready:NOTE", L"smartassist-wa:draft:x:it:ready:NOME,",
                     L"smartassist-wa:draft:x:it:ready:NOME,NOME", L"smartassist-wa:draft:x:it:ready:NOME,SHOP:more",
                     L"smartassist-wa:draft:x:fr:ready:", L"smartassist-wa:draft:x:it:ready",
                     L"smartassist-wa:draft:x:it:free text:SHOP", L"smartassist-wa:draft:x:it:ready:SHOP,customer"})
        CHECK(!wcscmp(command(raw).status, L"invalid"));
    CHECK(!wcscmp(command(L"smartassist-wa:save:x:" + std::wstring(1025, L'z')).status, L"invalid"));
    CHECK(!wcscmp(command(L"smartassist-wa:status:" + std::wstring(49, L'x')).status, L"invalid"));
    CHECK(!command(L"smartassist-wa:status:check").configured);
    constexpr auto draft = L"smartassist-wa:draft:localId:it:ready:SHOP,NOME";
    CHECK(!wcscmp(command(draft).status, L"missing"));
    CHECK(command(L"smartassist-wa:save:update:" + std::wstring(32, L'z')).configured);
    CHECK(command(L"smartassist-wa:status:check").configured);
    CHECK(!wcscmp(command(draft, true).status, L"timeout"));
    CHECK(requests == 0);
    const auto response = command(draft);
    CHECK(!wcscmp(response.status, L"ok") && response.configured && requests == 1);
    CHECK(response.text == L"Buongiorno [NOME], il dispositivo è disponibile per il ritiro. [SHOP]");
    CHECK(sent.find("localId") == sent.npos && sent.find(std::string(32,'z')) == sent.npos);
    auto body = JsonObject::Parse(winrt::to_hstring(sent));
    CHECK(body.GetNamedString(L"model") == L"gemini-4-hydrogen");
    CHECK(!body.GetNamedBoolean(L"stream"));
    const auto messages = body.GetNamedArray(L"messages");
    CHECK(messages.Size() == 2);
    CHECK(messages.GetObjectAt(1).GetNamedString(L"content") ==
          L"Write in Italian. The device is available for collection. Do not say it was repaired. Include exactly once each of these literal placeholders and no others: [NOME] [SHOP]");
    for (auto error : {L"timeout", L"unauthorized", L"unavailable"}) {
        network = error;
        const auto failure = command(draft);
        CHECK(!wcscmp(failure.status, error) && failure.text.empty());
    }
    CHECK(requests == 4);
    CHECK(!command(L"smartassist-wa:remove:delete").configured && !saved);
    CHECK(!wcscmp(command(draft).status, L"missing") && requests == 4);

    api::Request req;
    api::Key key;
    for (const auto& entry : api::scenarios) {
        const auto raw = std::wstring(L"smartassist-wa:draft:x:en:") + std::wstring(entry.code) + L":";
        CHECK(api::parse(raw, req, key) && req.english && !req.tokens);
        CHECK(api::payload(req).find(std::string("Write in English. ") + entry.fact) != std::string::npos);
    }
    CHECK(api::parse(L"smartassist-wa:draft:x:it:estimate:ID_RPR_NO,DUE,MODEL,NOME,SHOP,QUOTE", req, key));
    CHECK(key.assign(std::string_view(std::string(32, 'z'))));
    CHECK(api::validText(L"Salve [NOME], preventivo [QUOTE] per [ID_RPR_NO] [MODEL]. Saldo [DUE].\n[SHOP]", req.tokens, key));
    CHECK(!api::validText(L"Messaggio [ID_RPR_NO] [DUE] [MODEL] [SHOP] [QUOTE]", req.tokens, key));
    CHECK(api::parse(draft, req, key));
    for (auto invalid : {L"Ciao [NOME] [SHOP] [NOME]", L"Buongiorno [SHOP]", L"Buongiorno [SHOP] [nome]",
                         L"Salve [NOME] [SHOP] [QUOTE]", L"Salve [NOME] [SHOP] [testo]", L"Salve [NOME] [SHOP] [",
                         L"Salve [NOME] [SHOP] numero 5", L"Ciao [NOME] [SHOP] 0 €", L"Ciao [NOME] [SHOP] EUR.",
                         L"Salve [NOME] [SHOP] example.invalid", L"Buongiorno [SHOP] [NOME] https://example.invalid",
                         L"Buongiorno [SHOP] [NOME] <testo>", L"Buongiorno [SHOP] [NOME] \u202e"})
        CHECK(!api::validText(invalid, req.tokens, key));
    CHECK(!api::validText(L"Buongiorno [NOME] [SHOP] " + std::wstring(32, L'z'), req.tokens, key));
    CHECK(!api::validText(L"Buongiorno [NOME] [SHOP] " + std::wstring(361, L'a'), req.tokens, key));
    for (auto bad : {"", "{}", "x", R"({"choices":[]})",
                     R"({"choices":[{"finish_reason":"length","message":{"content":"Buongiorno [NOME] [SHOP]"}}]})"})
        CHECK(!wcscmp(api::decode(bad, req, key).status, L"invalid"));
    CHECK(!wcscmp(api::decode(std::string(api::maxResponse + 1, 'a'), req, key).status, L"invalid"));
    key.clear();
    CHECK(key.size == 0 && std::all_of(key.data.begin(), key.data.end(), [](char c) { return !c; }));
    std::puts("PASS WhatsApp drafts: synthetic vault, fixed inputs, response validation, fake HTTP and cancellation.");
    return 0;
}
} // namespace

int main() {
    winrt::init_apartment();
    const int result = run();
    winrt::uninit_apartment();
    return result;
}
