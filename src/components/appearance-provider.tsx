"use client";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import {
  darkQuery,
  isDark,
  modeKey,
  paletteKey,
  readAppearance,
  type Appearance,
  type Palette,
  type Mode,
} from "@/lib/appearance";

type Choice = { palette: Palette } | { mode: Mode };
type Value = Appearance & { choose: (choice: Choice) => void; temporary: boolean };
const Context = createContext<Value | null>(null);
export function useAppearance() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing appearance provider");
  return value;
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Appearance>({
    palette: "green",
    mode: "system",
    dark: false,
  });
  const [temporary, setTemporary] = useState(false);
  const choose = useCallback((choice: Choice) => {
    try {
      if ("palette" in choice) localStorage.setItem(paletteKey, choice.palette);
      else localStorage.setItem(modeKey, choice.mode);
    } catch {
      setTemporary(true);
    }
    setCurrent((prev) =>
      "palette" in choice
        ? { ...prev, ...choice }
        : { ...prev, ...choice, dark: isDark(choice.mode) },
    );
  }, []);

  useLayoutEffect(() => {
    const media = matchMedia(darkQuery);
    const read = () => setCurrent(readAppearance());
    const storage = (event: StorageEvent) => {
      if (!event.key || event.key === modeKey || event.key === paletteKey) read();
    };
    const followSystem = () =>
      setCurrent((prev) => (prev.mode === "system" ? { ...prev, dark: media.matches } : prev));
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) read();
    };
    read();
    media.addEventListener("change", followSystem);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", restore);
    return () => {
      media.removeEventListener("change", followSystem);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.palette = current.palette;
    root.dataset.theme = current.dark ? "dark" : "light";
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue("--chrome").trim();
  }, [current]);

  return <Context.Provider value={{ ...current, choose, temporary }}>{children}</Context.Provider>;
}
