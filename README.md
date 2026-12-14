# ShadeWalk HK (香港遮蔭行)

**Territory-wide 3D shade, air-conditioned walkway, and live skyscraper shadow walking route planner for Hong Kong.**

* **Live App:** https://shadewalk-hk.vercel.app
* **Languages:** English (`en-HK`) & Traditional Chinese (`繁體中文` / `zh-HK`)
* **Architecture:** Offline OSM PBF Tiled ETL + Client-Side Web Worker A* + Zero-Backend PWA

---

## Territory-Wide Coverage (100% of Hong Kong)

Built from the official Geofabrik Hong Kong OpenStreetMap extract and sliced into static `~1.55 km × 1.33 km` spatial tiles:

| Metric | Value |
| --- | --- |
| **Coverage** | Hong Kong Island, Kowloon, New Territories, Lantau & Outlying Islands |
| **Spatial Tiles** | `750` non-empty tiles (avg `92.4 KB` each, cached on demand) |
| **3D Pedestrian Nodes** | `150,791` (pruned via Kosaraju SCC to eliminate one-way sinks) |
| **Directed Edges** | `356,213` (indoor AC, covered walkways, exposed streets, stairs, escalators, lifts) |
| **3D Buildings** | `119,114` extruded footprints + heights for live shadow raycasting |

---

## Key Features

### 3D Routing & Live Skyscraper Shadows
* **Corridor-Buffered Dynamic Tile Stitching (Web Worker):** Automatically fetches and stitches only the tiles along any `Origin → Destination` corridor anywhere in Hong Kong—supporting short neighbourhood trips and long multi-district walks (e.g., *Central IFC → Causeway Bay Times Square* or *TST → Mong Kok*) with no artificial distance cap.
* **Spatial-Grid Lazy Shadow Raycaster (`suncalc`):** Raycasts exposed streets against real 3D building heights for any **HKT time of day** and **calendar date/season** (`Today`, `Jun 21`, `Sep 22`, `Dec 21`, or custom date), complete with a **▶ Solar Time-Lapse** player and unified flat-canvas shadow overlay.
* **Admissible 3D A* Cost Model:**
  $$W_e = L_e \times \alpha_{\text{cover}} \times \beta_{\text{env}} + C_{\text{vert}}$$
  Preserves strict heuristic admissibility ($\alpha_{\text{cover}} \ge 1.0$, $C_{\text{vert}} \ge 0$), models one-way escalators, stairs, and lifts, supports midnight-wraparound HKT mall hours (`0600-0100`), and prioritizes ground-level entry snapping (`snap === 1`).
* **Step-Free Accessibility Mode (`無障礙（免樓梯）`):** Routes strictly without `stairs` edges via ramps, escalators, and lifts (with a graceful `+400 m` stair-minimization fallback if an OSM lift is unmapped).

### Mobile-First UX, Bilingual Support & Offline PWA
* **Unified Top Trip Bar & Collapsible Sheet:** Single-row `A → B` trip pill + collapsible Sun/Options popover leaves **~72–85%** of mobile viewports unobstructed for the 3D map.
* **4-Segment Proportional Shade Bars:** Instant visual breakdown of **AC · Covered · Building Shade · Direct Sun** inside both Shaded and Fastest route cards.
* **Interactive Step-by-Step Directions & Live Walk Mode:** Tap any walking leg in `Steps / 步程` to fly to and highlight that exact segment on the map, or tap `Walk / 開始行` for iOS-safe foreground GPS progress tracking (`watchPosition`).
* **Bilingual EN / 繁體中文 (`zh-HK`) & HK APIs:** Full Hong Kong Chinese localization (localized `公里/米`, `1樓/地面`, `西南` compass bearings), **My Location (`使用我的位置`)**, regional HK directory (`港島 / 九龍 / 新界`), **Recent Places**, live **HK Gov Address Lookup Service (ALS)** autocomplete, and cached **Hong Kong Observatory (HKO)** temperature/UV.
* **Light & Dark Mode (Zero-FOUC):** Warm architectural paper glass in Light Mode and deep harbour obsidian glass in Dark Mode, with high-contrast sunlit ground vs. deep midnight shadows.
* **Offline-Ready PWA:** Workbox precaches the app shell and caches visited Hong Kong tiles via `CacheFirst` runtime caching so routing keeps working underground in MTR concourses.
* **SEO & AIO Ready:** Includes `WebApplication` + `FAQPage` JSON-LD, Open Graph / Twitter cards, `public/robots.txt`, `public/sitemap.xml`, and `public/llms.txt`.

