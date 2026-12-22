import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};
dark.addEventListener("change", changed);

export const getTheme = (): Theme => {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
};
export function setTheme(t: Theme) {
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try {
    if (t === "system") localStorage.removeItem("theme");
    else localStorage.setItem("theme", t);
  } catch {}
  changed();
}
export const isDark = () => {
  const t = getTheme();
  return t === "dark" || (t === "system" && dark.matches);
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useTheme = () => useSyncExternalStore(subscribe, getTheme);
export const useDark = () => useSyncExternalStore(subscribe, isDark);

/** A setting that is remembered on this device. */
export function stored<T extends string>(key: string, fallback: T) {
  return {
    get: (): T => {
      try {
        return (localStorage.getItem(key) as T | null) ?? fallback;
      } catch {
        return fallback;
      }
    },
    set: (v: T) => {
      try {
        localStorage.setItem(key, v);
      } catch {}
    },
  };
}

export function useMedia(query: string) {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(query).matches,
  );
}
