/** Purpose: Stores only the workspace theme preference and applies it before the first paint. */

export type ThemePreference = "system" | "light" | "dark";
export const themeStorageKey = "api-testing-studio.theme";
const themeChangeEvent = "studio-theme-change";

export const initializeTheme = `try{const theme=localStorage.getItem("${themeStorageKey}");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme}catch{}`;

export function currentTheme(): ThemePreference {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

function applyTheme(theme: string | null) {
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

export function chooseTheme(theme: ThemePreference) {
  applyTheme(theme);
  try { localStorage.setItem(themeStorageKey, theme); } catch { /* Keep the active choice when storage is unavailable. */ }
  window.dispatchEvent(new Event(themeChangeEvent));
}

export function subscribeToTheme(onChange: () => void) {
  function sync(event: StorageEvent) {
    if (event.key !== themeStorageKey && event.key !== null) return;
    applyTheme(event.newValue);
    onChange();
  }
  window.addEventListener("storage", sync);
  window.addEventListener(themeChangeEvent, onChange);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(themeChangeEvent, onChange);
  };
}
