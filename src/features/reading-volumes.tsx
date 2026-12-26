"use client";

import { useState, type FormEvent } from "react";
import { BookMarked, Check, ChevronRight, Plus, Star, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { operationId } from "@/lib/client";
import { shanghaiDay } from "@/lib/domain/library";
import {
  emptyExtra,
  volumeKinds,
  volumeStates,
  type ReadingVolume,
} from "@/lib/domain/reading-extra";
import type { Book } from "@/lib/domain/reading";

function ordinal(v: ReadingVolume) {
  const match = v.label.match(/^(?:第\s*)?(\d+)(?:\s*卷)?$/);
  return v.kind === "volume" && match && Number(match[1]) > 0 ? Number(match[1]) : null;
}
function blank(book: Book, n: number): ReadingVolume {
  return {
    id: "",
    kind: "volume",
    status: n <= book.volume ? "completed" : "planned",
    owned: false,
    label: "第 " + n + " 卷",
    rating: null,
    cover: null,
    page: 0,
    pages: null,
    review: null,
    date: null,
  };
}
function slots(book: Book) {
  const volumes = book.extra?.volumes ?? [];
  const rows = new Map<number, ReadingVolume>();
  const extras: ReadingVolume[] = [];
  for (const v of volumes) {
    const n = ordinal(v);
    if (n && !rows.has(n)) rows.set(n, v);
    else extras.push(v);
  }
  // Cap suggested empty slots without hiding any individually catalogued volumes.
  const max = Math.min(80, Math.max(0, book.volume, book.totalVolumes ?? 0, ...rows.keys()));
  for (let n = 1; n <= max; n++) if (!rows.has(n)) rows.set(n, blank(book, n));
  if (!rows.size && !extras.length) rows.set(1, blank(book, 1));
  return [
    ...Array.from(rows.entries())
      .sort(([a], [b]) => a - b)
      .map(([, v]) => v),
    ...extras,
  ];
}
export type VolumePanel = { type: "volumes"; book: Book; edit?: ReadingVolume };
type Open = (book: Book, edit?: ReadingVolume) => void;
export function Bookcase({ books, open }: { books: Book[]; open: Open }) {
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [count, setCount] = useState(12);
  const eligible = ownedOnly ? books.filter((b) => b.extra?.volumes.some((v) => v.owned)) : books;
  const owned = books.reduce(
    (n, b) => n + (b.extra?.volumes.filter((v) => v.owned).length ?? 0),
    0,
  );
  return (
    <section className="spine-room">
      <div className="spine-key">
        <label className="reading-toggle">
          <input
            type="checkbox"
            checked={ownedOnly}
            onChange={(e) => setOwnedOnly(e.target.checked)}
          />
          仅看持有 · {owned} 册
        </label>
        <small>✓ 已读　● 在读　○ 未读　虚线缺藏</small>
      </div>
      <p className="hint">点书脊记录页码、评分与持有情况。空位最多预留前 80 卷。</p>
      <div className="spine-wood">
        {eligible.slice(0, count).map((book, i) => {
          const list = slots(book).filter((v) => !ownedOnly || v.owned);
          return (
            <section key={book.id}>
              <div className="spine-top">
                <button onClick={() => open(book)}>
                  {book.title}
                  <ChevronRight size={16} />
                </button>
                <button
                  aria-label={"新增分卷 " + book.title}
                  onClick={() => open(book, { ...blank(book, 1), status: "planned", label: "" })}
                >
                  <Plus size={16} /> 新增分卷
                </button>
              </div>
              <div className="spine-line" role="group" aria-label={book.title + " 实体书柜"}>
                {list.map((v, j) => {
                  const number = ordinal(v);
                  const label =
                    book.title +
                    " " +
                    v.label +
                    " · " +
                    volumeStates[v.status] +
                    " · " +
                    (v.owned ? "持有" : "缺藏");
                  return (
                    <button
                      aria-label={label}
                      key={v.id || "draft-" + j}
                      title={label}
                      className="spine-copy"
                      data-held={v.owned}
                      data-color={i % 5}
                      data-state={v.status}
                      onClick={() => open(book, v)}
                    >
                      <span aria-hidden="true">
                        {v.status === "completed" ? (
                          <Check size={15} />
                        ) : v.status === "reading" ? (
                          "●"
                        ) : (
                          "○"
                        )}
                      </span>
                      <b>{number ? book.title : v.label}</b>
                      <em>
                        {number
                          ? String(number).padStart(2, "0")
                          : v.kind === "extra"
                            ? "外"
                            : v.kind === "special"
                              ? "特"
                              : "卷"}
                      </em>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {!eligible.length && <p>尚未标记持有的卷册</p>}
      </div>
      {eligible.length > count && (
        <button className="btn neutral" onClick={() => setCount((c) => c + 12)}>
          再看一层
        </button>
      )}
    </section>
  );
}

function Jacket({ volume: v, book }: { volume: ReadingVolume; book: Book }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = v.cover || book.customCover || book.cover;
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
          <strong>{book.title}</strong>
        </>
      )}
    </div>
  );
}
export function VolumeEditor({
  panel,
  busy,
  disabled,
  close,
  error,
  commit,
}: {
  panel: VolumePanel;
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
  const [removing, remove] = useState(false);
  const [warning, warn] = useState("");
  const lock = busy || disabled;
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
    const v: ReadingVolume = {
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
    };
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
      title={volume ? (volume.id ? "编辑分卷" : "新增分卷") : "分卷与番外"}
      description={book.title}
      busy={busy}
      onClose={close}
    >
      {!volume ? (
        <div className="modal-body fields">
          <div className="serial-quick">
            <p>
              共 {volumes.length} 册 · 已读 {totalDone} 册
            </p>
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
              <Jacket book={book} volume={volume} />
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
                defaultValue={volume.cover ?? ""}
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
                  disabled={busy}
                  onClick={() => choose()}
                >
                  返回列表
                </button>
                <button className="btn small primary" disabled={lock}>
                  保存分卷
                </button>
              </>
            )}
          </footer>
        </form>
      )}
    </Modal>
  );
}
