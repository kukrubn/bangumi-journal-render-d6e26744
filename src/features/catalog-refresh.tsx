"use client";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, ExternalLink } from "lucide-react";
import { message } from "@/lib/client";
import type { Book, Publication } from "@/lib/domain/reading";
import { formatLabels } from "@/lib/domain/reading-stats";
import {
  catalogChanges,
  providerName,
  type CatalogChange,
  type CatalogField,
  type CatalogTerm,
} from "@/lib/domain/catalog-selection";
import type { BookSeed } from "@/lib/domain/book-catalog";
import { queryBooks } from "./catalog-request";
import "./book-catalog.css";

function compare(form: HTMLFormElement, seed: BookSeed) {
  const values = new FormData(form);
  return catalogChanges(seed, (key) => String(values.get(key) ?? ""));
}

export function CatalogRefresh({
  book,
  source,
  busy,
  onCover,
  publications,
}: {
  book: Book;
  source: CatalogTerm;
  busy: boolean;
  onCover: (url: string) => void;
  publications: Record<Publication, string>;
}) {
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<{ seed: BookSeed; changes: CatalogChange[] } | null>(null);
  const [selected, setSelected] = useState<CatalogField[]>([]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const manga = book.kind === "manga";
  const labels: Record<CatalogField, string> = {
    title: "书名",
    original: "原名",
    author: "作者",
    artist: manga ? "作画" : "插画",
    format: "分类",
    publication: "出版状态",
    cover: "封面链接",
    totalVolumes: "总卷数",
    totalChapters: manga ? "总话数" : "总章数",
    latestChapter: manga ? "最新话数" : "最新章数",
  };
  const display = (field: CatalogField, value: string) => {
    if (!value) return "未填写";
    if (field === "format") return formatLabels[value as Book["format"]];
    if (field === "publication") return publications[value as Publication];
    if (field === "cover") return value.split(/[?#]/)[0];
    return value;
  };
  async function check(form: HTMLFormElement) {
    request.current?.abort();
    const ctrl = new AbortController();
    request.current = ctrl;
    setSelected([]);
    setPreview(null);
    setLoading(true);
    setNotice("");
    try {
      if (!navigator.onLine) {
        setNotice("当前离线，联网后可核对最新资料。");
        return;
      }
      const data = await queryBooks(book.kind, source, 1, ctrl.signal, true);
      if (ctrl.signal.aborted) return;
      const seed = data.items[0].seed;
      const changes = compare(form, seed);
      if (changes.length) setPreview({ seed, changes });
      else setNotice("资料已一致，未修改表单。");
    } catch (e) {
      if (!ctrl.signal.aborted) setNotice(message(e));
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }
  function apply(form: HTMLFormElement) {
    if (!preview) return;
    // These are the existing uncontrolled fields. Recheck live values so
    // even typing while the preview is open cannot erase an unreviewed edit.
    const fresh = compare(form, preview.seed);
    if (JSON.stringify(fresh) !== JSON.stringify(preview.changes)) {
      setSelected([]);
      setPreview(fresh.length ? { ...preview, changes: fresh } : null);
      setNotice("表单内容已更改，已重新核对，请再次选择。");
      return;
    }
    for (const { field, after, blocked } of fresh) {
      if (blocked || !selected.includes(field)) continue;
      const el = form.elements.namedItem(field);
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = after;
      if (field === "cover") onCover(after);
    }
    setNotice(
      "已将 " + selected.length + " 项填入表单。保存" + (manga ? "漫画" : "小说") + "后生效。",
    );
    setPreview(null);
  }
  const url =
    (source.provider === "bangumi" ? "https://bgm.tv/subject/" : "https://neodb.social/book/") +
    source.q;
  return (
    <section className="bc-refresh" aria-label="更新书目资料">
      <div className="bc-refresh-head">
        <a className="text-button" target="_blank" rel="noopener noreferrer" href={url}>
          {providerName[source.provider]} 条目 <ExternalLink size={14} />
        </a>
        <button
          type="button"
          className="btn small neutral"
          disabled={busy || loading}
          onClick={(e) => void check(e.currentTarget.form!)}
        >
          <RefreshCw size={15} /> {loading ? "正在核对…" : "刷新资料"}
        </button>
      </div>
      {notice && (
        <p className="hint" role="status">
          {notice}
        </p>
      )}
      {preview && (
        <>
          <p className="hint">勾选想更新的资料。进度、笔记、标签、自定义封面和阅读链接不会更改。</p>
          <div className="bc-diff">
            {preview.changes.map(({ field, before, after, blocked }) => (
              <label key={field}>
                <input
                  type="checkbox"
                  aria-label={"采用" + labels[field]}
                  disabled={!!blocked || busy}
                  checked={selected.includes(field)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, field] : selected.filter((k) => k !== field),
                    )
                  }
                />
                <span>
                  <b>{labels[field]}</b>
                  <span>
                    {display(field, before)} → <strong>{display(field, after)}</strong>
                  </span>
                  {blocked && <small>{blocked}，保留本机填写的数值。</small>}
                  {field === "cover" && (
                    <img src={after} alt="目录新封面" loading="lazy" referrerPolicy="no-referrer" />
                  )}
                </span>
              </label>
            ))}
          </div>
          <div className="bc-refresh-head">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setPreview(null);
                setNotice("");
              }}
            >
              放弃更新
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={!selected.length || busy}
              onClick={(e) => apply(e.currentTarget.form!)}
            >
              填入所选资料
            </button>
          </div>
        </>
      )}
    </section>
  );
}
