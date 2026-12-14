// SPDX-License-Identifier: MIT
#pragma once

#include <array>
#include <string_view>

namespace smartassist {

enum class UpdateStatus { unavailable, upToDate, available };

namespace version_detail {
using Part = std::wstring_view;

struct Version {
    std::array<Part, 3> core{};
    Part prerelease{};
};

constexpr bool numeric(Part s) {
    return !s.empty() && s.find_first_not_of(L"0123456789") == Part::npos;
}

constexpr bool leadingZero(Part s) {
    return s.size() > 1 && s.front() == L'0';
}

constexpr Part takePart(Part& s) {
    const auto dot = s.find(L'.');
    const Part part = s.substr(0, dot);
    s.remove_prefix(dot == Part::npos ? s.size() : dot + 1);
    return part;
}

constexpr bool validIdentifiers(Part s, bool prerelease) {
    if (s.empty() || s.back() == L'.') return false;
    while (!s.empty()) {
        const auto part = takePart(s);
        if (part.empty() || part.find_first_not_of(
                L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-") != Part::npos)
            return false;
        if (prerelease && numeric(part) && leadingZero(part)) return false;
    }
    return true;
}

constexpr bool parse(Part s, Version& out) {
    if (!s.empty() && (s.front() == L'v' || s.front() == L'V')) s.remove_prefix(1);
    const auto plus = s.find(L'+');
    if (plus != Part::npos) {
        if (!validIdentifiers(s.substr(plus + 1), false)) return false;
        s = s.substr(0, plus);
    }
    const auto dash = s.find(L'-');
    if (dash != Part::npos) {
        out.prerelease = s.substr(dash + 1);
        if (!validIdentifiers(out.prerelease, true)) return false;
        s = s.substr(0, dash);
    }
    if (s.empty() || s.back() == L'.') return false;
    for (auto& part : out.core) {
        part = takePart(s);
        if (!numeric(part) || leadingZero(part)) return false;
    }
    return s.empty();
}

// Equal-length decimal identifiers compare lexically without integer conversion.
constexpr int compareParts(Part a, Part b) {
    const bool an = numeric(a), bn = numeric(b);
    if (an != bn) return an ? -1 : 1;
    if (an && a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
    return a.compare(b);
}

constexpr bool newer(Version candidate, Version installed) {
    for (size_t i = 0; i < candidate.core.size(); ++i) {
        const auto result = compareParts(candidate.core[i], installed.core[i]);
        if (result) return result > 0;
    }
    auto a = candidate.prerelease, b = installed.prerelease;
    if (a.empty() || b.empty()) return a.empty() && !b.empty();
    while (!a.empty() && !b.empty()) {
        const auto result = compareParts(takePart(a), takePart(b));
        if (result) return result > 0;
    }
    return !a.empty();
}
}  // namespace version_detail

// Match the Flutter update check. Build metadata never makes a release newer.
constexpr UpdateStatus CheckRelease(std::wstring_view current, std::wstring_view remote) {
    version_detail::Version installed{}, candidate{};
    if (!version_detail::parse(current, installed) || !version_detail::parse(remote, candidate))
        return UpdateStatus::unavailable;
    return version_detail::newer(candidate, installed) ? UpdateStatus::available : UpdateStatus::upToDate;
}

}  // namespace smartassist
