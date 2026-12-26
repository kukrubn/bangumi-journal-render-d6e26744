"use client";
import { useEffect, useState, useRef } from "react";
import {
  BookOpen,
  BookMarked,
  CalendarDays,
  ChartNoAxesCombined,
  House,
  PanelsTopLeft,
  Tv,
  Volume2,
  VolumeX,
  Sunset,
} from "lucide-react";
import { shanghaiDay, type Entry } from "@/lib/domain/library";
import type { Book } from "@/lib/domain/reading";
import type { WatchEvent } from "@/lib/domain/journal";
import { useNav } from "./cloud";
import { ReadingStats } from "./reading-stats";
import "./media-room.css";

const tabs = [
  { key: "room", label: "兴趣空间", Icon: House },
  { key: "anime", label: "番剧", Icon: Tv },
  { key: "manga", label: "漫画", Icon: PanelsTopLeft },
  { key: "novel", label: "小说", Icon: BookOpen },
] as const;
type Section = (typeof tabs)[number]["key"];
const modes = {
  smart: "智能 · 每日首次完整播放",
  full: "沉浸 · 每次完整播放",
  short: "简洁 · 快速过渡",
  off: "关闭动效",
};
type Motion = keyof typeof modes;
const pref = (key: string) => {
  try {
    return localStorage.getItem("journal-" + key);
  } catch {
    return null;
  }
};
const setPref = (key: string, value: string) => {
  try {
    localStorage.setItem("journal-" + key, value);
    return true;
  } catch {
    return false;
  }
};
const section = (s: string | null) => tabs.find((t) => t.key === s)?.key;
const start = () => section(pref("start")) ?? "room";
const current = () =>
  typeof location === "undefined" ? "room" : (section(location.hash.slice(1)) ?? start());
