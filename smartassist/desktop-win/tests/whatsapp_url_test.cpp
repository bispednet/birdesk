// SPDX-License-Identifier: MIT
// C++17. The simulated opener never launches WhatsApp or a browser.
#include "../whatsapp_url.h"
#include <vector>

using smartassist::IsWhatsAppChat;
static_assert(IsWhatsAppChat(L"https://wa.me/390000000000?text=Pronta%20per%20il%20ritiro%21%0A%23%2042%2F2026"));
static_assert(IsWhatsAppChat(L"https://wa.me/390000000000?text=Caff%C3%A8%20%26%20t%C3%A8%20%F0%9F%91%8B"));
static_assert(IsWhatsAppChat(L"https://wa.me/390000000000?text="
    L"Messaggio%20di%20esempio%20con%20un%20testo%20lungo.%20"
    L"Messaggio%20di%20esempio%20con%20un%20testo%20lungo.%20"
    L"Messaggio%20di%20esempio%20con%20un%20testo%20lungo.%20"
    L"Messaggio%20di%20esempio%20con%20un%20testo%20lungo.%20"
    L"Messaggio%20di%20esempio%20con%20un%20testo%20lungo."));
static_assert(!IsWhatsAppChat(L"https://wa.me/"));
static_assert(!IsWhatsAppChat(L"https://wa.me/390000000000"));
static_assert(!IsWhatsAppChat(L"https://wa.me/390000000000?text="));
static_assert(!IsWhatsAppChat(L"https://wa.me/390000000000?text=ok%2"));
static_assert(!IsWhatsAppChat(L"https://wa.me/390000000000?text=a&b=c"));
static_assert(!IsWhatsAppChat(L"https://wa.me/390000000000?text=a b"));
static_assert(!IsWhatsAppChat(L"https://wa.me/00390000000000?text=ok"));
static_assert(!IsWhatsAppChat(L"https://wa.me/3900000000000000?text=ok"));
static_assert(!IsWhatsAppChat(L"https://wa.me.invalid/390000000000?text=ok"));

int main() {
    const std::wstring web = L"https://wa.me/390000000000?text=Caff%C3%A8%20%26%20%23%2042%0A%F0%9F%91%8B";
    const std::wstring desktop = L"whatsapp://send?phone=390000000000&text=Caff%C3%A8%20%26%20%23%2042%0A%F0%9F%91%8B";
    using Links = std::vector<std::wstring>;
    Links seen;
    auto opener = [&](const std::wstring& link) {
        seen.push_back(link);
        return true;
    };
    if (!smartassist::OpenWhatsAppDraft(web, true, opener) || seen != Links{desktop}) return 1;
    seen.clear();
    if (!smartassist::OpenWhatsAppDraft(web, false, opener) || seen != Links{web}) return 2;
    seen.clear();
    auto fallback = [&](const std::wstring& link) { return opener(link) && link == web; };
    if (!smartassist::OpenWhatsAppDraft(web, true, fallback) || seen != Links{desktop, web}) return 3;
    seen.clear();
    auto failed = [&](const std::wstring& link) { return !opener(link); };
    if (smartassist::OpenWhatsAppDraft(web, true, failed) || seen != Links{desktop, web}) return 4;
    seen.clear();
    if (smartassist::OpenWhatsAppDraft(web + L"&other=1", true, opener) || !seen.empty()) return 5;
    if (smartassist::OpenWhatsAppDraft(desktop, false, opener) || !seen.empty()) return 6;
}
