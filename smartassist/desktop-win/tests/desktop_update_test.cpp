// SPDX-License-Identifier: MIT
// Windows SDK, C++17. Pass a new directory under runtime/tmp.
// No network requests, installer launches, user data or service operations.
#define NOMINMAX
#include "../desktop_update.h"
#include <cstdio>

namespace {
using namespace smartassist::updates;
constexpr char sample[] = R"({"ok":true,"editions":{
 "lite":{"version":"90.0.0"},
 "store":{"id":"sa-x64-2","edition":"store","platform":"windows","architecture":"x86_64",
          "version":"2.0.0-rc.22","filename":"SmartAssist-Setup-2.0.0-rc.22-windows-x64.exe",
          "size_bytes":3,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
          "code_signed":true,"channel":"preview","download_url":"../download.php?id=sa-x64-2"},
 "technician":{"version":"91.0.0"}}})";
constexpr wchar_t current[] = L"2.0.0-rc.21";
constexpr char github[] = "https://github.com/bispednet/birdesk/releases/download/v2.0.0-rc.22/"
                          "SmartAssist-Setup-2.0.0-rc.22-windows-x64.exe";

std::string change(std::string text, const std::string& value, const std::string& replacement) {
    size_t off = 0;
    while ((off = text.find(value, off)) != std::string::npos) {
        text.replace(off, value.size(), replacement);
        off += replacement.size();
    }
    return text;
}

#define CHECK(expr) do { if (!(expr)) { std::fprintf(stderr, "Failed at line %d\n", __LINE__); return 1; } } while (false)

int mirrors(const std::wstring& directory) {
    Release entry;
    CHECK(parseCatalog(sample, current, entry) == Result::available && !entry.github);
    auto hint = [](std::string value) {
        return change(sample, "\"download_url\":", "\"github_url\":" + value + ",\"download_url\":");
    };
    const auto both = hint(std::string("\"") + github + "\"");
    for (const auto& invalid : {
        hint("null"), hint("true"), hint("{}"), hint("\"\""),
        change(both, "https://", "http://"),
        change(both, "github.com/", "github.com.invalid/"),
        change(both, "/bispednet/", "/someone-else/"),
        change(both, "/download/v2.0.0-rc.22/", "/download/v2.0.0-rc.23/"),
        change(both, "/SmartAssist-Setup-", "/birdesk-lite-"),
        change(both, "x64.exe\",\"download_url", "x64.exe?extra\",\"download_url")
    }) {
        CHECK(parseCatalog(invalid, current, entry) == Result::available && !entry.github);
    }
    CHECK(parseCatalog(change(both, "sa-x64-2", "../file"), current, entry) == Result::catalog);
    CHECK(parseCatalog(both, current, entry) == Result::available && entry.github);
    const auto stable = change(change(both, "preview", "stable"), "2.0.0-rc.22", "2.0.0");
    CHECK(parseCatalog(stable, L"1.0.0", entry) == Result::available && entry.github);

    Target target{host, L"/download.php?id=test"};
    constexpr wchar_t asset[] = L"https://release-assets.githubusercontent.com/asset?request=a%2Bb%3D&b=2";
    CHECK(!followAsset(target, 302, 0, asset));
    target = {githubHost, githubPath(entry.version)};
    for (const auto* disallowed : {
        L"http://release-assets.githubusercontent.com/file",
        L"https://release-assets.githubusercontent.com.wrong.invalid/file",
        L"https://release-assets.githubusercontent.com:8443/file",
        L"https://user@release-assets.githubusercontent.com/file",
        L"https://release-assets.githubusercontent.com@wrong.invalid/file",
        L"https://github.com/bispednet/birdesk/",
        L"https://objects.githubusercontent.com//other.invalid/file",
        L"https://objects.githubusercontent.com/",
        L"https://objects.githubusercontent.com/asset#fragment",
        L"https://objects.githubusercontent.com/asset\r\ninvalid",
        L"https://objects.githubusercontent.com/asset\\other",
        L"/relative"
    }) CHECK(!followAsset(target, 302, 0, disallowed));
    CHECK(!followAsset(target, 301, 0, asset));
    CHECK(!followAsset(target, 302, 0, std::wstring(asset) + std::wstring(8192, L'x')));
    CHECK(followAsset(target, 302, 0, asset));
    CHECK(std::wstring_view(target.server) == L"release-assets.githubusercontent.com");
    CHECK(target.path == L"/asset?request=a%2Bb%3D&b=2");
    CHECK(followAsset(target, 307, 1, L"https://objects.githubusercontent.com/file"));
    CHECK(!followAsset(target, 303, 2, asset));

    // The local fallback must create a clean file even after GitHub returned
    // a full response with the wrong digest. An unsigned fallback never passes.
    CHECK(parseCatalog(both, current, entry) == Result::available);
    for (const auto fail : {Result::network, Result::ready, Result::signature, Result::disk}) {
        std::atomic<int> percent{0};
        std::vector<std::wstring> sources;
        std::vector<int> progress;
        Installer setup;
        auto transfer = [&](Target source, DWORD size, auto sink) {
            sources.emplace_back(std::wstring(L"https://") + source.server + source.path);
            progress.push_back(percent.load());
            if (size != 3) return Result::catalog;
            if (sources.size() == 1) {
                if (!sink("bad", fail == Result::network ? 2 : 3)) return Result::disk;
                return fail;
            }
            return sink("abc", 3) ? Result::ready : Result::disk;
        };
        const auto result = downloadWith(directory, entry, setup, percent, transfer);
        CHECK(!sources.empty() && sources[0] == winrt::to_hstring(github));
        if (fail == Result::disk) {
            CHECK(sources.size() == 1 && result == Result::disk);
        } else {
            CHECK(sources.size() == 2 && sources[1] == L"https://rd.bisped.net/download.php?id=sa-x64-2");
            CHECK(progress[1] == 0 && result == Result::signature);
            CHECK(matchesDigest(setup.file, entry));
        }
    }
    {
        Installer setup;
        std::atomic<int> percent{0};
        std::vector<std::wstring> sources;
        CHECK(parseCatalog(sample, current, entry) == Result::available);
        CHECK(downloadWith(directory, entry, setup, percent, [&](Target source, DWORD, auto) {
            sources.emplace_back(source.server);
            return Result::network;
        }) == Result::network);
        CHECK(sources.size() == 1 && sources[0] == host);
    }
    return 0;
}

