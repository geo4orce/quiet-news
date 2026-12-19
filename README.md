# Quiet News

[Quiet News](https://quietnews.ai/) is an AI-powered news filter.
Each morning it shares a few things worth your attention from the previous
New York day, or simply says the day was quiet. No accounts, ads, or endless
feed. The calendar links the latest date to the homepage and older dates to
saved pages.

Production: [quietnews.ai](https://quietnews.ai/), branch `main`.
DEV: [quietnews.dev](https://quietnews.dev/), branch `dev`; excluded from indexing.

## Saved pages and indexing

Production `/YYYY-MM-DD/` pages serve complete saved stories and source links
in the initial HTML, readable without JavaScript. Each has its own canonical
URL and appears in the generated sitemap. They are crawlable and eligible for
indexing; inclusion in search results is not guaranteed.

The homepage still fetches current news with JavaScript to enforce expiry.
The calendar also uses JavaScript. DEV refreshes news
from public main and is kept out of indexing; it is not an exact preview of
production's no-JavaScript behavior. See [permanent pages](docs/permanent-pages.md)
for the full distinction and remaining work.

## Local Dev

Use Node.js 24. Run `npm ci` on first setup, then `npm test` and
`npm start`. Open <http://localhost:4173/>. The test command calls
`npm run check`, the same publication validation, image validation and
mocked tests used by CI, DigitalOcean and the publisher.

`npm start` runs `npm run dev`. It builds the site in ignored `dist/`, serves
it and watches `public/` and `templates/` for changes. Save a file, then
refresh the browser. The request waits for any rebuild in progress. If a
rebuild fails, check the terminal, correct the file and save again.

`npm run build` generates the site once, including every saved `/YYYY-MM-DD/`
page, without starting a server or watcher. Neither command calls a model.

### Editing the site

- Edit each page's body in its `public/.../index.html` file. Keep the
  `/app/privacy/` and `/app/support/` paths used by the mobile app.
- `templates/pages.json` lists the routes, titles and descriptions. The build
  uses these for page titles, social previews and production canonical URLs.
- `templates/head.html` and `templates/footer.html` fill the `site-head` and
  `site-footer` comment slots on every page. The three information pages also
  share `templates/info-header.html` with the logo and Back link.
- `public/index.html` contains the news menu, calendar and story template.
  Saved days and the 404 page inherit its layout. `public/styles.css` styles
  the whole site.
- Use one layout breakpoint in `public/styles.css`. At 700px and below, stack
  the About portrait and story images with their text and center the footer.
  Above 700px, place images beside the text and use a two-column footer.
  Check both layouts and test the calendar, menu and footer at the 320px minimum.
- Leave asset paths unversioned in source. The build adds a content hash to
  the CSS, logo, browser script and its imports. A new daily publication
  reuses the same URLs when those files are unchanged. If you add a browser
  module, include it in `siteAssets` in `lib/site.mjs`.

Dated JSON remains the content source of truth. Never edit generated HTML
directly. See [permanent pages](docs/permanent-pages.md) for details.

The live DEV site reads published news from `main` through GitHub's public raw
file endpoint so it stays current between DEV deployments. Local development
uses the checked-out `public/data` files.

## Sources

For source stats, run `npm run sources`.

## Images

The private Quiet News publisher owns generation settings and prompts. Its
`generation-settings.mjs` selects text and image models, reasoning levels,
search limits, token budgets, and image options. The jobs here accept those
settings, coordinate requests, and validate and store the resulting data.

The publisher generates optional cartoon illustrations after publishing the news.
Production, DEV and localhost display images when a matching image is available.
Images and a dated manifest are stored in public/images; news JSON remains unchanged. Failed or
uncertain image requests are never automatically resubmitted.

## Social previews

Open Graph and large-image cards use the permanent production URL and
`public/social-card.png`. The card reuses the existing Q logo and site copy.
Generated saved pages identify their own permanent production date URL and
dated title while retaining the same social card.
Regenerate it on Windows with `pwsh -File scripts/render-social-card.ps1`.
DEV retains its no-index policy; shared links identify the production site.
