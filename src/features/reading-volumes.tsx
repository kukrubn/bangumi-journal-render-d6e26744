"use client";

import { useState, type FormEvent } from "react";
import { LibraryBig, ChevronRight, Plus, Star, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { operationId } from "@/lib/client";
import { shanghaiDay } from "@/lib/domain/library";
import {
  emptyExtra,
  parseVolume,
  volumeKinds,
  volumeStates,
  type ReadingVolume,
} from "@/lib/domain/reading-extra";
import type { Book } from "@/lib/domain/reading";

export { Bookcase } from "./reading-bookcase";
import { PlaceBook } from "./reading-bookcase";
import { Jacket, SpineDesigner, TurnedBook } from "./reading-spines";
import { blank, money, ordinal, priceInCents } from "@/lib/domain/reading-bookcase";

export type VolumePanel = { type: "volumes"; book: Book; edit?: ReadingVolume; organize?: boolean };
export function VolumeEditor({
  panel,
  books,
  busy,
  disabled,
  close,
  error,
  commit,
}: {
  panel: VolumePanel;
  books: Book[];
  busy: boolean;
  disabled: boolean;
  close: () => void;
  error: string;
  commit: (book: Book, log?: boolean) => void;
}) {
  const { book } = panel;
  const e = book.extra ?? emptyExtra();
  const volumes = e.volumes;
  const [volume, select] = useState<ReadingVolume | undefined>(panel.edit);
  const [organize, arrange] = useState(!!panel.organize);
  const [processing, loading] = useState(false);
  const [removing, remove] = useState(false);
  const [warning, warn] = useState("");
  const lock = busy || disabled || processing;
  function choose(v?: ReadingVolume) {
    select(v);
    remove(false);
    warn("");
  }
  function save(next: ReadingVolume[], progress = book.volume) {
    commit({ ...book, extra: { ...e, volumes: next }, volume: progress }, progress > book.volume);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock || !volume || removing) return;
    const f = new FormData(event.currentTarget);
    const text = (key: string) => String(f.get(key) ?? "").trim() || null;
    const num = (key: string) => (text(key) ? Number(f.get(key)) : null);
    let v: ReadingVolume;
    try {
      v = parseVolume({
        ...volume,
        id: volume.id || operationId(),
        label: text("label") ?? "",
        status: f.get("status") as ReadingVolume["status"],
        kind: f.get("kind") as ReadingVolume["kind"],
        rating: num("rating"),
        date: text("date"),
        page: num("page") ?? 0,
        pages: num("pages"),
        review: text("review"),
        owned: f.has("owned"),
        cover: text("cover"),
        priceCents: priceInCents(text("price") ?? ""),
        boughtOn: text("boughtOn"),
        channel: text("channel"),
        edition: text("edition"),
      });
    } catch (e) {
      warn(e instanceof Error ? e.message : "请检查分卷信息");
      return;
    }
    const n = ordinal(v);
    if (
      volumes.some(
        (old) =>
          old.id !== v.id &&
          v.kind === old.kind &&
          (old.label === v.label || (n && ordinal(old) === n)),
      )
    ) {
      warn("这个分卷已存在，请返回列表编辑。");
      return;
    }
    if (v.pages && v.page > v.pages) {
      warn("当前页不能超过总页数。");
      return;
    }
    const previous = volumes.find((old) => old.id === v.id) ?? panel.edit;
    if (!v.date && v.status === "completed" && previous?.status !== "completed")
      v.date = shanghaiDay();
    warn("");
    save(
      volume.id ? volumes.map((row) => (row.id === v.id ? v : row)) : [...volumes, v],
      f.has("sync") && n ? Math.max(book.volume, n) : book.volume,
    );
  }
  const current = volume && ordinal(volume);
  const totalDone = volumes.filter((v) => v.status === "completed").length;
  const specials = volumes.filter((v) => v.kind !== "volume");
  return (
    <Modal
      title={organize ? "整理书柜" : volume ? (volume.id ? "编辑分卷" : "新增分卷") : "分卷与番外"}
      description={book.title}
      busy={busy}
      onClose={close}
    >
      {organize ? (
        <PlaceBook
          book={book}
          books={books}
          busy={busy}
          locked={lock}
          error={error}
          back={() => arrange(false)}
          commit={commit}
        />
      ) : !volume ? (
        <div className="modal-body fields">
          <div className="serial-quick">
            <p>
              共 {volumes.length} 册 · 已读 {totalDone} 册
            </p>
            <button type="button" className="btn small neutral" onClick={() => arrange(true)}>
              <LibraryBig size={15} />
              整理书柜
            </button>
            <button
              className="btn small primary"
              onClick={() => choose({ ...blank(book, 1), status: "planned", label: "" })}
              disabled={lock}
            >
              <Plus size={15} />
              新增分卷
            </button>
          </div>
          <p className="hint">
            番外和特别篇已读 {specials.filter((v) => v.status === "completed").length} /{" "}
            {specials.length} 篇，单独计数。分卷记录与作品进度默认分开。
          </p>
          {!volumes.length && <p>可以记录「第 1 卷」「4.5 卷」或「卷末特典」，为每册单独打分。</p>}
          <ul className="spine-list">
            {volumes.map((v) => (
              <li key={v.id}>
                <button onClick={() => choose(v)} aria-label={"编辑分卷 " + v.label}>
                  <Jacket volume={v} book={book} />
                  <span>
                    <strong>{v.label}</strong>
                    <small>
                      {volumeKinds[v.kind]} · {volumeStates[v.status]}
                      {v.owned && " · 持有"}
                      {v.page > 0 && " · 第 " + v.page + " 页"}
                    </small>
                    {v.date && <time>{v.date}</time>}
                    <small>
                      {[
                        v.edition,
                        v.priceCents != null ? money(v.priceCents) : null,
                        v.boughtOn,
                        v.channel,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    {v.review && <small>{v.review}</small>}
                  </span>
                  {v.rating && (
                    <em>
                      <Star size={13} fill="currentColor" />
                      {v.rating}
                    </em>
                  )}
                  <ChevronRight size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <form onSubmit={submit} className="reading-form spine-editor">
          <div className="modal-body fields">
            <div className="spine-feature">
              <TurnedBook book={book} volume={volume} />
              <div>
                <label>
                  卷名或编号
                  <input
                    name="label"
                    type="text"
                    maxLength={80}
                    required
                    value={volume.label}
                    onChange={(event) => select({ ...volume, label: event.target.value })}
                    placeholder="例如第 3 卷"
                  />
                </label>
                <label className="reading-toggle">
                  <input type="checkbox" name="owned" defaultChecked={volume.owned} />
                  持有实体书
                </label>
              </div>
            </div>
            <details className="extra-fields case-cost">
              <summary>
                购藏记录
                {volume.priceCents != null
                  ? " · " + money(volume.priceCents)
                  : " · 价格、日期、渠道与版本"}
              </summary>
              <div className="form-pair">
                <label>
                  购入价（元）
                  <input
                    type="number"
                    name="price"
                    min="0"
                    max="999999.99"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0.00"
                    defaultValue={
                      volume.priceCents != null ? (volume.priceCents / 100).toFixed(2) : ""
                    }
                  />
                </label>
                <label>
                  购买日期
                  <input
                    type="date"
                    name="boughtOn"
                    min="0001-01-01"
                    max={shanghaiDay()}
                    defaultValue={volume.boughtOn ?? ""}
                  />
                </label>
                <label>
                  购买渠道
                  <input
                    type="text"
                    name="channel"
                    maxLength={80}
                    placeholder="如 独立书店"
                    defaultValue={volume.channel ?? ""}
                  />
                </label>
                <label>
                  版本
                  <input
                    type="text"
                    name="edition"
                    maxLength={60}
                    placeholder="如 初版限定"
                    defaultValue={volume.edition ?? ""}
                  />
                </label>
              </div>
              <p className="hint">可单独记录购入价，0 元计作赠书。持有状态与阅读进度独立。</p>
            </details>
            <SpineDesigner
              book={book}
              volume={volume}
              change={(patch) => select((prev) => (prev ? { ...prev, ...patch } : prev))}
              busy={lock}
              loading={loading}
            />
            <div className="form-pair">
              <label>
                类型
                <select
                  name="kind"
                  value={volume.kind}
                  onChange={(event) =>
                    select({ ...volume, kind: event.target.value as ReadingVolume["kind"] })
                  }
                >
                  {Object.entries(volumeKinds).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                阅读状态
                <select
                  name="status"
                  value={volume.status}
                  onChange={(event) =>
                    select({ ...volume, status: event.target.value as ReadingVolume["status"] })
                  }
                >
                  {Object.entries(volumeStates).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {current &&
              current > book.volume &&
              current <= (book.totalVolumes ?? 1e7) &&
              volume.status === "completed" && (
                <label className="reading-toggle">
                  <input type="checkbox" name="sync" />
                  作品已读卷数更新到 {current} 卷，今天记入 {current - book.volume} 卷
                </label>
              )}
            <div className="form-pair">
              <label>
                读到第几页
                <input
                  type="number"
                  name="page"
                  min={0}
                  max={1e6}
                  defaultValue={volume.page || ""}
                  placeholder="页码书签"
                />
              </label>
              <label>
                总页数
                <input
                  type="number"
                  name="pages"
                  min={1}
                  max={1e6}
                  defaultValue={volume.pages ?? ""}
                  placeholder="选填"
                />
              </label>
            </div>
            <div className="form-pair">
              <label>
                本卷评分
                <select name="rating" defaultValue={volume.rating ?? ""}>
                  <option value="">未评分</option>
                  {Array.from({ length: 10 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1} 分
                    </option>
                  ))}
                </select>
              </label>
              <label>
                阅读日期
                <input
                  type="date"
                  name="date"
                  min="0001-01-01"
                  max={shanghaiDay()}
                  defaultValue={volume.date ?? ""}
                />
              </label>
            </div>
            <label>
              分卷封面
              <input
                name="cover"
                type="url"
                value={volume.cover ?? ""}
                onChange={(e) => select({ ...volume, cover: e.target.value })}
                placeholder="留空沿用作品封面"
                maxLength={2048}
              />
            </label>
            <label>
              本卷感想
              <textarea
                name="review"
                defaultValue={volume.review ?? ""}
                rows={3}
                maxLength={4000}
              />
            </label>
          </div>
          <footer className="modal-foot reading-footer">
            {(error || warning) && (
              <p role="alert" className="error">
                {warning || error}
              </p>
            )}
            {removing ? (
              <>
                <p>删除分卷《{volume.label}》？作品总进度保持不变。</p>
                <button
                  className="btn neutral ml-auto"
                  type="button"
                  disabled={busy}
                  onClick={() => remove(false)}
                >
                  保留
                </button>
                <button
                  className="btn danger"
                  type="button"
                  disabled={lock}
                  onClick={() => save(volumes.filter((v) => v.id !== volume.id))}
                >
                  确认删除
                </button>
              </>
            ) : (
              <>
                {volume.id && (
                  <button
                    className="icon-btn"
                    type="button"
                    disabled={lock}
                    aria-label="删除分卷"
                    onClick={() => remove(true)}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                <button
                  className="btn small neutral ml-auto"
                  type="button"
                  disabled={busy || processing}
                  onClick={() => choose()}
                >
                  返回列表
                </button>
                <button className="btn small primary" disabled={lock}>
                  {processing ? "正在处理…" : "保存分卷"}
                </button>
              </>
            )}
          </footer>
        </form>
      )}
    </Modal>
  );
}