const motion = () => {
  const m = pref("motion");
  return m && Object.hasOwn(modes, m) ? (m as Motion) : "smart";
};
export function RoomSettings() {
  const [home, setHome] = useState<Section>("room");
  const [mode, setMode] = useState<Motion>("smart");
  const [sound, setSound] = useState(false);
  const [error, setError] = useState(false);
  const save = (key: string, value: string) => setError(!setPref(key, value));
  useEffect(() => {
    const refresh = () => {
      setHome(start());
      setMode(motion());
      setSound(pref("foley") === "on");
    };
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  return (
    <section className="room-settings">
      <h2>启动与动效</h2>
      <div>
        <label>
          默认启动板块
          <select
            value={home}
            onChange={(e) => {
              setHome(e.target.value as Section);
              save("start", e.target.value);
            }}
          >
            {tabs.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          入场动画
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Motion);
              save("motion", e.target.value);
            }}
          >
            {Object.entries(modes).map(([m, v]) => (
              <option key={m} value={m}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="room-audio">
        <input
          type="checkbox"
          checked={sound}
          onChange={(e) => {
            setSound(e.target.checked);
            save("foley", e.target.checked ? "on" : "off");
          }}
        />
        {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}切换音效
      </label>
      <p className="hint">
        {error
          ? "当前浏览器未能保存启动设置。"
          : "仅保存在此设备。可点按跳过动画，系统开启减少动态效果时自动关闭。"}
      </p>
    </section>
  );
}

// Short original switch clicks and paper rustles. No network or audio assets.
let audio: AudioContext | undefined;
function foley(key: Section) {
  if (pref("foley") !== "on" || typeof AudioContext === "undefined") return;
  try {
    const ctx = (audio ??= new AudioContext());
    void ctx.resume().catch(() => {});
    const tv = key === "anime";
    const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.32), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const taps = tv ? [0, 0.13] : key === "manga" ? [0, 0.1, 0.19] : [0, 0.18, 0.32];
    taps.forEach((delay, i) => {
      const s = ctx.createBufferSource(),
        filter = ctx.createBiquadFilter(),
        vol = ctx.createGain();
      const now = ctx.currentTime + delay,
        length = tv ? 0.048 : key === "manga" ? 0.105 : 0.255;
      s.buffer = noise;
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(tv ? 500 : 1050 + 250 * i, now);
      filter.frequency.linearRampToValueAtTime(tv ? 2500 : 4100, now + length);
      vol.gain.setValueAtTime(0, now);
      vol.gain.linearRampToValueAtTime(tv ? 0.16 : 0.068, now + length * 0.24);
      vol.gain.exponentialRampToValueAtTime(0.0001, now + length);
      s.connect(filter).connect(vol).connect(ctx.destination);
      s.start(now);
      s.stop(now + length);
    });
  } catch {
    /* Sound is optional on devices with restricted playback. */
  }
}

type Intro = { key: Section; short: boolean };
function intro(key: Section): Intro | null {
  const mode = motion();
  if (key === "room" || mode === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches)
    return null;
  const today = shanghaiDay(),
    id = "intro-" + key;
  const short = mode === "short" || (mode === "smart" && pref(id) === today);
  if (!short) setPref(id, today);
  return { key, short };
}
export function useMediaSection(library: boolean) {
  const [active, setActive] = useState<Section>(current);
  const [effect, setEffect] = useState<Intro | null>(null);
  const first = useRef(true);
  const select = (next: Section) => {
    if (next === active) return;
    window.history.pushState(null, "", location.pathname + "#" + next);
    const fx = intro(next);
    setEffect(fx);
    if (fx && !fx.short) foley(next);
    setActive(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  useEffect(() => {
    if (!library) {
      setEffect(null);
      return;
    }
    const restore = () => {
      setActive(current());
      setEffect(null);
    };
    if (first.current) {
      first.current = false;
      setEffect(intro(current()));
    } else restore();
    window.addEventListener("hashchange", restore);
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("hashchange", restore);
    };
  }, [library]);
  useEffect(() => {
    if (!effect) return;
    const t = setTimeout(
      () => setEffect(null),
      effect.short ? 340 : effect.key === "novel" ? 1210 : 940,
    );
    return () => clearTimeout(t);
  }, [effect]);
  return { active, select, effect, skip: () => setEffect(null) };
}
type Media = ReturnType<typeof useMediaSection>;
export function MediaTabs({ media }: { media: Media }) {
  return (
    <nav className="media-tabs" aria-label="切换板块">
      {tabs.map(({ key, label, Icon }) => (
        <button
          type="button"
          key={key}
          aria-pressed={media.active === key}
          onClick={() => media.select(key)}
        >
          <Icon size={18} />
          {label}
        </button>
      ))}
    </nav>
  );
}
export function Room({
  media,
  entries,
  books,
  events,
  guest,
}: {
  media: Media;
  entries: Entry[];
  books: Book[];
  events: WatchEvent[];
  guest: boolean;
}) {
  const navigate = useNav();
  const now = shanghaiDay();
  const today = events.filter((e) => shanghaiDay(new Date(e.watched_at)) === now).length;
  const read = books.filter((b) => b.events.some((e) => e.day === now)).length;
  return (
    <div className="interest-room">
      <header>
        <h1>我的兴趣空间</h1>
        <span>
          <Sunset size={16} />
          今日已看 {today} 集 · 读了 {read} 部
        </span>
      </header>
      <div className="room-scene">
        <img
          src="/art/room.webp"
          alt="夕阳下的书房，电视机、漫画架、翻开的小说、挂历和手账"
          fetchPriority="high"
        />
        <div className="room-light" aria-hidden="true" />
        <button
          className="room-target room-tv"
          onClick={() => media.select("anime")}
          aria-label="电视机，打开番剧"
        >
          <span>
            <Tv />
            番剧
          </span>
        </button>
        <button
          className="room-target room-rack"
          onClick={() => media.select("manga")}
          aria-label="漫画架，打开漫画"
        >
          <span>
            <PanelsTopLeft />
            漫画
          </span>
        </button>
        <button
          className="room-target room-book"
          onClick={() => media.select("novel")}
          aria-label="书桌，打开小说"
        >
          <span>
            <BookOpen />
            小说
          </span>
        </button>
        <a
          className="room-target room-date"
          aria-label="挂历，打开追番日历"
          href={(guest ? "/guest" : "") + "/calendar"}
          onClick={(e) => navigate(e, "calendar")}
        >
          <span>
            <CalendarDays />
            日历
          </span>
        </a>
        <a
          className="room-target room-stats"
          aria-label="手账，打开统计看板"
          href={(guest ? "/guest" : "") + "/dashboard"}
          onClick={(e) => navigate(e, "dashboard")}
        >
          <span>
            <ChartNoAxesCombined />
            统计
          </span>
        </a>
      </div>
      <ReadingStats books={books} events={events} animeCount={entries.length} />
    </div>
  );
}
export function ReadingHero({ books, novel }: { books: Book[]; novel: boolean }) {
  const count = books.reduce((n, b) => n + b.chapter, 0);
  return (
    <section className={"hero reading-hero " + (novel ? "novel" : "manga")}>
      <div className="hero-copy">
        <h1>{novel ? "我的书房" : "我的漫画"}</h1>
        <p>
          {books.length} 部收藏 <span>·</span> 已读 {+count.toFixed(2)} {novel ? "章" : "话"}
        </p>
      </div>
    </section>
  );
}
export function Entrance({ media, books }: { media: Media; books: Book[] }) {
  const fx = media.effect;
  if (!fx || fx.key !== media.active) return null;
  const last = books.find((b) => b.status === "reading" && b.chapter > 0);
  return (
    <button
      type="button"
      key={fx.key}
      className={"entrance " + fx.key + (fx.short ? " fast" : "")}
      onClick={media.skip}
      aria-label="跳过入场动画"
    >
      {!fx.short && (
        <span aria-hidden="true" className="entry-scene">
          {fx.key === "anime" ? (
            <>
              <i className="crt-shutter top" />
              <i className="crt-shutter bottom" />
              <i className="crt-beam" />
              <i className="scanlines" />
            </>
          ) : fx.key === "manga" ? (
            <>
              <i className="panel one" />
              <i className="panel two" />
              <i className="panel three" />
              <i className="ink-burst">唰</i>
            </>
          ) : (
            <>
              <i className="dust" />
              <i className="bound-book">
                <b className="leaf back" />
                <b className="leaf last" />
                <b className="leaf sheet first" />
                <b className="leaf sheet second" />
                <b className="leaf sheet third" />
                <b className="leaf jacket">
                  <BookMarked />
                  <em>阅读手账</em>
                </b>
                <b className="ribbon" />
              </i>
              <em className="chapter-line">
                {last ? "上一次，你停在了第 " + last.chapter + " 章" : "又一次，故事从这里开始。"}
              </em>
            </>
          )}
        </span>
      )}
    </button>
  );
}
