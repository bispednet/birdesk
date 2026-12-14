// SPDX-License-Identifier: MIT
// cl /std:c++17 /EHsc /W4 /WX technician_dock_test.cpp user32.lib shell32.lib
// The test runs on a private, noninteractive desktop. Never switch desktops.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../../../clients/native/flutter/windows/runner/technician_dock.h"
#include <cstdio>

namespace {
namespace dock = birdesk_dock;

#define CHECK(expression) do { if (!(expression)) { \
    std::fprintf(stderr, "FAIL line %d: %s (Win32 %lu)\n", __LINE__, #expression, GetLastError()); \
    return 1; } } while (false)

LRESULT CALLBACK WindowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    auto* home = reinterpret_cast<dock::HomeWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    LRESULT result{};
    if (home && home->Handle(hwnd, msg, wp, lp, result)) return result;
    return DefWindowProcW(hwnd, msg, wp, lp);
}

bool RegisterTestClass(const wchar_t* name) {
    WNDCLASSW cls{};
    cls.lpfnWndProc = WindowProc;
    cls.hInstance = GetModuleHandleW(nullptr);
    cls.lpszClassName = name;
    return RegisterClassW(&cls) != 0;
}

bool FitsWorkspace(HWND child, HWND host) {
    RECT childRect{}, expected{};
    if (!GetWindowRect(child, &childRect) || !GetClientRect(host, &expected)) return false;
    MapWindowPoints(nullptr, host, reinterpret_cast<POINT*>(&childRect), 2);
    expected.top = MulDiv(48, static_cast<int>(GetDpiForWindow(host)), 96);
    return EqualRect(&expected, &childRect) != FALSE;
}

int RunTest() {
    CHECK(RegisterTestClass(dock::hostClass));
    CHECK(RegisterTestClass(dock::runnerClass));
    CHECK(dock::DockMessage() && dock::ReleaseMessage() && dock::ReturnMessage());
    dock::HomeWindow home;
    const HWND host = CreateWindowExW(WS_EX_NOACTIVATE, dock::hostClass,
        L"Synthetic workspace", WS_OVERLAPPEDWINDOW, 10, 10, 780, 500,
        nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    const HWND client = CreateWindowExW(WS_EX_APPWINDOW | WS_EX_NOACTIVATE,
        dock::runnerClass, L"Synthetic home", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        90, 60, 520, 360, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    CHECK(host && client);
    ShowWindow(host, SW_SHOWNOACTIVATE);
    ShowWindow(client, SW_SHOWNOACTIVATE);
    SetWindowLongPtrW(client, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&home));
    CHECK(dock::FindTechnician() == nullptr);
    CHECK(SetPropW(client, dock::clientTag, reinterpret_cast<HANDLE>(1)));
    CHECK(dock::FindTechnician() == client);
    const auto hostParam = reinterpret_cast<WPARAM>(host);
    CHECK(!home.Attach(client, nullptr));
    CHECK(!SendMessageW(client, dock::DockMessage(), hostParam, 0));
    CHECK(SetPropW(host, dock::requestTag, client));
    // The test executable is not the installed SmartAssist host.
    CHECK(!dock::IsHost(host, client));
    CHECK(!SendMessageW(client, dock::DockMessage(), hostParam, 0));
    CHECK(!GetParent(client) && !home.owner);

    const LONG_PTR style = GetWindowLongPtrW(client, GWL_STYLE);
    const LONG_PTR exStyle = GetWindowLongPtrW(client, GWL_EXSTYLE);
    RECT initial{};
    CHECK(GetWindowRect(client, &initial));
    for (int cycle = 0; cycle < 2; ++cycle) {
        // Exercise the underlying geometry directly, without mocking host identity.
        CHECK(home.Attach(client, host));
        CHECK(!home.Attach(client, host));
        CHECK(home.owner == host && GetParent(client) == host);
        CHECK(dock::FindDocked() == client && !dock::FindTechnician());
        CHECK(GetWindowLongPtrW(client, GWL_STYLE) & WS_CHILD);
        CHECK(!(GetWindowLongPtrW(client, GWL_STYLE) & (WS_CAPTION | WS_THICKFRAME)));
        CHECK(!(GetWindowLongPtrW(client, GWL_EXSTYLE) & WS_EX_APPWINDOW));
        CHECK(FitsWorkspace(client, host));
        CHECK(SetWindowPos(host, nullptr, 0, 0, 680 + cycle * 52, 460 + cycle * 29,
                           SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOMOVE));
        // Simulate a Flutter plugin trying to restore its saved window bounds.
        CHECK(SetWindowPos(client, nullptr, 30, 25, 300, 180, SWP_NOZORDER | SWP_NOACTIVATE));
        CHECK(FitsWorkspace(client, host));
        CHECK(!SendMessageW(client, dock::ReleaseMessage(), 0, 0));
        CHECK(home.owner == host && GetParent(client) == host);
        CHECK(SendMessageW(client, WM_CLOSE, 0, 0) == 0);
        MSG msg{};
        CHECK(PeekMessageW(&msg, host, dock::ReturnMessage(), dock::ReturnMessage(), PM_REMOVE));
        CHECK(IsWindow(client) && GetParent(client) == host);
        CHECK(SendMessageW(client, dock::ReleaseMessage(), hostParam, cycle));
        CHECK(!home.owner && !GetParent(client));
        CHECK(GetWindowLongPtrW(client, GWL_STYLE) == style);
        CHECK(GetWindowLongPtrW(client, GWL_EXSTYLE) == exStyle);
        RECT restored{};
        CHECK(GetWindowRect(client, &restored) && EqualRect(&initial, &restored));
        CHECK(!dock::FindDocked() && dock::FindTechnician() == client);
    }
    RemovePropW(client, dock::clientTag);
    RemovePropW(host, dock::requestTag);
    CHECK(DestroyWindow(client));
    CHECK(DestroyWindow(host));
    std::puts("PASS isolated Win32 desktop: invalid host, two attach/resize/return/detach cycles, exact placement and styles");
    return 0;
}
}  // namespace

int main() {
    const auto name = L"BirdeskDockTest-" + std::to_wstring(GetCurrentProcessId())
        + L"-" + std::to_wstring(GetTickCount64());
    const HDESK desktop = CreateDesktopW(name.c_str(), nullptr, nullptr, 0,
        DESKTOP_CREATEWINDOW | DESKTOP_READOBJECTS | DESKTOP_WRITEOBJECTS | DESKTOP_ENUMERATE, nullptr);
    CHECK(desktop);
    CHECK(SetThreadDesktop(desktop));
    return RunTest();
}
