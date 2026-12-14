(() => {
  const STORAGE_KEY = "bisped-theme";
  const ZOOM_KEY = "smartassist-zoom";

  // The preference belongs to this browser or Windows WebView profile. Avoid
  // changing it when a user temporarily shrinks or moves the window.
  function readZoom(value) {
    const number = Number(value);
    return number >= 80 && number <= 150 && number % 5 === 0 ? number : 100;
  }
  let preferredZoom = 100;
  try { preferredZoom = readZoom(window.localStorage.getItem(ZOOM_KEY)); } catch {}

  function syncZoom() {
    const max = Math.min(150, Math.max(100, Math.floor(window.innerWidth / 16) * 5));
    const current = Math.min(max, preferredZoom);
    document.documentElement.style.setProperty("--workspace-scale", String(current / 100));
    const slider = document.getElementById("optZoom");
    if (!slider) return;
    slider.max = String(max);
    slider.value = String(current);
    const updateLabel = () => {
      const percent = slider.value + "%";
      document.getElementById("optZoomValue").value = percent;
      slider.setAttribute("aria-valuetext", percent);
    };
    updateLabel();
    document.getElementById("optZoomLimit").hidden = current === preferredZoom;
    // Applying zoom during a drag moves the thumb under the pointer. Preview
    // the percentage, then reflow once on release or each keyboard change.
    slider.oninput = updateLabel;
    slider.onchange = () => setZoom(slider.value);
    document.getElementById("optZoomReset").onclick = () => setZoom(100);
  }
  function setZoom(value) {
    preferredZoom = readZoom(value);
    try { window.localStorage.setItem(ZOOM_KEY, String(preferredZoom)); } catch {}
    syncZoom();
    document.getElementById("optZoom")?.scrollIntoView({block:"nearest"});
  }
  window.BirdeskZoom = { sync: syncZoom };
  window.addEventListener("resize", syncZoom);
  window.addEventListener("storage", (ev) => {
    if (ev.key === ZOOM_KEY) {
      preferredZoom = readZoom(ev.newValue);
      syncZoom();
    }
  });
  syncZoom();
  const prefersLight = () =>
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;

  function resolveTheme() {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      /* ignore storage access errors */
    }
    return prefersLight() ? "light" : "dark";
  }

  function applyTheme(theme, persist = false) {
    const normalized = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = normalized;
    document.documentElement.style.colorScheme = normalized;
    if (persist) {
      try {
        window.localStorage.setItem(STORAGE_KEY, normalized);
      } catch {
        /* ignore storage access errors */
      }
    }
    syncButtons(normalized);
    try {
      window.chrome?.webview?.postMessage(JSON.stringify({ type: "theme", value: normalized }));
    } catch {
      /* ignore non-webview environments */
    }
  }

  function syncButtons(theme) {
    const active = theme || document.documentElement.dataset.theme || "dark";
    const i18n = typeof window !== "undefined" ? window.BirdeskI18n : null;
    const isEn = i18n?.get?.() === "en";
    const nextTitle =
      active === "dark"
        ? (isEn ? "Switch to light theme" : "Passa al tema chiaro")
        : (isEn ? "Switch to dark theme" : "Passa al tema scuro");
    const labelText =
      active === "dark"
        ? (isEn ? "Light" : "Chiaro")
        : (isEn ? "Dark" : "Scuro");
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      const sun = btn.querySelector("[data-icon-sun]");
      const moon = btn.querySelector("[data-icon-moon]");
      const label = btn.querySelector("[data-theme-label]");
      btn.setAttribute("title", nextTitle);
      btn.setAttribute("aria-label", nextTitle);
      if (sun) sun.classList.toggle("hidden", active !== "dark");
      if (moon) moon.classList.toggle("hidden", active === "dark");
      if (label) label.textContent = labelText;
    });
  }

  document.addEventListener("click", (ev) => {
    const btn = ev.target && ev.target.closest
      ? ev.target.closest("[data-theme-toggle]")
      : null;
    if (!btn) return;
    const cur = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    applyTheme(cur === "dark" ? "light" : "dark", true);
  });

  window.addEventListener("storage", (ev) => {
    if (ev.key === STORAGE_KEY && (ev.newValue === "light" || ev.newValue === "dark")) {
      applyTheme(ev.newValue, false);
    }
  });

  window.BirdeskTheme = {
    get: () => document.documentElement.dataset.theme || resolveTheme(),
    set: (theme) => applyTheme(theme, true),
    toggle: () => applyTheme((document.documentElement.dataset.theme || resolveTheme()) === "dark" ? "light" : "dark", true),
    sync: () => syncButtons(),
  };

  applyTheme(resolveTheme(), false);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => syncButtons(), { once: true });
  }
})();
