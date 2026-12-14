// SPDX-License-Identifier: MIT
#pragma once
#include <string>
#include <string_view>

namespace smartassist {
inline constexpr std::wstring_view kWhatsAppPrefix = L"https://wa.me/";

// Only this specific, percent-encoded chat link may exceed the ordinary URL
// limit. Never interpret text as additional arguments or another URL.
constexpr bool IsWhatsAppChat(std::wstring_view url) {
    if (url.size() > 2000 || url.substr(0, kWhatsAppPrefix.size()) != kWhatsAppPrefix)
        return false;
    url.remove_prefix(kWhatsAppPrefix.size());
    const auto digits = url.find_first_not_of(L"0123456789");
    if (digits < 7 || digits > 15 || url.front() == L'0' || url.substr(digits, 6) != L"?text=")
        return false;
    url.remove_prefix(digits + 6);
    if (url.empty()) return false;
    constexpr std::wstring_view hex = L"0123456789abcdefABCDEF";
    constexpr std::wstring_view plain =
        L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()";
    for (size_t i = 0; i < url.size(); ++i) {
        if (url[i] != L'%') {
            if (plain.find(url[i]) == std::wstring_view::npos) return false;
        } else {
            if (i + 2 >= url.size() || hex.find(url[i + 1]) == std::wstring_view::npos ||
                hex.find(url[i + 2]) == std::wstring_view::npos) return false;
            i += 2;
        }
    }
    return true;
}

// Keep the encoded text intact when switching from wa.me to the desktop
// protocol. An accepted draft must never be opened a second time.
template <typename Open>
bool OpenWhatsAppDraft(const std::wstring& url, bool desktopAvailable, Open open) {
    if (!IsWhatsAppChat(url)) return false;
    if (desktopAvailable) {
        const auto query = url.find(L'?');
        std::wstring desktop = L"whatsapp://send?phone=";
        desktop.append(url, kWhatsAppPrefix.size(), query - kWhatsAppPrefix.size());
        desktop += L'&';
        desktop.append(url, query + 1);
        if (open(desktop)) return true;
    }
    return open(url);
}
}  // namespace smartassist
