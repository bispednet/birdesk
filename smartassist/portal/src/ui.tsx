import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useI18n, type Lang } from "./i18n";

const paths: Record<string, ReactNode> = {
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5v1" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H5v18h14V8l-5-5Z" />
      <path d="M14 3v5h5M8 12h8m-8 4h6" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 6 9 7 9-7" />
    </>
  ),
  phone: <path d="m6 3-3 3c0 8 7 15 15 15l3-3-5-4-3 2-5-5 2-3-4-5Z" />,
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="13" rx="2" />
      <path d="M16 8V3H3v13h5" />
    </>
  ),
  external: <path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7" />,
  message: <path d="M4 4h16v13H9l-5 4V4Z" />,
  play: <path d="m9 5 11 7-11 7V5Z" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7v1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2m0 14v2M5.64 5.64l1.41 1.41m9.9 9.9 1.41 1.41M3 12h2m14 0h2M5.64 18.36l1.41-1.41m9.9-9.9 1.41-1.41" />
    </>
  ),
  moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />,
};

export function Icon({
  name,
  size = 20,
  className = "",
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.file}
    </svg>
  );
}

export function navigate(path: string) {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo({ top: 0 });
}

export function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const change = () => setPath(window.location.pathname);
    window.addEventListener("popstate", change);
    return () => window.removeEventListener("popstate", change);
  }, []);
  return path;
}

export function Link({
  href,
  children,
  className = "",
  onClick,
  ...rest
}: {
  href: string;
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  [key: string]: unknown;
}) {
  return (
    <a
      href={href}
      className={className}
      {...rest}
      onClick={(event) => {
        if (
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          href.startsWith("/")
        ) {
          event.preventDefault();
          navigate(href);
          onClick?.();
        }
      }}
    >
      {children}
    </a>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <img
        className="brand-symbol"
        src="/brand/bisped-symbol.svg"
        alt="Bisped"
      />
    );
  }
  return (
    <span className="logo-pair">
      <img
        className="brand-wordmark logo-for-light"
        src="/brand/birdesk-wordmark.svg"
        alt="birdesk — bisped remote desktop"
      />
      <img
        className="brand-wordmark logo-for-dark"
        src="/brand/birdesk-wordmark-dark.svg"
        alt="birdesk — bisped remote desktop"
      />
    </span>
  );
}

export function getInitialTheme(): "dark" | "light" {
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  try {
    const saved = localStorage.getItem("bisped-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* ignore storage error */
  }
  return window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

export function applyBispedTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  try {
    localStorage.setItem("bisped-theme", theme);
  } catch {
    /* ignore storage error */
  }
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { lang } = useI18n();
  const [theme, setTheme] = useState<"dark" | "light">(() => getInitialTheme());
  useEffect(() => {
    applyBispedTheme(theme);
  }, [theme]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === "bisped-theme" &&
        (e.newValue === "light" || e.newValue === "dark")
      ) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const next = theme === "dark" ? "light" : "dark";
  const label =
    lang === "en"
      ? theme === "dark"
        ? "Light"
        : "Dark"
      : theme === "dark"
        ? "Chiaro"
        : "Scuro";
  const title =
    lang === "en"
      ? theme === "dark"
        ? "Switch to light theme"
        : "Switch to dark theme"
      : theme === "dark"
        ? "Passa al tema chiaro"
        : "Passa al tema scuro";

  return (
    <button
      type="button"
      className={`theme-toggle ${className}`.trim()}
      onClick={() => setTheme(next)}
      title={title}
      aria-label={title}
      data-theme-toggle=""
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
      <span>{label}</span>
    </button>
  );
}

export function Loading({ label }: { label?: string }) {
  const { lang } = useI18n();
  const text = label ?? (lang === "en" ? "Loading…" : "Caricamento…");
  return (
    <div className="loading" role="status">
      <span className="spinner" />
      {text}
    </div>
  );
}

export function ErrorState({
  error,
  retry,
}: {
  error: Error | string;
  retry?: () => void;
}) {
  const { lang } = useI18n();
  return (
    <div className="error-state" role="alert">
      <Icon name="info" />
      <div>
        <strong>
          {lang === "en"
            ? "Something went wrong"
            : "Qualcosa non è andato a buon fine"}
        </strong>
        <p>{typeof error === "string" ? error : error.message}</p>
        {retry && (
          <button className="text-button" onClick={retry}>
            {lang === "en" ? "Retry" : "Riprova"}
          </button>
        )}
      </div>
    </div>
  );
}

export function Empty({
  icon = "file",
  title,
  children,
  action,
}: {
  icon?: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={30} />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

const statusLabelsByLang: Record<Lang, Record<string, string>> = {
  it: {
    new: "Nuovo",
    in_progress: "In lavorazione",
    waiting_customer: "In attesa del cliente",
    resolved: "Risolto",
    closed: "Chiuso",
  },
  en: {
    new: "New",
    in_progress: "In progress",
    waiting_customer: "Waiting for customer",
    resolved: "Resolved",
    closed: "Closed",
  },
};

export function Status({ value }: { value: string }) {
  const { lang } = useI18n();
  return (
    <Badge
      tone={
        value === "new"
          ? "red"
          : value === "in_progress"
            ? "blue"
            : value === "resolved"
              ? "green"
              : value === "waiting_customer"
                ? "amber"
                : "neutral"
      }
    >
      {statusLabelsByLang[lang][value] ?? value}
    </Badge>
  );
}

export function dateTime(value?: string, lang: Lang = "it") {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "it-IT", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

const ToastContext = createContext<(text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const { lang } = useI18n();
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  return (
    <ToastContext.Provider value={setToast}>
      {children}
      {toast && (
        <div className="toast" role="status">
          <Icon name="check" />
          {toast}
          <button
            className="icon-button"
            aria-label={lang === "en" ? "Dismiss notice" : "Chiudi notifica"}
            onClick={() => setToast("")}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
