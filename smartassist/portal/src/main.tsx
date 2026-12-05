import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "./i18n";
import { PublicApp } from "./public";
import { ToastProvider, usePath } from "./ui";
import "./styles.css";

function App() {
  const path = usePath();
  useEffect(() => {
    if (path.startsWith("/console") || path.startsWith("/smartassist"))
      window.location.replace("/smartassist/");
  }, [path]);
  return (
    <I18nProvider>
      <ToastProvider>
        <PublicApp path={path} />
      </ToastProvider>
    </I18nProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
