// SPDX-License-Identifier: MIT
// Included inside the Windows desktop host namespace. The worker accesses
// only its private buffers, the dedicated credential and the fixed HTTPS API.
namespace drafts {
namespace api = smartassist::drafts;
constexpr UINT_PTR pollTimer = 7601;
struct Job {
    api::Request request;
    api::Key key;
    api::Deadline deadline;
    api::Result result;
    api::Services services;
    bool started = false;
    std::atomic<bool> done{false};
};
std::shared_ptr<Job> job;

void reset() {
    if (!job) return;
    KillTimer(g_hwndMain, pollTimer);
    job->deadline.cancelled.store(true);
    job.reset();
}

void reply(const api::Request& req, const api::Result& result) {
    if (!IsActiveWorkspace(g_webview)) return;
    auto json = L"{\"type\":\"smartassist-wa\",\"action\":\"" + req.action + L"\",\"id\":\"" + req.id +
        L"\",\"status\":\"" + result.status + L"\",\"configured\":" + (result.configured ? L"true" : L"false");
    if (req.action == L"draft" && !result.text.empty() && !wcscmp(result.status, L"ok"))
        json += L",\"text\":\"" + JsonEscape(result.text) + L"\"";
    json += L"}";
    g_webview->PostWebMessageAsJson(json.c_str());
}

void message(std::wstring_view raw, api::Services services) {
    auto current = std::make_shared<Job>();
    const auto& req = current->request;
    if (!api::parse(raw, current->request, current->key)) {
        if (!req.id.empty()) reply(req, {L"invalid"});
        return;
    }
    if (job) { reply(req, {L"busy"}); return; }
    if (!SetTimer(g_hwndMain, pollTimer, 50, nullptr)) { reply(req, {}); return; }
    current->services = services;
    job = current;
}

void poll() {
    const auto current = job;
    if (!current) return;
    // Let WebView2 finish pending navigation events, including history API
    // changes, and recheck the document before touching the local credential.
    if (!IsActiveWorkspace(g_webview)) { reset(); return; }
    if (current->done.load() || current->deadline.expired()) {
        reply(current->request, current->done.load() ? current->result : api::Result{L"timeout"});
        reset();
        return;
    }
    if (current->started) return;
    current->started = true;
    try {
        std::thread([current]() {
            try {
                winrt::init_apartment();
                struct Leave { ~Leave() { winrt::uninit_apartment(); } } leave;
                current->result = api::process(current->request, current->key, current->deadline, current->services);
            } catch (...) { current->result = {}; }
            current->key.clear();
            current->done.store(true);
        }).detach();
    } catch (...) {
        reset();
        reply(current->request, {});
    }
}
} // namespace drafts
