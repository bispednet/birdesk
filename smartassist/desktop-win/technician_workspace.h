// SPDX-License-Identifier: MIT
// Included inside the SmartAssist desktop host namespace.
constexpr UINT_PTR kDockTimer = 7304;
constexpr WORD kReturnToStore = 5601;
constexpr WORD kSeparateTechnician = 5602;
HWND g_technician = nullptr, g_returnButton = nullptr, g_separateButton = nullptr;
ULONGLONG g_waitUntil = 0;
bool g_englishDock = false;

std::wstring BundledTechnician() {
    return g_cfg.appDir + L"\\Birdesk-Technician-Integrated.exe";
}

bool HasTechnician() {
    const auto attrs = GetFileAttributesW(BundledTechnician().c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT));
}

bool OpenBundledTechnician(const std::wstring& uri = {}) {
    if (!HasTechnician()) return false;
    const auto args = L"\"" + uri + L"\"";
    const auto result = ShellExecuteW(g_hwndMain, L"open", BundledTechnician().c_str(),
        uri.empty() ? nullptr : args.c_str(), g_cfg.appDir.c_str(), SW_SHOWNORMAL);
    return reinterpret_cast<INT_PTR>(result) > 32;
}

bool Docked() {
    return g_technician && GetParent(g_technician) == g_hwndMain &&
           GetPropW(g_technician, birdesk_dock::clientTag) == g_technician;
}

void LayoutTechnician() {
    if (!Docked() || IsIconic(g_hwndMain)) return;
    const RECT r = birdesk_dock::WorkspaceRect(g_hwndMain);
    const int space = r.top / 8;
    const int width = (std::min)(static_cast<int>(r.right / 2 - 2*space), static_cast<int>(5*r.top));
    MoveWindow(g_returnButton, space, space, width, r.top-2*space, TRUE);
    MoveWindow(g_separateButton, r.right-width-space, space, width, r.top-2*space, TRUE);
    SetWindowPos(g_technician, HWND_TOP, 0, r.top, r.right, r.bottom - r.top, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
}

void TechnicianStatus(const wchar_t* state) {
    if (!g_webview || !IsTrustedSmartAssistOrigin(g_webview)) return;
    std::wstring json = L"{\"type\":\"technician-state\",\"state\":\"";
    json += state;
    json += L"\"}";
    g_webview->PostWebMessageAsJson(json.c_str());
}

bool RestoreWorkspace(bool separate = false) {
    if (Docked()) {
        DWORD_PTR reply = 0;
        SendMessageTimeoutW(g_technician, birdesk_dock::ReleaseMessage(), reinterpret_cast<WPARAM>(g_hwndMain),
            separate ? 1 : 0, SMTO_ABORTIFHUNG, 3000, &reply);
        if (Docked()) return false; // never destroy an attached client with the host
    }
    const bool active = g_waitUntil || g_technician;
    KillTimer(g_hwndMain, kDockTimer);
    RemovePropW(g_hwndMain, birdesk_dock::requestTag);
    g_waitUntil = 0;
    g_technician = nullptr;
    if (g_returnButton) ShowWindow(g_returnButton, SW_HIDE);
    if (g_separateButton) ShowWindow(g_separateButton, SW_HIDE);
    if (active && g_controller) {
        g_controller->put_IsVisible(TRUE);
        if (!separate) g_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        TechnicianStatus(L"returned");
    }
    return true;
}

HWND WorkspaceButton(WORD id) {
    HWND h = CreateWindowExW(0, L"BUTTON", nullptr, WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
        0, 0, 1, 1, g_hwndMain, reinterpret_cast<HMENU>(static_cast<UINT_PTR>(id)), GetModuleHandleW(nullptr), nullptr);
    if (h && g_uiFont) SendMessageW(h, WM_SETFONT, reinterpret_cast<WPARAM>(g_uiFont), FALSE);
    return h;
}

void CheckTechnician() {
    if (g_technician) {
        if (!Docked() || (!IsIconic(g_hwndMain) && (!IsWindowVisible(g_technician) || IsIconic(g_technician))))
            RestoreWorkspace();
        return;
    }
    if (!g_waitUntil) return;
    if (!g_controller || !IsTrustedSmartAssistOrigin(g_webview)) {
        RestoreWorkspace();
        return;
    }
    HWND home = birdesk_dock::FindTechnician();
    if (home && GetPropW(home, birdesk_dock::clientTag) == home &&
        (IsWindowVisible(home) || GetTickCount64() >= g_waitUntil - 17000)) {
        if (!g_returnButton) g_returnButton = WorkspaceButton(kReturnToStore);
        if (!g_separateButton) g_separateButton = WorkspaceButton(kSeparateTechnician);
        DWORD_PTR reply = 0;
        if (g_returnButton && g_separateButton && SetPropW(g_hwndMain, birdesk_dock::requestTag, home)) {
            SendMessageTimeoutW(home, birdesk_dock::DockMessage(), reinterpret_cast<WPARAM>(g_hwndMain), 0,
                SMTO_ABORTIFHUNG, 3000, &reply);
            RemovePropW(g_hwndMain, birdesk_dock::requestTag);
        }
        if (GetParent(home) == g_hwndMain) {
            g_waitUntil = 0;
            g_technician = home;
            g_controller->put_IsVisible(FALSE);
            SetWindowTextW(g_returnButton, g_englishDock ? L"\u2190 Back to SmartAssist" : L"\u2190 Torna a SmartAssist");
            SetWindowTextW(g_separateButton, g_englishDock ? L"Open in separate window" : L"Apri in finestra separata");
            ShowWindow(g_returnButton, SW_SHOWNA);
            ShowWindow(g_separateButton, SW_SHOWNA);
            LayoutTechnician();
            SetForegroundWindow(g_hwndMain);
            TechnicianStatus(L"embedded");
            return;
        }
        RestoreWorkspace();
        TechnicianStatus(L"separate");
        return;
    }
    if (GetTickCount64() >= g_waitUntil) {
        RestoreWorkspace();
        TechnicianStatus(L"unavailable");
    }
}

void ShowTechnician(bool english) {
    if (g_waitUntil || Docked() || !g_appLoaded || !IsTrustedSmartAssistOrigin(g_webview)) return;
    g_englishDock = english;
    HWND home = birdesk_dock::FindTechnician();
    if (!home && FindWindowW(birdesk_dock::runnerClass, L"birdesk")) {
        // A legacy copy or Lite owns the singleton. Never take over that window.
        TechnicianStatus(L"other-edition");
        return;
    }
    if (!home && !OpenBundledTechnician()) {
        TechnicianStatus(L"unavailable");
        return;
    }
    g_waitUntil = GetTickCount64() + 20000;
    SetTimer(g_hwndMain, kDockTimer, 250, nullptr);
    TechnicianStatus(L"opening");
    CheckTechnician();
}
