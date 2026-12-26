"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { androidVersion, apkUrl, newerVersion } from "@/lib/domain/android";
import { Modal } from "@/components/ui/dialog";

type Check = { current: string; latest?: string; checking?: boolean; error?: boolean };
const Android = createContext<{ info: Check; check: () => void } | null>(null);
export function AndroidUpdates({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<Check>();
  const [show, setShow] = useState(false);
  const check = useCallback(async (current: string, automatic: boolean, signal?: AbortSignal) => {
    setInfo({ current, checking: true });
    try {
      const res = await fetch("/downloads/android.json", {
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal,
      });
      const latest = res.ok && (await res.json())?.version;
      if (typeof latest !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(latest)) throw Error();
      if (signal?.aborted) return;
      setInfo({ current, latest });
      let dismissed = false;
      try {
        dismissed = sessionStorage.getItem("journal-apk-dismissed") === latest;
      } catch {}
      setShow(newerVersion(current, latest) && (!automatic || !dismissed));
    } catch {
      if (!signal?.aborted) setInfo({ current, error: true });
    }
  }, []);
  useEffect(() => {
    const current = androidVersion(navigator.userAgent);
    if (!current) return;
    const controller = new AbortController();
    void check(current, true, controller.signal);
    return () => controller.abort();
  }, [check]);
  function dismiss() {
    setShow(false);
    try {
      if (info?.latest) sessionStorage.setItem("journal-apk-dismissed", info.latest);
    } catch {}
  }
  return (
    <Android.Provider value={info ? { info, check: () => void check(info.current, false) } : null}>
      {children}
      {show && info?.latest && (
        <Modal
          title={"发现安卓新版 " + info.latest}
          description={"当前版本 " + info.current}
          onClose={dismiss}
        >
          <div className="modal-body fields">
            <p>将使用浏览器下载安装包。下载后打开文件，按系统提示覆盖安装，无需卸载旧版。</p>
            <p>本机片单建议先导出 JSON 备份，卸载会清除本机数据。</p>
            {newerVersion(info.current, "1.2.0") && (
              <>
                <p>旧版将通过项目 GitHub 下载。如无法访问，可复制下方地址到系统浏览器下载。</p>
                <input
                  aria-label="站点安装包地址"
                  readOnly
                  value={location.origin + "/downloads/bangumi-journal-android.apk"}
                  onFocus={(e) => e.target.select()}
                />
              </>
            )}
          </div>
          <footer className="modal-foot">
            <button className="btn neutral ml-auto" onClick={dismiss}>
              稍后提醒
            </button>
            <a className="btn primary" onClick={dismiss} href={apkUrl(info.current)}>
              下载新版 APK
            </a>
          </footer>
        </Modal>
      )}
    </Android.Provider>
  );
}
export function AndroidVersion() {
  const state = useContext(Android);
  if (!state) return null;
  const { info, check } = state;
  return (
    <div className="fields">
      <p role="status">
        安卓版 {info.current} ·{" "}
        {info.checking
          ? "正在检查版本…"
          : info.error
            ? "检查失败，请联网重试"
            : info.latest && newerVersion(info.current, info.latest)
              ? "有新版本 " + info.latest
              : "已是最新版本"}
      </p>
      <button className="btn neutral" type="button" disabled={info.checking} onClick={check}>
        检查更新
      </button>
    </div>
  );
}
