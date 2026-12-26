"use client";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Range = { start: number; end: number; top: number; bottom: number };

// Measure real CSS grid rows including wrapping titles, score and tag chips.
// Overscan a few rows on both sides, leaving the native page scrollbar intact.
export function WindowedGrid({
  count,
  className = "card-grid",
  singleColumn = false,
  children,
}: {
  count: number;
  className?: string;
  singleColumn?: boolean;
  children: (i: number) => ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const large = !all && count > 24;
  const [range, setRange] = useState<Range>({ start: 0, end: 24, top: 0, bottom: 0 });
  const heights = useRef(new Map<number, number>());
  const shape = useRef("");
  const frame = useRef(0);
  const start = large ? Math.min(range.start, Math.max(0, count - 1)) : 0;
  const end = large ? Math.min(range.end, count) : count;
  useLayoutEffect(() => {
    const el = grid.current;
    if (!large || !el) return;
    // Exhibition mode scrolls inside the cabinet, independently of the page.
    function viewport(element: HTMLElement) {
      if (singleColumn) {
        for (let p = element.parentElement; p && p !== document.body; p = p.parentElement) {
          if (/^(auto|scroll)$/.test(getComputedStyle(p).overflowY)) {
            const top = p.getBoundingClientRect().top + p.clientTop;
            return {
              top: Math.max(top, 0),
              bottom: Math.min(top + p.clientHeight, window.innerHeight),
            };
          }
        }
      }
      return { top: 0, bottom: window.innerHeight };
    }
    function measure() {
      if (!el || !el.clientWidth) return;
      const css = getComputedStyle(el);
      const columns = singleColumn ? 1 : Math.max(1, css.gridTemplateColumns.split(" ").length);
      const gap = parseFloat(css.rowGap) || 0;
      const key = columns + "/" + el.clientWidth;
      if (key !== shape.current) {
        shape.current = key;
        heights.current.clear();
      }
      const sizes = heights.current;
      if (start % columns === 0) {
        for (let i = 0; i < el.children.length; i += columns) {
          const height = el.children[i].getBoundingClientRect().height;
          if (height) sizes.set((start + i) / columns, height);
        }
      }
      const estimate = sizes.get(0) ?? sizes.values().next().value ?? 350;
      const { top, bottom } = viewport(el);
      const y = top - el.getBoundingClientRect().top;
      const overscan = singleColumn ? 650 : 1000;
      let from = 0,
        to = 0,
        before = 0,
        after = 0,
        height = 0;
      const rows = Math.ceil(count / columns);
      for (let r = 0; r < rows; r++) {
        const h = (sizes.get(r) ?? estimate) + gap;
        if (height + h < y - overscan && r < rows - 1) {
          from = r + 1;
          before = height + h;
        }
        if (height < y + bottom - top + overscan || r < from + 1) {
          to = r + 1;
          after = height + h;
        }
        height += h;
      }
      const next = {
        start: from * columns,
        end: Math.min(count, to * columns),
        top: before,
        bottom: Math.max(0, height - after),
      };
      // Keep keyboard focus in the DOM while traversing adjacent rows.
      if (
        el.contains(document.activeElement) &&
        document.activeElement?.matches(":focus-visible")
      ) {
        const card = Array.from(el.children).find((child) =>
          child.contains(document.activeElement),
        );
        if (card) {
          const focused = start + Array.prototype.indexOf.call(el.children, card);
          const rect = card.getBoundingClientRect();
          if (
            (focused < next.start || focused >= next.end) &&
            rect.bottom > top &&
            rect.top < bottom
          )
            return;
        }
      }
      setRange((prev) =>
        prev.start === next.start &&
        prev.end === next.end &&
        prev.top === next.top &&
        prev.bottom === next.bottom
          ? prev
          : next,
      );
    }
    const schedule = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    for (const element of el.children) observer.observe(element);
    if (singleColumn && el.parentElement) observer.observe(el.parentElement);
    window.addEventListener("scroll", schedule, { passive: true, capture: singleColumn });
    document.addEventListener("fullscreenchange", schedule);
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      window.removeEventListener("scroll", schedule, singleColumn);
      document.removeEventListener("fullscreenchange", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [large, count, start, end, singleColumn]);
  return (
    <>
      {large && (
        <button className="text-button show-entire-grid" onClick={() => setAll(true)}>
          显示全部 {count} 部，便于键盘浏览
        </button>
      )}
      <div
        ref={grid}
        className={className}
        style={large ? { paddingTop: range.top, paddingBottom: range.bottom } : undefined}
      >
        {Array.from({ length: Math.max(0, end - start) }, (_, i) => children(start + i))}
      </div>
    </>
  );
}
