"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  GalleryHorizontalEnd,
  LibraryBig,
  Maximize2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { Book } from "@/lib/domain/reading";
import {
  maxCabinets,
  parseExtra,
  volumeStates,
  type ReadingVolume,
} from "@/lib/domain/reading-extra";
import {
  blank,
  cabinetNames,
  inCabinet,
  inventory,
  layer,
  money,
  perLayer,
  type Inventory,
  type CaseFilter,
} from "@/lib/domain/reading-bookcase";
import { Spine, spineStyle, spineOrigin, TurnedBook } from "./reading-spines";
import { WindowedGrid } from "./windowed-grid";
import "./reading-bookcase.css";

export type OpenVolume = (book: Book, edit?: ReadingVolume, organize?: boolean) => void;

export function PlaceBook({
  book,
  books,
  busy,
  locked,
  error,
  back,
  commit,
}: {
  book: Book;
  books: Book[];
  busy: boolean;
  locked: boolean;
  error: string;
  back: () => void;
  commit: (book: Book) => void;
}) {
  const names = useMemo(() => cabinetNames(books), [books]);
  const [rows, setRows] = useState(() =>
    book.extra?.cabinets?.length ? book.extra.cabinets : [{ name: "", position: 10 }],
  );
  const [problem, report] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const data = new FormData(event.currentTarget);
    try {
      const cabinets = rows.map((r, i) => ({
        name: r.name.trim(),
        position: Number(data.get("position-" + i)),
      }));
      if (cabinets.some((row) => !row.name)) throw new Error("请填写书柜名称，或移除空白行。");
      const extra = parseExtra({ ...book.extra, cabinets });
      report("");
      commit({ ...book, extra });
    } catch (e) {
      report(e instanceof Error ? e.message : "请检查书柜名称与排序");
    }
  }
  return (
    <form className="reading-form" onSubmit={submit}>
      <div className="modal-body fields">
        <p className="hint">
          输入新名字即可建柜。同一部作品能放入多个书柜，移出最后一本后空柜自动隐藏。
        </p>
        {!!names.length && (
          <div className="case-suggest">
            {names
              .filter((n) => !rows.some((r) => r.name.trim() === n))
              .map((n) => (
                <button
                  type="button"
                  className="btn small neutral"
                  key={n}
                  disabled={
                    locked || (rows.length >= maxCabinets && !rows.some((r) => !r.name.trim()))
                  }
                  onClick={() => {
                    const empty = rows.findIndex((r) => !r.name.trim());
                    setRows(
                      empty < 0
                        ? [...rows, { name: n, position: 10 }]
                        : rows.map((r, i) => (i === empty ? { ...r, name: n } : r)),
                    );
                  }}
                >
                  <Plus size={13} />
                  {n}
                </button>
              ))}
          </div>
        )}
        <fieldset className="case-places" disabled={locked}>
          {rows.map((row, i) => (
            <div key={i}>
              <label>
                书柜名称
                <input
                  required
                  name={"cabinet-" + i}
                  maxLength={32}
                  placeholder="如 限定收藏"
                  value={row.name}
                  onChange={(e) =>
                    setRows(rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
                  }
                />
              </label>
              <label>
                柜内排序
                <input
                  required
                  name={"position-" + i}
                  type="number"
                  min={1}
                  max={99999}
                  value={row.position || ""}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, j) =>
                        j === i ? { ...r, position: Number(e.target.value) } : r,
                      ),
                    )
                  }
                />
              </label>
              <button
                className="icon-btn"
                type="button"
                aria-label={"移出书柜 " + (row.name || String(i + 1))}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={rows.length >= maxCabinets}
            onClick={() => setRows([...rows, { name: "", position: 10 }])}
            className="btn small neutral"
          >
            <Plus size={15} />
            再放入一个书柜
          </button>
        </fieldset>
        <p className="hint">
          柜内排序数字越小越靠前，按默认顺序查看时生效。移出书柜保留作品和所有分卷。
        </p>
      </div>
      <footer className="modal-foot reading-footer">
        {(problem || error) && (
          <p className="error" role="alert">
            {problem || error}
          </p>
        )}
        <button className="btn small neutral ml-auto" disabled={busy} type="button" onClick={back}>
          返回列表
        </button>
        <button className="btn small primary" disabled={locked}>
          保存书柜
        </button>
      </footer>
    </form>
  );
}

