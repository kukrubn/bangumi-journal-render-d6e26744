import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const url = "https://lain.bgm.tv/r/400/pic/cover/l/ab/cd/123_ABCD.jpg";
test("Bangumi poster requests use compatible no-cors settings and recover from failed cache reads or decoding", async () => {
  const origin = "https://journal.test";
  const handlers: Record<string, (event: object) => void> = {};
  const deleted: string[] = [];
  const saved = new Map<string, Response>();
  let reads = 0,
    broken = false;
  const cache = {
    async match(key: string) {
      if (broken) throw Error("cache unavailable");
      return saved.get(key);
    },
    async put(key: string, r: Response) {
      saved.set(key, r);
    },
    async delete(key: string) {
      return saved.delete(key);
    },
    async keys() {
      return Array.from(saved.keys());
    },
  };
  vm.runInNewContext(worker, {
    URL,
    self: {
      location: { origin },
      clients: { claim: async () => {} },
      addEventListener: (k: string, f: (e: object) => void) => (handlers[k] = f),
    },
    caches: {
      open: async () => cache,
      keys: async () => ["other-cache", "bangumi-journal-covers-v1", "bangumi-journal-covers-v2"],
      delete: async (name: string) => {
        deleted.push(name);
      },
    },
    fetch: async (path: string, options: RequestInit) => {
      reads++;
      assert.equal(path, url);
      assert.equal(options.mode, "no-cors");
      assert.equal(options.redirect, "follow");
      assert.equal(options.referrerPolicy, "no-referrer");
      assert.equal(options.credentials, "omit");
      return new Response("poster");
    },
  });
  const activation: Promise<void>[] = [];
  handlers.activate({ waitUntil: (p: Promise<void>) => activation.push(p) });
  await Promise.all(activation);
  assert.deepEqual(deleted, ["bangumi-journal-covers-v1"]);
  const load = (path: string) => {
    let promise: Promise<Response> | undefined;
    handlers.fetch({
      request: { method: "GET", url: path, mode: "no-cors", destination: "image" },
      respondWith: (p: Promise<Response>) => (promise = p),
    });
    return promise;
  };
  assert.equal(load(url.replace("bgm.tv", "bgm.tv.example")), undefined);
  assert.equal(load(url + "?private=1"), undefined);
  assert.equal(await (await load(url))?.text(), "poster");
  assert.equal(await (await load(url))?.text(), "poster");
  assert.equal(reads, 1);
  const pending: Promise<unknown>[] = [];
  handlers.message({
    source: { url: origin + "/library" },
    data: { type: "broken-cover", url },
    waitUntil: (t: Promise<unknown>) => pending.push(t),
  });
  await Promise.all(pending);
  assert.equal(saved.size, 0);
  broken = true;
  assert.equal(await (await load(url))?.text(), "poster");
  assert.equal(reads, 2);
});