---

## Deep-Link URL Format

Share or construct direct links to any Hong Kong walking route:

```text
https://shadewalk-hk.vercel.app/?a={originLon},{originLat}&an={originName}&b={destLon},{destLat}&bn={destName}&p={shadePriority}&t={hktMinutes}&date={YYYY-MM-DD}&sf={0|1}
```

* `a` / `b`: WGS84 `longitude,latitude` inside Hong Kong
* `an` / `bn`: Display names for Origin and Destination
* `p`: Shade Priority (`0.0` fastest → `3.0` maximum shade/AC)
* `t`: Hong Kong Time in minutes since midnight (`840` = `14:00` HKT)
* `date`: Optional `YYYY-MM-DD` for seasonal sun angles
* `sf`: `1` to enable Step-Free mode

---

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server with `/api/search` (HK ALS) and `/api/weather` (HKO) proxies |
| `npm test` | Run Vitest suite (`18` tests: 3D separation, A* admissibility vs. Dijkstra, shadows, seasonal sun, Step-Free, cross-district tiles) |
| `npm run build` | TypeScript check (`tsc -b`) + Vite chunked production bundle + Workbox PWA service worker |
| `npm run etl:hk` | Rebuild all `750` Hong Kong tiles from `etl/cache/hong-kong-latest.osm.pbf` |
| `npm run etl` | Rebuild pilot district JSONs via OpenStreetMap API v0.6 |

---

## Project Structure

```text
├── api/                     # Vercel serverless proxies (/api/search, /api/weather)
├── etl/
│   ├── build-hk-tiles.mjs   # Territory-wide HK OSM PBF -> 750 spatial tiles ETL
│   └── build-graph.mjs      # Small-bbox OSM API v0.6 district ETL
├── public/
│   ├── data/tiles/          # Static HK spatial tiles + manifest.json
│   ├── llms.txt             # AI / LLM discovery spec (AIO)
│   ├── robots.txt           # Search & AI crawler policy
│   ├── sitemap.xml          # Canonical + corridor sitemap
│   └── og-image.svg         # Social sharing preview card
├── src/
│   ├── components/ShadeMap.tsx   # MapLibre GL JS 3D buildings, unified shadow canvas & routes
│   ├── config/hkHubs.ts          # Hong Kong bounds & bilingual regional directory
│   ├── i18n/translations.ts      # English & Hong Kong Traditional Chinese (zh-HK) copy
│   ├── routing/                  # 3D A* engine, MinHeap, spatial-grid ShadowEngine & tests
│   ├── services/hkApis.ts        # HK Gov ALS search & HKO weather client
│   ├── utils/                    # SunCalc solar context, shadow canvas & GeoJSON helpers
│   └── workers/routing.worker.ts # Off-thread dynamic tile stitching & A* Worker
├── PRD.md                   # Product Requirements Document
└── vercel.json              # Edge CDN cache headers & SPA/API rewrites
```

---

## Deployment

Connected to **Vercel** via GitHub CI/CD—every push to `main` automatically builds and deploys to https://shadewalk-hk.vercel.app.

---

## Data Attribution
* Pedestrian network & 3D building footprints: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (Geofabrik Hong Kong extract)
* Address geocoding: Hong Kong Government Address Lookup Service (ALS)
* Live weather: Hong Kong Observatory (HKO) Open Data API
* Vector basemap: [OpenFreeMap](https://openfreemap.org/) / OpenMapTiles
