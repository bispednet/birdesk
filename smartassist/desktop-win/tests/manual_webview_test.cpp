// SPDX-License-Identifier: MIT
// Build like recovery_webview_test.cpp and supply a fresh temporary directory.
// Only a virtual host, synthetic keys and a recorder instead of a browser.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <filesystem>
#include <fstream>
#include <vector>

namespace {
std::vector<std::wstring> opened;
bool failed = false;
HINSTANCE WINAPI recordBrowser(HWND, LPCWSTR verb, LPCWSTR url, LPCWSTR params, LPCWSTR, int) {
    if (!verb || wcscmp(verb, L"open") || !url || params) failed = true;
    if (url) opened.emplace_back(url);
    return reinterpret_cast<HINSTANCE>(42);
}
}

#define ShellExecuteW recordBrowser
#include "../main.cpp"
#undef ShellExecuteW

namespace {
#define CHECK(test) do { if (!(test)) { std::fprintf(stderr, "FAIL line %d\n", __LINE__); return 1; } } while (false)

struct Key final : ICoreWebView2AcceleratorKeyPressedEventArgs {
    BOOL handled = FALSE, repeat = FALSE;
    UINT key = VK_F1;
    COREWEBVIEW2_KEY_EVENT_KIND kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID, void**) override { return E_NOINTERFACE; }
    ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
    ULONG STDMETHODCALLTYPE Release() override { return 1; }
    HRESULT STDMETHODCALLTYPE get_KeyEventKind(COREWEBVIEW2_KEY_EVENT_KIND* out) override { *out = kind; return S_OK; }
    HRESULT STDMETHODCALLTYPE get_VirtualKey(UINT* out) override { *out = key; return S_OK; }
    HRESULT STDMETHODCALLTYPE get_KeyEventLParam(INT*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_PhysicalKeyStatus(COREWEBVIEW2_PHYSICAL_KEY_STATUS* status) override {
        status->WasKeyDown = repeat;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE get_Handled(BOOL* out) override { *out = handled; return S_OK; }
    HRESULT STDMETHODCALLTYPE put_Handled(BOOL value) override { handled = value; return S_OK; }
};

bool wait(const std::function<bool()>& condition) {
    const auto end = GetTickCount64() + 10000;
    while (!failed && !condition() && GetTickCount64() < end) {
        MSG m{};
        while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&m);
            DispatchMessageW(&m);
        }
        MsgWaitForMultipleObjects(0, nullptr, FALSE, 10, QS_ALLINPUT);
    }
    return !failed && condition();
}

bool eval(const wchar_t* code) {
    bool done = false, ok = false;
    auto cb = MakeComCallback<ICoreWebView2ExecuteScriptCompletedHandler, HRESULT, LPCWSTR>(
        [&](HRESULT hr, LPCWSTR value) {
            ok = SUCCEEDED(hr) && value && !wcscmp(value, L"true");
            done = true;
            return S_OK;
        });
    const auto hr = g_webview->ExecuteScript(code, cb);
    cb->Release();
    return SUCCEEDED(hr) && wait([&] { return done; }) && ok;
}

LRESULT CALLBACK Window(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_APP_MANUAL || msg == WM_COMMAND || msg == WM_KEYDOWN)
        return MainWndProc(hwnd, msg, w, l);
    return DefWindowProcW(hwnd, msg, w, l);
}

