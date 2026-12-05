(() => {
  try {
    const saved = localStorage.getItem("bisped-theme");
    const theme =
      saved === "light" || saved === "dark"
        ? saved
        : window.matchMedia &&
            window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  } catch {
    document.documentElement.dataset.theme = "dark";
  }
})();
