export function normalizeLang(value) {
  const clean = String(value ?? "").trim().toLowerCase();
  return clean.startsWith("en") ? "en" : "it";
}

export function desktopUri(id) {
  const clean = String(id ?? "").trim();
  if (!/^[0-9]{6,16}$/.test(clean)) return null;
  return `birdesk://connection/new/${clean}`;
}

export function safeUrl(value, allowRelative = true) {
  if (typeof value !== "string" || /[\u0000-\u0020\\]/.test(value)) return null;
  if (allowRelative && value.startsWith("/") && !value.startsWith("//"))
    return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function releaseIsDownloadable(release) {
  return (
    release?.signature_verified === true &&
    /^[a-f0-9]{64}$/i.test(release.sha256 ?? "") &&
    !!safeUrl(release.download_url)
  );
}
