export type Theme = "dark" | "light" | "oled";

const THEME_KEY = "lan-chat-theme";

export const THEMES: { id: Theme; label: string; color: string }[] = [
  { id: "dark", label: "Dark", color: "#0b141a" },
  { id: "light", label: "Light", color: "#efeae2" },
  { id: "oled", label: "OLED", color: "#000000" },
];

function isTheme(value: string | null): value is Theme {
  return value === "dark" || value === "light" || value === "oled";
}

export function loadTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (isTheme(stored)) return stored;
  } catch {
    /* ignore */
  }
  return "dark";
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      "content",
      theme === "light" ? "#efeae2" : theme === "oled" ? "#000000" : "#0b141a",
    );
  }
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* ignore */
  }
}

export function nextTheme(theme: Theme): Theme {
  const order: Theme[] = ["dark", "light", "oled"];
  return order[(order.indexOf(theme) + 1) % order.length];
}
