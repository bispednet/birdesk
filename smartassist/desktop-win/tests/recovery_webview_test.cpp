// SPDX-License-Identifier: MIT
// Compile as a console test with the desktop host's WebView2 include path
// and libraries. Pass a new temporary WebView2 profile directory. This uses
// only in-memory documents and substitutes a recorder for the service actions.
#include "../main.cpp"

namespace {
int received = 0;
RecoveryCommand last{};
bool ready = false;
bool failed = false;

void Record(RecoveryCommand command) {
    last = command;
    ++received;
    g_webview->PostWebMessageAsString(L"service-dialog");
}

bool WaitFor(const std::function<bool()>& condition, int timeout = 10000) {
    const auto deadline = GetTickCount64() + timeout;
    while (!failed && !condition() && GetTickCount64() < deadline) {
        MSG msg{};
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 10, QS_ALLINPUT);
    }
    return !failed && condition();
}

bool Evaluate(const wchar_t* js) {
    bool done = false;
    bool result = false;
    const HRESULT hr = g_webview->ExecuteScript(js,
        MakeComCallback<ICoreWebView2ExecuteScriptCompletedHandler, HRESULT, LPCWSTR>(
            [&](HRESULT status, LPCWSTR json) {
                result = SUCCEEDED(status) && json && wcscmp(json, L"true") == 0;
                done = true;
                return S_OK;
            }));
    return SUCCEEDED(hr) && WaitFor([&] { return done; }) && result;
}

#define CHECK(expr) do { if (!(expr)) { std::fprintf(stderr, "FAIL line %d\n", __LINE__); return 1; } } while (false)

int Run(HWND hwnd, const wchar_t* profile) {
    CHECK(SUCCEEDED(CreateCoreWebView2EnvironmentWithOptions(nullptr, profile, nullptr,
        MakeComCallback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment*>(
            [hwnd](HRESULT hr, ICoreWebView2Environment* env) {
                if (FAILED(hr) || !env) { failed = true; return S_OK; }
                failed = FAILED(env->CreateCoreWebView2Controller(hwnd,
                    MakeComCallback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller*>(
                        [](HRESULT status, ICoreWebView2Controller* ctrl) {
                            if (FAILED(status) || !ctrl) { failed = true; return S_OK; }
                            g_controller = ctrl;
                            ctrl->AddRef();
                            failed = FAILED(ctrl->get_CoreWebView2(&g_webview)) || !g_webview;
                            return S_OK;
                        })));
                return S_OK;
            }))));
    CHECK(WaitFor([] { return g_webview != nullptr; }));
    SetupWebViewHandlers(Record);
    EventRegistrationToken token{};
    CHECK(SUCCEEDED(g_webview->add_NavigationCompleted(
        MakeComCallback<ICoreWebView2NavigationCompletedEventHandler, ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs*>(
            [](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* args) {
                BOOL success = FALSE;
                args->get_IsSuccess(&success);
                failed = !success;
                ready = true;
                return S_OK;
            }), &token)));
    g_recoveryId = L"synthetic";
    const auto html = RecoveryPage({ServiceStateKind::Stopped, L"Fermo"}, L"Prova ripristino", g_recoveryId);
    CHECK(SUCCEEDED(g_webview->NavigateToString(html.c_str())));
    CHECK(WaitFor([] { return ready; }));
    CHECK(!IsTrustedSmartAssistOrigin(g_webview));
    CHECK(Evaluate(L"location.href==='about:blank' && !document.getElementById('btnStart').hidden"));
    CHECK(Evaluate(L"['wrong:start','synthetic:stop','synthetic:restart'].forEach(x=>chrome.webview.postMessage('recovery:'+x)); true"));
    CHECK(Evaluate(L"document.getElementById('btnStart').click(); document.getElementById('btnStart').disabled"));
    CHECK(WaitFor([] { return received == 1; }) && last == RecoveryCommand::Start);
    CHECK(Evaluate(L"document.getElementById('btnRetry').click(); document.getElementById('btnRetry').disabled"));
    CHECK(WaitFor([] { return received == 2; }) && last == RecoveryCommand::Retry);
    CHECK(Evaluate(L"document.getElementById('btnMgr').click(); document.getElementById('btnMgr').disabled"));
    CHECK(WaitFor([] { return received == 3; }) && last == RecoveryCommand::Dialog);
    g_recoveryId.clear();
    CHECK(Evaluate(L"document.getElementById('btnStart').click(); document.getElementById('btnStart').disabled"));
    // Chromium may batch timers in an invisible test window.
    CHECK(!WaitFor([] { return received != 3; }, 6500));
    CHECK(Evaluate(L"!document.querySelector('button:disabled') && document.getElementById('feedback').textContent.includes('senza risposta')"));
    std::puts("PASS WebView2: Start, Retry, Manager, rejected stale and forbidden commands, timeout and retry.");
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    CHECK(argc == 2 && GetFileAttributesW(argv[1]) == INVALID_FILE_ATTRIBUTES);
    CHECK(SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)));
    g_hwndMain = CreateWindowExW(0, L"STATIC", L"SmartAssist Recovery Test", WS_OVERLAPPEDWINDOW,
        0, 0, 900, 600, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    CHECK(g_hwndMain);
    const int result = Run(g_hwndMain, argv[1]);
    if (g_controller) { g_controller->Close(); g_controller->Release(); }
    if (g_webview) g_webview->Release();
    DestroyWindow(g_hwndMain);
    CoUninitialize();
    return result;
}
