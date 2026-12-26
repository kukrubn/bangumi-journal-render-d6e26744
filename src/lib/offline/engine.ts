import { clearAccountBackups } from "./backup-history";
import { updateReading } from "@/lib/domain/organizer";
import type { BookAction } from "@/lib/domain/reading";
import { message, request } from "@/lib/client";
import { AppError, type Entry } from "@/lib/domain/library";
import type { Profile } from "@/lib/domain/profile";
import {
  cleanAction,
  actionGroup as group,
  mergeShelf,
  predict,
  projectShelf,
  scopeCookie,
  type Action,
  type Pending,
  type Reply,
} from "@/lib/domain/shelf-sync";
import { announceSession, bindSession, checkSession, marker } from "./session";
import {
  append,
  clearSnapshot,
  commit,
  loadCache,
  openCache,
  pendingFor,
  resolvePending,
  resumePending,
  type Snapshot,
} from "./storage";

type State = {
  data: Snapshot | null;
  pending: Pending[];
  busy: boolean;
  offline: boolean;
  volatile: boolean;
  error: string;
  latency: number | null;
  source: "cache" | "network" | null;
};
const initial: State = {
  data: null,
  pending: [],
  busy: false,
  offline: false,
  volatile: false,
  error: "",
  latency: null,
  source: null,
};
const endpoint = "/api/library/sync";

// The confirmed snapshot and the local outbox stay separate. Network requests
// run one at a time, while local edits can still commit during a slow request.
export class ShelfEngine {
  private state = initial;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get = () => this.state;
  private active = false;
  private generation = 0;
  private base: Snapshot | null = null;
  private db?: IDBDatabase;
  private channel?: BroadcastChannel;
  private backoff?: number;
  private attempts = 0;
  private lastCheck = 0;
  private lastProfile = 0;
  private refreshing?: Promise<void>;
  private controller?: AbortController;
  private local = Promise.resolve();
  private requestFull = false;
  private requestRead = false;
  private dirty = false;
  private revision = 0;
  private confirmations = 0;
  private initializing = true;