int exercise(const std::wstring& directory) {
    Release entry;
    CHECK(std::wstring_view(catalogPath(current)) == L"/api/latest.php?channel=signed");
    CHECK(std::wstring_view(catalogPath(L"2.0.0")) == L"/api/latest.php?channel=stable");
    CHECK(parseCatalog(sample, current, entry) == Result::available);
    CHECK(entry.size == 3 && entry.version == L"2.0.0-rc.22" && entry.id == L"sa-x64-2");
    CHECK(parseCatalog(sample, L"2.0.0-rc.22", entry) == Result::current);
    CHECK(entry.id.empty() && entry.version.empty());
    CHECK(parseCatalog(sample, L"3.0.0-rc.1", entry) == Result::current);
    CHECK(parseCatalog(sample, L"1.0.0", entry) == Result::catalog);
    const auto stable = change(change(sample, "preview", "stable"), "2.0.0-rc.22", "2.0.0");
    CHECK(parseCatalog(stable, current, entry) == Result::available);
    CHECK(parseCatalog(stable, L"1.0.0", entry) == Result::available);
    CHECK(parseCatalog(stable, L"2.0.0", entry) == Result::current);
    CHECK(parseCatalog(R"({"ok":true,"editions":{}})", current, entry) == Result::current);
    CHECK(parseCatalog("{}", current, entry) == Result::catalog);
    CHECK(parseCatalog(std::string(maxCatalog + 1, ' '), current, entry) == Result::catalog);
    CHECK(parseCatalog(std::string(sample) + '\0', current, entry) == Result::catalog);
    for (const auto& bad : {
        change(sample, "true", "false"),
        change(sample, "\"edition\":\"store\"", "\"edition\":\"technician\""),
        change(sample, "\"code_signed\":true", "\"code_signed\":false"),
        change(sample, "\"code_signed\":true", "\"code_signed\":\"true\""),
        change(sample, "preview", "stable"),
        change(sample, "preview", "unknown"),
        change(sample, "x86_64", "x86"),
        change(sample, "windows", "linux"),
        change(sample, "sa-x64-2", "../../file"),
        change(sample, "SmartAssist-Setup-", "Other-Setup-"),
        change(sample, "2.0.0-rc.22", "2.0.0-rc.02"),
        change(sample, "../download.php", "https://example.invalid/get"),
        change(sample, "?id=sa-x64-2", "?id=something-else"),
        change(sample, "15ad", "15zz"),
        change(sample, "15ad", "15a"),
        change(sample, "bytes\":3", "bytes\":-1"),
        change(sample, "bytes\":3", "bytes\":3.5"),
        change(sample, "bytes\":3", "bytes\":500000000"),
        change(sample, "\"sha256\":", "\"irrelevant\":")
    }) {
        CHECK(parseCatalog(bad, current, entry) == Result::catalog);
        CHECK(entry.id.empty());
    }
    CHECK(parseCatalog(sample, current, entry) == Result::available);
    {
        Installer target;
        CHECK(target.prepare(directory));
        auto out = CreateFileW(target.path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
        CHECK(out != INVALID_HANDLE_VALUE);
        DWORD written = 0;
        CHECK(WriteFile(out, "abc", 3, &written, nullptr) && written == 3);
        CloseHandle(out);
        // Correct size and SHA-256 cannot admit an unsigned setup.
        CHECK(!target.lockAndVerify(entry, true));
        CHECK(matchesDigest(target.file, entry));
        CHECK(!DeleteFileW(target.path.c_str()));
        CHECK(CreateFileW(target.path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                          OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr) == INVALID_HANDLE_VALUE);
        entry.digest[0] = L'0';
        CHECK(!matchesDigest(target.file, entry));
        entry.size = 4;
        CHECK(!matchesDigest(target.file, entry));
    }
    CHECK(mirrors(directory) == 0);
    CHECK(RemoveDirectoryW((directory + L"\\Updates").c_str()));
    return 0;
}
}  // namespace

int wmain(int argc, wchar_t** argv) {
    winrt::init_apartment();
    CHECK(argc == 2 && CreateDirectoryW(argv[1], nullptr));
    CHECK(exercise(argv[1]) == 0);
    CHECK(RemoveDirectoryW(argv[1]));
    winrt::uninit_apartment();
    std::puts("PASS SmartAssist update catalog, channels, versions, GitHub mirror, redirects, fallback, size, hash, signature and file lock.");
    return 0;
}
