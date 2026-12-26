export const palettes = {
  green: { name: "森林绿", scene: "黄昏列车", swatch: "#205d4e" },
  red: { name: "樱桃红", scene: "樱花街道", swatch: "#c44852" },
  blue: { name: "天空蓝", scene: "海岸列车", swatch: "#3675c5" },
  purple: { name: "薰衣草紫", scene: "星空湖畔", swatch: "#8557c5" },
  yellow: { name: "琥珀黄", scene: "银杏大道", swatch: "#d99a16" },
} as const;
export type Palette = keyof typeof palettes;
export type Mode = "light" | "dark" | "system";
export type Appearance = { palette: Palette; mode: Mode; dark: boolean };
export const paletteIds = Object.keys(palettes) as Palette[];
export const paletteKey = "journal-palette";
export const modeKey = "journal-theme";
export const darkQuery = "(prefers-color-scheme: dark)";

export function readAppearance(): Appearance {
  let palette: Palette = "green",
    mode: Mode = "system";
  try {
    const saved = localStorage.getItem(paletteKey);
    const scheme = localStorage.getItem(modeKey);
    if (saved && Object.hasOwn(palettes, saved)) palette = saved as Palette;
    if (scheme === "dark" || scheme === "light") mode = scheme;
  } catch {
    /* Private browsing can disable storage. */
  }
  return { palette, mode, dark: isDark(mode) };
}
export const isDark = (mode: Mode) =>
  mode === "dark" || (mode === "system" && matchMedia(darkQuery).matches);

// Run before the first body paint, even when a cached PWA starts without a connection.
// The script contains only fixed build-time constants. Stored values are allowlisted.
export const appearanceBoot = `(function(){
  var root=document.documentElement,p,m;
  try{p=localStorage.getItem("${paletteKey}");m=localStorage.getItem("${modeKey}");}catch{}
  root.dataset.palette=${JSON.stringify(paletteIds)}.includes(p)?p:"green";
  root.dataset.theme=m==="dark"||m!=="light"&&matchMedia("${darkQuery}").matches?"dark":"light";
})();`;
