"use client";

import { useState, type FormEvent } from "react";
import { Bookmark, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { ReadingTimer, SessionSummary, useReadingTimer } from "./reading-timer";
import { emptyExtra } from "@/lib/domain/reading-extra";
import { Modal } from "@/components/ui/dialog";
import { BookCoverPicker } from "./reading-cover-picker";
import { CatalogRefresh } from "./catalog-refresh";
import { sourceOf } from "@/lib/domain/catalog-selection";
import { operationId } from "@/lib/client";
import { title, httpUrl, shanghaiDay, type Entry } from "@/lib/domain/library";
import type { Book, ReadingKind, ReadingNote } from "@/lib/domain/reading";

import { formatLabels as formats, readingLabels as statuses } from "@/lib/domain/reading-stats";
export { formats, statuses };
export const publications = {
  ongoing: "连载中",
  finished: "已完结",
  hiatus: "休刊中",
  unknown: "未知",
};
export const formatsFor = (kind: ReadingKind) =>
  Object.entries(formats).filter(
    ([key]) => key === "other" || key.endsWith("_manga") === (kind === "manga"),
  );
export const unitOf = (book: Book) => (book.kind === "manga" ? "话" : "章");
export const locationOf = (book: Book) =>
  [
    book.volume ? "第 " + book.volume + " 卷" : "",
    book.chapter ? "第 " + book.chapter + " " + unitOf(book) : "",
  ]
    .filter(Boolean)
    .join(" · ");

type Common = { book: Book; busy: boolean; disabled: boolean; error: string; close: () => void };
type Commit = (next: Book, logProgress?: boolean, afterSave?: () => void) => void;
type Field = "chapter" | "volume" | "totalChapters" | "totalVolumes" | "latestChapter";
function PositionField({
  book,
  field,
  onChapter,
}: {
  book: Book;
  field: Field;
  onChapter?: (n: number) => void;
}) {
  const unit = unitOf(book);
  const label = {
    chapter: "已读" + unit + "数",
    volume: "已读卷数",
    totalChapters: "总" + unit + "数",
    totalVolumes: "总卷数",
    latestChapter: "最新" + unit + "数",
  };
  const current = field === "chapter" || field === "volume";
  const decimal = book.kind === "manga" && field !== "volume" && field !== "totalVolumes";
  return (
    <label>
      {label[field]}
      <input
        name={field}
        onChange={onChapter ? (e) => onChapter(Number(e.target.value)) : undefined}
        type="number"
        inputMode={decimal ? "decimal" : "numeric"}
        step={decimal ? "0.01" : 1}
        min={current || field === "latestChapter" ? 0 : decimal ? "0.01" : 1}
        max={10000000}
        required={current}
        defaultValue={book[field] ?? ""}
        placeholder="未知可留空"
      />
    </label>
  );
}

function Position({ book, onChapter }: { book: Book; onChapter?: (n: number) => void }) {
  return (
    <div className="form-pair">
      <PositionField book={book} field="chapter" onChapter={onChapter} />
      <PositionField book={book} field="volume" />
    </div>
  );
}

function Correction() {
  return (
    <label className="reading-toggle">
      <input type="checkbox" name="correction" />
      仅校正累计数据，不计入今天的阅读
    </label>
  );
}

function Footer({
  busy,
  disabled,
  error,
  close,
  label,
  children,
}: Omit<Common, "book"> & { label: string; children?: React.ReactNode }) {
  return (
    <footer className="modal-foot reading-footer">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {children}
      <button className="btn neutral ml-auto" type="button" disabled={busy} onClick={close}>
        取消
      </button>
      <button className="btn primary" disabled={disabled || busy}>
        {busy ? "保存中…" : label}
      </button>
    </footer>
  );
}

export function ReadingEditor({
  book,
  anime,
  busy,
  error,
  disabled,
  close,
  create,
  commit,
  erase,
}: Common & {
  create: boolean;
  anime: Entry[];
  commit: Commit;
  erase: () => void;
}) {
  const name = book.kind === "novel" ? "小说" : "漫画";
  const [deleting, setDeleting] = useState(false);
  const [customCover, setCustomCover] = useState(book.customCover);
  const [processingCover, setProcessingCover] = useState(false);
  const [linkedCover, setLinkedCover] = useState(book.cover);
  const source = sourceOf(book);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disabled || deleting || processingCover) return;
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) ?? "").trim() || null;
    const num = (key: string) => (text(key) === null ? null : Number(f.get(key)));
    const chapter = Number(f.get("chapter")),
      volume = Number(f.get("volume"));
    const status = f.get("status") as Book["status"];
    const started = chapter > book.chapter || volume > book.volume;
    const draft = { ...book };
    if (source?.provider === "neodb") draft.neodbId = source.q;
    if (customCover) draft.customCover = customCover;
    else delete draft.customCover;
    commit(
      {
        ...draft,
        title: text("title") ?? "",
        original: text("original"),
        author: text("author"),
        artist: text("artist"),
        cover: text("cover"),
        url: text("url"),
        review: text("review"),
        animeId: text("animeId"),
        chapter,
        volume,
        latestChapter: num("latestChapter"),
        totalChapters: num("totalChapters"),
        totalVolumes: num("totalVolumes"),
        rating: num("rating"),
        minutes: Number(f.get("minutes")),
        words: Number(f.get("words")),
        tags:
          f.get("tags") === book.tags.join("，")
            ? book.tags
            : [
                ...new Set(
                  (text("tags") ?? "")
                    .split(/[,，、\n]/)
                    .map((t) => t.trim())
                    .filter(Boolean),
                ),
              ],
        status: started && status === "planned" && book.status === "planned" ? "reading" : status,
        format: f.get("format") as Book["format"],
        publication: f.get("publication") as Book["publication"],
      },
      !create && !f.has("correction"),
    );
  }
  return (
    <Modal title={(create ? "添加" : "编辑") + name} busy={busy} onClose={close} wide>
      <form className="reading-form" onSubmit={submit}>
        <div className="modal-body fields">
          {!create && source && (
            <CatalogRefresh
              book={book}
              source={source}
              busy={busy || disabled || deleting || processingCover}
              onCover={setLinkedCover}
              publications={publications}
            />
          )}
          <label>
            书名
            <input
              name="title"
              defaultValue={book.title}
              maxLength={300}
              required
              placeholder={"输入" + name + "名称"}
            />
          </label>
          <BookCoverPicker
            linked={linkedCover}
            custom={customCover}
            onChange={setCustomCover}
            busy={busy || disabled || deleting}
            processing={processingCover}
            onProcessing={setProcessingCover}
          />
          <div className="form-pair">
            <label>
              分类
              <select name="format" defaultValue={book.format}>
                {formatsFor(book.kind).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              阅读状态
              <select name="status" defaultValue={book.status}>
                {Object.entries(statuses).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="reading-position">
            <legend>阅读进度</legend>
            <Position book={book} />
            <div className="form-pair">
              <PositionField book={book} field="totalChapters" />
              <PositionField book={book} field="totalVolumes" />
            </div>
            <p className="hint">
              卷数与{unitOf(book)}数分别累计。{book.kind === "manga" ? "番外可填 12.5 话。" : ""}
              {create ? "已有进度不计入今天的阅读。" : ""}
            </p>
            {!create && <Correction />}
          </fieldset>
          <div className="form-pair">
            <label>
              出版状态
              <select name="publication" defaultValue={book.publication}>
                {Object.entries(publications).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <PositionField book={book} field="latestChapter" />
          </div>
          <div className="form-pair">
            <label>
              作者
              <input name="author" maxLength={160} defaultValue={book.author ?? ""} />
            </label>
            <label>
              {book.kind === "manga" ? "作画" : "插画"}
              <input name="artist" maxLength={160} defaultValue={book.artist ?? ""} />
            </label>
          </div>
          <label>
            阅读链接
            <input
              name="url"
              type="url"
              maxLength={2048}
              placeholder="https://…"
              defaultValue={book.url ?? ""}
            />
            {book.url?.startsWith("https://neodb.social/book/") && (
              <small className="hint">已填入 NeoDB 资料页，可替换成自己的阅读链接。</small>
            )}
          </label>
          <label>
            标签
            <input
              name="tags"
              defaultValue={book.tags.join("，")}
              placeholder="用逗号隔开，如奇幻、治愈"
            />
          </label>
          <details className="extra-fields">
            <summary>封面、原名、关联番剧与累计阅读量</summary>
            <div className="fields">
              <label>
                封面链接
                <input
                  name="cover"
                  type="url"
                  maxLength={2048}
                  placeholder="https://…"
                  defaultValue={book.cover ?? ""}
                  onBlur={(e) => {
                    try {
                      setLinkedCover(httpUrl(e.currentTarget.value));
                    } catch {
                      setLinkedCover(null);
                    }
                  }}
                />
              </label>
              <label>
                原名
                <input name="original" maxLength={300} defaultValue={book.original ?? ""} />
              </label>
              <label>
                关联番剧
                <select name="animeId" defaultValue={book.animeId ?? ""}>
                  <option value="">暂不关联</option>
                  {anime.map((e) => (
                    <option key={e.id} value={e.id}>
                      {title(e)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-pair">
                <label>
                  累计分钟
                  <input
                    name="minutes"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    required
                    defaultValue={book.minutes}
                  />
                </label>
                <label>
                  累计字数
                  <input
                    name="words"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    required
                    defaultValue={book.words}
                  />
                </label>
              </div>
              {book.bangumiId && (
                <a
                  href={"https://bgm.tv/subject/" + book.bangumiId}
                  className="text-button"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看 Bangumi 条目 <ExternalLink size={14} />
                </a>
              )}
            </div>
          </details>
          <label>
            个人评分
            <select name="rating" defaultValue={book.rating ?? ""}>
              <option value="">未评分</option>
              {Array.from({ length: 10 }, (_, i) => (
                <option value={i + 1} key={i}>
                  {i + 1} 分
                </option>
              ))}
            </select>
          </label>
          <label>
            短评
            <textarea
              name="review"
              rows={2}
              maxLength={4000}
              defaultValue={book.review ?? ""}
              placeholder="写下此刻的感想"
            />
          </label>
        </div>
        {deleting ? (
          <footer className="modal-foot reading-footer">
            <p>从书架删除《{book.title}》？阅读记录和笔记也会删除。</p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn neutral ml-auto"
              onClick={() => setDeleting(false)}
              disabled={busy}
            >
              保留
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={erase}
              disabled={busy || disabled}
            >
              确认删除
            </button>
          </footer>
        ) : (
          <Footer
            {...{ busy, error, disabled: disabled || processingCover, close }}
            label={"保存" + name}
          >
            {!create && (
              <button
                type="button"
                className="btn danger-ghost"
                disabled={busy || disabled || processingCover}
                onClick={() => setDeleting(true)}
              >
                <Trash2 size={16} />
                删除
              </button>
            )}
          </Footer>
        )}
      </form>
    </Modal>
  );
}

export function ReadingProgress({
  book,
  ownerId,
  busy,
  error,
  disabled,
  close,
  commit,
  anime,
}: Common & { ownerId: string; commit: Commit; anime: Entry | undefined }) {
  const timer = useReadingTimer(ownerId, book.id);
  const [chapter, setChapter] = useState(book.chapter);
  const [words, setWords] = useState("0");
  const [average, setAverage] = useState(String(book.extra?.wordsPerChapter ?? ""));
  const unit = unitOf(book);
  const needsAverage = !!book.extra?.goal && book.extra.goalUnit === "words";
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disabled) return;
    if (timer.active) {
      timer.change("finish");
      e.currentTarget.querySelector(".reader-clock")?.scrollIntoView({ block: "start" });
      return;
    }
    const f = new FormData(e.currentTarget);
    const chapter = Number(f.get("chapter")),
      volume = Number(f.get("volume"));
    const time = Number(timer.minutes),
      actual = Number(words);
    const started = chapter > book.chapter || volume > book.volume || time > 0 || actual > 0;
    const body = String(f.get("reflection") ?? "").trim();
    const value = average ? Number(average) : null;
    const next: Book = {
      ...book,
      chapter,
      volume,
      minutes: book.minutes + time,
      words: book.words + actual,
      status: started && book.status !== "completed" ? "reading" : book.status,
    };
    if (value !== (book.extra?.wordsPerChapter ?? null))
      next.extra = { ...(book.extra ?? emptyExtra()), wordsPerChapter: value };
    if (body)
      next.notes = [
        {
          id: operationId(),
          day: shanghaiDay(),
          location: locationOf(next),
          body,
        },
        ...book.notes,
      ];
    commit(next, !f.has("correction"), timer.clear);
  }
  return (
    <Modal title="记进度" busy={busy} onClose={close} description={book.title}>
      <form className="reading-form" onSubmit={submit}>
        <div className="modal-body fields">
          {anime && (
            <p className="reading-anime">
              关联动画 · 《{title(anime)}》已看 {anime.watched_episodes} 集
            </p>
          )}
          <ReadingTimer ownerId={ownerId} timer={timer} disabled={busy || disabled}>
            {book.url && <ReadLink book={book} />}
          </ReadingTimer>
          {timer.finished && (
            <SessionSummary
              book={book}
              chapter={chapter}
              minutes={Number(timer.minutes)}
              words={Number(words)}
              average={Number(average) || null}
            />
          )}
          <Position book={book} onChapter={setChapter} />
          <p className="hint">
            卷数与{unit}数分别累计。{book.kind === "manga" ? "番外可填 12.5 话。" : ""}
          </p>
          <div className="form-pair">
            <label>
              本次阅读分钟
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={10000000 - book.minutes}
                name="minutes"
                value={timer.minutes}
                readOnly={timer.active}
                onChange={(e) => timer.edit(e.target.value)}
              />
            </label>
            <label>
              本次阅读字数
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={10000000000 - book.words}
                name="words"
                value={words}
                onChange={(e) => setWords(e.target.value)}
              />
            </label>
          </div>
          {book.kind === "novel" && (
            <label>
              平均每章字数
              <input
                name="wordsPerChapter"
                type="number"
                min={1}
                max={1000000}
                inputMode="numeric"
                value={average}
                required={needsAverage}
                placeholder="留空不估算"
                onChange={(e) => setAverage(e.target.value)}
              />
              {needsAverage && (
                <small className="hint">养书字数目标正在使用此值，请先调整目标再清空。</small>
              )}
            </label>
          )}
          {!timer.finished &&
            !timer.active &&
            (chapter > book.chapter || Number(words) > 0 || Number(timer.minutes) > 0) && (
              <SessionSummary
                book={book}
                chapter={chapter}
                minutes={Number(timer.minutes)}
                words={Number(words)}
                average={Number(average) || null}
              />
            )}
          <label>
            本次感想
            <textarea
              name="reflection"
              rows={2}
              maxLength={4000}
              placeholder="选填，保存到书签与笔记"
            />
          </label>
          <Correction />
        </div>
        <Footer
          {...{ busy, error, disabled, close }}
          label={timer.active ? "查看总结" : "保存进度"}
        />
      </form>
    </Modal>
  );
}

export function ReadLink({ book }: { book: Book }) {
  return book.url && /^https?:\/\//i.test(book.url) ? (
    <a className="reading-link" target="_blank" rel="noopener noreferrer" href={book.url}>
      {book.url.startsWith("https://neodb.social/book/") ? "图书资料" : "继续阅读"}{" "}
      <ExternalLink size={14} />
    </a>
  ) : null;
}

export function ReadingNotes({
  book,
  busy,
  error,
  disabled,
  close,
  commit,
}: Common & { commit: Commit }) {
  const [editing, setEditing] = useState<ReadingNote | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disabled) return;
    const f = new FormData(e.currentTarget);
    const note: ReadingNote = {
      id: editing?.id ?? operationId(),
      day: editing?.day ?? shanghaiDay(),
      body: String(f.get("body")).trim(),
      location: String(f.get("location")).trim(),
    };
    commit(
      {
        ...book,
        notes: editing
          ? book.notes.map((n) => (n.id === note.id ? note : n))
          : [note, ...book.notes],
      },
      false,
    );
  }
  return (
    <Modal title="书签与笔记" busy={busy} description={book.title} onClose={close}>
      <form onSubmit={submit} className="reading-form">
        <div className="modal-body fields">
          <div className="fields" key={editing?.id ?? "add"}>
            <label>
              书签位置
              <input
                id="reading-location"
                name="location"
                maxLength={120}
                defaultValue={editing?.location ?? locationOf(book)}
                placeholder="如第 3 卷第 12 页"
              />
            </label>
            <label>
              {editing ? "修改笔记" : "摘录与感想"}
              <textarea
                name="body"
                rows={3}
                maxLength={4000}
                defaultValue={editing?.body}
                placeholder="可以只记书签位置，或写下摘录与感想"
              />
            </label>
          </div>
          {editing && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              取消编辑，另写一条
            </button>
          )}
          {book.notes.length > 0 && (
            <ul className="reading-notes">
              {book.notes.map((note) => (
                <li key={note.id}>
                  <header>
                    <Bookmark size={15} />
                    <strong>{note.location || "随笔"}</strong>
                    <time dateTime={note.day}>{note.day}</time>
                  </header>
                  {note.body && <p>{note.body}</p>}
                  <div className="reading-note-tools">
                    {removing === note.id ? (
                      <>
                        <span>删除这条笔记？</span>
                        <button
                          type="button"
                          className="btn small neutral"
                          disabled={busy}
                          onClick={() => setRemoving(null)}
                        >
                          保留
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          disabled={busy || disabled}
                          onClick={() =>
                            commit(
                              { ...book, notes: book.notes.filter((n) => n.id !== note.id) },
                              false,
                            )
                          }
                        >
                          确认删除
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={busy || disabled}
                          aria-label="编辑笔记"
                          onClick={() => {
                            setEditing(note);
                            setRemoving(null);
                            requestAnimationFrame(() => {
                              const target = document.getElementById("reading-location");
                              target?.scrollIntoView({ block: "center" });
                              target?.focus();
                            });
                          }}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={busy || disabled}
                          aria-label="删除笔记"
                          onClick={() => setRemoving(note.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Footer {...{ busy, error, disabled, close }} label="保存笔记" />
      </form>
    </Modal>
  );
}

export function ReadingFinish({
  book,
  busy,
  error,
  disabled,
  close,
  commit,
}: Common & { commit: Commit }) {
  const [rating, setRating] = useState(book.rating);
  return (
    <Modal title="读完这部作品了吗？" busy={busy} onClose={close}>
      <div className="modal-body fields">
        <p className="reading-wrap">
          《{book.title}》已记录到{locationOf(book)}。可以标为已读，或稍后再决定。
        </p>
        <fieldset className="rating">
          <legend>个人评分（选填）</legend>
          <div className="scores">
            {Array.from({ length: 10 }, (_, i) => (
              <button
                key={i}
                disabled={busy}
                aria-pressed={rating === i + 1}
                onClick={() => setRating(rating === i + 1 ? null : i + 1)}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="modal-foot">
        <button className="btn neutral ml-auto" disabled={busy} onClick={close}>
          稍后
        </button>
        <button
          className="btn primary"
          disabled={busy || disabled}
          onClick={() => commit({ ...book, status: "completed", rating }, false)}
        >
          标为已读
        </button>
      </footer>
    </Modal>
  );
}
