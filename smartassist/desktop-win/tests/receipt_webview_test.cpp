// SPDX-License-Identifier: MIT
// Build like recovery_webview_test.cpp. Pass a new temporary directory.
// Uses a hidden WebView2 with a synthetic local page and injected recorders.
// No Windows printer enumeration, printer driver or print API is invoked.
#include "../main.cpp"
#include <filesystem>
#include <fstream>

namespace {
namespace api = smartassist::a4;
constexpr auto queueName = L"Prova: Città";
int submitted = 0, requests = 0;
bool failed = false;

#define CHECK(test) do { if (!(test)) { std::fprintf(stderr, "FAIL line %d\n", __LINE__); return 1; } } while (false)

api::Probe probe(const api::Request& request) {
    if (!request.print) return {L"ok", {queueName, LR"(\\demo\A4 "Ufficio")"}};
    return {request.printer == queueName ? L"ok" : L"unavailable", {}};
}

HRESULT submit(ICoreWebView2_16*, ICoreWebView2PrintSettings* settings, ICoreWebView2PrintCompletedHandler* done) {
    winrt::com_ptr<ICoreWebView2PrintSettings2> target;
    double width = 0, height = 0, margin = 0;
    int copies = 0;
    LPWSTR printer = nullptr;
    COREWEBVIEW2_PRINT_MEDIA_SIZE paper{};
    failed = FAILED(settings->QueryInterface(IID_PPV_ARGS(target.put()))) ||
        FAILED(target->get_PrinterName(&printer)) || !printer || wcscmp(printer, queueName) ||
        FAILED(target->get_Copies(&copies)) || copies != 1 ||
        FAILED(target->get_MediaSize(&paper)) || paper != COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM ||
        FAILED(settings->get_PageHeight(&height)) || std::abs(height * 25.4 - 297) > 0.01 ||
        FAILED(settings->get_PageWidth(&width)) || std::abs(width * 25.4 - 210) > 0.01 ||
        FAILED(settings->get_MarginLeft(&margin)) || std::abs(margin * 25.4 - 8) > 0.01;
    CoTaskMemFree(printer);
    ++submitted;
    return done->Invoke(S_OK, submitted == 1 ? COREWEBVIEW2_PRINT_STATUS_SUCCEEDED :
                                               COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE);
}

void record(std::wstring_view raw) {
    ++requests;
    receipt::handle(raw, probe, submit);
}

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
    if (msg == WM_TIMER && w == receipt::probeTimer) { receipt::poll(); return 0; }
    return DefWindowProcW(hwnd, msg, w, l);
}

