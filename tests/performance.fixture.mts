import assert from "node:assert/strict";
import pg from "pg";
import type { Page } from "playwright-core";

type Call = { method: string; path: string; bytes: number };

// Called with one new synthetic member, never a pre-existing shelf. The caller
// has already restricted the PostgreSQL and HTTP targets to loopback.
export async function measureShelf(page: Page, origin: string, runtimeUrl: string, uid: string) {
  assert.equal(new URL(runtimeUrl).hostname, "127.0.0.1");
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const db = new pg.Client({ connectionString: runtimeUrl });
  await db.connect();
  try {
    await db.query("begin;set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [uid]);
    assert.equal((await db.query("select 1 from public.library_entries limit 1")).rowCount, 0);
    await db.query(
      "insert into public.library_entries(title_cn,watch_status,total_episodes,watched_episodes,average_duration_seconds,review) select '测试番剧'||n,'watching',12,1,1440,'测试数据 '||n from generate_series(1,500) n",
    );
    await db.query(
      "insert into public.episode_schedule(entry_id,sort_no,title,air_date,manually_edited,duration_seconds) select e.id,n,'本篇'||n,'2026-01-01'::date+n,true,1440 from public.library_entries e cross join generate_series(1,12) n",
    );
    await db.query("commit");
  } finally {
    await db.end();
  }

  let calls: Call[] = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      res = await route.fetch();
    const response = await res.body();
    calls.push({ method: req.method(), path: new URL(req.url()).pathname, bytes: response.length });
    await new Promise((resolve) => setTimeout(resolve, 450));
    await route.fulfill({ response: res });
  });
  const samples = [];
  for (let i = 0; i < 4; i++) {
    calls = [];
    const start = Date.now();
    const html = await page.goto(origin + "/library", { waitUntil: "domcontentloaded" });
    await page.locator(".entry-card .progress-info b").first().waitFor();
    const visibleMs = Date.now() - start;
    const cards = await page.locator(".entry-card").count();
    assert(cards > 0 && cards < 60);
    await page.getByText("已同步", { exact: true }).waitFor();
    const opening = calls;
    calls = [];
    const clickMs = await page.evaluate(async () => {
      const button = document.querySelector<HTMLButtonElement>(".entry-card .plus-btn")!;
      const card = button.closest(".entry-card")!;
      const value = () => Number(card.querySelector(".progress-info b")?.textContent);
      const old = value(),
        start = performance.now();
      button.click();
      while (value() === old && performance.now() - start < 5000)
        await new Promise(requestAnimationFrame);
      if (!card.isConnected || value() !== old + 1) throw Error("Progress did not update in place");
      return Math.round(performance.now() - start);
    });
    await page.getByText("已同步", { exact: true }).waitFor();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].path, "/api/library/sync");
    assert(calls[0].bytes < 10000);
    assert.equal(opening.length, 1);
    if (i > 0) assert(opening[0].bytes < 2000);
    samples.push({
      visibleMs,
      clickMs,
      cards,
      htmlBytes: (await html!.body()).length,
      readBytes: opening[0].bytes,
      writeBytes: calls[0].bytes,
    });
  }
  const warm = samples.slice(1);
  const median = (k: keyof (typeof warm)[number]) => warm.map((x) => x[k]).sort((a, b) => a - b)[1];
  console.log("500 titles / 6000 episodes / +450ms per API", {
    cold: samples[0],
    warmMedian: {
      visibleMs: median("visibleMs"),
      clickMs: median("clickMs"),
      cards: median("cards"),
      readBytes: median("readBytes"),
      writeBytes: median("writeBytes"),
    },
  });
  await page.close();
}
