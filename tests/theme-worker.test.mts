import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const origin = "https://journal.test";
const themes = [
  "room",
  "cherry-street",
  "coastal-train",
  "starlit-lake",
  "ginkgo-avenue",
  "manga-green",
  "novel-green",
  "manga-red",
  "novel-red",
  "manga-blue",
  "novel-blue",
  "manga-purple",
  "novel-purple",
  "manga-yellow",
  "novel-yellow",
].map((name) => "/art/" + name + ".webp");
const worker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");

function fixture() {
  const handlers: Record<string, (event: object) => void> = {};
  const fallback = "/art/login-station.webp";
  const saved = new Map([[fallback, new Response("station")]]);
  const requests: string[] = [];
  const failures = new Map<string, string>();
  const cache = {
    match: async (path: string) => saved.get(path)?.clone(),
    put: async (path: string, response: Response) => saved.set(path, response),
  };
  vm.runInNewContext(worker, {
    self: {
      location: { origin },
      addEventListener: (name: string, fn: (event: object) => void) => (handlers[name] = fn),
    },
    caches: { open: async () => cache },
    URL,
    Response,
    fetch: async (path: string, options: RequestInit) => {
      requests.push(path);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.equal(options.referrerPolicy, "no-referrer");
      const fail = failures.get(path);
      if (fail === "offline") throw Error("offline");
      return new Response(path, {
        status: fail === "missing" ? 404 : 200,
        headers: {
          "Content-Type": fail === "html" ? "text/html" : "image/webp",
          "Cache-Control": fail === "private" ? "private, no-store" : "public",
        },
      });
    },
  });
  function visit(source = "/library") {
    const tasks: Promise<unknown>[] = [];
    let replied = false;
    handlers.message({
      data: { type: "version" },
      ports: [{ postMessage: () => (replied = true) }],
      source: { url: new URL(source, origin).href },
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
    });
    if (new URL(source, origin).origin === origin)
      assert(replied, "version reply must be immediate");
    return Promise.all(tasks);
  }
  function request(path: string, headers = new Headers()) {
    let result: Promise<Response> | undefined;
    handlers.fetch({
      request: { method: "GET", url: new URL(path, origin).href, mode: "no-cors", headers },
      respondWith: (response: Promise<Response>) => (result = response),
    });
    return result;
  }
  return { failures, saved, requests, visit, request };
}

test("主题插画在接管后匿名预取，断网切换命中缓存，URL 白名单排除私有资源", async () => {
  const { failures, saved, requests, visit, request } = fixture();
  await visit("/login");
  await visit("https://other.test/library");
  assert.equal(requests.length, 0);
  await Promise.all([visit("/library"), visit("/guest/settings")]);
  assert.deepEqual(requests.slice().sort(), [...themes].sort());
  assert.equal(saved.size, themes.length + 1);
  for (const path of themes) {
    failures.set(path, "offline");
    assert.equal(await (await request(path))?.text(), path);
  }
  await visit("/guest");
  assert.deepEqual(requests.slice().sort(), [...themes].sort());
  for (const path of [
    "/art/unknown.webp",
    "/api/library",
    themes[0] + "?x=1",
    "https://other.test" + themes[0],
  ])
    assert.equal(request(path), undefined);
  assert.equal(request(themes[0], new Headers({ RSC: "1" })), undefined);
});

test("主题图缺失、离线或响应不安全时使用原图，恢复联网后只补齐缺失文件", async () => {
  const { failures, saved, requests, visit, request } = fixture();
  for (const [i, error] of themes
    .map((_, i) => ["missing", "offline", "html", "private"][i % 4])
    .entries())
    failures.set(themes[i], error);
  await visit();
  for (const path of themes) assert.equal(await (await request(path))?.text(), "station");
  assert.equal(saved.size, 1);
  failures.clear();
  assert.equal(await (await request(themes[0]))?.text(), themes[0]);
  requests.length = 0;
  await visit("/guest");
  assert.deepEqual(requests.slice().sort(), themes.slice(1).sort());
  assert.equal(saved.size, themes.length + 1);
});
