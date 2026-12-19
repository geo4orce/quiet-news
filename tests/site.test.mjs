import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { generatePages } from "../lib/site.mjs";
import { escapeHtml } from "../lib/site-template.mjs";
import { buildSite } from "../scripts/build-site.mjs";
import { createPreviewServer, createSiteServer } from "../scripts/serve.mjs";
import { dateFromPath } from "../public/date-route.js";
import { storyImageId } from "../public/image-manifest.js";

const template = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const infoPages = ["about/index.html", "app/privacy/index.html", "app/support/index.html"];
const dates = ["2026-09-12", "2026-09-11", "2026-09-10"];
const now = new Date("2026-09-26T12:00:00Z");
const story = { headline: 'A <script>alert("x")</script> & headline', body: 'Saved text.\n\n<img src=x onerror="alert(1)">',
  sources: [{ name: "Source & one", url: "https://example.com/?a=1&b=2" }] };

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "qn-site-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "public");
  await mkdir(path.join(directory, "data"), { recursive: true });
  const write = async (name, value) => {
    const target = path.join(directory, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, typeof value === "string" ? value : JSON.stringify(value));
  };
  await write("index.html", template);
  for (const name of infoPages) await write(name, await readFile(new URL(`../public/${name}`, import.meta.url), "utf8"));
  await cp(new URL("../templates/", import.meta.url), path.join(root, "templates"), { recursive: true });
  for (const name of ["app.js", "date-route.js", "image-manifest.js", "illustrations.js", "quiet-news.svg"]) {
    await cp(new URL(`../public/${name}`, import.meta.url), path.join(directory, name));
  }
  await write("styles.css", "body { color: blue; }");
  await write("data/index.json", { updated_at: "2026-09-13T08:00:00.000Z", dates });
  const publications = dates.map((date, index) => ({ edition_date: date,
    published_at: "2026-09-13T08:00:00.000Z", expires_at: "2026-09-14T09:00:00.000Z",
    stories: index === 1 ? [] : [story] }));
  for (const publication of publications) await write(`data/${publication.edition_date}.json`, publication);
  await write("data/current.json", publications[0]);
  return { root, directory, write, publications };
}

test("one footer is shared by the home, information, saved and missing pages", async (t) => {
  const { root, directory } = await fixture(t);
  const footer = "<footer>Updated footer</footer>";
  await writeFile(path.join(root, "templates/footer.html"), footer);
  const pages = await generatePages(directory, { now });
  for (const name of ["index.html", ...infoPages, ...dates.map(date => `${date}/index.html`), "404.html"]) {
    const html = pages.get(name);
    assert.deepEqual(html.match(/<footer>[\s\S]*?<\/footer>/g), [footer], name);
    assert.doesNotMatch(html, /<!-- site-footer -->/);
  }
});

test("page routes supply matching metadata and share the information header", async (t) => {
  const { root, directory } = await fixture(t);
  const routes = JSON.parse(await readFile(path.join(root, "templates/pages.json"), "utf8"));
  const pages = await generatePages(directory, { now });
  for (const [route, { title, description }] of Object.entries(routes)) {
    const html = pages.get(`${route.slice(1)}index.html`);
    assert.ok(html.includes(`<title>${escapeHtml(title)}</title>`));
    assert.ok(html.includes(`<link rel="canonical" href="https://quietnews.ai${route}">`));
    assert.ok(html.includes(`property="og:url" content="https://quietnews.ai${route}"`));
    assert.ok(html.includes(`property="og:title" content="${escapeHtml(title)}"`));
    assert.ok(html.includes(`name="twitter:description" content="${escapeHtml(description)}"`));
    assert.doesNotMatch(html, /<!-- (site-head|info-header) -->/);
    if (route !== "/") {
      assert.match(html, /<meta name="robots" content="noindex">/);
      assert.match(html, /<a class="header-toggle" href="\/" [^>]*>&lt; Back<\/a>/);
    }
  }
});

test("asset versions follow file contents, including changes to app imports", async (t) => {
  const { directory, write } = await fixture(t);
  const versions = async () => {
    const pages = await generatePages(directory, { now });
    const home = pages.get("index.html");
    const css = home.match(/href="(\/styles\.css\?v=[a-f0-9]+)"/)[1];
    const logo = home.match(/src="(\/quiet-news\.svg\?v=[a-f0-9]+)"/)[1];
    const app = home.match(/src="(\/app\.js\?v=[a-f0-9]+)"/)[1];
    const route = pages.get("app.js").match(/date-route\.js\?v=[a-f0-9]+/)[0];
    for (const [name, html] of pages) {
      if (!name.endsWith(".html")) continue;
      assert.ok(html.includes(css) && html.includes(logo), name);
      if (!infoPages.includes(name)) assert.ok(html.includes(app), name);
    }
    return { css, logo, app, route };
  };
  const initial = await versions();
  assert.deepEqual(await versions(), initial);
  await write("styles.css", "body { color: green; }");
  const restyled = await versions();
  assert.notEqual(restyled.css, initial.css);
  assert.equal(restyled.app, initial.app);
  await write("date-route.js", "// changed module");
  const revised = await versions();
  assert.notEqual(revised.route, initial.route);
  assert.notEqual(revised.app, initial.app);
  assert.equal(revised.css, restyled.css);
});

