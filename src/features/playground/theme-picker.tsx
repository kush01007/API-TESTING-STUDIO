/** Purpose: Shares the Light, Dark and System control across the studio and account pages. */

"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Dropdown } from "./workspace-controls";
import { chooseTheme, currentTheme, subscribeToTheme, type ThemePreference } from "./workspace-theme";

const options = [
  { value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" },
] as const;
const getServerTheme = (): ThemePreference => "system";

export function ThemePicker() {
  const theme = useSyncExternalStore(subscribeToTheme, currentTheme, getServerTheme);
  const Icon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;
  return <Dropdown<ThemePreference> label="Theme" value={theme} options={options} onChange={chooseTheme}
    prefix={<Icon aria-hidden="true" size={15} className="shrink-0 text-secondary" />} className="w-auto shrink-0 gap-1.5 px-2 sm:w-28" />;
}
