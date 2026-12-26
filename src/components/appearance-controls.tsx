"use client";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { palettes, paletteIds } from "@/lib/appearance";
import { useAppearance } from "./appearance-provider";

const modes = [
  { id: "light", label: "浅色", Icon: Sun },
  { id: "dark", label: "深色", Icon: Moon },
  { id: "system", label: "跟随系统", Icon: Monitor },
] as const;

export function AppearanceControls() {
  const { palette, mode, choose, temporary } = useAppearance();
  const active = palettes[palette];
  return (
    <div className="appearance-controls">
      <div className="scene-preview" aria-live="polite" aria-atomic="true">
        <strong>{active.name}</strong>
        <span>{active.scene}</span>
      </div>
      <div role="group" aria-label="主题颜色" className="palette-choices">
        {paletteIds.map((id) => {
          const item = palettes[id];
          return (
            <button
              key={id}
              type="button"
              aria-pressed={palette === id}
              aria-label={item.name}
              title={item.scene}
              onClick={() => choose({ palette: id })}
            >
              <span style={{ backgroundColor: item.swatch }}>
                {palette === id && <Check size={18} strokeWidth={3} aria-hidden="true" />}
              </span>
              {item.name}
            </button>
          );
        })}
      </div>
      <div role="group" aria-label="明暗模式" className="mode-choices">
        {modes.map(({ id, label, Icon }) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            onClick={() => choose({ mode: id })}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <p className="appearance-note" role="status">
        {temporary ? "浏览器无法保存设置，本次打开期间有效。" : "外观仅保存在这台设备上。"}
      </p>
    </div>
  );
}

export function AppearanceSettings() {
  return (
    <section className="appearance-settings">
      <h2>外观与主题</h2>
      <AppearanceControls />
    </section>
  );
}