  private update(p: Partial<State>) {
    if (!this.active) return;
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }
  private atomic<T>(work: () => Promise<T>) {
    const result = this.local.then(work);
    this.local = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  private show(snapshot: Snapshot, pending: Pending[], patch: Partial<State> = {}) {
    this.base = snapshot;
    bindSession({ uid: snapshot.owner.uid, scope: snapshot.scope, expire: this.expire });
    const shelf = projectShelf(snapshot.shelf, pending);
    this.update({ ...patch, data: { ...snapshot, shelf }, pending });
  }
  private valid() {
    if (!this.active) return false;
    if (this.base && marker() !== this.base.scope) {
      this.expire(412);
      return false;
    }
    return true;
  }
  private expire = (status: number) => {
    if (!this.active) return;
    const scope = this.base?.scope ?? marker();
    this.update({ data: null, pending: [] });
    this.active = false;
    this.controller?.abort();
    if (status !== 412 && scope === marker())
      document.cookie = scopeCookie + "=; Path=/; Max-Age=0; SameSite=Lax";
    bindSession();
    // Navigating immediately can cancel the IndexedDB transaction opening in
    // clearAccountBackups. The private view is already unmounted at this point.
    const cleanup = Promise.allSettled([
      this.db && scope ? clearSnapshot(this.db, scope) : undefined,
      this.base ? clearAccountBackups(this.base.owner.uid, this.base.scope) : undefined,
    ]);
    void Promise.race([cleanup, new Promise<void>((done) => setTimeout(done, 2000))]).then(() => {
      if (status === 412) location.reload();
      else
        location.replace(
          status === 403 ? "/login?denied=1" : "/login" + (scope ? "?expired=1" : ""),
        );
    });
  };
  rotated() {
    if (!this.base || !marker()) return;
    if (this.base.scope !== marker())
      void clearAccountBackups(this.base.owner.uid, this.base.scope).catch(() => {});
    this.show({ ...this.base, scope: marker() }, this.state.pending);
    announceSession();
    void this.refresh(true);
  }
  logout = async () => {
    const current = this.base;
    if (!current || !this.valid()) return;
    await this.local;
    const pending = this.db ? await pendingFor(this.db, current.owner.uid) : this.state.pending;
    if (
      pending.length &&
      !window.confirm("还有 " + pending.length + " 项修改未同步。退出会丢弃待传修改，仍要退出吗？")
    )
      return;
    await request("/api/auth/logout", "POST", {});
    this.controller?.abort();
    this.update({ data: null, pending: [] });
    this.active = false;
    bindSession();
    announceSession();
    if (this.db) await clearSnapshot(this.db, current.scope, current.owner.uid).catch(() => {});
    await clearAccountBackups(current.owner.uid, current.scope).catch(() => {});
    location.replace("/login");
  };

  start() {
    this.active = true;
    this.initializing = true;
    const generation = ++this.generation;
    this.update({ offline: !navigator.onLine });
    const wake = () => {
      if (!this.valid() || document.hidden) return;
      if (this.dirty) void this.reloadLocal();
      if (navigator.onLine && Date.now() - this.lastCheck > 15000) void this.sync();
    };
    const online = () => {
      this.update({ offline: false });
      void this.sync();
    };
    const offline = () => {
      this.controller?.abort();
      this.update({ offline: true });
    };
    const profile = (e: Event) => {
      const p = (e as CustomEvent<Profile>).detail;
      this.revision++;
      void this.atomic(async () => {
        const b = this.base;
        if (!b || !this.valid()) return;
        const next = { ...b, owner: { ...b.owner, profile: p } };
        this.show(next, this.state.pending);
        if (this.db) await commit(this.db, next, { kind: "same", cursor: b.shelf.cursor });
        this.channel?.postMessage("data");
      }).catch(() => {});
    };
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("journal-session");
      this.channel.onmessage = (event) => {
        if (!this.valid() || !this.base || event.data === "changed") return;
        this.dirty = true;
        if (!document.hidden) void this.reloadLocal();
      };
    }
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    window.addEventListener("journal-profile", profile);
    const interval = window.setInterval(() => {
      if (
        this.valid() &&
        !document.hidden &&
        navigator.onLine &&
        Date.now() - this.lastCheck >= 45000
      )
        void this.sync();
    }, 15000);
    void this.initialize(generation);
    return () => {
      this.generation++;
      this.active = false;
      this.controller?.abort();
      this.channel?.close();
      this.db?.close();
      bindSession();
      clearInterval(interval);
      clearTimeout(this.backoff);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.removeEventListener("journal-profile", profile);
    };
  }
  private async initialize(generation: number) {
    const scope = marker();
    try {
      const db = await openCache();
      if (!this.active || generation !== this.generation) {
        db.close();
        return;
      }
      this.db = db;
      if (scope) {
        const local = await loadCache(db, scope);
        if (!this.active || generation !== this.generation) return;
        if (local && marker() === scope)
          this.show(local.snapshot, local.pending, { source: "cache" });
      }
    } catch {
      this.db?.close();
      this.db = undefined;
      this.update({ volatile: true });
    }
    if (this.active && generation === this.generation) {
      this.initializing = false;
      await this.sync();
    }
  }
  private reloadLocal() {
    return this.atomic(async () => {
      if (!this.db || !this.base || !this.valid()) return;
      this.dirty = false;
      const next = await loadCache(this.db, this.base.scope);
      if (
        next &&
        this.valid() &&
        next.snapshot.owner.uid === this.base.owner.uid &&
        Number(next.snapshot.shelf.cursor) >= Number(this.base.shelf.cursor)
      ) {
        this.show(next.snapshot, next.pending);
      }
    }).catch(() => {
      this.dirty = true;
    });
  }

