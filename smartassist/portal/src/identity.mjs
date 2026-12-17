import { safeUrl } from "./utils.mjs";

// A public portal may run alongside an older Store without a shop identity.
// Never request private workspace metadata, accept remote images or use markup.
const link = (value) => {
  if (typeof value !== "string" || !/^https:\/\/[^/?#]/i.test(value) ||
      value.split("/")[2].includes("@") || /[\s\u007f]/u.test(value) ||
      new TextEncoder().encode(value).length > 2048) return "";
  return safeUrl(value, false) || "";
};

function logo(value) {
  const prefix = "data:image/png;base64,";
  if (typeof value !== "string" || !value.startsWith(prefix + "iVBORw0KGgo") ||
      value.length > prefix.length + 131072 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value.slice(prefix.length))) return "";
  try {
    const bytes = Uint8Array.from(atob(value.slice(prefix.length, prefix.length + 32)), c => c.charCodeAt(0));
    const data = new DataView(bytes.buffer);
    const w = data.getUint32(16), h = data.getUint32(20);
    if (data.getUint32(12) === 0x49484452 && w && h && w <= 640 && h <= 320) return value;
  } catch { /* Invalid logo. */ }
  return "";
}

export function publicIdentity(data) {
  return {
    name: typeof data?.name === "string" ? data.name.trim().slice(0,160) : "",
    tagline: typeof data?.tagline === "string" ? data.tagline.trim().slice(0,160) : "",
    logo: logo(data?.logo_data_url),
    website: link(data?.website_url),
    terms: link(data?.terms_url),
    support: link(data?.support_url),
  };
}

export async function readIdentity(signal) {
  const res = await fetch("/smartassist/api/identity", {
    credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", mode: "same-origin", signal,
  });
  return publicIdentity(res.ok ? await res.json() : null);
}
