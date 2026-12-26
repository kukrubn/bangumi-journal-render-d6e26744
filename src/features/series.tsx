"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  Layers,
  ListOrdered,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import { message, operationId } from "@/lib/client";
import { AppError, title, watchLabels, type Entry } from "@/lib/domain/library";
import {
  addRelated,
  isSequel,
  moveMember,
  parseSeries,
  seriesProgress,
  type RelatedAnime,
  type SeriesGroup,
} from "@/lib/domain/series";
import { Cover } from "./cover";
import "./series.css";

function defaultName(entry: Entry) {
  return Array.from(title(entry).replace(/\s+/g, " ").trim()).slice(0, 50).join("") || "新系列";
}

type Props = {
  entries: Entry[];
  initialEntry?: Entry;
  collect: (id: number, status: "planned" | "watching") => Promise<Entry>;
  close: () => void;
  openEntry: (entry: Entry) => void;
  value: SeriesGroup[];
  save: (next: SeriesGroup[]) => Promise<void>;
  disabled: boolean;
};
type Changes = {
  locked: boolean;
  busy: boolean;
  commit: (task: () => Promise<void>) => void;
  update: (group: SeriesGroup, remove?: boolean) => Promise<void>;
};

function SeriesForm({
  initial = "",
  submit,
  cancel,
  disabled,
}: {
  initial?: string;
  submit: (name: string) => void;
  cancel?: () => void;
  disabled: boolean;
}) {
  const [name, setName] = useState(initial);
  function send(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && !disabled) submit(name.trim());
  }
  return (
    <form className="series-form" onSubmit={send}>
      <input
        value={name}
        placeholder="输入系列名称"
        aria-label="系列名称"
        maxLength={100}
        onChange={(event) => setName(event.target.value)}
        disabled={disabled}
      />
      <button className="btn small primary" disabled={disabled || !name.trim()}>
        {cancel ? (
          "保存"
        ) : (
          <>
            <Plus size={15} />
            新建系列
          </>
        )}
      </button>
      {cancel && (
        <button className="btn small neutral" type="button" onClick={cancel}>
          取消
        </button>
      )}
    </form>
  );
}