  // CRUD routes already return the committed row. Present it immediately, but
  // keep the old cursor until the server sends any related journal changes.
  confirmed(value: Entry | string) {
    void this.atomic(async () => {
      const base = this.base;
      if (!base || !this.valid()) return;
      const { shelf } = base;
      if (
        typeof value !== "string" &&
        (value.owner_id !== base.owner.uid ||
          shelf.entries.some((e) => e.id === value.id && e.version > value.version))
      )
        return;
      this.confirmations++;
      const next = mergeShelf(shelf, {
        kind: "delta",
        cursor: shelf.cursor,
        minutes: shelf.minutes,
        settingsVersion: shelf.settingsVersion,
        patch: typeof value === "string" ? { removed: [value] } : { entries: [value] },
      });
      this.show({ ...base, shelf: next }, this.state.pending);
    }).then(
      () => this.refresh(),
      () => this.refresh(),
    );
  }
  enqueue = async (input: Exclude<Action, BookAction>) => {
    const result = await this.queue(input);
    if (!("entry" in result)) throw new AppError(422, "操作类型不匹配");
    return result;
  };
  enqueueReading = async (input: BookAction) => {
    await this.queue(input);
  };
  private queue = (input: Action) =>
    this.atomic(async () => {
      if (!this.valid() || !this.base || !this.state.data) throw new AppError(401, "请先登录");
      const action = cleanAction(input);
      if (action.kind === "undo" && input.kind === "undo") action.before = input.before;
      if (this.state.pending.some((p) => p.failure && group(p.action) === group(action)))
        throw new AppError(409, "请先处理此记录的同步冲突");
      const base = this.state.data.shelf;
      const result =
        action.kind === "reading"
          ? { shelf: { ...base, organizer: updateReading(base.organizer, action) } }
          : predict(base, action);
      if (!this.db || this.state.volatile) {
        if (!navigator.onLine) throw new AppError(503, "当前浏览器无法保存离线修改，请联网后重试");
        if (this.state.busy || this.state.pending.length)
          throw new AppError(409, "请等待当前同步完成后再操作");
        // Without persistent storage, do not claim an edit was saved before the server confirms.
        const reply = await this.send(this.base.shelf.cursor, action);
        if (!this.valid()) throw new AppError(412, "账号已切换");
        this.accept(reply, this.state.pending);
        return result;
      }
      await append(this.db, this.base.owner.uid, action).catch(() => {
        throw new AppError(507, "无法写入本机，请检查存储空间后重试");
      });
      checkSession();
      this.update({
        data: { ...this.base, shelf: result.shelf },
        pending: [...this.state.pending, { action }],
      });
      this.channel?.postMessage("data");
      void this.sync();
      return result;
    });
  retryFailed = async (id: string) => {
    // Pull before resending. Never rebase the expected version or mint a new ID:
    // stale progress must remain a conflict even after an explicit retry.
    if (!navigator.onLine) throw new AppError(503, "请联网后再重试");
    await this.refresh(true);
    await this.atomic(async () => {
      const base = this.base;
      if (!base || !this.db || !this.valid()) throw new AppError(401, "请重新登录");
      if (this.state.offline || this.state.error || !navigator.onLine)
        throw new AppError(503, "无法核对云端书架，请稍后重试");
      const pending = await pendingFor(this.db, base.owner.uid);
      const failed = pending.find((p) => p.action.id === id);
      const a = failed?.action;
      if (!a || !failed?.failure || !this.valid()) return;
      if (a.kind === "reading" && !a.expected && a.book) {
        const draft = a.book;
        if (
          base.shelf.organizer?.books?.some(
            (b) =>
              b.id === a.entryId ||
              (draft.bangumiId && b.bangumiId === draft.bangumiId) ||
              (draft.neodbId && b.neodbId === draft.neodbId) ||
              (draft.url && draft.url === b.url && b.kind === draft.kind),
          )
        )
          throw new AppError(409, "云端已有这部作品。请核对本机记录，避免重复导入。");
      }
      const ids = new Set<string>();
      for (const item of pending) {
        if (!item.failure || group(item.action) !== group(a)) continue;
        cleanAction(item.action);
        ids.add(item.action.id);
      }
      await resumePending(this.db, base.owner.uid, ids);
      const fresh = await pendingFor(this.db, base.owner.uid);
      if (!this.valid()) return;
      this.show(base, fresh);
      this.channel?.postMessage("data");
    });
    await this.sync();
  };
  discard = async (action: Action) => {
    await this.atomic(async () => {
      const b = this.base;
      if (!b || !this.valid()) return;
      const ids = new Set(
        this.state.pending
          .filter((p) => p.failure && group(p.action) === group(action))
          .map((p) => p.action.id),
      );
      if (this.db) await resolvePending(this.db, b.owner.uid, ids);
      this.show(
        b,
        this.state.pending.filter((p) => !ids.has(p.action.id)),
      );
      this.channel?.postMessage("data");
    });
    await this.refresh();
  };
  refresh = (full = false) => {
    this.requestRead = true;
    this.requestFull ||= full;
    return this.sync();
  };
  private sync(): Promise<void> {
    if (this.initializing || !this.valid()) return Promise.resolve();
    if (!navigator.onLine) {
      this.update({ offline: true });
      return Promise.resolve();
    }
    if (this.refreshing) return this.refreshing;
    clearTimeout(this.backoff);
    this.lastCheck = Date.now();
    this.update({ busy: true, offline: false });
    const run = async () => {
      if (this.dirty) await this.reloadLocal();
      await this.drain();
    };
    const task = navigator.locks ? navigator.locks.request<void>("journal-shelf-sync", run) : run();
    this.refreshing = task
      .catch((e: unknown) => {
        if (!this.active) return;
        if (e instanceof AppError && [401, 403, 412].includes(e.status)) {
          this.expire(e.status);
          return;
        }
        this.update({ error: message(e), offline: !navigator.onLine });
        if (navigator.onLine) {
          const delay = Math.min(60000, 2000 * 2 ** Math.min(this.attempts++, 5));
          this.backoff = window.setTimeout(() => {
            if (!document.hidden || this.state.pending.length) void this.sync();
          }, delay);
        }
      })
      .finally(() => {
        this.refreshing = undefined;
        this.update({ busy: false });
        if (
          this.active &&
          !this.state.error &&
          navigator.onLine &&
          (this.requestRead || this.state.pending.some((p) => !p.failure))
        )
          void this.sync();
      });
    return this.refreshing;
  }
  private async send(cursor: string | null, action?: Action) {
    const profile = Date.now() - this.lastProfile > 300000;
    const params = new URLSearchParams({ reading: "2" });
    if (cursor !== null && !action) params.set("cursor", cursor);
    if (profile) params.set("profile", "1");
    const controller = new AbortController();
    this.controller = controller;
    const timer = window.setTimeout(() => controller.abort(), 90000);
    const start = performance.now();
    try {
      const reply = await request<Reply>(
        endpoint + (params.size ? "?" + params : ""),
        action ? "POST" : "GET",
        action
          ? {
              cursor,
              action:
                action.kind === "reading" && action.noteChange ? { ...action, book: null } : action,
            }
          : undefined,
        controller.signal,
      );
      if (reply.scope !== marker() || (this.base && this.base.owner.uid !== reply.owner.uid))
        throw new AppError(412, "登录账号已变化");
      if (action && reply.ack !== action.id) throw new AppError(503, "未收到同步确认");
      this.update({ latency: Math.round(performance.now() - start) });
      if (profile) this.lastProfile = Date.now();
      return reply;
    } finally {
      clearTimeout(timer);
      if (this.controller === controller) this.controller = undefined;
    }
  }
  private combine(reply: Reply, version = this.revision): Snapshot {
    const b = this.base;
    return {
      scope: reply.scope,
      owner: {
        ...reply.owner,
        profile: (version === this.revision ? reply.owner.profile : undefined) ?? b?.owner.profile,
      },
      shelf: mergeShelf(b?.shelf ?? null, reply.delta),
      saved: Date.now(),
    };
  }
  private accept(reply: Reply, pending: Pending[]) {
    this.show(this.combine(reply), pending, { error: "", source: "network" });
  }
  private async drain() {
    let initialRead = true;
    while (this.valid() && navigator.onLine) {
      const action = this.state.pending.find((p) => !p.failure)?.action;
      if (!initialRead && !this.requestRead && !action) return;
      initialRead = false;
      // v1.2 clients could advance the cursor without retaining the organizer.
      const cursor =
        this.requestFull || this.base?.shelf.organizer === undefined
          ? null
          : this.base.shelf.cursor;
      const version = this.revision;
      const before = this.confirmations;
      this.requestFull = this.requestRead = false;
      let reply: Reply;
      try {
        reply = await this.send(cursor, action);
      } catch (e) {
        if (!action || !(e instanceof AppError) || ![400, 404, 409, 422].includes(e.status))
          throw e;
        await this.atomic(async () => {
          if (!this.base || !this.valid()) return;
          const ids = new Set(
            this.state.pending
              .filter((p) => group(p.action) === group(action))
              .map((p) => p.action.id),
          );
          if (this.db) await resolvePending(this.db, this.base.owner.uid, ids, e.message);
          this.show(
            this.base,
            this.state.pending.map((p) =>
              ids.has(p.action.id) ? { ...p, failure: e.message } : p,
            ),
          );
          this.channel?.postMessage("data");
        });
        this.requestRead = true;
        continue;
      }
      await this.atomic(async () => {
        if (!this.valid()) return;
        if (!action && before !== this.confirmations) {
          this.requestRead = true;
          return;
        }
        const next = this.combine(reply, version);
        let pending = this.state.pending.filter((p) => p.action.id !== reply.ack);
        if (this.db) {
          // A full disk must not trap a signed-in user on the loading screen.
          // Drop only the unusable snapshot, never an unacknowledged action.
          if (!this.state.volatile || reply.delta.kind === "full") {
            try {
              const saved = await commit(this.db, next, reply.delta, reply.ack);
              if (!saved) {
                this.requestRead = true;
                this.requestFull = true;
                return;
              }
              if (this.state.volatile) this.update({ volatile: false });
            } catch {
              this.update({ volatile: true });
              await clearSnapshot(this.db, next.scope).catch(() => {});
            }
          }
          if (this.state.volatile && reply.ack) {
            await resolvePending(this.db, next.owner.uid, new Set([reply.ack])).catch(() => {});
          }
          const stored =
            this.state.volatile && this.base
              ? null
              : await pendingFor(this.db, next.owner.uid).catch(() => null);
          if (stored) pending = stored.filter((p) => p.action.id !== reply.ack);
        }
        if (!this.valid()) return;
        this.lastCheck = Date.now();
        this.attempts = 0;
        this.show(next, pending, { error: "", source: "network" });
        if (reply.ack || reply.delta.kind !== "same" || reply.owner.profile)
          this.channel?.postMessage("data");
      });
    }
  }
}
