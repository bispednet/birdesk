// SPDX-License-Identifier: MIT
// Included inside the SmartAssist desktop host namespace.
namespace manual {
constexpr std::wstring_view prefix = L"smartassist:help:";
constexpr wchar_t italian[] = L"https://rd.bisped.net/manuale/";
constexpr wchar_t english[] = L"https://rd.bisped.net/manual/";

// The workspace supplies a language and a chapter ID, never a URL or query.
std::wstring destination(std::wstring_view request) {
    if (request.substr(0, prefix.size()) != prefix) return {};
    request.remove_prefix(prefix.size());
    const auto language = request.substr(0, 3);
    if (language != L"it:" && language != L"en:") return {};
    const auto topic = request.substr(3);
    if (topic.empty() || topic.size() > 64 || topic.front() < L'a' || topic.front() > L'z' ||
        topic.back() == L'-' || topic.find(L"--") != topic.npos ||
        topic.find_first_not_of(L"abcdefghijklmnopqrstuvwxyz0123456789-") != topic.npos) return {};
    std::wstring url(language == L"en:" ? english : italian);
    if (topic != L"home") url.append(L"#").append(topic);
    return url;
}

void launch(const wchar_t* url) {
    ShellExecuteW(g_hwndMain, L"open", url, nullptr, nullptr, SW_SHOWNORMAL);
}

void message(ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args,
             std::wstring_view request) {
    // Login and setup use the same configured document before session-active.
    const auto url = destination(request);
    if (url.empty() || !IsWorkspacePage(sender)) return;
    LPWSTR source = nullptr, json = nullptr;
    // The protocol is plain ASCII. Match the entire JSON string too, since
    // TryGetWebMessageAsString alone cannot distinguish an embedded NUL.
    const bool valid = SUCCEEDED(args->get_Source(&source)) && source &&
        easyfatt::workspace(source, g_cfg.targetUrl) &&
        SUCCEEDED(args->get_WebMessageAsJson(&json)) && json &&
        std::wstring_view(json) == L"\"" + std::wstring(request) + L"\"";
    CoTaskMemFree(source);
    CoTaskMemFree(json);
    if (valid) launch(url.c_str());
}

void open() {
    if (!IsWorkspacePage(g_webview)) {
        launch(italian);
        return;
    }
    // Only the workspace knows the active panel. Never pass its URL,
    // selected records or field values to the system browser.
    constexpr wchar_t script[] = LR"js(
        (() => {
            if (typeof window.SmartAssistHelp?.open === 'function') {
                window.SmartAssistHelp.open();
                return true;
            }
            return (window.BirdeskI18n?.get?.() || document.documentElement?.lang) === 'en' ? 'en' : 'it';
        })()
    )js";
    auto done = MakeComCallback<ICoreWebView2ExecuteScriptCompletedHandler, HRESULT, LPCWSTR>(
        [](HRESULT hr, LPCWSTR result) {
            if (!IsWindow(g_hwndMain)) return S_OK;
            if (SUCCEEDED(hr) && result && !wcscmp(result, L"true")) return S_OK;
            launch(SUCCEEDED(hr) && result && !wcscmp(result, L"\"en\"") ? english : italian);
            return S_OK;
        });
    const auto hr = g_webview->ExecuteScript(script, done);
    done->Release();
    if (FAILED(hr)) launch(italian);
}

bool shortcutEnabled() {
    return !g_waitUntil && !g_technician && !updater::confirming &&
        !(GetKeyState(VK_CONTROL) & 0x8000) && !(GetKeyState(VK_MENU) & 0x8000) &&
        !(GetKeyState(VK_SHIFT) & 0x8000) && !(GetKeyState(VK_LWIN) & 0x8000) &&
        !(GetKeyState(VK_RWIN) & 0x8000);
}

HRESULT accelerator(ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* args) {
    UINT key = 0;
    COREWEBVIEW2_KEY_EVENT_KIND kind{};
    if (FAILED(args->get_VirtualKey(&key)) || key != VK_F1 ||
        FAILED(args->get_KeyEventKind(&kind)) || kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN ||
        !shortcutEnabled()) return S_OK;

    // Consume repeats and prevent a second keydown in the DOM. Do not call
    // ExecuteScript until WebView2 returns from this synchronous event.
    COREWEBVIEW2_PHYSICAL_KEY_STATUS status{};
    if (SUCCEEDED(args->get_PhysicalKeyStatus(&status)) &&
        SUCCEEDED(args->put_Handled(TRUE)) && !status.WasKeyDown) {
        PostMessageW(g_hwndMain, WM_APP_MANUAL, 0, 0);
    }
    return S_OK;
}

void bindShortcut() {
    if (!g_controller) return;
    auto handler = MakeComCallback<ICoreWebView2AcceleratorKeyPressedEventHandler,
                                  ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs*>(accelerator);
    EventRegistrationToken token{};
    g_controller->add_AcceleratorKeyPressed(handler, &token);
    handler->Release();
}
}  // namespace manual
