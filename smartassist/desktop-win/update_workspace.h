// SPDX-License-Identifier: MIT
// Included inside the desktop host namespace. Only the UI thread touches the
// workspace, HWNDs, and installer handoff. Workers obtain no WebView references.
namespace updater {
namespace api = smartassist::updates;
constexpr UINT_PTR refreshTimer = 7401;
constexpr UINT_PTR jobTimer = 7402;
constexpr UINT_PTR installTimer = 7403;
constexpr UINT confirmMessage = WM_APP + 18;
constexpr UINT launchMessage = WM_APP + 19;
constexpr UINT installAck = WM_APP + 20;

struct Job {
    api::Release release;
    std::unique_ptr<api::Installer> package;
    api::Result result = api::Result::network;
    std::atomic<int> percent{0};
    std::atomic<bool> done{false};
};

std::shared_ptr<Job> job;
api::Release available;
std::unique_ptr<api::Installer> package;
std::wstring state = L"idle", reason;
int percent = 0;
bool manual = false, hidden = false;
bool confirming = false;
HANDLE setupProcess = nullptr;
DWORD ack = 0;
ULONGLONG guardDeadline = 0;
unsigned guardGeneration = 0;
bool launchAllowed = false;

void publish() {
    if (!IsTrustedSmartAssistOrigin(g_webview)) return;
    const auto visibleState = hidden ? L"idle" : state;
    const auto json = L"{\"type\":\"smartassist-update\",\"current\":\"" +
        JsonEscape(SMARTASSIST_VERSION_WSTR) + L"\",\"version\":\"" + JsonEscape(available.version) +
        L"\",\"state\":\"" + visibleState + L"\",\"percent\":" + std::to_wstring(percent) +
        L",\"reason\":\"" + reason + L"\",\"manual\":" + (manual && !hidden ? L"true}" : L"false}");
    g_webview->PostWebMessageAsJson(json.c_str());
}

void show(const wchar_t* phase, const wchar_t* why = L"") {
    state = phase;
    reason = why;
    publish();
}

void check(bool requested) {
    if (confirming) return;
    if (requested) {
        hidden = false;
        manual = true;
    } else {
        if (hidden || job || package) return;
        manual = false;
    }
    if (job || package) {
        publish();
        return;
    }
    available = {};
    show(L"checking");
    if (!SetTimer(g_hwndMain, jobTimer, 200, nullptr)) { show(L"error", L"busy"); return; }
    try {
        job = std::make_shared<Job>();
        std::thread([pending = job]() {
            try {
                winrt::init_apartment();
                pending->result = api::check(SMARTASSIST_VERSION_WSTR, pending->release);
                winrt::uninit_apartment();
            } catch (...) { pending->result = api::Result::catalog; }
            pending->done = true;
        }).detach();
    } catch (...) {
        job.reset();
        KillTimer(g_hwndMain, jobTimer);
        show(L"error", L"busy");
    }
}

void download() {
    if (hidden || confirming || job || state != L"available") { publish(); return; }
    manual = true;
    percent = 0;
    show(L"downloading");
    const auto local = GetLocalAppDataDir();
    if (local == g_cfg.appDir || !SetTimer(g_hwndMain, jobTimer, 200, nullptr)) {
        show(L"error", L"disk");
        return;
    }
    try {
        job = std::make_shared<Job>();
        job->release = available;
        std::thread([pending = job, local]() {
            try {
                pending->package = std::make_unique<api::Installer>();
                pending->result = api::download(local, pending->release, *pending->package, pending->percent);
            } catch (...) { pending->result = api::Result::disk; }
            pending->done = true;
        }).detach();
    } catch (...) {
        job.reset();
        KillTimer(g_hwndMain, jobTimer);
        show(L"error", L"busy");
    }
}

void poll() {
    if (!job) return;
    if (!job->done) {
        const auto next = job->percent.load();
        if (next != percent) { percent = next; publish(); }
        return;
    }
    KillTimer(g_hwndMain, jobTimer);
    auto done = std::move(job);
    switch (done->result) {
        case api::Result::available:
            available = done->release;
            show(L"available");
            break;
        case api::Result::current: show(L"current"); break;
        case api::Result::ready:
            package = std::move(done->package);
            percent = 100;
            show(L"ready");
            break;
        case api::Result::signature: show(L"error", L"signature"); break;
        case api::Result::network: show(L"error", L"network"); break;
        case api::Result::catalog: show(L"error", L"catalog"); break;
        case api::Result::disk: show(L"error", L"disk"); break;
    }
    // Keep Help usable if the service has failed before loading the workspace.
    if (manual && !hidden && !IsTrustedSmartAssistOrigin(g_webview)) {
        const auto text = state == L"current" ? L"SmartAssist è aggiornato."
            : state == L"available" || state == L"ready"
                ? L"Aggiornamento disponibile. Ripristina il servizio o scarica SmartAssist da rd.bisped.net."
                : L"Verifica non riuscita. Riprova dal menu Aiuto.";
        MessageBoxW(g_hwndMain, text, L"Aggiornamento SmartAssist", MB_OK | MB_ICONINFORMATION);
    }
}

void cancelInstall(const wchar_t* why) {
    KillTimer(g_hwndMain, installTimer);
    ++guardGeneration;
    if (setupProcess) { CloseHandle(setupProcess); setupProcess = nullptr; }
    ack = 0;
    confirming = launchAllowed = false;
    if (!g_hwndSvcDlg) EnableWindow(g_hwndMain, TRUE);
    show(L"ready", why);
}

const wchar_t* blocker() {
    if (g_technician || g_waitUntil || birdesk_dock::FindTechnician()) return L"session";
    if (!g_appLoaded || !IsTrustedSmartAssistOrigin(g_webview) ||
        g_hwndSvcDlg || g_serviceActionBusy || g_probeRunning) return L"busy";
    return nullptr;
}

// Never run a modal prompt or close the WebView inside a WebMessage callback.
void confirm() {
    if (!confirming || state != L"ready" || !package || setupProcess) return;
    if (const auto why = blocker()) { cancelInstall(why); return; }
    auto text = L"Installa SmartAssist " + available.version + L"?\n\n"
        L"Salva il lavoro prima di procedere. SmartAssist si chiuderà quando confermi l’installazione. "
        L"L’archivio e le impostazioni saranno conservati.";
    if (g_cfg.storeMode != L"standalone") {
        text += L"\n\nIl servizio di rete si fermerà temporaneamente anche per le altre postazioni. "
            L"Avvisa i colleghi e verifica che abbiano salvato il lavoro.";
    }
    if (MessageBoxW(g_hwndMain, text.c_str(), L"Aggiornamento SmartAssist",
                    MB_YESNO | MB_DEFBUTTON2 | MB_ICONQUESTION) != IDYES) {
        cancelInstall(L"cancelled");
        return;
    }
    if (const auto why = blocker()) { cancelInstall(why); return; }
    // No new input between the final check for unfinished work and setup.
    EnableWindow(g_hwndMain, FALSE);
    show(L"installing");
    guardDeadline = GetTickCount64() + 10000;
    if (!SetTimer(g_hwndMain, installTimer, 250, nullptr)) { cancelInstall(L"busy"); return; }
    const auto generation = ++guardGeneration;
    auto* response = MakeComCallback<ICoreWebView2ExecuteScriptCompletedHandler, HRESULT, LPCWSTR>(
        [generation](HRESULT status, LPCWSTR value) {
            if (generation == guardGeneration && confirming && !setupProcess) {
                launchAllowed = SUCCEEDED(status) && value && wcscmp(value, L"true") == 0;
                PostMessageW(g_hwndMain, launchMessage, 0, 0);
            }
            return S_OK;
        });
    const auto result = g_webview->ExecuteScript(
        L"window.BirdeskWorkspace?.canInstallUpdate?.() === true", response);
    response->Release();
    if (FAILED(result)) cancelInstall(L"busy");
}

void launch() {
    if (!confirming || setupProcess || state != L"installing") return;
    if (const auto why = blocker()) { cancelInstall(why); return; }
    if (!launchAllowed || !package) { cancelInstall(L"busy"); return; }
    launchAllowed = false;
    if (!api::Installer::matchesPath(package->file, package->path) ||
        BCryptGenRandom(nullptr, reinterpret_cast<BYTE*>(&ack), sizeof(ack), BCRYPT_USE_SYSTEM_PREFERRED_RNG) < 0) {
        cancelInstall(L"installer");
        return;
    }
    ack = (ack & 0x7fffffffu) | 1;
    const auto args = L"/UPDATEONLY=1 /NORESTART /DESKTOPACK=" + std::to_wstring(ack);
    // The setup bootstrap is asInvoker. Let Inno request UAC itself so that
    // RunAsOriginalUser can reopen the desktop under the original user.
    SHELLEXECUTEINFOW info{sizeof(info)};
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
    info.hwnd = g_hwndMain;
    info.lpVerb = L"open";
    info.lpFile = package->path.c_str();
    info.lpDirectory = g_cfg.appDir.c_str();
    info.lpParameters = args.c_str();
    info.nShow = SW_SHOWNORMAL;
    guardDeadline = 0;
    if (!ShellExecuteExW(&info) || !info.hProcess) {
        cancelInstall(GetLastError() == ERROR_CANCELLED ? L"cancelled" : L"installer");
        return;
    }
    setupProcess = info.hProcess;
}

void pollInstall() {
    if (!confirming) return;
    if (!setupProcess) {
        if (guardDeadline && GetTickCount64() >= guardDeadline) cancelInstall(L"busy");
        return;
    }
    if (WaitForSingleObject(setupProcess, 0) == WAIT_TIMEOUT) return;
    DWORD code = 0;
    GetExitCodeProcess(setupProcess, &code);
    cancelInstall(code == 1 || code == 2 || code == ERROR_CANCELLED ? L"cancelled" : L"installer");
}

// Inno acknowledges only from PrepareToInstall, after elevation, confirmation
// and validation of the shop configuration. Until then cancellation leaves
// SmartAssist, its service and any user work untouched.
void acknowledge(WPARAM value) {
    if (!confirming || !setupProcess || !package || !ack || value != ack ||
        WaitForSingleObject(setupProcess, 0) != WAIT_TIMEOUT || blocker()) return;
    package->launched = true;
    CloseHandle(setupProcess);
    setupProcess = nullptr;
    ack = 0;
    confirming = false;
    KillTimer(g_hwndMain, installTimer);
    PostMessageW(g_hwndMain, WM_CLOSE, 0, 0);
}

void message(std::wstring_view action) {
    if (confirming) return;
    if (action == L"status") publish();
    else if (action == L"check") check(true);
    else if (action == L"later") { manual = false; hidden = true; }
    else if (action == L"download") download();
    else if (action == L"install" && package && !hidden && state == L"ready") {
        confirming = true;
        if (!PostMessageW(g_hwndMain, confirmMessage, 0, 0)) cancelInstall(L"busy");
    }
}

}  // namespace updater
