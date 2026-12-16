// SPDX-License-Identifier: MIT
#pragma once
#include <string_view>

namespace smartassist {
inline constexpr std::wstring_view kDriveOAuthPrefix =
    L"https://accounts.google.com/o/oauth2/v2/auth?";

// Google consent URLs contain encoded scopes and PKCE parameters. Keep the
// larger allowance isolated from the general external-link and server parsers.
constexpr bool IsDriveOAuthLink(std::wstring_view url) {
    if (url.size() > 4096 || url.size() <= kDriveOAuthPrefix.size() ||
        url.substr(0, kDriveOAuthPrefix.size()) != kDriveOAuthPrefix) return false;
    url.remove_prefix(kDriveOAuthPrefix.size());
    constexpr std::wstring_view plain =
        L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~*+=&";
    constexpr std::wstring_view hex = L"0123456789ABCDEFabcdef";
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
}  // namespace smartassist
