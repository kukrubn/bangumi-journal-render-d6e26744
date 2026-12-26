"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Film } from "lucide-react";

let observer: IntersectionObserver | undefined;
const waiting = new WeakMap<Element, () => void>();
function observe(img: HTMLImageElement, load: () => void) {
  if (!("IntersectionObserver" in window)) {
    load();
    return;
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer?.unobserve(entry.target);
        waiting.get(entry.target)?.();
        waiting.delete(entry.target);
      }
    },
    { rootMargin: "480px 0px" },
  );
  waiting.set(img, load);
  observer.observe(img);
  return () => {
    observer?.unobserve(img);
    waiting.delete(img);
  };
}

function choices(url: string) {
  // Never rewrite personal links or forward them to a catalogue service.
  const match =
    /^https?:\/\/((?:lain\.)?bgm\.tv)\/(?:r\/\d{1,4}\/)?(pic\/cover\/[a-z]\/([\w/-]+)\.(?:jpg|jpeg|png|webp)(?:\?v=\d+)?)$/i.exec(
      url,
    );
  if (!match) return [url];
  const base = "https://" + match[1] + "/";
  const first = url.replace(/^http:/i, "https:");
  const other = base + (first === base + match[2] ? "r/400/" : "") + match[2];
  return [first, other];
}
export function ProgressiveCover({
  url,
  alt,
  fallback,
  priority = false,
}: {
  url: string;
  alt: string;
  fallback: ReactNode;
  priority?: boolean;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(0);
  const [near, setNear] = useState(priority);
  const [ready, setReady] = useState(false);
  const sources = choices(url);
  const src = sources[index];
  useEffect(() => {
    if (near || !ref.current) return;
    return observe(ref.current, () => setNear(true));
  }, [near]);
  useEffect(() => {
    if (src) return;
    const retry = () => setIndex(0);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [src]);
  if (!src) return fallback;
  return (
    <img
      key={index}
      ref={ref}
      src={near ? src : undefined}
      className={ready ? "poster-image ready" : "poster-image"}
      alt={alt}
      referrerPolicy="no-referrer"
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      onLoad={() => setReady(true)}
      onError={() => {
        if (sources.length > 1) {
          try {
            navigator.serviceWorker?.controller?.postMessage({ type: "broken-cover", url: src });
          } catch {
            /* optional cache */
          }
        }
        setReady(false);
        setIndex(index + 1);
      }}
    />
  );
}

export function Cover({ url, name }: { url: string | null; name: string }) {
  const fallback = (
    <span className="cover-fallback" aria-label={name + " 暂无封面"}>
      <Film size={28} strokeWidth={1.4} />
    </span>
  );
  return url ? (
    <ProgressiveCover key={url} url={url} alt={name + " 封面"} fallback={fallback} />
  ) : (
    fallback
  );
}
