"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { BookMarked, Check, ImagePlus, RotateCcw } from "lucide-react";
import type { Book } from "@/lib/domain/reading";
import type { ReadingVolume } from "@/lib/domain/reading-extra";
import { ordinal } from "@/lib/domain/reading-bookcase";
import { httpUrl } from "@/lib/domain/library";
import { prepareBookCover } from "./reading-image";

type Copy = { book: Book; volume: ReadingVolume };
const swatches = ["#235348", "#864138", "#34496b", "#604376", "#856333", "#a85271", "#ffeac1"];
function contrast(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#0b0a08" : "white";
}
export function spineStyle(v: ReadingVolume) {
  if (!v.spineColor) return;
  return { "--jacket": v.spineColor, "--spine-ink": contrast(v.spineColor) } as CSSProperties;
}
function cover({ volume, book }: Copy) {
  // While typing a new URL, don't make requests to partial/relative paths.
  try {
    return httpUrl(volume.cover) || book.customCover || book.cover;
  } catch {
    return null;
  }
}
export const spineOrigin = ({ volume, book }: Copy) => book.id + "-" + (volume.id || volume.label);

export function Jacket(props: Copy) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = cover(props);
  return (
    <div className="spine-jacket" aria-hidden="true">
      {url && url !== failed ? (
        <img
          alt=""
          src={url}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(url)}
        />
      ) : (
        <>
          <BookMarked />
          <strong>{props.book.title}</strong>
        </>
      )}
    </div>
  );
}

export function Spine({ book, volume: v }: Copy) {
  const [failed, setFailed] = useState<string | null>(null);
  const n = ordinal(v);
  let src = v.spineImage === "cover" ? cover({ book, volume: v }) : v.spineImage;
  if (src && !src.startsWith("data:image/jpeg;base64,")) {
    try {
      src = httpUrl(src);
    } catch {
      src = null;
    }
  }
  return (
    <>
      {src && src !== failed && (
        <img
          className="spine-ink"
          alt=""
          src={src}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      )}
      <span aria-hidden="true">
        {v.status === "completed" ? <Check size={15} /> : v.status === "reading" ? "●" : "○"}
      </span>
      <b>{v.spineText || (n ? book.title : v.label)}</b>
      <em>
        {n
          ? String(n).padStart(2, "0")
          : v.kind === "extra"
            ? "外"
            : v.kind === "special"
              ? "特"
              : "卷"}
      </em>
    </>
  );
}

// A fixed, temporary two-sided copy can travel between the shelf and Radix's
// clipped dialog. The real image stays in the layout and is never focusable.
export function TurnedBook(props: Copy) {
  const target = useRef<HTMLDivElement>(null);
  const origin = useRef(spineOrigin(props));
  useLayoutEffect(() => {
    const node = target.current;
    if (
      !node ||
      !node.animate ||
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.querySelector('.reading-shelf[data-animate="false"]')
    )
      return;
    const root = node.closest("dialog") ?? document.body;
    const button = root.querySelector('[data-spine-key="' + CSS.escape(origin.current) + '"]');
    const dest = node.getBoundingClientRect();
    if (!dest.height) return;
    const src = button?.getBoundingClientRect();
    const dx = src ? src.right - dest.left : 0;
    const dy = src ? src.top + src.height / 2 - dest.top - dest.height / 2 : 0;
    const scale = src ? src.height / dest.height : 1;
    const model = node.cloneNode(true) as HTMLElement;
    model.classList.add("spine-flight");
    Object.assign(model.style, {
      top: dest.top + "px",
      left: dest.left + "px",
      width: dest.width + "px",
      height: dest.height + "px",
    });
    root.append(model);
    node.style.visibility = "hidden";
    const move = (x: number, y: number, angle: number, s: number, tilt: number) =>
      `translate(${x}px,${y}px) perspective(1150px) rotateZ(${tilt}deg) rotateY(${angle}deg) scale(${s})`;
    const flight = model.animate(
      [
        { transform: move(dx, dy, 90, scale, 0) },
        { offset: 0.24, transform: move(dx * 0.94, dy * 0.94 - 13, 79, scale * 1.08, -4) },
        { offset: 0.71, transform: move(dx * 0.17, dy * 0.17 - 9, 24, 1.07, -2) },
        { transform: move(0, 0, 0, 1, 0) },
      ],
      { duration: src ? 590 : 390, easing: "cubic-bezier(.21,.56,.35,1)" },
    );
    const finish = () => {
      model.remove();
      node.style.visibility = "";
    };
    flight.onfinish = finish;
    return () => {
      flight.cancel();
      finish();
    };
  }, []);
  return (
    <div className="volume-model" aria-hidden="true" ref={target}>
      <Jacket {...props} />
      <div className="spine-copy model-edge" style={spineStyle(props.volume)}>
        <Spine {...props} />
      </div>
    </div>
  );
}

