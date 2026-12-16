// SPDX-License-Identifier: MIT
// Included in the desktop host namespace. The worker touches only Winspool.
// WebView2 stays on its UI thread, including all callbacks and job transitions.
namespace receipt {
namespace api = smartassist::a4;
constexpr UINT_PTR probeTimer = 7501;
using Submit = HRESULT (*)(ICoreWebView2_16*, ICoreWebView2PrintSettings*, ICoreWebView2PrintCompletedHandler*);

struct Job {
    api::Request request;
    ULONGLONG deadline = GetTickCount64() + 10000;
    api::Probe result;
    std::atomic<bool> ready{false};
    bool probing = true;
    Submit submit = nullptr;
};
std::shared_ptr<Job> job;

void reset() {
    if (job && g_hwndMain) KillTimer(g_hwndMain, probeTimer);
    job.reset();
}

void complete(const std::shared_ptr<Job>& current, const wchar_t* status) {
    if (job != current) return;
    if (IsActiveWorkspace(g_webview)) {
        const auto json = api::reply(current->request, status, current->result.printers);
        g_webview->PostWebMessageAsJson(json.c_str());
    }
    reset();
}

HRESULT print(ICoreWebView2_16* view, ICoreWebView2PrintSettings* settings, ICoreWebView2PrintCompletedHandler* done) {
    return view->Print(settings, done);
}

void dispatch(const std::shared_ptr<Job>& current) {
    winrt::com_ptr<ICoreWebView2_16> view;
    winrt::com_ptr<ICoreWebView2Environment> env;
    winrt::com_ptr<ICoreWebView2Environment6> factory;
    winrt::com_ptr<ICoreWebView2PrintSettings> settings;
    winrt::com_ptr<ICoreWebView2PrintSettings2> target;
    if (FAILED(g_webview->QueryInterface(IID_PPV_ARGS(view.put()))) ||
        FAILED(view->get_Environment(env.put())) || !env ||
        FAILED(env->QueryInterface(IID_PPV_ARGS(factory.put()))) ||
        FAILED(factory->CreatePrintSettings(settings.put())) || !settings ||
        FAILED(settings->QueryInterface(IID_PPV_ARGS(target.put())))) {
        complete(current, L"unsupported");
        return;
    }
    // CSS @page also specifies portrait A4 with an 8 mm margin. WebView2
    // uses inches. Never let a blank printer name pick the Windows default.
    constexpr double mm = 1.0 / 25.4, margin = 8.0 * mm;
    const auto& name = current->request.printer;
    if (!api::allowedName(name) || FAILED(target->put_PrinterName(name.c_str())) ||
        FAILED(target->put_MediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM)) ||
        FAILED(settings->put_PageWidth(210.0 * mm)) || FAILED(settings->put_PageHeight(297.0 * mm)) ||
        FAILED(settings->put_Orientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)) ||
        FAILED(settings->put_MarginTop(margin)) || FAILED(settings->put_MarginBottom(margin)) ||
        FAILED(settings->put_MarginLeft(margin)) || FAILED(settings->put_MarginRight(margin)) ||
        FAILED(settings->put_ShouldPrintBackgrounds(TRUE)) || FAILED(settings->put_ShouldPrintHeaderAndFooter(FALSE)) ||
        FAILED(target->put_Copies(1)) || FAILED(target->put_PagesPerSide(1)) ||
        FAILED(target->put_Duplex(COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED))) {
        complete(current, L"error");
        return;
    }
    auto done = MakeComCallback<ICoreWebView2PrintCompletedHandler, HRESULT, COREWEBVIEW2_PRINT_STATUS>(
        [current](HRESULT hr, COREWEBVIEW2_PRINT_STATUS status) {
            if (hr == S_OK && status == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) complete(current, L"ok");
            else if (hr == S_OK && status == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) complete(current, L"unavailable");
            else complete(current, hr == E_ABORT ? L"busy" : L"error");
            return S_OK;
        });
    const auto hr = current->submit(view.get(), settings.get(), done);
    done->Release();
    if (FAILED(hr)) complete(current, hr == E_ABORT ? L"busy" : L"error");
}

void poll() {
    const auto current = job;
    if (!current || !IsActiveWorkspace(g_webview)) { reset(); return; }
    if (!current->probing) return; // KillTimer does not remove a queued WM_TIMER.
    if (GetTickCount64() >= current->deadline) {
        // A driver may be blocked. Never hand a late result to another job.
        g_webview->PostWebMessageAsJson(api::reply(current->request, L"unavailable").c_str());
        reset();
        return;
    }
    if (!current->ready.load()) return;
    current->probing = false;
    KillTimer(g_hwndMain, probeTimer);
    if (!current->request.print || wcscmp(current->result.status, L"ok") != 0) {
        complete(current, current->result.status);
        return;
    }
    // The operator may have closed the dialog, opened another ticket, or
    // logged out while the spooler was checking an installed network queue.
    const std::wstring script = LR"js((() => {
        const ws = document.getElementById('workspace');
        const modal = ws?.querySelector('#doubleReceiptModal.active');
        return !!ws && !ws.hidden && !!modal &&
          modal.querySelectorAll('#doubleReceiptContent .receipt-half').length === 2 &&
          modal.dataset.a4Request === ')js" + current->request.id + L"'; })()";
    auto checked = MakeComCallback<ICoreWebView2ExecuteScriptCompletedHandler, HRESULT, LPCWSTR>(
        [current](HRESULT hr, LPCWSTR value) {
            if (job != current) return S_OK;
            if (FAILED(hr) || !value || wcscmp(value, L"true") || !IsActiveWorkspace(g_webview))
                complete(current, L"error");
            else dispatch(current);
            return S_OK;
        });
    const auto hr = g_webview->ExecuteScript(script.c_str(), checked);
    checked->Release();
    if (FAILED(hr)) complete(current, L"error");
}

void handle(std::wstring_view raw, api::Probe (*lookup)(const api::Request&), Submit submit) {
    api::Request request;
    if (!api::parse(raw, request)) return;
    if (job) {
        g_webview->PostWebMessageAsJson(api::reply(request, L"busy").c_str());
        return;
    }
    winrt::com_ptr<ICoreWebView2_16> view;
    if (FAILED(g_webview->QueryInterface(IID_PPV_ARGS(view.put())))) {
        g_webview->PostWebMessageAsJson(api::reply(request, L"unsupported").c_str());
        return;
    }
    const auto current = std::make_shared<Job>();
    current->request = std::move(request);
    current->submit = submit;
    job = current;
    if (!SetTimer(g_hwndMain, probeTimer, 75, nullptr)) { complete(current, L"error"); return; }
    try {
        std::thread([current, lookup]() {
            try { current->result = lookup(current->request); }
            catch (...) { current->result = {}; }
            current->ready.store(true);
        }).detach();
    } catch (...) {
        complete(current, L"error");
    }
}

void message(std::wstring_view raw) {
    handle(raw, api::probe, print);
}
} // namespace receipt
