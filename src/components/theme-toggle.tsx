"use client";
import { Moon, Palette, Sun } from "lucide-react";
import { useState } from "react";
import { Modal } from "./ui/dialog";
import { useAppearance } from "./appearance-provider";
import { AppearanceControls } from "./appearance-controls";

export function ThemeToggle() {
  const { dark, choose } = useAppearance();
  const [open, setOpen] = useState(false);
  const switchLabel = dark ? "切换浅色模式" : "切换深色模式";
  return (
    <div className="theme-tools">
      <button
        type="button"
        className="icon-btn palette-trigger"
        aria-label="主题配色"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="主题配色"
        onClick={() => setOpen(true)}
      >
        <Palette size={19} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={() => choose({ mode: dark ? "light" : "dark" })}
        aria-label={switchLabel}
        title={switchLabel}
      >
        {dark ? <Sun size={18} /> : <Moon size={18} />}
      </button>
      {open && (
        <Modal title="主题配色" onClose={() => setOpen(false)}>
          <div className="modal-body">
            <AppearanceControls />
          </div>
        </Modal>
      )}
    </div>
  );
}