export function SpineDesigner({
  book,
  volume: v,
  change,
  busy,
  loading,
}: {
  book: Book;
  volume: ReadingVolume;
  change: (v: Partial<ReadingVolume>) => void;
  busy: boolean;
  loading: (state: boolean) => void;
}) {
  const [error, setError] = useState("");
  const custom = v.spineImage?.startsWith("data:image/jpeg;base64,");
  const link = custom || v.spineImage === "cover" ? "" : v.spineImage || "";
  async function upload(file: File) {
    if (busy) return;
    loading(true);
    setError("");
    try {
      change({ spineImage: await prepareBookCover(file, "spine") });
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取图片");
    } finally {
      loading(false);
    }
  }
  return (
    <details className="extra-fields spine-design">
      <summary>书脊设计 · 颜色、文字与图片</summary>
      <div className="spine-workbench">
        <div className="spine-copy sample-spine" style={spineStyle(v)} aria-label="书脊预览">
          <Spine book={book} volume={v} />
        </div>
        <div>
          <label>
            书脊文字
            <input
              name="spineText"
              maxLength={60}
              placeholder="沿用书名或卷名"
              value={v.spineText ?? ""}
              onChange={(e) => change({ spineText: e.target.value })}
            />
          </label>
          <div className="spine-swatches" role="group" aria-label="书脊颜色">
            {swatches.map((color) => (
              <button
                className="spine-swatch"
                type="button"
                key={color}
                aria-label={"使用颜色 " + color}
                aria-pressed={v.spineColor === color}
                style={{ background: color, color: contrast(color) }}
                onClick={() => change({ spineColor: color })}
              >
                {v.spineColor === color && <Check size={15} />}
              </button>
            ))}
            <input
              aria-label="自定义书脊颜色"
              type="color"
              name="spineColor"
              value={v.spineColor ?? swatches[0]}
              onChange={(e) => change({ spineColor: e.target.value })}
            />
          </div>
          <button
            className="reading-link"
            type="button"
            disabled={busy}
            onClick={() => {
              change({ spineText: undefined, spineColor: undefined, spineImage: undefined });
              setError("");
            }}
          >
            <RotateCcw size={14} />
            恢复默认书脊
          </button>
        </div>
      </div>
      <fieldset disabled={busy} className="spine-pictures">
        <label className="btn small neutral">
          <ImagePlus size={15} />
          {custom ? "更换图片" : "上传书脊图"}
          <input
            aria-label="选择书脊图片"
            name="spineFile"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </label>
        {!!cover({ book, volume: v }) && (
          <button
            className="btn small neutral"
            type="button"
            aria-pressed={v.spineImage === "cover"}
            onClick={() => {
              setError("");
              change({ spineImage: "cover" });
            }}
          >
            用封面
          </button>
        )}
        {v.spineImage && (
          <button
            className="reading-link"
            type="button"
            onClick={() => {
              setError("");
              change({ spineImage: undefined });
            }}
          >
            清除图片
          </button>
        )}
        <label>
          书脊图片链接
          <input
            name="spineImage"
            type="url"
            value={link}
            placeholder="或粘贴 https://…"
            maxLength={2048}
            onChange={(e) => {
              setError("");
              change({ spineImage: e.target.value });
            }}
          />
        </label>
      </fieldset>
      <p className="hint" role="status">
        {custom ? "已选本机图片。" : v.spineImage === "cover" ? "随封面更新。" : ""}JPG、PNG 或
        WebP，限 8 MB。取中间窄幅，压缩后随作品保存。
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </details>
  );
}