type Series = { book: Book; info: Inventory };
function Row({
  book,
  info,
  filter,
  open,
  display,
  shade,
  cabinet,
}: Series & {
  filter: CaseFilter;
  open: OpenVolume;
  display: boolean;
  shade: number;
  cabinet: string;
}) {
  const [index, move] = useState(0);
  const { row, pages, current } = layer(book, info, filter, index);
  const member = book.extra?.cabinets?.find((c) => c.name === cabinet);
  return (
    <section>
      <div className="spine-top">
        {display ? (
          <h3>{book.title}</h3>
        ) : (
          <>
            <button onClick={() => open(book)}>
              {book.title}
              <ChevronRight size={16} />
            </button>
            <button aria-label={"归柜 " + book.title} onClick={() => open(book, undefined, true)}>
              <LibraryBig size={15} />
              归柜
            </button>
            <button
              aria-label={"新增分卷 " + book.title}
              onClick={() => open(book, { ...blank(book, 1), status: "planned", label: "" })}
            >
              <Plus size={16} />
              新增分卷
            </button>
          </>
        )}
      </div>
      {!display && (
        <div className="series-ledger">
          <span>持有 {info.owned} 册</span>
          {info.priced > 0 && <strong>花费 {money(info.cents)}</strong>}
          {member ? (
            <span>柜内排序 {member.position}</span>
          ) : (
            book.extra?.cabinets?.map((c) => <span key={c.name}>{c.name}</span>)
          )}
          {info.missing > 0 ? (
            <details>
              <summary>
                缺 {info.missing} 卷 ·{" "}
                {info.gaps
                  .slice(0, 3)
                  .map((g) => (g.to === g.from ? g.from : g.from + "–" + g.to))
                  .join("、")}
                {info.gaps.length > 3 ? "…" : ""}
              </summary>
              <p>
                {info.gaps.map((g) => (g.to === g.from ? g.from : g.from + "–" + g.to)).join("、")}
              </p>
            </details>
          ) : (
            info.extent > 0 && <span>正卷已齐</span>
          )}
        </div>
      )}
      <div key={current} className="spine-line" role="group" aria-label={book.title + " 实体书柜"}>
        {row.map((v, j) => {
          const label = [
            book.title + " " + v.label,
            volumeStates[v.status],
            v.owned ? "持有" : "缺藏",
            v.edition,
            v.spineText,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              aria-label={label}
              title={label}
              key={v.id || "draft-" + j}
              className="spine-copy"
              data-held={v.owned}
              data-color={shade % 5}
              data-state={v.status}
              data-spine-key={spineOrigin({ book, volume: v })}
              style={spineStyle(v)}
              onClick={() => open(book, v)}
            >
              <Spine book={book} volume={v} />
            </button>
          );
        })}
      </div>
      {pages > 1 && (
        <div className="case-range">
          <button aria-label="上一排" disabled={current === 0} onClick={() => move(current - 1)}>
            <ChevronLeft size={18} />
          </button>
          <input
            key={current}
            type="number"
            min={1}
            max={pages}
            aria-label="跳到第几排"
            defaultValue={current + 1}
            onBlur={(e) => {
              const raw = e.target.valueAsNumber;
              const n = Number.isInteger(raw) && raw >= 1 && raw <= pages ? raw : current + 1;
              move(n - 1);
              e.target.value = String(n);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          / {pages} 排 · 每排 {perLayer} 册
          <button
            aria-label="下一排"
            disabled={current + 1 >= pages}
            onClick={() => move(current + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </section>
  );
}

function Wood({
  items,
  filter,
  cabinet,
  open,
  display = false,
}: {
  items: Series[];
  filter: CaseFilter;
  cabinet: string;
  open: OpenVolume;
  display?: boolean;
}) {
  return (
    <WindowedGrid count={items.length} className="spine-wood" singleColumn>
      {(i) => (
        <Row
          key={items[i].book.id + filter}
          {...items[i]}
          shade={i}
          filter={filter}
          open={open}
          display={display}
          cabinet={cabinet}
        />
      )}
    </WindowedGrid>
  );
}

export function Bookcase({
  books,
  allBooks = books,
  open,
  sort = "recent",
}: {
  books: Book[];
  allBooks?: Book[];
  open: OpenVolume;
  sort?: string;
}) {
  const [filter, choose] = useState<CaseFilter>("all");
  const [selected, select] = useState("");
  const names = useMemo(() => cabinetNames(allBooks), [allBooks]);
  const cabinet = names.includes(selected) ? selected : "";
  const items = useMemo(
    () =>
      inCabinet(books, cabinet, sort === "recent").map((book) => ({ book, info: inventory(book) })),
    [books, cabinet, sort],
  );
  const total = items.reduce(
    (a, { info }) => ({
      owned: a.owned + info.owned,
      cents: a.cents + info.cents,
      priced: a.priced + info.priced,
      missing: a.missing + info.missing,
    }),
    { owned: 0, cents: 0, priced: 0, missing: 0 },
  );
  const eligible = filter === "all" ? items : items.filter(({ info }) => info[filter] > 0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [display, show] = useState(false);
  const [zoom, setZoom] = useState<{ book: Book; volume: ReadingVolume } | null>(null);
  const entered = useRef(false);
  function exit() {
    setZoom(null);
    show(false);
    if (entered.current && document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    entered.current = false;
  }
  useEffect(() => {
    const modal = dialog.current;
    function update() {
      if (entered.current && !document.fullscreenElement) modal?.close();
    }
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      if (entered.current && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
    };
  }, []);
  function exhibit() {
    dialog.current?.showModal();
    show(true);
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      entered.current = true;
      void document.documentElement.requestFullscreen().catch(() => {
        entered.current = false;
      });
    }
  }
  const wood = { items: eligible, filter, cabinet };
  return (
    <section className="spine-room">
      <div className="case-tools">
        <select aria-label="选择实体书柜" value={cabinet} onChange={(e) => select(e.target.value)}>
          <option value="">全部书柜</option>
          {names.map((name) => (
            <option value={name} key={name}>
              {name}
            </option>
          ))}
        </select>
        <button className="btn small neutral" disabled={!eligible.length} onClick={exhibit}>
          <Maximize2 size={16} />
          全屏展示
        </button>
      </div>
      <div className="case-total">
        <div>
          <small>持有册数</small>
          <strong>{total.owned}</strong>
        </div>
        <div>
          <small>正卷缺藏</small>
          <strong>{total.missing}</strong>
        </div>
        <div>
          <small>已记花费 · {total.priced} 册</small>
          <strong>{money(total.cents)}</strong>
        </div>
      </div>
      <div className="spine-key">
        <label className="reading-toggle">
          <input
            type="checkbox"
            checked={filter === "owned"}
            onChange={(e) => choose(e.target.checked ? "owned" : "all")}
          />
          仅看持有 · {total.owned} 册
        </label>
        <label className="reading-toggle">
          <input
            type="checkbox"
            checked={filter === "missing"}
            onChange={(e) => choose(e.target.checked ? "missing" : "all")}
          />
          仅看缺卷
        </label>
        <small>✓ 已读　● 在读　○ 未读　虚线缺藏</small>
      </div>
      <p className="hint">
        点书脊登记分卷，点「归柜」建柜和排序。花费统计当前书单所有已填价格，含已转手的书。
      </p>
      {!!eligible.length ? (
        <Wood {...wood} open={open} />
      ) : (
        <div className="case-empty">
          <GalleryHorizontalEnd size={22} />
          <p>
            {!items.length
              ? "当前筛选没有匹配的作品"
              : filter === "owned"
                ? "尚未标记持有的卷册"
                : "已知正卷都已收齐"}
          </p>
          <button
            className="text-button"
            onClick={() => {
              choose("all");
              select("");
            }}
          >
            查看全部书柜
          </button>
        </div>
      )}
      <dialog
        ref={dialog}
        aria-label="书柜全屏展示"
        className="case-screen"
        onClose={exit}
        onCancel={(e) => {
          if (zoom) {
            e.preventDefault();
            setZoom(null);
          }
        }}
      >
        {display && (
          <>
            <header>
              <LibraryBig size={19} />
              <h2>{cabinet || "全部书柜"}</h2>
              <button
                className="icon-btn"
                aria-label={zoom ? "收起封面" : "退出全屏展示"}
                onClick={() => (zoom ? setZoom(null) : dialog.current?.close())}
              >
                <X size={22} />
              </button>
            </header>
            <div className="case-viewport" inert={!!zoom}>
              <Wood
                {...wood}
                display
                open={(book, volume) => {
                  if (volume) setZoom({ book, volume });
                }}
              />
            </div>
            {zoom && (
              <button
                onClick={() => setZoom(null)}
                className="case-zoom"
                aria-label={"放回 " + zoom.book.title + " " + zoom.volume.label}
              >
                <TurnedBook {...zoom} />
                <strong>{zoom.book.title}</strong>
                <small>
                  {[zoom.volume.label, zoom.volume.edition].filter(Boolean).join(" · ")}
                </small>
              </button>
            )}
          </>
        )}
      </dialog>
    </section>
  );
}