int run(const std::filesystem::path& dir) {
    CHECK(manual::destination(L"smartassist:help:it:home") == L"https://rd.bisped.net/manuale/");
    CHECK(manual::destination(L"smartassist:help:en:rd-2") == L"https://rd.bisped.net/manual/#rd-2");
    for (auto raw : {L"", L"smartassist:help:it", L"smartassist:help:it:", L"smartassist:help:de:home",
                     L"smartassist:help:en:../file", L"smartassist:help:en:https://elsewhere.test/",
                     L"smartassist:help:it:topic?name", L"smartassist:help:it:foo%2f", L"smartassist:help:en:doc#x",
                     L"smartassist:help:it:foo bar", L"smartassist:help:en:0", L"smartassist:help:en:test--foo",
                     L"smartassist:help:IT:home", L"smartassist:help:it:help:", L"smartassist:help:it:help\n"})
        CHECK(manual::destination(raw).empty());
    CHECK(manual::destination(L"smartassist:help:it:" + std::wstring(65, L'a')).empty());

    BuildMainMenu(g_hwndMain);
    CHECK(GetMenuItemID(GetSubMenu(GetMenu(g_hwndMain), 4), 0) == IDM_HELP_MANUAL);
    const auto menu = [] { SendMessageW(g_hwndMain, WM_COMMAND, IDM_HELP_MANUAL, 0); };
    menu();
    CHECK(opened.size() == 1 && opened.back() == manual::italian);
    const auto site = dir / L"site";
    CHECK(std::filesystem::create_directories(site));
    std::ofstream(site / L"index.html") << R"html(
        <html lang="en"><main id="workspace"></main>
        <script>const post = msg => window.chrome.webview.postMessage(msg);</script></html>)html";
    std::filesystem::copy_file(site / L"index.html", site / L"other.html");
    auto create = MakeComCallback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment*>(
        [](HRESULT hr, ICoreWebView2Environment* env) {
            if (FAILED(hr) || !env) { failed = true; return S_OK; }
            auto controller = MakeComCallback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller*>(
                [](HRESULT result, ICoreWebView2Controller* ctrl) {
                    if (FAILED(result) || !ctrl) { failed = true; return S_OK; }
                    g_controller = ctrl;
                    ctrl->AddRef();
                    failed = FAILED(ctrl->get_CoreWebView2(&g_webview)) || !g_webview;
                    return S_OK;
                });
            failed = FAILED(env->CreateCoreWebView2Controller(g_hwndMain, controller));
            controller->Release();
            return S_OK;
        });
    const HRESULT init = CreateCoreWebView2EnvironmentWithOptions(nullptr, (dir / L"profile").c_str(), nullptr, create);
    create->Release();
    CHECK(SUCCEEDED(init) && wait([] { return g_webview != nullptr; }));
    winrt::com_ptr<ICoreWebView2_3> view;
    CHECK(SUCCEEDED(g_webview->QueryInterface(IID_PPV_ARGS(view.put()))));
    CHECK(SUCCEEDED(view->SetVirtualHostNameToFolderMapping(L"counter.test", site.c_str(),
        COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS)));
    SetupWebViewHandlers();
    g_cfg.targetUrl = L"https://counter.test/index.html";
    CHECK(SUCCEEDED(g_webview->Navigate((g_cfg.targetUrl + L"?synthetic=true#local").c_str())));
    CHECK(wait([] { return g_appLoaded; }));
    CHECK(eval((std::wstring(kReceiptPrintHandler) + L"\nwindow.__smartassistHelp === true").c_str()));
    menu();
    CHECK(wait([] { return opened.size() == 2; }) && opened.back() == manual::english);
    CHECK(eval(LR"js(
        let calls = 0;
        window.SmartAssistHelp = {open() { calls++; post('smartassist:help:it:rd-toolbar'); }};
        post('smartassist:help:en:foo\u0000suffix');
        post('smartassist:help:it:foo?x');
        post('smartassist:help:fr:foo');
        true
    )js"));
    menu();
    CHECK(wait([] { return opened.size() == 3; }));
    CHECK(opened.back() == L"https://rd.bisped.net/manuale/#rd-toolbar" && !g_accountActive);

    SendMessageW(g_hwndMain, WM_KEYDOWN, VK_F1, 0);
    SendMessageW(g_hwndMain, WM_KEYDOWN, VK_F1, 1L << 30);
    CHECK(wait([] { return opened.size() == 4; }));
    Key first, repeat, other, release;
    repeat.repeat = TRUE;
    other.key = VK_F2;
    release.kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP;
    for (auto* e : {&first, &repeat, &other, &release}) manual::accelerator(g_controller, e);
    CHECK(first.handled && repeat.handled && !other.handled && !release.handled);
    CHECK(wait([] { return opened.size() == 5; }));
    CHECK(eval(L"calls === 3"));

    g_technician = g_hwndMain; // Synthetic dock, never launch Technician.
    Key remote;
    manual::accelerator(g_controller, &remote);
    CHECK(!remote.handled);
    SendMessageW(g_hwndMain, WM_KEYDOWN, VK_F1, 0);
    CHECK(eval(L"calls === 3"));
    menu();
    CHECK(wait([] { return opened.size() == 6; }) && g_technician == g_hwndMain);
    g_technician = nullptr;
    CHECK(eval(L"post('smartassist:help:en:home');true"));
    CHECK(wait([] { return opened.size() == 7; }) && opened.back() == manual::english);

    // Same origin but different document must not be allowed to trigger the bridge.
    g_appLoaded = false;
    CHECK(SUCCEEDED(g_webview->Navigate(L"https://counter.test/other.html")));
    CHECK(wait([] { return g_appLoaded; }));
    CHECK(eval(L"post('smartassist:help:it:rd-toolbar');true"));
    CHECK(eval(L"true"));
    CHECK(opened.size() == 7);
    menu();
    CHECK(opened.size() == 8 && opened.back() == manual::italian);
    std::puts("PASS WebView2 manual: menu, F1, dock, language, startup, origin and exact messages.");
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    CHECK(argc == 2 && !std::filesystem::exists(argv[1]));
    CHECK(SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)));
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = Window;
    wc.lpszClassName = L"SmartAssistManualTest";
    CHECK(RegisterClassW(&wc));
    g_hwndMain = CreateWindowExW(0, wc.lpszClassName, L"Test", WS_OVERLAPPEDWINDOW,
        0, 0, 900, 600, nullptr, nullptr, wc.hInstance, nullptr);
    CHECK(g_hwndMain);
    const int result = run(argv[1]);
    if (g_controller) { g_controller->Close(); g_controller->Release(); }
    if (g_webview) g_webview->Release();
    DestroyWindow(g_hwndMain);
    CoUninitialize();
    return result;
}
