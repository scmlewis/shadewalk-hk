# ShadeWalk HK — 3D Shade, AC & Skyscraper Shadow Walking PWA

A zero-backend Progressive Web App (PWA) for Hong Kong pedestrians that compares **Fastest (Baseline)** vs. **Most Air-Conditioned / Shaded** walking routes across 4 dense Hong Kong districts using precomputed 3D pedestrian graphs, real 3D building footprints, live solar raycasting, and an off-thread Web Worker A* engine.

### Supported Real 3D Districts (OpenStreetMap ETL)
| District | Nodes | Directed Edges | 3D Buildings |
| --- | ---: | ---: | ---: |
| **Taikoo / Quarry Bay** | 1,197 | 2,762 | 419 |
| **Central / Admiralty** | 2,566 | 6,077 | 684 |
| **Causeway Bay / Wan Chai** | 2,225 | 5,331 | 1,186 |
| **Tsim Sha Tsui (Kowloon)** | 1,492 | 3,516 | 784 |

---

## Features

* **3D-Aware Dual A* Routing (Web Worker):** Runs Baseline vs. Shaded/AC pathfinding off the main thread in `< 100 ms` across thousands of 3D nodes.
* **Dynamic 3D Skyscraper Shadow Raycasting (`suncalc`):** Raycasts exposed streets against real 3D building heights for any **HKT time of day** and **date/season of the year** (`Today`, `Jun 21`, `Sep 22`, `Dec 21`, or custom date), with a **▶ Solar Time-Lapse** button and unified flat-canvas shadow overlay.
* **Admissible Cover & Vertical Cost Model:**
  $$W_e = L_e \times \alpha_{\text{cover}} \times \beta_{\text{env}} + C_{\text{vert}}$$
  Strictly preserves A* heuristic admissibility ($\alpha_{\text{cover}} \ge 1.0$, $C_{\text{vert}} \ge 0$), models one-way escalators, stairs, and lifts, supports midnight-wraparound HKT mall hours (`0600-0100`), and includes a **Step-Free (No-Stairs)** accessibility mode.
* **Light & Dark Mode:** Switches both the frosted-glass UI and MapLibre basemap (`positron` ↔ `dark`), with high-contrast sunlit sheen vs. deep midnight shadows in Dark Mode.
* **Bilingual HK Place Search & Live HKO Weather:** Instant offline landmarks + live **HK Gov Address Lookup Service (ALS)** autocomplete (English & Chinese) + cached **Hong Kong Observatory** temperature/UV.
* **Step-by-Step 3D Directions & Shareable URLs:** Expandable walking-leg breakdown and one-click shareable route links (`?d=...&a=...&b=...`).
* **Offline-First iOS PWA:** Precaches the app shell, graphs, and 3D buildings via `vite-plugin-pwa` (Workbox) with iOS Safari safe-area insets.

---

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Run Tests & Production Build

```bash
npm test       # Vitest unit suite (all 4 districts, A* admissibility vs Dijkstra, 3D shadows, Step-Free)
npm run build  # TypeScript check + Vite chunked bundle + Workbox PWA service worker
```

### Regenerate District Datasets (ETL)

```bash
npm run etl                        # Regenerate all 4 districts
node etl/build-graph.mjs tsim_sha_tsui  # Regenerate a single district
```

---

## Deployment (Vercel)

Includes [vercel.json](vercel.json) and serverless proxy functions in `api/search.ts` (HK Gov ALS) and `api/weather.ts` (HKO Weather, 15-min CDN cache).

```bash
npx vercel
```
