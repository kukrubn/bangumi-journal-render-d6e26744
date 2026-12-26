"use client";
import { useEffect, useId, useMemo, useState, useRef } from "react";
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
  MoonStar,
  Sun,
  Sprout,
  BadgeCheck,
  Heart,
  Sunset,
} from "lucide-react";
import { shanghaiDay, type Entry } from "@/lib/domain/library";
import type { Book } from "@/lib/domain/reading";
import type { WatchEvent } from "@/lib/domain/journal";
import type { Pick as WatchPick } from "@/lib/domain/today";
import type { ReminderPreferences } from "@/lib/domain/notifications";
import { readGoal } from "@/lib/domain/reading-timer";
import {
  atmosphere,
  roomLights,
  roomSeasons,
  roomSignals,
  signalText,
} from "@/lib/domain/room-signals";
import { RoomCat, RoomScenery } from "./room-art";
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
function scenePref<T extends { auto: string }>(key: string, choices: T): keyof T {
  const value = pref(key);
  return value && Object.hasOwn(choices, value) ? (value as keyof T) : "auto";
}
export function RoomSettings() {
  const [home, setHome] = useState<Section>("room");
  const [mode, setMode] = useState<Motion>("smart");
  const [light, setLight] = useState<keyof typeof roomLights>("auto");
  const [season, setSeason] = useState<keyof typeof roomSeasons>("auto");
  const [sound, setSound] = useState(false);
  const [error, setError] = useState(false);
  const save = (key: string, value: string) => setError(!setPref(key, value));
  useEffect(() => {
    const refresh = () => {
      setHome(start());
      setMode(motion());
      setLight(scenePref("room-light", roomLights));
      setSeason(scenePref("room-season", roomSeasons));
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
        <label>
          书房光线
          <select
            value={light}
            onChange={(e) => {
              setLight(e.target.value as keyof typeof roomLights);
              save("room-light", e.target.value);
            }}
          >
            {Object.entries(roomLights).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          窗外季节
          <select
            value={season}
            onChange={(e) => {
              setSeason(e.target.value as keyof typeof roomSeasons);
              save("room-season", e.target.value);
            }}
          >
            {Object.entries(roomSeasons).map(([k, v]) => (
              <option key={k} value={k}>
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
          : "仅保存在此设备。点房间里的台灯可临时切换光线，也可以摸摸窗边的猫。系统开启减少动态效果时会跳过动画。"}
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
type Light = ReturnType<typeof atmosphere>["light"];
function useScenery(ownerId: string) {
  const [now, setNow] = useState(() => new Date());
  const [scene, setScene] = useState<{
    light: keyof typeof roomLights;
    season: keyof typeof roomSeasons;
    animate: boolean;
    goal: number;
  }>({ light: "auto", season: "auto", animate: false, goal: 0 });
  const [override, setOverride] = useState<Light | null>(null);
  useEffect(() => {
    const refresh = () => {
      setOverride(null);
      setScene({
        light: scenePref("room-light", roomLights),
        season: scenePref("room-season", roomSeasons),
        animate: motion() !== "off",
        goal: readGoal(ownerId),
      });
    };
    const goalChanged = () => setScene((s) => ({ ...s, goal: readGoal(ownerId) }));
    const tick = () => {
      if (!document.hidden) setNow(new Date());
    };
    const onStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        ["journal-room-light", "journal-room-season", "journal-motion"].includes(event.key)
      )
        refresh();
      else goalChanged();
    };
    tick();
    refresh();
    const timer = setInterval(tick, 60000);
    window.addEventListener("storage", onStorage);
    window.addEventListener("journal-reading-timer", goalChanged);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("journal-reading-timer", goalChanged);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ownerId]);
  const { light: base, season } = atmosphere(now, scene.light, scene.season);
  const light = override ?? base;
  function changeLight() {
    const next = light === "day" ? "evening" : light === "evening" ? "night" : "day";
    setOverride(next === base ? null : next);
  }
  return { now, light, season, changeLight, animate: scene.animate, goal: scene.goal };
}

const catSounds = ["呼噜呼噜…", "喵呜～", "再摸一下！"];
export function Room({
  media,
  entries,
  books,
  events,
  guest,
  ownerId,
  board,
  reminders,
  today,
}: {
  media: Media;
  entries: Entry[];
  books: Book[];
  events: WatchEvent[];
  guest: boolean;
  ownerId: string;
  board: WatchPick[];
  reminders: ReminderPreferences;
  today: string;
}) {
  const navigate = useNav();
  const { now, light, season, changeLight, animate, goal } = useScenery(ownerId);
  const { anime, manga, novel, minutes, read } = useMemo(
    () => roomSignals(board, books, reminders, today, now),
    [board, books, reminders, today, now],
  );
  const watched = useMemo(
    () => events.filter((e) => shanghaiDay(new Date(e.watched_at)) === today).length,
    [events, today],
  );
  const signals = { anime: signalText(anime), manga: signalText(manga), novel: signalText(novel) };
  const reached = goal > 0 && minutes >= goal;
  const [tip, setTip] = useState<"cat" | "lamp" | null>(null);
  const [pets, setPets] = useState(0);
  const [tap, setTap] = useState(0);
  useEffect(() => {
    if (!tip) return;
    const timer = setTimeout(() => setTip(null), tip === "cat" ? 2600 : 1700);
    return () => clearTimeout(timer);
  }, [tip, tap]);
  const Icon = light === "night" ? MoonStar : light === "day" ? Sun : Sunset;
  const mood = roomSeasons[season] + " · " + roomLights[light];
  return (
    <div className="interest-room">
      <header>
        <h1>我的兴趣空间</h1>
        <span title={mood}>
          <Icon size={16} />
          今日已看 {watched} 集 · 读了 {read} 部
        </span>
      </header>
      <div className="room-scene" data-light={light} data-season={season} data-animate={animate}>
        <img src="/art/room.webp" alt={mood + "，窗边有只小猫的书房"} fetchPriority="high" />
        <div className="room-light" aria-hidden="true" />
        <RoomScenery light={light} season={season} />
        <button
          className="room-target room-tv"
          onClick={() => media.select("anime")}
          aria-label="电视机，打开番剧"
          title={signals.anime}
        >
          {signals.anime && <i className="room-indicator" aria-hidden="true" />}
          <span>
            <Tv />
            番剧
          </span>
        </button>
        <button
          className="room-target room-rack"
          onClick={() => media.select("manga")}
          aria-label="漫画架，打开漫画"
          title={signals.manga}
        >
          {signals.manga && (
            <i className="room-spine" aria-hidden="true">
              {manga.ready > 0 ? <Sprout /> : "新"}
            </i>
          )}
          <span>
            <PanelsTopLeft />
            漫画
          </span>
        </button>
        <button
          className="room-target room-book"
          onClick={() => media.select("novel")}
          aria-label="书桌，打开小说"
          title={signals.novel}
        >
          {signals.novel && (
            <i className="room-bookmark" aria-hidden="true">
              {novel.ready > 0 ? <Sprout /> : "新"}
            </i>
          )}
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
          {reached && <BadgeCheck className="room-stamp" aria-hidden="true" />}
          <span>
            <ChartNoAxesCombined />
            统计
          </span>
        </a>
        <button
          type="button"
          className="room-lamp"
          aria-label="切换书房光线"
          title={"切换光线 · " + mood}
          onClick={() => {
            changeLight();
            setTap((n) => n + 1);
            setTip("lamp");
          }}
        />
        {tip === "cat" && animate && <RoomCat key={pets} />}
        <button
          type="button"
          className="room-cat"
          aria-label="摸摸小猫"
          title="摸摸小猫"
          onClick={() => {
            setPets((n) => n + 1);
            setTap((n) => n + 1);
            setTip("cat");
          }}
        />
        <div aria-live="polite" className="room-reply">
          {tip && (
            <p key={tap} className={"room-tip room-tip-" + tip}>
              {tip === "lamp" ? (
                <>
                  <Icon />
                  {mood}
                </>
              ) : (
                <>
                  <Heart />
                  {catSounds[(pets - 1) % catSounds.length]}
                </>
              )}
            </p>
          )}
        </div>
      </div>
      {(goal > 0 || signals.anime || signals.manga || signals.novel) && (
        <div className="room-progress">
          {(["anime", "manga", "novel"] as const).map(
            (key) =>
              signals[key] && (
                <button key={key} type="button" onClick={() => media.select(key)}>
                  {key === "anime" ? <Tv /> : key === "manga" ? <PanelsTopLeft /> : <BookOpen />}
                  {{ anime: "番剧", manga: "漫画", novel: "小说" }[key]} · {signals[key]}
                </button>
              ),
          )}
          {goal > 0 && (
            <div>
              {reached ? (
                <>
                  <BadgeCheck />
                  今日阅读达标
                </>
              ) : (
                "今日阅读"
              )}
              <progress aria-label="今日阅读目标" max={goal} value={Math.min(goal, minutes)} />
              {minutes} / {goal} 分钟
            </div>
          )}
        </div>
      )}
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
// Each strip hinges on the previous one, so the tip of the page follows the
// spine with a delay. Both faces display matching slices of a continuous page.
function PageFold({ part = 0, illustrated }: { part?: number; illustrated: boolean }) {
  return (
    <span className="folio-fold">
      <span className="folio-face">
        <span className="folio-page recto" style={{ left: -part * 100 + "%" }}>
          <span className="folio-print" />
        </span>
      </span>
      <span className="folio-face reverse">
        <span className="folio-page verso" style={{ left: (part - 3) * 100 + "%" }}>
          <span className={illustrated ? "folio-plate" : "folio-print"} />
        </span>
      </span>
      {part < 3 && <PageFold part={part + 1} illustrated={illustrated} />}
    </span>
  );
}

function NovelEntrance({ last }: { last?: Book }) {
  const hills = useId();
  return (
    <i className="bound-book">
      <span className="folio-page verso">
        <span className="folio-opening">
          <svg viewBox="0 0 300 306" fill="currentColor">
            <defs>
              <clipPath id={hills}>
                <circle cx="150" cy="150" r="134" />
              </clipPath>
            </defs>
            <circle cx="150" cy="150" r="140" fill="none" stroke="#ac8442" />
            <g clipPath={`url(#${hills})`}>
              <circle cx="150" cy="150" r="134" fill="#d6b776" opacity=".22" />
              <circle cx="193" cy="100" r="36" fill="#c7833d" />
              <path fill="#fbf1cf" d="M128 104l134-4 18 5z M146 115l88-5 65 5z" />
              <path
                opacity=".18"
                d="M0 130L26 109L46 117L88 82L101 103L127 121L145 140L167 132L199 160L221 133L246 148L292 105V210H0Z"
              />
              <path
                opacity=".43"
                d="M0 152Q23 141 51 159L107 131L162 159L237 117L281 144L302 173V209H0Z"
              />
              <path opacity=".85" d="M0 140L65 161L98 157L164 196L213 178L254 145L300 163V220H0Z" />
              <path fill="#c5b688" d="M0 207H300V251L184 295H90Z" />
              <path d="M0 159L66 196L131 218L74 220L156 239L88 244L211 263L275 210L296 184V305H0Z" />
              <path
                fill="#ffefd0"
                d="M162 212h57l-32 3 25 3-55 1 33-4z M133 224h67l-22 5z M159 233h35l-18 4z"
              />
              <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M103 61q7-3 13 3 3-8 11-10M133 77q6-1 10 3 4-6 9-7M77 70q6-2 10 2 4-6 10-7" />
              </g>
            </g>
          </svg>
          阅读手账
        </span>
      </span>
      <span className="folio-page recto">
        <span className="folio-ribbon" />
        <span className="folio-title">
          <BookMarked />
          <em>我的书房</em>
          <span className="chapter-line">
            {last ? "上次读到第 " + last.chapter + " 章" : "故事从这里开始"}
          </span>
        </span>
      </span>
      {[0, 1, 2].map((sheet) => (
        <span className="folio-sheet" key={sheet}>
          <PageFold illustrated={sheet === 2} />
        </span>
      ))}
    </i>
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
            <NovelEntrance last={last} />
          )}
        </span>
      )}
    </button>
  );
}
