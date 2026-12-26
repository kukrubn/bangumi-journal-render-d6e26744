"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, Cloud, HardDrive, RefreshCw } from "lucide-react";
import { newerVersion } from "@/lib/domain/android";
import release from "../../public/version.json";
import { useCloud, useCloudState } from "./cloud";
import "./web-update.css";

type VersionState = { checking: boolean; latest?: string; error?: boolean; ready?: string };
type Controls = {
  info: VersionState;
  check: () => Promise<void>;
  apply: () => Promise<void>;
  notice: string;
};
const VersionContext = createContext<Controls | null>(null);
function askWorker(worker: ServiceWorker, type: string) {
  return new Promise<{ version: string; ok?: boolean }>((resolve, reject) => {
    const channel = new MessageChannel();
    const t = window.setTimeout(
      () => {
        channel.port1.close();
        reject(Error());
      },
      type === "version" ? 3000 : 60000,
    );
    channel.port1.onmessage = (e) => {
      clearTimeout(t);
      channel.port1.close();
      resolve(e.data);
    };
    worker.postMessage({ type }, [channel.port2]);
  });
}
async function readyWorker() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  await reg.update();
  const changing = reg.installing || reg.waiting;
  if (changing && changing.state !== "activated") {
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(t);
        changing.removeEventListener("statechange", onChange);
      };
      const onChange = () => {
        if (changing.state === "activated") {
          stop();
          resolve();
        }
        if (changing.state === "redundant") {
          stop();
          reject(Error());
        }
      };
      const t = window.setTimeout(() => {
        stop();
        reject(Error());
      }, 60000);
      changing.addEventListener("statechange", onChange);
      onChange();
    });
  }
  return reg.active;
}
export function WebUpdates({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<VersionState>({ checking: false });
  const [notice, setNotice] = useState("");
  const [later, setLater] = useState("");
  const last = useRef(0);
  const locked = useRef(false);
  const newer = [info.ready, info.latest].find((v) => v && newerVersion(release.version, v));
  const check = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    last.current = Date.now();
    setInfo((prev) => ({ ...prev, checking: true, error: false }));
    setNotice("");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch("/version.json", {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
      const v = res.ok ? (await res.json()).version : null;
      if (typeof v !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)) throw Error();
      setInfo((prev) => ({ ...prev, checking: false, latest: v, error: false }));
      if (newerVersion(release.version, v) && "serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update().catch(() => {});
      }
    } catch {
      setInfo((prev) => ({ ...prev, checking: false, error: true }));
    } finally {
      clearTimeout(timer);
      locked.current = false;
    }
  }, []);
  useEffect(() => {
    if (!/^\/(library|guest|calendar|dashboard|settings)(\/|$)/.test(location.pathname)) return;
    let mounted = true;
    const detect = () => {
      const worker = navigator.serviceWorker?.controller;
      if (worker)
        void askWorker(worker, "version")
          .then(({ version }) => {
            if (mounted) setInfo((prev) => ({ ...prev, ready: version }));
          })
          .catch(() => {});
    };
    const auto = () => {
      if (!document.hidden && navigator.onLine && Date.now() - last.current >= 900000) void check();
    };
    const start = window.setTimeout(auto, 3500);
    const periodic = window.setInterval(auto, 900000);
    detect();
    navigator.serviceWorker?.addEventListener("controllerchange", detect);
    document.addEventListener("visibilitychange", auto);
    window.addEventListener("online", auto);
    return () => {
      mounted = false;
      clearTimeout(start);
      clearInterval(periodic);
      navigator.serviceWorker?.removeEventListener("controllerchange", detect);
      document.removeEventListener("visibilitychange", auto);
      window.removeEventListener("online", auto);
    };
  }, [check]);
  async function apply() {
    if (locked.current) return;
    if (!navigator.onLine) {
      setNotice("请联网后更新。");
      return;
    }
    if (!confirm("刷新应用页面会关闭正在编辑的表单。已保存的片单与待传记录会保留，确定继续吗？")) return;
    locked.current = true;
    setNotice("正在准备应用页面…");
    try {
      const worker = "serviceWorker" in navigator ? await readyWorker() : undefined;
      if (worker) {
        const result = await askWorker(worker, "refresh-shell");
        if (!result.ok || (newer && newerVersion(result.version, newer))) throw Error();
      }
      location.reload();
    } catch {
      setNotice("刷新未完成，原有片单已保留。请稍后重新检查更新。");
    } finally {
      locked.current = false;
    }
  }
  return (
    <VersionContext.Provider value={{ info, check, apply, notice }}>
      {children}
      {newer && later !== newer && (
        <aside className="web-offer" role="status">
          <strong>番剧手账 v{newer} 已发布</strong>
          <button className="text-button" onClick={() => setLater(newer)}>
            稍后
          </button>
          <button className="btn primary" onClick={apply}>
            刷新更新
          </button>
          {notice && <p>{notice}</p>}
        </aside>
      )}
    </VersionContext.Provider>
  );
}
export function About() {
  const { info, check, apply, notice } = useContext(VersionContext)!;
  const cloud = useCloud();
  const state = useCloudState();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const available = info.latest || info.ready;
  const outdated = available && newerVersion(release.version, available);
  const saved = state?.data?.saved;
  return (
    <section aria-labelledby="about-title" className="about-app">
      <div className="about-title">
        <h2 id="about-title">关于应用</h2>
        <b>v{release.version}</b>
      </div>
      <p className="about-build" role="status">
        {info.checking
          ? "正在检查更新…"
          : info.error
            ? "暂时无法获取最新版本"
            : outdated
              ? "发现新版本 v" + available
              : info.latest === release.version
                ? "当前已是最新版本"
                : "番剧手账 · Web 与 PWA"}
      </p>
      <dl>
        <div>
          <dt>
            <Cloud size={16} /> 网络
          </dt>
          <dd>{online ? (state?.error ? "连接异常" : "在线") : "离线"}</dd>
        </div>
        <div>
          <dt>
            <HardDrive size={16} /> 离线页面
          </dt>
          <dd>{info.ready === release.version ? "已就绪" : info.ready ? "待刷新" : "未就绪"}</dd>
        </div>
        {state ? (
          <>
            <div>
              <dt>上次同步</dt>
              <dd>{saved ? new Date(saved).toLocaleString("zh-CN", { hour12: false }) : "尚未同步"}</dd>
            </div>
            <div>
              <dt>待上传</dt>
              <dd>{state.pending.length} 项</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>存储方式</dt>
            <dd>仅此设备</dd>
          </div>
        )}
      </dl>
      <div className="actions">
        <button className="btn primary" disabled={info.checking} onClick={() => void check()}>
          <CheckCircle2 size={16} />
          检查应用更新
        </button>
        {state && (
          <button
            className="btn neutral"
            disabled={state.busy || !online}
            onClick={() => void cloud?.engine.refresh()}
          >
            <RefreshCw size={16} className={state.busy ? "spin" : ""} />
            立即同步
          </button>
        )}
        <button
          className="btn neutral"
          disabled={!online || info.checking || !!state?.pending.length}
          onClick={apply}
        >
          {outdated ? "更新应用" : "刷新缓存"}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <details>
        <summary>本版更新</summary>
        <ul>
          {release.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </details>
      <details>
        <summary>运行信息</summary>
        {state && (
          <p>
            上次同步请求 {state.latency == null ? "未测量" : state.latency + " 毫秒"} · 云端片单缓存
            {state.volatile ? "不可用" : "已启用"}
          </p>
        )}
        <p>刷新缓存会重新获取应用页面并清理封面缓存，保留本机片单和离线记录。</p>
        {state && (
          <button
            className="text-button"
            disabled={state.busy || !online || !!state.pending.length}
            onClick={() => void cloud?.engine.refresh(true)}
          >
            从云端重新读取完整片单
          </button>
        )}
      </details>
    </section>
  );
}