test("saved HTML contains escaped full stories, source links and its own metadata after expiry", async (t) => {
  const { directory } = await fixture(t);
  const pages = await generatePages(directory, { now });
  const html = pages.get(`${dates[0]}/index.html`);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /Saved text\.\n\n&lt;img/);
  assert.doesNotMatch(html, /<script>alert|<img src=x/);
  assert.match(html, /href="https:\/\/example.com\/\?a=1&amp;b=2"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/quietnews.ai\/2026-09-12\/">/);
  assert.match(html, /property="og:url" content="https:\/\/quietnews.ai\/2026-09-12\/"/);
  assert.match(html, /<title>Quiet News \| September 12, 2026<\/title>/);
  assert.match(html, /id="stories" data-news-state>/);
  assert.match(html, /id="news-loading" class="empty hidden"/);
  assert.match(html, /id="archive" class="hidden"/);
  assert.match(html, /href="\/styles.css\?v=/);
  assert.doesNotMatch(pages.get("index.html"), /Saved text/);
});

test("quiet days remain readable, crawlable pages and sitemap keeps the whole archive", async (t) => {
  const { directory } = await fixture(t);
  const pages = await generatePages(directory, { now });
  assert.match(pages.get(`${dates[1]}/index.html`), /id="archive-quiet" class="empty" data-news-state>Quiet\./);
  assert.deepEqual([...pages.get("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]),
    ["https://quietnews.ai/", ...dates.map((date) => `https://quietnews.ai/${date}/`)]);
  assert.doesNotMatch(pages.get("sitemap.xml"), /lastmod|quietnews.dev|\?date/);
  const dev = await generatePages(directory, { now, noindex: true });
  for (const [name, html] of dev) if (name.endsWith(".html")) assert.match(html, /content="noindex,follow"/);
  assert.match(dev.get("robots.txt"), /Disallow: \//);
});

test("only matching, available images enter saved HTML; absent or malformed images remain optional", async (t) => {
  const { directory, write } = await fixture(t);
  const id = await storyImageId(story);
  const image = { src: `/images/${dates[0]}/${id}.jpg`, alt: 'Drawing & "detail"', width: 1536, height: 1024 };
  await write(`images/${dates[0]}/index.json`, { version: 1, edition_date: dates[0], images: { [id]: image } });
  let pages = await generatePages(directory, { now });
  assert.doesNotMatch(pages.get(`${dates[0]}/index.html`), /<figure/);
  await write(image.src.slice(1), "test image bytes");
  pages = await generatePages(directory, { now });
  assert.match(pages.get(`${dates[0]}/index.html`), /<figure class="story-illustration">/);
  assert.match(pages.get(`${dates[0]}/index.html`), /alt="Drawing &amp; &quot;detail&quot;"/);
  await write(`images/${dates[0]}/index.json`, "invalid json");
  pages = await generatePages(directory, { now });
  assert.doesNotMatch(pages.get(`${dates[0]}/index.html`), /<figure/);
});

test("rebuilding updates all layouts and corrections without changing source data; failures preserve prior output", async (t) => {
  const { root, write, publications } = await fixture(t);
  const initial = await buildSite(root, { now });
  assert.equal(initial.dates, 3);
  await write("index.html", template.replace("<header>", '<header class="new-layout">'));
  await write("styles.css", "body { color: green; }");
  const corrected = { ...publications[0], stories: [{ ...story, body: "Corrected saved text." }] };
  await write(`data/${dates[0]}.json`, corrected);
  await write("data/current.json", corrected);
  await buildSite(root, { now });
  for (const date of dates) assert.match(await readFile(path.join(initial.directory, date, "index.html"), "utf8"), /class="new-layout"/);
  const saved = await readFile(path.join(initial.directory, dates[0], "index.html"), "utf8");
  assert.match(saved, /Corrected saved text/);
  assert.equal(await readFile(path.join(initial.directory, "styles.css"), "utf8"), "body { color: green; }");
  await write(`data/${dates[0]}.json`, { ...corrected, secret: "unexpected" });
  await assert.rejects(buildSite(root, { now }));
  assert.equal(await readFile(path.join(initial.directory, dates[0], "index.html"), "utf8"), saved);
});

test("future publications and incomplete archives fail generation", async (t) => {
  const { directory, write } = await fixture(t);
  await assert.rejects(generatePages(directory, { now: new Date("2026-09-12T12:00:00Z") }));
  await write("data/index.json", { updated_at: now.toISOString(), dates: dates.slice(1) });
  await assert.rejects(generatePages(directory, { now }));
});

test("shared template slots survive wrappers, extra classes, reordered attributes and single quotes", async (t) => {
  const { root, directory, write } = await fixture(t);
  const head = path.join(root, "templates/head.html");
  await writeFile(head, (await readFile(head, "utf8"))
    .replace('<link rel="canonical" href="https://quietnews.ai/">', "<link href='https://quietnews.ai/' rel='canonical'>"));
  const redesigned = template
    .replace('<html lang="en">', "<html class='updated-layout' lang='en'>")
    .replace('<meta name="robots" content="index,follow">', "<meta content='index,follow' data-note='keep' name='robots'>")
    .replace('<div id="stories" class="hidden" data-news-state>', "<div data-news-state class='reading hidden' id='stories'>")
    .replace('<template id="story-template">', "<template data-note='keep'\n id='story-template'>")
    .replace('<h2 data-story-headline>', '<h2 class="headline" data-story-headline>')
    .replace('<div class="story-details" data-story-details>', "<div data-story-details class='story-details redesigned'>")
    .replace('<p class="summary" data-story-body><!-- story-body --></p>', '<section class="body-wrapper"><p data-story-body class="summary"><!-- story-body --></p></section>');
  await write("index.html", redesigned);
  const pages = await generatePages(directory, { now, noindex: true });
  const html = pages.get(`${dates[0]}/index.html`);
  assert.match(html, /class='updated-layout' lang='en' data-saved-date="2026-09-12"/);
  assert.match(html, /content="noindex,follow" data-note='keep' name='robots'/);
  assert.match(html, /href="https:\/\/quietnews.ai\/2026-09-12\/" rel='canonical'/);
  assert.match(html, /data-news-state class="reading" id='stories'/);
  assert.match(html, /<section class="body-wrapper"><p data-story-body class="summary">Saved text/);
  assert.match(html, /<h2 class="headline" data-story-headline>A &lt;script/);
  assert.match(pages.get("index.html"), /content="noindex,follow"/);
});

test("missing or duplicate template slots fail safely even when every saved day is quiet", async (t) => {
  const { root, write, publications } = await fixture(t);
  for (const publication of publications) await write(`data/${publication.edition_date}.json`, { ...publication, stories: [] });
  await write("data/current.json", { ...publications[0], stories: [] });
  const { directory } = await buildSite(root, { now });
  const output = path.join(directory, dates[0], "index.html");
  const previous = await readFile(output, "utf8");
  for (const broken of [
    template.replace('<!-- site-footer -->', ''),
    template.replace('<!-- story-image -->', ''),
    template.replace('<!-- saved-stories -->', '<!-- saved-stories --><!-- saved-stories -->'),
    template.replace('data-story-body', 'data-incorrect-body')
  ]) {
    await write("index.html", broken);
    await assert.rejects(buildSite(root, { now }), /template marker/);
    assert.equal(await readFile(output, "utf8"), previous);
  }
});

test("date paths reject invalid calendar days", () => {
  assert.equal(dateFromPath("/2026-09-12/"), "2026-09-12");
  assert.equal(dateFromPath("/2026-09-12"), "2026-09-12");
  for (const route of ["/2026-02-30/", "/2026-99-12/", "/junk/", "/2026-09-12/extra"]) assert.equal(dateFromPath(route), null);
});

test("local preview rebuilds nested pages and shared templates without restarting", async (t) => {
  const { root, directory, write } = await fixture(t);
  const { server } = await createPreviewServer(root, { now });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (route) => (await fetch(base + route)).text();
  try {
    const about = await readFile(path.join(directory, "about/index.html"), "utf8");
    await write("about/index.html", about.replace("</main>", "<p>Page changed</p></main>"));
    await t.waitFor(async () => assert.match(await get("/about/"), /Page changed/), { timeout: 5000 });

    await writeFile(path.join(root, "templates/footer.html"), "<footer>Footer changed</footer>");
    await t.waitFor(async () => assert.match(await get(`/${dates[0]}/`), /Footer changed/), { timeout: 5000 });
    assert.match(await get("/about/"), /Page changed[\s\S]*Footer changed/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("local HTTP serves dated paths, ignores date queries, and returns real missing responses", async (t) => {
  const { root } = await fixture(t);
  const { directory } = await buildSite(root, { now });
  const server = createSiteServer(directory);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (route, options = {}) => fetch(`${base}${route}`, { redirect: "manual", ...options });
  const dated = await get(`/${dates[0]}/`);
  assert.equal(dated.status, 200);
  assert.match(await dated.text(), /Saved text/);
  const homepage = await (await get("/")).text();
  for (const route of ["/", "/index.html"]) {
    const response = await get(`${route}?date=${dates[0]}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), homepage);
  }
  for (const route of [`/${dates[0]}`, `/${dates[0]}/index.html`]) {
    const response = await get(`${route}?utm_source=test`);
    assert.equal(response.status, 308);
    assert.equal(response.headers.get("location"), `/${dates[0]}/?utm_source=test`);
  }
  assert.equal(await (await get(`/${dates[0]}/`, { method: "HEAD" })).text(), "");
  for (const route of ["/2026-08-01/", "/2026-99-12/", "/nonsense/", "/data-raw/secret.json"]) {
    const response = await get(route);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /id="unavailable" class="empty"/);
  }
  const future = await get("/2999-01-01/");
  assert.equal(future.status, 404);
  assert.match(await future.text(), /id="not-yet" class="empty"/);
  assert.equal((await get("/", { method: "POST" })).status, 405);
});
