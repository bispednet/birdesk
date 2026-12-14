// SPDX-License-Identifier: MIT
// C++17 compile-time checks only. These tests never open a browser.
#include "../whatsapp_url.h"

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