int run(const std::filesystem::path& dir) {
    api::Request req;
    CHECK(!api::parse(L"smartassist-a4:print:abc", req));
    CHECK(!api::parse(L"smartassist-a4:list:demo:more", req));
    CHECK(!api::parse(L"smartassist-a4:print:bad'id:Demo", req));
    CHECK(!api::parse(L"smartassist-a4:list:" + std::wstring(49, L'a'), req));
    CHECK(api::parse(L"smartassist-a4:print:abc:Prova: Città", req) && req.printer == queueName);
    CHECK(api::allowedName(queueName));
    for (auto v : {L"", L" ", L"PDF", L"Fax", L"XPS", L"QL-570", L"abc\n", L"Epson FP-81 II RT"})
        CHECK(!api::allowedName(v));
    PRINTER_INFO_2W q{};
    wchar_t driver[] = L"Demo A4", port[] = L"USB123", file[] = L"PORTPROMPT:";
    q.pDriverName = driver;
    q.pPortName = port;
    CHECK(api::supportedQueue(q));
    q.Status = PRINTER_STATUS_OFFLINE;
    CHECK(!api::supportedQueue(q));
    q.Status = 0;
    q.pPortName = file;
    CHECK(!api::supportedQueue(q));

    const auto site = dir / L"site";
    CHECK(std::filesystem::create_directories(site));
    std::ofstream(site / L"index.html") << R"html(
        <main id="workspace"><div id="doubleReceiptModal" class="active" data-a4-request="p1">
          <div id="doubleReceiptContent"><div class="receipt-half"></div><div class="receipt-half"></div></div>
        </div></main>
        <script>
        const replies = {};
        chrome.webview.addEventListener('message', e => { if (e.data.type === 'smartassist-a4') replies[e.data.id] = e.data; });
        const send = msg => chrome.webview.postMessage('smartassist-a4:' + msg);
        const physical = id => send('print:' + id + ':Prova: Citt\u00E0');
        const session = status => chrome.webview.postMessage(JSON.stringify({type:'session-' + status}));
        const modal = document.querySelector('#doubleReceiptModal');
        </script>)html";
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
    SetupWebViewHandlers(HandleRecoveryCommand, record);
    g_cfg.targetUrl = L"https://counter.test/index.html";
    CHECK(SUCCEEDED(g_webview->Navigate(g_cfg.targetUrl.c_str())));
    CHECK(wait([] { return g_appLoaded; }));
    CHECK(eval((std::wstring(kReceiptPrintHandler) + L"\nwindow.__smartassistA4 === true").c_str()));
    CHECK(eval(LR"js((() => {
        let manual=0, fallback=0;
        window.print=()=>fallback++;
        window.SmartAssistPrint={printPreview:()=>manual++};
        window.dispatchEvent(new Event('smartassist-print-receipt'));
        const key = new KeyboardEvent('keydown', {key:'P', ctrlKey:true, cancelable:true});
        window.dispatchEvent(key);
        delete window.SmartAssistPrint;
        window.dispatchEvent(new Event('smartassist-print-receipt'));
        return manual===2 && fallback===1 && key.defaultPrevented;
    })())js"));
    CHECK(eval(L"send('list:before'); session('active'); true"));
    CHECK(wait([] { return g_accountActive; }) && !requests);
    CHECK(eval(L"send('list:abc'); true"));
    CHECK(wait([] { return requests == 1 && !receipt::job; }));
    CHECK(eval(LR"js(replies.abc?.status==='ok' && replies.abc.printers[1]==='\\\\demo\\A4 "Ufficio"')js"));
    CHECK(eval(L"physical('p1'); physical('p2'); true"));
    CHECK(wait([] { return requests == 3 && !receipt::job; }));
    CHECK(submitted == 1 && eval(L"replies.p1?.status==='ok' && replies.p2?.status==='busy'"));
    CHECK(eval(L"physical('wrongId'); true"));
    CHECK(wait([] { return requests == 4 && !receipt::job; }));
    CHECK(submitted == 1 && eval(L"replies.wrongId?.status==='error'"));
    CHECK(eval(L"send('print:missing:unknown'); true"));
    CHECK(wait([] { return requests == 5 && !receipt::job; }));
    CHECK(submitted == 1 && eval(L"replies.missing?.status==='unavailable'"));
    CHECK(eval(L"modal.dataset.a4Request='p3';physical('p3');true"));
    CHECK(wait([] { return requests == 6 && !receipt::job; }));
    CHECK(submitted == 2 && eval(L"replies.p3?.status==='unavailable'"));
    CHECK(eval(L"modal.classList.remove('active'); physical('p3'); true"));
    CHECK(wait([] { return requests == 7 && !receipt::job; }));
    CHECK(submitted == 2 && eval(L"replies.p3?.status==='error'"));
    CHECK(eval(L"modal.classList.add('active');physical('p3');session('ended');true"));
    CHECK(wait([] { return requests == 8 && !g_accountActive && !receipt::job; }));
    CHECK(submitted == 2);
    std::puts("PASS WebView2: synthetic queues, A4, session, receipt, duplicates and callback status. No actual printing.");
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    CHECK(argc == 2 && !std::filesystem::exists(argv[1]));
    CHECK(SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)));
    WNDCLASSW wc{};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpfnWndProc = Window;
    wc.lpszClassName = L"SmartAssistFakeA4";
    CHECK(RegisterClassW(&wc));
    g_hwndMain = CreateWindowExW(0, wc.lpszClassName, L"Test", WS_OVERLAPPEDWINDOW,
        0, 0, 900, 600, nullptr, nullptr, wc.hInstance, nullptr);
    CHECK(g_hwndMain);
    const int result = run(argv[1]);
    receipt::reset();
    if (g_controller) { g_controller->Close(); g_controller->Release(); }
    if (g_webview) g_webview->Release();
    DestroyWindow(g_hwndMain);
    CoUninitialize();
    return result;
}
