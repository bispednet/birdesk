// SPDX-License-Identifier: MIT
// Cooperative Windows UI protocol. Only the local Technician HOME window
// participates. Remote sessions, transfers and dialogs keep their own windows.
#pragma once
#include <windows.h>
#include <shlobj.h>
#include <string>

namespace birdesk_dock {
constexpr wchar_t hostClass[] = L"BirdeskSmartAssistMainWindow";
constexpr wchar_t runnerClass[] = L"FLUTTER_RUNNER_WIN32_WINDOW";
constexpr wchar_t clientTag[] = L"Birdesk.Technician.Workspace.v1";
constexpr wchar_t requestTag[] = L"Birdesk.SmartAssist.Workspace.v1";
inline UINT DockMessage() { static const UINT msg = RegisterWindowMessageW(L"Birdesk.Technician.Attach.v1"); return msg; }
inline UINT ReleaseMessage() { static const UINT msg = RegisterWindowMessageW(L"Birdesk.Technician.Detach.v1"); return msg; }
inline UINT ReturnMessage() { static const UINT msg = RegisterWindowMessageW(L"Birdesk.SmartAssist.Return.v1"); return msg; }
inline HWND FindTechnician(HWND parent = nullptr) {
    HWND h = nullptr;
    while ((h = FindWindowExW(parent, h, runnerClass, nullptr)) != nullptr) {
        if (GetPropW(h, clientTag)) return h;
    }
    return nullptr;
}
inline HWND FindDocked() {
    HWND owner = FindWindowW(hostClass, nullptr);
    return owner ? FindTechnician(owner) : nullptr;
}
inline int HeaderHeight(HWND host) {
    return MulDiv(48, static_cast<int>(GetDpiForWindow(host)), 96);
}
inline RECT WorkspaceRect(HWND host) {
    RECT rect{};
    GetClientRect(host, &rect);
    rect.top = HeaderHeight(host);
    if (rect.bottom < rect.top) rect.bottom = rect.top;
    return rect;
}
inline bool IsHost(HWND host, HWND client) {
    if (!host || FindWindowW(hostClass, nullptr) != host || GetPropW(host, requestTag) != client) return false;
    DWORD pid = 0;
    GetWindowThreadProcessId(host, &pid);
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t image[MAX_PATH]{}, folder[MAX_PATH]{};
    DWORD length = MAX_PATH;
    const bool found = QueryFullProcessImageNameW(process, 0, image, &length) != 0;
    CloseHandle(process);
    if (!found || FAILED(SHGetFolderPathW(nullptr, CSIDL_PROGRAM_FILES, nullptr, SHGFP_TYPE_CURRENT, folder))) return false;
    const std::wstring expected = std::wstring(folder) + L"\\Birdesk\\SmartAssist\\SmartAssist.exe";
    return _wcsicmp(image, expected.c_str()) == 0;
}

// These operations run in the participating Flutter UI thread, never by
// reparenting a third party's window from the outside.
struct HomeWindow {
    HWND owner = nullptr;
    LONG_PTR style = 0;
    LONG_PTR extended = 0;
    WINDOWPLACEMENT saved{};

    bool Attach(HWND hwnd, HWND host) {
        if (owner || GetParent(hwnd) || !IsWindow(host)) return false;
        saved.length = sizeof(saved);
        if (!GetWindowPlacement(hwnd, &saved)) return false;
        if (IsIconic(hwnd) || IsZoomed(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        extended = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        const auto frame = WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU;
        SetWindowLongPtrW(hwnd, GWL_STYLE, (style & ~static_cast<LONG_PTR>(frame)) | WS_CHILD | WS_CLIPSIBLINGS);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, extended & ~(WS_EX_APPWINDOW | WS_EX_TOPMOST));
        SetLastError(ERROR_SUCCESS);
        if (!SetParent(hwnd, host) && GetLastError() != ERROR_SUCCESS) {
            SetWindowLongPtrW(hwnd, GWL_STYLE, style);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, extended);
            return false;
        }
        owner = host;
        const RECT r = WorkspaceRect(host);
        SetWindowPos(hwnd, HWND_TOP, 0, r.top, r.right, r.bottom - r.top, SWP_SHOWWINDOW | SWP_FRAMECHANGED);
        return true;
    }

    bool Detach(HWND hwnd, bool activate) {
        if (!owner) return true;
        const HWND before = owner;
        owner = nullptr;
        if (!SetParent(hwnd, nullptr) && GetParent(hwnd)) {
            owner = before;
            return false;
        }
        SetWindowLongPtrW(hwnd, GWL_STYLE, style);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, extended);
        saved.showCmd = saved.showCmd == SW_SHOWMAXIMIZED ? SW_SHOWMAXIMIZED : SW_SHOWNOACTIVATE;
        SetWindowPlacement(hwnd, &saved);
        SetWindowPos(hwnd, (extended & WS_EX_TOPMOST) ? HWND_TOPMOST : HWND_NOTOPMOST,
            0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        SetForegroundWindow(activate ? hwnd : before);
        return true;
    }

    bool Handle(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp, LRESULT& result) {
        if (!GetPropW(hwnd, clientTag)) return false;
        if (msg && msg == DockMessage()) {
            const HWND host = reinterpret_cast<HWND>(wp);
            result = IsHost(host, hwnd) && Attach(hwnd, host);
            return true;
        }
        if (!owner) return false;
        if (msg && msg == ReleaseMessage()) {
            result = reinterpret_cast<HWND>(wp) == owner && Detach(hwnd, lp != 0);
            return true;
        }
        // Keep the embedded window within the workspace even when the desktop
        // plugin restores its last saved position or toggles its window state.
        if (msg == WM_WINDOWPOSCHANGING && lp) {
            auto* pos = reinterpret_cast<WINDOWPOS*>(lp);
            const RECT r = WorkspaceRect(owner);
            pos->x = 0; pos->y = r.top;
            pos->cx = r.right; pos->cy = r.bottom - r.top;
        }
        if (msg == WM_SYSCOMMAND && ((wp & 0xfff0) == SC_MINIMIZE || (wp & 0xfff0) == SC_MAXIMIZE)) {
            PostMessageW(owner, WM_SYSCOMMAND, wp, lp);
            result = 0;
            return true;
        }
        if (msg == WM_CLOSE) {
            PostMessageW(owner, ReturnMessage(), 0, 0);
            result = 0;
            return true;
        }
        return false;
    }
};
} // namespace birdesk_dock
