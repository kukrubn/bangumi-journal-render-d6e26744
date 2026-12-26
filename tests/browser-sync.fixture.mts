import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";

// The caller provisions and destroys a local cluster. Never reuse user cookies,
// production environment settings, persistent browser profiles or real passwords.
export async function checkBrowserSync(
  cfg: { runtimeUrl: string; ownerId: string },
  executablePath: string,
) {
  assert.equal(new URL(cfg.runtimeUrl).hostname, "127.0.0.1");
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert(address && typeof address !== "string");
  const { port } = address;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const url = "http://127.0.0.1:" + port;
  const salt = randomBytes(16);
  const password = randomBytes(16).toString("hex"),
    email = "browser-owner@example.test";
  const hash = salt.toString("hex") + ":" + scryptSync(password, salt, 64).toString("hex");
  const next = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: "production",
        JOURNAL_DATABASE_URL: cfg.runtimeUrl + "?sslmode=disable",
        JOURNAL_DEV_EMAIL: email,
        JOURNAL_DEV_OWNER: cfg.ownerId,
        JOURNAL_DEV_PASSWORD_HASH: hash,
        JOURNAL_DEV_JWT_SECRET: randomBytes(32).toString("hex"),
        JOURNAL_DEV_REST_URL: "",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
        NEXT_PUBLIC_SUPABASE_URL: "",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  );
  let browser: Browser | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(
        () => reject(Error("Build the application before starting browser tests.")),
        20000,
      );
      next.stdout.on("data", (b) => {
        if (String(b).includes("Ready")) {
          clearTimeout(t);
          resolve();
        }
      });
      next.once("exit", () => {
        clearTimeout(t);
        reject(Error("Next.js failed to start"));
      });
    });
    browser = await chromium.launch({ executablePath, headless: true });
    const errors: Error[] = [];
    const open = async (width: number, blockWorker = false, home = "anime") => {
      const p = await browser!.newPage({
        viewport: { width, height: 844 },
        timezoneId: "Asia/Shanghai",
        serviceWorkers: blockWorker ? "block" : "allow",
      });
      p.setDefaultTimeout(10000);
      if (home === "anime")
        await p.context().addInitScript(() => {
          if (!localStorage.getItem("journal-start"))
            localStorage.setItem("journal-start", "anime");
          localStorage.setItem("journal-motion", "off");
        });
      p.on("pageerror", (e) => errors.push(e));
      await p.route("**/*", (r) =>
        new URL(r.request().url()).origin === url ? r.continue() : r.abort(),
      );
      return p;
    };
    const api = async (page: Page, path: string, data?: object) => {
      const r = await page.request.fetch(url + "/api/" + path, {
        method: data ? "POST" : "GET",
        data,
      });
      assert.equal(r.status(), 200, path + " returned " + r.status());
      return r.json();
    };
    const click = async (page: Page, name: string) =>
      page.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
    const see = async (page: Page, text: string) =>
      page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor();
    const admin = await open(1280),
      mobile = await open(390),
      desktop = await open(1280);
    const member = {
      email: "journal-mobile@example.test",
      password: randomBytes(24).toString("hex"),
    };
    await api(admin, "auth/login", { email, password });
    const { token } = await api(admin, "invites", {});
    await api(mobile, "auth/register", { ...member, token });
    await api(desktop, "auth/login", member);
    const id = randomUUID();
    await api(mobile, "library", {
      id,
      values: { title_cn: "晴日", total_episodes: 5, watch_status: "planned" },
    });
    const res = await mobile.goto(url + "/library");
    assert(res && res.headers()["x-journal-shell"] === "public-v1");
    const html = await res.text();
    assert(!html.includes("晴日") && !html.includes(member.email));
    await see(mobile, "已同步");
    await mobile.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {
      timeout: 20000,
    });
    const keys = await mobile.evaluate(async () => {
      const paths: string[] = [];
      for (const key of await caches.keys()) {
        const items = await (await caches.open(key)).keys();
        paths.push(...items.map((i) => new URL(i.url).pathname));
      }
      return paths;
    });
    assert(keys.includes("/library") && keys.includes("/guest/settings"));
    assert(!keys.some((k) => k.startsWith("/api") || ["/login", "/join", "/reset"].includes(k)));
    const whole = await api(desktop, "library/sync");
    assert.equal(whole.delta.kind, "full");
    const guard = await admin.request.get(url + "/api/library/sync?cursor=0", {
      headers: { "X-Journal-Owner": whole.owner.uid },
    });
    assert.equal(guard.status(), 412);
    // One account, two clients. No organizer state is available to the inviting account.
    const organizer = {
      series: [{ id: randomUUID(), name: "晴日系列", entryIds: [id] }],
      reminders: { muted: [id], read: [], threshold: 3, quiet: null },
    };
    const writePrefs = (page: Page, version: number | null) =>
      page.request.patch(url + "/api/library/organizer", {
        headers: { "X-Journal-Owner": whole.owner.uid },
        data: { version, organizer },
      });
    assert.equal((await writePrefs(admin, null)).status(), 412);
    assert.equal((await writePrefs(desktop, null)).status(), 200);
    assert.equal((await writePrefs(mobile, null)).status(), 409);
    assert.equal(
      (await api(admin, "library/sync")).delta.organizer?.series?.some(
        (g: { name: string }) => g.name === "晴日系列",
      ) ?? false,
      false,
    );
    await mobile.locator(".bottom-nav a:visible[href='/settings']").click();
    await click(mobile, "立即同步");
    await see(mobile, "已同步");
    await mobile.locator(".bottom-nav a:visible[href='/library']").click();
    await click(mobile, "我的系列");
    await see(mobile, "晴日系列");
    await click(mobile, "关闭");
    await mobile.getByRole("button", { name: /^通知中心/ }).click();
    await click(mobile, "提醒设置");
    await mobile.getByLabel("攒番提醒集数").fill("6");
    await click(mobile, "保存提醒设置");
    await see(mobile, "暂无提醒");
    await click(mobile, "关闭");
    const synced = (await api(desktop, "library/sync")).delta;
    assert.equal(synced.organizer.reminders.threshold, 6);
    assert.deepEqual(synced.organizer.series, organizer.series);
    assert.equal((await writePrefs(desktop, 1)).status(), 409);
    await mobile.context().setOffline(true);
    await click(mobile, "进度加一 晴日");
    await click(mobile, "写短评");
    const dialog = mobile.getByRole("dialog");
    await dialog.locator('[name="body"]').fill("离线笔记");
    await dialog.locator('[name="time"]').fill("14:20");
    await click(mobile, "保存笔记或书签");
    await see(mobile, "已保存");
    await click(mobile, "关闭");
    await mobile.reload();
    await see(mobile, "离线 · 2 项待传");
    await click(mobile, "退出登录");
    await dialog.getByText(/还有 2 项修改未同步/).waitFor();
    // The existing last-moment outbox check must still block a destructive logout.
    let guardMessage = "";
    mobile.once("dialog", (prompt) => {
      guardMessage = prompt.message();
      void prompt.dismiss();
    });
    await click(mobile, "确认退出");
    await dialog.waitFor({ state: "hidden" });
    assert.match(guardMessage, /2 项修改未同步.*丢弃/);
    await see(mobile, "离线 · 2 项待传");
    await click(mobile, "我的系列");
    await see(mobile, "晴日系列");
    await click(mobile, "关闭");
    assert.equal(await mobile.locator(".entry-card .progress-info b").textContent(), "1");
    await click(mobile, "进度加一 晴日");
    await click(mobile, "撤销");
    await see(mobile, "离线 · 4 项待传");
    await mobile.context().setOffline(false);
    await see(mobile, "已同步");
    const shelf = await api(desktop, "library");
    assert.equal(shelf.entries[0].watched_episodes, 1);
    assert.equal(shelf.index.watch_events.length, 1);
    assert.equal(shelf.index.notes[id][0].position_seconds, 860);
    // Simulate a committed write whose HTTP acknowledgement was lost.
    let dropped = false;
    const writes: string[] = [];
    await mobile.route("**/api/library/sync*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      writes.push(route.request().postDataJSON().action.id);
      if (dropped) return route.continue();
      const reply = await route.fetch();
      assert.equal(reply.status(), 200);
      dropped = true;
      await route.abort("connectionclosed");
    });
    await click(mobile, "进度加一 晴日");
    await see(mobile, "重新同步");
    await click(mobile, "重新同步");
    await see(mobile, "已同步");
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
    assert.equal((await api(desktop, "library")).index.watch_events.length, 2);
    await mobile.context().setOffline(true);
    await click(mobile, "进度加一 晴日");
    await see(mobile, "离线 · 1 项待传");
    for (let i = 0; i < 2; i++)
      await api(desktop, "library/" + id + "/progress", { requestId: randomUUID() });
    await mobile.context().setOffline(false);
    await see(mobile, "同步冲突");
    await mobile.waitForFunction(
      () => document.querySelector(".progress-info b")?.textContent === "4",
    );
    mobile.once("dialog", (d) => void d.accept());
    await click(mobile, "保留云端记录");
    await see(mobile, "已同步");
    assert.equal((await api(desktop, "library")).entries[0].watched_episodes, 4);
    await mobile.context().setOffline(true);
    await click(mobile, "进度加一 晴日");
    await click(mobile, "9");
    await click(mobile, "标为已看");
    await see(mobile, "离线 · 2 项待传");
    await mobile.context().setOffline(false);
    await see(mobile, "已同步");
    const final = (await api(desktop, "library")).entries[0];
    assert.equal(final.watch_status, "completed");
    assert.equal(final.personal_rating, 9);
    const { checkReadingSync } = await import("./reading-sync.fixture.mts");
    await checkReadingSync(desktop, mobile, admin);
    await mobile.locator(".bottom-nav a:visible[href='/settings']").click();
    await click(mobile, "检查应用更新");
    await see(mobile, "当前已是最新版本");
    const { checkCloudBackup, checkBackupLogout, checkBackupHistory } = await import(
      "./backup-history-browser.fixture.mts"
    );
    await checkCloudBackup(mobile);
    assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    let logoutRequests = 0;
    mobile.on("request", (r) => {
      if (r.url() === url + "/api/auth/logout") logoutRequests++;
    });
    for (const action of ["取消", "关闭", "Escape"]) {
      await click(mobile, "退出登录");
      await dialog.locator("button:focus").filter({ hasText: "取消" }).waitFor();
      if (action === "Escape") await mobile.keyboard.press(action);
      else await click(mobile, action);
      await dialog.waitFor({ state: "hidden" });
      assert.equal(logoutRequests, 0);
      assert.equal(new URL(mobile.url()).pathname, "/settings");
    }
    await click(mobile, "退出登录");
    await click(mobile, "确认退出");
    await mobile.waitForURL("**/login");
    await checkBackupLogout(mobile);
    assert.equal(logoutRequests, 1);
    const remaining = await mobile.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const r = indexedDB.open("bangumi-journal-cloud");
        r.onsuccess = () => resolve(r.result);
      });
      const stores = ["state", "titles", "outbox"];
      const tx = db.transaction(stores);
      const counts = await Promise.all(
        stores.map(
          (k) =>
            new Promise<number>((resolve) => {
              const r = tx.objectStore(k).count();
              r.onsuccess = () => resolve(r.result);
            }),
        ),
      );
      db.close();
      return counts;
    });
    assert.deepEqual(remaining, [0, 0, 0]);
    await api(mobile, "auth/login", { email, password });
    await mobile.goto(url + "/library");
    await see(mobile, "片单还是空的");
    assert.equal(await mobile.getByText("晴日").count(), 0);
    // A confirmed manual entry is ready for a quick rating even when the
    // following background read is still in flight.
    await desktop.goto(url + "/library");
    await see(desktop, "已同步");
    await desktop.route("**/api/library/sync*", async (route) => {
      const response = await route.fetch();
      if (route.request().method() === "GET")
        await new Promise((resolve) => setTimeout(resolve, 450));
      await route.fulfill({ response });
    });
    const editor = desktop.getByRole("dialog");
    await click(desktop, "手动添加");
    await editor.locator('[name="title_cn"]').fill("短篇");
    await editor.locator('[name="total_episodes"]').fill("1");
    await editor.locator('[name="watched_episodes"]').fill("1");
    await editor.locator('[name="watch_status"]').selectOption("watching");
    await click(desktop, "保存番剧");
    await click(desktop, "8");
    await click(desktop, "标为已看");
    await see(desktop, "已同步");
    const added = (await api(desktop, "library")).entries.find(
      (e: { title_cn: string }) => e.title_cn === "短篇",
    );
    assert.equal(added?.personal_rating, 8);
    await click(desktop, "编辑 短篇");
    await editor.locator('[name="title_cn"]').fill("短篇修订");
    await click(desktop, "保存番剧");
    await see(desktop, "短篇修订");
    await click(desktop, "编辑 短篇修订");
    await click(desktop, "删除");
    await click(desktop, "确认删除");
    await see(desktop, "已删除番剧");
    await see(desktop, "已同步");
    assert.equal((await api(desktop, "library")).entries.length, 1);
    const { checkReading } = await import("./reading-browser.fixture.mts");
    const room = await open(390, false, "room");
    await room.goto(url + "/guest");
    await checkReading(room);
    await room.close();
    const { checkTimer } = await import("./reading-timer-browser.fixture.mts");
    const timer = await open(390, true);
    await timer.goto(url + "/guest#novel");
    await checkTimer(timer);
    await timer.close();
    const { checkBookCatalog } = await import("./book-catalog-browser.fixture.mts");
    const catalogue = await open(390, true);
    await catalogue.goto(url + "/guest#novel");
    await checkBookCatalog(catalogue);
    await catalogue.close();
    const { checkBookcase } = await import("./reading-bookcase-browser.fixture.mts");
    const cabinet = await open(390, true);
    await cabinet.goto(url + "/guest#manga");
    await checkBookcase(cabinet);
    await cabinet.close();
    const { checkLargeShelf } = await import("./large-shelf-browser.fixture.mts");
    const large = await open(390, true);
    await checkLargeShelf(large, url);
    await large.close();
    const history = await open(390, true);
    await checkBackupHistory(history, url);
    await history.close();
    const { checkCenter } = await import("./reading-center-browser.fixture.mts");
    const center = await open(390, true);
    await center.goto(url + "/guest#manga");
    await checkCenter(center);
    const guestMode = async () =>
      (await center.context().cookies(url + "/library")).some(
        (c) => c.name === "journal_local_mode" && c.value === "1",
      );
    const switchDialog = center.getByRole("dialog", { name: "切换到云端账号？" });
    await click(center, "切换到云端账号");
    await switchDialog.getByText(/本机片单会保留/).waitFor();
    await center.keyboard.press("Escape");
    await switchDialog.waitFor({ state: "hidden" });
    assert(await guestMode());
    await center.goto(url + "/guest/settings");
    await center.locator(".guest-switch").click();
    await switchDialog.getByRole("button", { name: "取消" }).click();
    await switchDialog.waitFor({ state: "hidden" });
    assert(await guestMode());
    await center.locator(".guest-switch").click();
    await click(center, "确认切换");
    await center.waitForURL((u) => u.pathname !== "/guest/settings", { waitUntil: "commit" });
    assert(!(await guestMode()));
    await center.close();
    const { checkRoom } = await import("./room-browser.fixture.mts");
    const space = await open(390, true, "room");
    await checkRoom(space, url);
    await space.close();
    const { checkThemes } = await import("./theme-browser.fixture.mts");
    const themes = await open(390);
    await themes.goto(url + "/guest");
    await checkThemes(themes);
    await themes.close();
    const { checkSeries } = await import("./series-browser.fixture.mts");
    const { checkDiscovery } = await import("./discovery-browser.fixture.mts");
    const { checkToday } = await import("./today-browser.fixture.mts");
    for (const run of [checkDiscovery, checkToday, checkSeries]) {
      const guest = await open(390, true);
      await guest.goto(url + "/guest");
      await run(guest);
      await guest.close();
    }
    if (process.env.JOURNAL_TEST_BENCH === "1") {
      const { measureShelf } = await import("./performance.fixture.mts");
      const page = await open(1280, true);
      const invite = await api(admin, "invites", {});
      await api(page, "auth/register", {
        email: "benchmark@example.test",
        token: invite.token,
        password: randomBytes(22).toString("hex"),
      });
      const { owner } = await api(page, "library/sync");
      await measureShelf(page, url, cfg.runtimeUrl, owner.uid);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (next.exitCode === null) {
      next.kill();
      await once(next, "exit").catch(() => {});
    }
  }
}