function SeriesMembers({
  group,
  members,
  entries,
  openEntry,
  related,
  locked,
  busy,
  update,
  commit,
}: Pick<Props, "entries" | "openEntry"> &
  Changes & {
    group: SeriesGroup;
    members: Entry[];
    related: (entry: Entry) => void;
  }) {
  const [editing, setEditing] = useState<"rename" | "remove" | "add" | null>(null);
  const [query, setQuery] = useState("");
  const showPicker = !members.length || editing === "add";
  const available = useMemo(() => {
    if (!showPicker) return [];
    const ids = new Set(group.entryIds);
    const q = query.trim().toLowerCase();
    return entries.filter(
      (e) =>
        !ids.has(e.id) && [e.title_cn, e.title_original].some((s) => s?.toLowerCase().includes(q)),
    );
  }, [showPicker, group, entries, query]);
  const [limit, setLimit] = useState(8);
  return (
    <div className="series-inside">
      <div className="series-commands">
        {members.length > 0 && (
          <button
            className="btn neutral small"
            disabled={locked}
            aria-expanded={showPicker}
            onClick={() => {
              setQuery("");
              setLimit(8);
              setEditing(showPicker ? null : "add");
            }}
          >
            {showPicker ? "收起选择" : "从片单添加"}
          </button>
        )}
        <button className="btn small" disabled={locked} onClick={() => setEditing("rename")}>
          改名
        </button>
        <button
          className="btn small danger-ghost"
          disabled={locked}
          onClick={() => setEditing("remove")}
        >
          解散系列
        </button>
      </div>
      {editing === "rename" && (
        <SeriesForm
          initial={group.name}
          disabled={locked}
          cancel={() => setEditing(null)}
          submit={(name) =>
            commit(async () => {
              await update({ ...group, name });
              setEditing(null);
            })
          }
        />
      )}
      {editing === "remove" && (
        <div className="series-confirm">
          <p>解散「{group.name}」？片单、观看进度和笔记都会保留。</p>
          <div className="series-commands">
            <button className="btn neutral small" disabled={busy} onClick={() => setEditing(null)}>
              取消
            </button>
            <button
              className="btn danger small"
              disabled={locked}
              onClick={() => commit(() => update(group, true))}
            >
              确认解散
            </button>
          </div>
        </div>
      )}
      {showPicker && (
        <div className="series-picker">
          <input
            type="search"
            aria-label="搜索片单"
            placeholder="搜索片单中的中文名或原名"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(8);
            }}
          />
          {!available.length && <p>{query ? "没有匹配的未加入番剧" : "暂无可加入的番剧"}</p>}
          {available.slice(0, limit).map((entry) => (
            <button
              key={entry.id}
              className="series-option"
              aria-label={"加入系列 " + title(entry)}
              disabled={locked}
              onClick={() =>
                commit(() => update({ ...group, entryIds: [...group.entryIds, entry.id] }))
              }
            >
              <span>
                {title(entry)}{" "}
                <small>
                  {entry.premiere_date && entry.premiere_date.slice(0, 4) + " · "}
                  {watchLabels[entry.watch_status]}
                </small>
              </span>
              <Plus size={16} />
            </button>
          ))}
          {available.length > limit && (
            <button className="text-button" onClick={() => setLimit(limit + 20)}>
              显示更多
            </button>
          )}
        </div>
      )}
      <ol>
        {members.map((entry, i) => (
          <li key={entry.id}>
            <button className="series-entry" disabled={busy} onClick={() => openEntry(entry)}>
              <span className="series-number">{i + 1}</span>
              <span className="mini-cover">
                <Cover name={title(entry)} url={entry.cover_url} />
              </span>
              <span>
                <strong>{title(entry)}</strong>
                <small>
                  {watchLabels[entry.watch_status]} · {entry.watched_episodes}/
                  {entry.total_episodes ?? "?"} 集
                </small>
              </span>
            </button>
            <div className="series-tools">
              {entry.bangumi_id && (
                <button
                  disabled={busy}
                  aria-label={"查找续作 " + title(entry)}
                  onClick={() => related(entry)}
                >
                  查续作
                </button>
              )}
              <button
                disabled={locked || !i}
                aria-label={"上移 " + title(entry)}
                onClick={() => commit(() => update(moveMember(group, entry.id, -1)))}
              >
                <ArrowUp size={17} />
              </button>
              <button
                disabled={locked || i === members.length - 1}
                aria-label={"下移 " + title(entry)}
                onClick={() => commit(() => update(moveMember(group, entry.id, 1)))}
              >
                <ArrowDown size={17} />
              </button>
              <button
                disabled={locked}
                aria-label={"从系列移除 " + title(entry)}
                onClick={() =>
                  commit(() =>
                    update({ ...group, entryIds: group.entryIds.filter((id) => id !== entry.id) }),
                  )
                }
              >
                <X size={17} />
              </button>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Relations({
  source,
  entries,
  value,
  collect,
  openEntry,
  locked,
  busy,
  commit,
  update,
  view,
  target,
  setTarget,
}: Pick<Props, "entries" | "value" | "collect" | "openEntry"> &
  Changes & {
    source: Entry;
    view: (id: string) => void;
    target: string;
    setTarget: (id: string) => void;
  }) {
  const [results, setResults] = useState<RelatedAnime[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const group = value.find((g) => g.id === target);
  const bySubject = useMemo(() => new Map(entries.map((e) => [e.bangumi_id, e])), [entries]);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      setError("");
      const response = await fetch(
        "/api/guest/catalog/subjects/" + source.bangumi_id + "/related",
        {
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          cache: "no-store",
          signal: abort.signal,
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(body?.subjects))
        throw new AppError(response.status, body?.error || "无法获取关联条目");
      if (!abort.signal.aborted) setResults(body.subjects);
    }
    load().catch((err) => {
      if (!abort.signal.aborted) setError(message(err));
    });
    return () => abort.abort();
  }, [source.bangumi_id, retry]);

  function add(link: RelatedAnime, existing?: Entry) {
    commit(async () => {
      const destination = group ?? {
        name: defaultName(source),
        id: operationId(),
        entryIds: [],
      };
      const member = existing ?? (await collect(link.id, "planned"));
      try {
        await update(addRelated(destination, source.id, member.id, link));
      } catch (err) {
        if (existing) throw err;
        throw new AppError(409, "已加入片单，但系列未保存。" + message(err));
      }
      setTarget(destination.id);
    });
  }
  const ordered = results?.slice().sort((a, b) => {
    const recommend = (s: RelatedAnime) =>
      isSequel(s) &&
      bySubject.get(s.id)?.watch_status !== "completed" &&
      bySubject.get(s.id)?.watch_status !== "dropped";
    return Number(recommend(b)) - Number(recommend(a));
  });
  return (
    <>
      <label>
        加入系列
        <select value={group?.id ?? ""} disabled={busy} onChange={(e) => setTarget(e.target.value)}>
          <option value="">新建「{defaultName(source)}」</option>
          {value.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <p className="series-hint">
        {group?.entryIds.includes(source.id)
          ? "前传排在当前番剧之前，其余作品排在之后。"
          : "加入关联作品时，当前番剧也会一起加入系列。"}
        {group && (
          <button className="text-button" disabled={busy} onClick={() => view(group.id)}>
            查看系列
          </button>
        )}
      </p>
      {error ? (
        <p role="alert" className="caution">
          {error}{" "}
          <button className="text-button" onClick={() => setRetry(retry + 1)}>
            重试
          </button>
        </p>
      ) : !ordered ? (
        <p role="status">正在查找 Bangumi 关联动画…</p>
      ) : !ordered.length ? (
        <p>暂未找到关联动画，可在「我的系列」手动编排。</p>
      ) : (
        <ul className="series-related">
          {ordered.map((link) => {
            const existing = bySubject.get(link.id);
            const included =
              existing &&
              group?.entryIds.includes(existing.id) &&
              group.entryIds.includes(source.id);
            const sequel = isSequel(link);
            return (
              <li key={link.id}>
                <span className="mini-cover">
                  <Cover name={title(link)} url={link.cover_url} />
                </span>
                <div className="series-related-info">
                  <small>
                    {sequel && !["completed", "dropped"].includes(existing?.watch_status ?? "")
                      ? "推荐续作"
                      : link.relation}
                    {existing && " · " + watchLabels[existing.watch_status]}
                  </small>
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href={"https://bgm.tv/subject/" + link.id}
                  >
                    {title(link)} <ExternalLink size={13} />
                  </a>
                  {existing && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => openEntry(existing)}
                    >
                      查看片单记录
                    </button>
                  )}
                </div>
                <button
                  className={"btn small " + (included || !sequel ? "neutral" : "primary")}
                  disabled={locked || !!included}
                  aria-label={(included ? "已加入 " : "加入系列 ") + title(link)}
                  onClick={() => add(link, existing)}
                >
                  {included ? "已加入" : existing ? "加入系列" : "想看并加入"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function SeriesManager({
  entries,
  initialEntry,
  collect,
  close,
  openEntry,
  value,
  save,
  disabled,
}: Props) {
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const sources = useMemo(() => entries.filter((e) => e.bangumi_id), [entries]);
  const [showRelated, setShowRelated] = useState(!!initialEntry?.bangumi_id);
  const [sourceId, setSource] = useState(initialEntry?.id);
  const source =
    sources.find((e) => e.id === sourceId) ??
    sources.find((e) => e.watch_status === "completed") ??
    sources[0];
  const [targetId, setTarget] = useState<string>();
  const target = targetId ?? value.find((g) => source && g.entryIds.includes(source.id))?.id ?? "";
  const [expanded, setExpanded] = useState<string | null>(
    value.find((g) => initialEntry && g.entryIds.includes(initialEntry.id))?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const locked = disabled || busy;
  async function commit(task: () => Promise<void>) {
    if (locked) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  async function update(group: SeriesGroup, remove = false) {
    const groups = value.some((g) => g.id === group.id)
      ? value.map((g) => (g.id === group.id ? group : g))
      : [group, ...value];
    await save(parseSeries(remove ? groups.filter((g) => g.id !== group.id) : groups));
  }
  const changes = { locked, busy, commit, update };
  function view(id: string) {
    setExpanded(id);
    setAdding(false);
    setShowRelated(false);
  }
  return (
    <Modal title="系列与观看顺序" onClose={close} busy={busy} wide>
      <div className="series-manager modal-body">
        <div className="tabs">
          <button aria-pressed={!showRelated} disabled={busy} onClick={() => setShowRelated(false)}>
            <ListOrdered size={17} />
            我的系列
          </button>
          <button
            aria-pressed={showRelated}
            disabled={busy}
            onClick={() => {
              setSource(source?.id);
              setShowRelated(true);
            }}
          >
            <Sparkles size={16} />
            续作与外传
          </button>
        </div>
        {disabled && !busy && <p className="series-hint">暂时只读，请确认同步完成后再编辑系列。</p>}
        {showRelated ? (
          source ? (
            <>
              <label>
                查找关联作品
                <select
                  value={source.id}
                  disabled={busy}
                  onChange={(event) => {
                    setSource(event.target.value);
                    setTarget(undefined);
                  }}
                >
                  {sources.map((e) => (
                    <option key={e.id} value={e.id}>
                      {title(e)} · {watchLabels[e.watch_status]}
                    </option>
                  ))}
                </select>
              </label>
              <Relations
                key={source.id}
                {...changes}
                source={source}
                entries={entries}
                value={value}
                collect={collect}
                openEntry={openEntry}
                view={view}
                target={target}
                setTarget={setTarget}
              />
            </>
          ) : (
            <p>先从 Bangumi 收藏一部番剧，就能查找它的续作与外传。手动条目可直接加入系列。</p>
          )
        ) : (
          <>
            {!value.length && (
              <div className="series-empty">
                <Layers size={26} />
                <strong>按自己的顺序追番</strong>
                <p>新建系列后，从片单中加入各季、剧场版和 OVA。</p>
              </div>
            )}
            {adding || !value.length ? (
              <SeriesForm
                initial={initialEntry && byId.has(initialEntry.id) ? defaultName(initialEntry) : ""}
                disabled={locked}
                submit={(name) =>
                  commit(async () => {
                    const id = operationId();
                    const entryIds =
                      initialEntry && byId.has(initialEntry.id) ? [initialEntry.id] : [];
                    await update({ id, name, entryIds });
                    view(id);
                  })
                }
              />
            ) : (
              <button
                className="btn neutral small"
                disabled={locked}
                onClick={() => setAdding(true)}
              >
                <Plus size={15} />
                新建系列
              </button>
            )}
            {value.map((group) => {
              const members = group.entryIds
                .map((id) => byId.get(id))
                .filter((e): e is Entry => !!e);
              const stats = seriesProgress(members);
              const open = expanded === group.id;
              return (
                <section className="series-group" key={group.id}>
                  <button
                    className="series-summary"
                    disabled={busy}
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? null : group.id)}
                  >
                    <span className="series-name">{group.name}</span>
                    <small>
                      看完 {stats.completed}/{members.length} 部
                      {!!members.length &&
                        " · " + stats.watched + "/" + (stats.total ?? "?") + " 集"}
                    </small>
                    <span className="series-meter">
                      <span style={{ width: 100 * stats.fraction + "%" }} />
                    </span>
                    <ChevronDown size={18} />
                  </button>
                  {open && stats.next && (
                    <button
                      className="series-next"
                      disabled={busy}
                      onClick={() => openEntry(stats.next!)}
                    >
                      接着看 · {title(stats.next)} 第 {stats.next.watched_episodes + 1} 集
                    </button>
                  )}
                  {open && (
                    <SeriesMembers
                      group={group}
                      members={members}
                      entries={entries}
                      openEntry={openEntry}
                      {...changes}
                      related={(e) => {
                        setSource(e.id);
                        setTarget(group.id);
                        setShowRelated(true);
                      }}
                    />
                  )}
                </section>
              );
            })}
          </>
        )}
        {(busy || error) && (
          <div className="series-status" role={busy ? "status" : "alert"}>
            {busy ? "正在保存…" : error}
          </div>
        )}
      </div>
    </Modal>
  );
}
