# home-708

A Vue 3 and Three.js digital twin of the City Home with a browser-local layout
editor and a static Cloudflare Pages deployment.

## Requirements

- Node.js 22+
- npm 10+

## Local development

```sh
npm install
npm run dev
```

The Vue development server runs at `http://localhost:5173`. Save writes only to
that browser's `localStorage`; Export downloads a portable JSON backup, Import
restores one, and Reset layout replaces the draft with the untouched layout.

## Reference photos, blueprint and video

The control panel's **Photos, blueprint & video** button opens a viewer for
the Crown Georgetown listing photos in `assets/Crown Georgetown Photos`, the
four-page `assets/cf_city_home_with_georgetown_pkg.pdf` floor plan package,
and the filmed walkthrough. Vite bundles the photos and PDF straight from
`assets/`, so dropping another `.webp` into that folder adds it to the gallery
on the next build.

The walkthrough footage in `assets/footage/` is gigabytes, git-ignored and
never deployed. Host it elsewhere and put the address in
`assets/walkthrough.json`: `src` for a direct MP4 or HLS file, or `embed` for
a player page such as YouTube, Vimeo or Cloudflare Stream. The viewer's
**Video Walkthrough** tab and the design library's Designs page
(`renders.html`) then play it. Until an address is set, production shows a
placeholder, while `npm run dev` streams the local file so the players can be
checked.

The **✦ Renders** button below it opens the whole-house redesign gallery as
its own full page (also reachable at `#/renders`): pick a floor, see each
room's model-home photo next to one render per design look (19 rooms × 9
rendered looks, plus 5 concept looks awaiting generation — see
`docs/new-looks-brief.md`), filter to a single look to read its design story
(why, feel, signature moves, build notes), and click any image for the
lightbox (arrow keys / Escape). The Entry level also shows the first-floor
cost table. Room, look, story and cost data live in
`apps/web/src/redesigns.ts`.

Renders are served from `assets/renders-web/` (webp, max 1600 px, committed).
The full-size originals live in `assets/renders/<floor>/<room>-<look>.(png|jpg)`
on the local machine only (gitignored). After adding or regenerating originals,
run `npm run build:renders` to refresh the web copies — it is incremental and
only converts files whose source changed. Rooms show a "Draft renders" badge
until their renders are regenerated per `docs/render-audit.md`; flip a room's
`status` to `'final'` in `redesigns.ts` to clear it.

## Remodeling

The control panel's **Remodeling** button and the design library's
**Remodeling** nav link open `remodeling-plan.html`: the whole-house
to-do list before furniture, as a phase timeline, a checklist that the browser
remembers, floor plans marked with where the wire goes, Good / Better / Best
product cards with pictures and links, the Sonos zone plan and the dealer
notes. The plan itself lives in `docs/remodeling-plan.json` (seeded from the
owner's to-do doc) and the product tiers in `docs/remodeling-plan-products.json`.
Edit either file and run `npm run build:remodeling-plan` to regenerate the page.
The **Scope** button and nav link open `bid-scope.html`: the generic
Renovation Scope master organized by room, timeline, contractor and team role.
It links to `cabinetry-proposal.html`, the sendable Whole-Home Cabinetry
Proposal page for cabinetry, closets, rooms, kitchen and bath, with floor
plans, room cards, scope checklist and proposal form. Legacy `bid-a.html`,
`bid-b.html` and `bid-c.html` URLs redirect to the generic pages. Source data
lives in `docs/bid-scope.json`; edit that file and run
`npm run build:bid-scope` to regenerate the pages and their assets.
New product research goes through `node scripts/import-remodeling-products.mjs
<folder>`, which merges the research JSON files and stores a small webp of each
product under `docs/remodeling-plan-assets/products/`.

## Quality checks

The View section includes Smooth, Balanced and Detailed graphics presets.
Balanced is the default on desktops and Smooth on phones, tablets and other
memory-constrained devices, which also cap the pixel ratio at 1.5 and shadows
at 2048 pixels in every preset. Detailed adds finer shadows and ambient occlusion.
See [graphics implementation](docs/graphics.md) for materials, geometry and rendering details.

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
```

## Cloudflare deployment

```sh
npx wrangler login
npm run deploy:cloudflare
```

`wrangler.jsonc` deploys `apps/web/dist` to the `home-708` Cloudflare Pages
project with SPA fallback routing. No database, R2 bucket, API, secrets, or
writable server filesystem are required.

Use `npm run preview:cloudflare` to test the production build locally. The
intended custom domain is `708.hackbyrd.com`, configured through an external
DNS CNAME pointing to `home-708-7zy.pages.dev`.

Pushes to `main` run the full GitHub Actions verification suite and deploy the
frontend after it passes. The repository's `production` environment requires
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets.

Layout edits do not synchronize between browsers or devices. Export the JSON
configuration whenever you want a transferable backup. The Wormald
blueprint-derived model is for personal use.

## Legacy project

The original no-build static app is frozen at
[`legacy/v1-static`](legacy/v1-static/README.md), including source, plans, and
reference photos. Export existing browser layouts there before importing them
through the v2 migration screen.
