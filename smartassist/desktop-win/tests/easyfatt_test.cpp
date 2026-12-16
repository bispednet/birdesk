// SPDX-License-Identifier: MIT
// Pass an existing scratch directory. All inputs are synthetic and the
// launcher is a recorder. No installed Easyfatt, printer or database is used.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../easyfatt.h"
#include <cstdio>

namespace {
using namespace smartassist::easyfatt;
#define CHECK(expr) do { if (!(expr)) { std::fprintf(stderr, "FAIL line %d\n", __LINE__); return 1; } } while (false)

std::wstring encode(const std::string& xml) {
    DWORD length = 0;
    constexpr auto flags = CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF;
    auto* bytes = reinterpret_cast<const BYTE*>(xml.data());
    if (!CryptBinaryToStringW(bytes, DWORD(xml.size()), flags, nullptr, &length)) return {};
    std::wstring data(length, L'\0');
    if (!CryptBinaryToStringW(bytes, DWORD(xml.size()), flags, data.data(), &length)) return {};
    data.resize(length);
    return data;
}

bool readBack(const std::wstring& path, const std::string& expected) {
    auto file = lockPath(path, false);
    std::string bytes(expected.size() + 1, '\0');
    DWORD read = 0;
    if (!file || !ReadFile(file.get(), bytes.data(), DWORD(bytes.size()), &read, nullptr)) return false;
    bytes.resize(read);
    return bytes == expected;
}

int run(const std::wstring& base) {
    const auto target = L"https://example.invalid/smartassist/";
    CHECK(workspace(L"https://example.invalid/smartassist/?q=1#test", target));
    CHECK(!workspace(L"https://example.invalid/smartassist/track.html", target));
    CHECK(!workspace(L"https://other.invalid/smartassist/", target));
    CHECK(!workspace(L"about:blank", target));
    CHECK(!requestId(L"") && !requestId(std::wstring(41, L'a')) && !requestId(L"bad\"id"));
    CHECK(requestId(L"test-A1_2"));

    const std::string begin = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        "<EasyfattDocuments Creator=\"SmartAssist\"><Documents><Document>";
    const std::string customer = "<DocumentType>I</DocumentType><Date>2026-03-04</Date>"
        "<CustomerName>Società È &amp; Ø</CustomerName><CustomerCode>TEST</CustomerCode>";
    const std::string body = "<PricesIncludeVat>true</PricesIncludeVat><Total>35.00</Total>"
        "<DocReference>Scheda 1/2026</DocReference><Rows>";
    const std::string row = "<Row><Description>Attività di prova</Description>"
        "<Qty>1</Qty><Price>35.00</Price><VatCode Perc=\"22.00\">22</VatCode><Stock>false</Stock></Row>";
    const std::string end = "</Rows></Document></Documents></EasyfattDocuments>\n";
    const auto invoice = begin + customer + body + row + end;
    std::string xml;
    CHECK(decodeDocument(encode(invoice), xml) && xml == invoice);
    CHECK(validDocument(begin + "<DocumentType>B</DocumentType><Date>2026-03-04</Date>"
        "<CustomerName></CustomerName>" + body + row + end));
    CHECK(validDocument(begin + customer + body + row + row + end));
    CHECK(validDocument(begin + "<DocumentType>I</DocumentType><Date>2026-03-04</Date>"
        "<CustomerName>L&apos;Orsa</CustomerName><CustomerVatCode>TESTVAT</CustomerVatCode>"
        "<CustomerFiscalCode>TESTCF</CustomerFiscalCode><CustomerCity>Forlì</CustomerCity>" + body + row + end));
    CHECK(!validDocument(begin + "<DocumentType>I</DocumentType><Date>2026-03-04</Date>"
        "<CustomerName>Test</CustomerName>" + body + row + end));
    CHECK(!validDocument(begin + customer + body + "<Row><Price>12.00</Price></Row>" + end));
    CHECK(!validDocument(begin + customer + body + "<Row><Price/></Row>" + end));
    const auto padded = invoice + std::string(maxBytes - invoice.size(), ' ');
    CHECK(decodeDocument(encode(padded), xml) && xml == padded);
    CHECK(!decodeDocument(encode(padded + ' '), xml));
    CHECK(!validDocument(begin + "<DocumentType>G</DocumentType><CustomerName/>" + body + row + end));
    CHECK(!validDocument(begin + customer + body + row + "</Rows></Document><Document>" +
        customer + body + row + end));
    CHECK(!validDocument(begin + customer + body + row + "<Attachment>file</Attachment>" + end));
    CHECK(!validDocument(begin + customer + body + row + "<?directive test?>" + end));
    CHECK(!validDocument(begin + customer + body + "<Row extra=\"1\"><Price>1</Price></Row>" + end));
    CHECK(!validDocument(begin + customer + body + end));
    CHECK(!validDocument(begin + customer + body + row));
    CHECK(!validDocument(begin + customer + "<!DOCTYPE a>" + body + row + end));
    CHECK(!validDocument(begin + customer + "\xFF" + body + row + end));
    CHECK(!decodeDocument(encode(invoice + std::string(1, '\0')), xml));
    CHECK(!decodeDocument(encode(invoice + std::string(maxBytes, ' ')), xml));
    CHECK(!decodeDocument(L"&%?*", xml) && !decodeDocument(L"====", xml));
    CHECK(!decodeDocument(encode(invoice) + L"====", xml));

    CHECK(publisher(L"Danea Soft S.r.l.") && publisher(L"TEAMSYSTEM S.P.A."));
    CHECK(!publisher(L"Danea Soft Ex. S.r.l.") && !publisher(L"FakeTeamSystem SpA"));
    CHECK(!fixedPath(L"Easyfatt.exe") && !fixedPath(L"\\\\host\\share\\Easyfatt.exe"));
    CHECK(!fixedPath(L"C:\\tmp\\Easyfatt.exe:alternate"));
    GUID id{};
    wchar_t guid[40]{};
    CHECK(SUCCEEDED(CoCreateGuid(&id)) && StringFromGUID2(id, guid, _countof(guid)));
    const auto folder = base + L"\\" + guid;
    CHECK(CreateDirectoryW(folder.c_str(), nullptr));
    auto fake = folder + L"\\Easyfatt.exe";
    wchar_t self[MAX_PATH]{};
    CHECK(GetModuleFileNameW(nullptr, self, MAX_PATH) && CopyFileW(self, fake.c_str(), TRUE));
    Application app;
    CHECK(!app.select(fake) && app.invalid && !app.file && app.path.empty());
    CHECK(DeleteFileW(fake.c_str()));

    std::wstring first, second, failed;
    CHECK(handoff(folder, invoice, [&](const std::wstring& path) {
        first = path;
        return readBack(path, invoice);
    }));
    CHECK(first.size() == folder.size() + 49 && first.substr(first.size() - 7) == L".DefXml");
    CHECK(handoff(folder, invoice, [&](const std::wstring& path) { second = path; return true; }));
    CHECK(first != second && readBack(second, invoice));
    CHECK(!handoff(folder, invoice, [&](const std::wstring& path) { failed = path; return false; }));
    CHECK(!failed.empty() && GetFileAttributesW(failed.c_str()) == INVALID_FILE_ATTRIBUTES);
    CHECK(!handoff(L"", invoice, [](const auto&) { return true; }));
    const auto keep = folder + L"\\SA-{other}.DefXml";
    CHECK(CopyFileW(first.c_str(), keep.c_str(), TRUE));
    for (const auto& path : {first, keep}) {
        HANDLE file = CreateFileW(path.c_str(), FILE_WRITE_ATTRIBUTES, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        FILETIME old{1, 0};
        CHECK(file != INVALID_HANDLE_VALUE && SetFileTime(file, nullptr, nullptr, &old));
        CloseHandle(file);
    }
    purge(folder);
    CHECK(GetFileAttributesW(first.c_str()) == INVALID_FILE_ATTRIBUTES);
    CHECK(readBack(second, invoice) && readBack(keep, invoice));
    CHECK(DeleteFileW(second.c_str()) && DeleteFileW(keep.c_str()) && RemoveDirectoryW(folder.c_str()));
    return 0;
}
}  // namespace

int wmain(int argc, wchar_t** argv) {
    CHECK(argc == 2 && SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)));
    const int result = run(argv[1]);
    CoUninitialize();
    return result;
}
