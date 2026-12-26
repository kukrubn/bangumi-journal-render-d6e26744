"use client";
import "./backup.css";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArchiveRestore, Download, FileJson, FileSpreadsheet, RotateCcw } from "lucide-react";
import { tableLabels, type Preview } from "@/lib/domain/backup";
import { AppError } from "@/lib/domain/library";
import { message, request } from "@/lib/client";
import { saveGuestFile } from "./guest-download";
import { BackupHistory } from "./backup-history";
import { useBackupOwner } from "./backup-schedule";
import {checkSession,ownerHeaders} from "@/lib/offline/session";

type Result = { preview: Preview; revision: string };
async function restoreRequest<T>(input: object): Promise<T> {
  const payload = JSON.stringify(input);
  const headers: Record<string, string> = { ...ownerHeaders(),"Content-Type": "application/json" };
  let body: BodyInit = payload;
  if (payload.length > 131072 && typeof CompressionStream !== "undefined") {
    body = await new Response(
      new Blob([payload]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer();
    headers["X-Backup-Gzip"] = "1";
  }
  const response = await fetch("/api/backup", { method: "POST", headers, body, cache: "no-store" });
  const data = await response.json().catch(() => null);
  checkSession(response.status);
  if (!response.ok || !data) {
    if (response.status === 401) window.location.assign("/login?expired=1");
    throw new AppError(
      response.status,
      data?.error ??
        (response.status === 413
          ? "备份超过当前托管平台的上传限制，可在本地启动同一项目后恢复"
          : "恢复请求未完成，请重试"),
    );
  }
  return data;
}

type GuestExport = typeof import("@/lib/guest/transport").exportGuestFile;

export function BackupPanel({ onRestored, exportLocal }: { onRestored?: () => void; exportLocal?: GuestExport } = {}) {
  const guest = !!exportLocal;
  const owner = useBackupOwner(guest);
  const [file, setFile] = useState<{ name: string; data: unknown; snapshotId?: string } | null>(null);
  const [plan, setPlan] = useState<Result | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const control = useRef<HTMLInputElement>(null),
    lock = useRef(false);
  const [legacyAndroid, setLegacyAndroid] = useState(false);
  const [fallback, setFallback] = useState("");
  useEffect(() => {
    setLegacyAndroid(guest && /BangumiJournalAndroid\/1\.0\b/.test(navigator.userAgent));
  }, [guest]);
  function restore<T>(input: object) {
    return guest ? request<T>("/api/backup", "POST", input) : restoreRequest<T>(input);
  }
  async function download(format: "json" | "csv" | "zip") {
    if (!exportLocal) return;
    const { blob, name } = await exportLocal(format);
    await saveFile(blob, name, format);
  }
  async function saveFile(blob: Blob, name: string, format: "json" | "csv" | "zip") {
    setFallback("");
    // The native local-export bridge is restricted to /guest/settings.
    if (!guest && navigator.userAgent.includes("BangumiJournalAndroid/")) {
      setFallback(await blob.text());
      setNotice("请将快照内容复制到本机文件，并保存为 .json。");
      return;
    }
    if (legacyAndroid) {
      const text = await blob.text();
      try {
        await navigator.clipboard.writeText(text);
        setNotice("备份已复制，请粘贴到文件并保存为 ." + format);
      } catch {
        setFallback(text);
      }
    } else {
      await saveGuestFile(blob, name, format);
    }
  }

  async function preview(value: unknown) {
    setPlan(null);
    setSelected(new Set());
    const next = await restore<Result>({ action: "preview", file: value });
    setPlan(next);
  }
  async function work(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(message(e));
      if (e instanceof AppError && e.status === 409) setPlan(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function choose(event: ChangeEvent<HTMLInputElement>) {
    const upload = event.target.files?.[0];
    if (!upload) return;
    void work(() => previewFile(upload, upload.name));
  }
  async function previewFile(upload: Blob, name: string, snapshotId?: string) {
    setPlan(null);
    setFile(null);
    setSelected(new Set());
    if (snapshotId && control.current) control.current.value = "";
    let data: unknown;
    try {
      data = JSON.parse((await upload.text()).replace(/^\uFEFF/, ""));
    } catch {
      throw new AppError(422, "文件不是有效的 JSON 备份");
    }
    setFile({ name, data, snapshotId });
    await preview(data);
  }
  function apply() {
    if (!file || !plan) return;
    void work(async () => {
      const done = await restore<{ written: number; kept: number; unchanged: number }>({
        action: "apply",
        file: file.data,
        revision: plan.revision,
        selected: [...selected],
      });
      setNotice(
        "恢复完成，写入 " +
          done.written +
          " 条，保留 " +
          done.kept +
          " 条本地冲突记录，" +
          done.unchanged +
          " 条内容相同。",
      );
      setPlan(null);
      setFile(null);
      if (control.current) control.current.value = "";
      onRestored?.();
    });
  }
  function toggle(key: string) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const counts = plan?.preview;
  return (
    <section className="backup-panel" aria-labelledby="backup-title">
      <h2 id="backup-title">
        <ArchiveRestore size={21} />
        备份与恢复
      </h2>
      <p>完整 JSON 含书架和笔记。选择全部 CSV 可单独查看阅读进度、笔记和每日记录。</p>
      <div className="backup-downloads">
        {([
          ["json", "完整 JSON", FileJson], ["csv", "片单 CSV", FileSpreadsheet],
          ["zip", "全部 CSV（ZIP）", Download],
        ] as const).map(([format, label, Icon]) => {
          if (!guest) return <a key={format} className="btn neutral" href={"/api/backup?format=" + format} download>
            <Icon size={16} />{label}</a>;
          if (legacyAndroid && format === "zip") return null;
          return <button key={format} type="button" className="btn neutral" disabled={busy}
            onClick={() => void work(() => download(format))}>
            <Icon size={16} />{legacyAndroid ? "复制" : ""}{label}</button>;
        })}
      </div>
      {legacyAndroid && <p>当前安卓版本支持复制文本备份。覆盖安装新版 APK 后，可直接保存 JSON、CSV 和 ZIP 文件。</p>}
      {owner && (
        <BackupHistory
          key={owner.guest ? "guest" : owner.scope}
          owner={owner}
          busy={busy}
          run={work}
          download={saveFile}
          preview={previewFile}
          removed={(id) => {
            setFallback("");
            if (file?.snapshotId === id) {
              setFile(null);
              setPlan(null);
              setSelected(new Set());
            }
          }}
        />
      )}
      {fallback && <label>请长按复制备份内容<textarea value={fallback} readOnly
        onFocus={e => e.currentTarget.select()} rows={5} /></label>}
      <label className="backup-upload">
        从 JSON 恢复
        <input
          ref={control}
          type="file"
          disabled={busy}
          accept=".json,application/json"
          onChange={choose}
        />
      </label>
      {busy && <p role="status">正在处理备份…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {file && !plan && !busy && (
        <button className="btn neutral" onClick={() => void work(() => preview(file.data))}>
          <RotateCcw size={15} />
          重新预览
        </button>
      )}
      {file && counts && (
        <div className="restore-preview">
          <h3>恢复预览</h3>
          <p>
            {file.name} · 新增 {counts.added} 条，冲突 {counts.conflicts.length} 条，相同{" "}
            {counts.unchanged} 条，无效 {counts.invalid.length} 条。
          </p>
          {!!counts.invalid.length && (
            <div role="alert">
              <p>请修正文件后重新选择。</p>
              <ul>
                {counts.invalid.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {!!counts.conflicts.length && (
            <fieldset disabled={busy}>
              <legend>勾选采用备份的记录，其余冲突保留本地内容</legend>
              <label>
                <input
                  type="checkbox"
                  checked={selected.size === counts.conflicts.length}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? new Set(counts.conflicts.map((c) => c.key)) : new Set(),
                    )
                  }
                />
                全部采用备份
              </label>
              {counts.conflicts.some(
                (c) => c.table === "user_settings" && c.fields.includes("organizer"),
              ) && (
                <p className="warn-line">选择备份中的个人设置会整组替换系列、通知和备份中包含的书架。请先另存当前 JSON。</p>
              )}
              <div className="backup-conflicts">
                {counts.conflicts.map((c) => (
                  <label key={c.key}>
                    <input
                      type="checkbox"
                      checked={selected.has(c.key)}
                      onChange={() => toggle(c.key)}
                    />
                    <span>
                      {tableLabels[c.table]} · {c.label}
                      <small>{c.fields.join("、")}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <button
            className="btn primary"
            disabled={busy || !!counts.invalid.length}
            onClick={apply}
          >
            确认恢复
            {counts.added + selected.size > 0 ? " " + (counts.added + selected.size) + " 条" : ""}
          </button>
        </div>
      )}
    </section>
  );
}
