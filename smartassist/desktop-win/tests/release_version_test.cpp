// SPDX-License-Identifier: MIT
// Compile with C++17 or later. Assertions are evaluated at compile time.
#include "../release_version.h"

using smartassist::CheckRelease;
using Status = smartassist::UpdateStatus;

static_assert(CheckRelease(L"2.0.0-rc.9", L"2.0.0-rc.10") == Status::available);
static_assert(CheckRelease(L"2.0.0-rc.10", L"2.0.0-rc.9") == Status::upToDate);
static_assert(CheckRelease(L"2.0.0-rc.10", L"2.0.0-rc.10") == Status::upToDate);
static_assert(CheckRelease(L"2.0.0-rc.10", L"2.0.0") == Status::available);
static_assert(CheckRelease(L"2.0.0", L"2.0.0-rc.10") == Status::upToDate);
static_assert(CheckRelease(L"2.0.0-rc.10+lab.1", L"2.0.0-rc.10+lab.2") == Status::upToDate);
static_assert(CheckRelease(L"2.0.0+build.2", L"v2.0.0+build.5") == Status::upToDate);
static_assert(CheckRelease(L"2.9.9", L"2.10.0-beta.1") == Status::available);
static_assert(CheckRelease(L"3.0.0", L"2.9.9") == Status::upToDate);
static_assert(CheckRelease(L"2.0.9", L"2.0.10") == Status::available);
static_assert(CheckRelease(L"2.0.0-beta", L"2.0.0-rc.1") == Status::available);
static_assert(CheckRelease(L"2.0.0-rc.1", L"2.0.0-rc.1.1") == Status::available);
static_assert(CheckRelease(L"2.0.0-rc.1.1", L"2.0.0-rc.1") == Status::upToDate);
static_assert(CheckRelease(L"2.0.0-rc.1", L"2.0.0-rc.beta") == Status::available);
static_assert(CheckRelease(L"2.0.0", L"") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1-rc.04") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1-rc..4") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1-a.") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1+") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1.1") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1.") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.1") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"02.0.1") == Status::unavailable);
static_assert(CheckRelease(L"2.0.0", L"2.0.1+bad_name") == Status::unavailable);
static_assert(CheckRelease(L"invalid", L"2.0.1") == Status::unavailable);
