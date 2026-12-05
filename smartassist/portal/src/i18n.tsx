import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { setApiLang } from "./api";
import { normalizeLang } from "./utils.mjs";

export type Lang = "it" | "en";

const STORAGE_KEY = "birdesk-lang";

export function getInitialLang(): Lang {
  try {
    const param = new URLSearchParams(window.location.search).get("lang");
    if (param === "it" || param === "en") return param;
  } catch {
    /* ignore URL parsing failure */
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "it" || saved === "en") return saved;
  } catch {
    /* ignore storage failure */
  }
  return normalizeLang(
    typeof navigator !== "undefined" ? navigator.language : "it",
  );
}

type I18nCtx = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
};

const I18nContext = createContext<I18nCtx>({
  lang: "it",
  setLang: () => {},
  toggleLang: () => {},
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => getInitialLang());

  const applyLang = useCallback((next: Lang) => {
    document.documentElement.lang = next;
    setApiLang(next);
    document.title =
      next === "en"
        ? "birdesk — bisped Remote Support"
        : "birdesk — Assistenza remota bisped";
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute(
        "content",
        next === "en"
          ? "birdesk is bisped's remote support portal. Download the client, request assistance and track your repair or support session."
          : "birdesk è il punto di accesso all'assistenza remota bisped. Scarica il client, richiedi assistenza e segui il tuo intervento.",
      );
    }
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore storage failure */
    }
  }, []);

  useEffect(() => {
    applyLang(lang);
  }, [lang, applyLang]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === STORAGE_KEY &&
        (e.newValue === "it" || e.newValue === "en")
      ) {
        setLangState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLang = useCallback((next: Lang) => setLangState(next), []);
  const toggleLang = useCallback(
    () => setLangState((prev) => (prev === "it" ? "en" : "it")),
    [],
  );

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}

export function LangToggle({ className = "" }: { className?: string }) {
  const { lang, toggleLang } = useI18n();
  const title =
    lang === "it" ? "Switch language to English" : "Passa alla lingua italiana";
  return (
    <button
      type="button"
      className={`theme-toggle ${className}`.trim()}
      onClick={toggleLang}
      title={title}
      aria-label={title}
      data-lang-toggle=""
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
      </svg>
      <span>{lang === "it" ? "EN" : "IT"}</span>
    </button>
  );
}
