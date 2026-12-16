// SPDX-License-Identifier: MIT
#include "../backup_oauth.h"
#include <string>

using smartassist::IsDriveOAuthLink;
static_assert(IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?scope=openid+email&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A1234"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com.example.invalid/o/oauth2/v2/auth?a=b"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com@elsewhere.invalid/o/oauth2/v2/auth?a=b"));
static_assert(!IsDriveOAuthLink(L"http://accounts.google.com/o/oauth2/v2/auth?a=b"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?a=b\n"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?a=b#url"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?a=%2"));
static_assert(!IsDriveOAuthLink(L"https://accounts.google.com/o/oauth2/v2/auth?a=%ZZ"));

int main() {
    const auto prefix = std::wstring(smartassist::kDriveOAuthPrefix) + L"state=";
    return IsDriveOAuthLink(prefix + std::wstring(800, L'x')) &&
           !IsDriveOAuthLink(prefix + std::wstring(4096, L'x')) ? 0 : 1;
}
