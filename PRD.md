# Project Requirements Document (PRD): HK Shade-Aware Walking PWA (MVP)

## 1. Project Overview

**Problem Statement:** Standard navigation apps (e.g., Google Maps) optimize for shortest 2D distance, frequently routing pedestrians in Hong Kong along unshaded, heat-exposed streets while ignoring air-conditioned malls, elevated covered footbridges, and public underground subways.

**Objective:** Build a lightweight, zero-backend Progressive Web App (PWA) that calculates and compares **Fastest (Shortest)** vs. **Most Covered / AC** walking routes in Hong Kong using open geospatial data.

**Target MVP Scope:** Start with a configurable pilot district — **Taikoo / Quarry Bay** (Cityplaza, Taikoo Place elevated AC walkways, King's Road, and public MTR subways) — using a pre-processed static 3D routing graph for zero server maintenance costs and fast offline-capable client-side performance.

**Phasing Clarity:**
* **Phase 1 (MVP — Sheltered / AC Routing):** Routes using static physical cover (`indoor`, `covered`, `exposed`), 3D levels, vertical connectors, and mall opening hours.
* **Phase 2 (Dynamic Sun & Shadow Routing):** Adds `suncalc` solar position combined with 3D building footprints/heights (from HK CSDI) to estimate street-level skyscraper shade on `exposed` edges.

---

## 2. System Architecture & Tech Stack

The application uses an **Offline ETL + Client-Side Compute** architecture.

| Layer | Responsibility | Tech Stack |
| --- | --- | --- |
| **Offline Data Pipeline (ETL)** | Ingest HK CSDI 3D Pedestrian Network, filter paid/restricted areas, preserve 3D topology & edge geometry, classify cover/vertical types, export compact graph | Python 3.11+, `geopandas`, `shapely`, `networkx` |
| **Frontend PWA** | Interactive 3D-aware map rendering, route comparison UI, level-transition hints, offline caching, client-side routing | Vite, TypeScript, React, MapLibre GL JS (OpenFreeMap / CSDI basemap), `vite-plugin-pwa`, Web Workers |
| **Edge / Hosting** | Static asset hosting, CORS proxy for HK CSDI Location Search, cached HKO weather API | Vercel or Cloudflare Pages + Serverless/Edge Functions |

---

## 3. Functional Requirements

### 3.1 Offline Data Pipeline (Python ETL)

* **Primary Data Source (Single-Source MVP):** Use the **Hong Kong CSDI 3D Pedestrian Network** (Lands Department) as the single source of truth to avoid multi-source GIS conflation bugs in the MVP.
* **Spatial Filtering & Projection:** Clip data to a configurable pilot Bounding Box and reproject coordinates from **HK1980 Grid (EPSG:2326)** to **WGS84 (EPSG:4326)**.
* **3D Topology & Access Filtering:**
  * Maintain Z-axis / floor-level attributes (`level`) when building nodes and edges. Prevent false intersections between elevated footbridges and ground-level roads unless connected by stairs, escalators, or lifts.
  * **Exclude restricted / MTR paid areas:** Filter out fare-gated MTR concourses and private restricted links so users are only routed through public unpaid subways and walkways.
  * **Preserve Directionality:** Retain one-way edges for unidirectional escalators and one-way turnstiles/exits.
* **Attribute Tagging:**
  * Classify every edge's cover type into `indoor` (AC malls, indoor footbridges, public MTR concourses), `covered` (sheltered footbridges, arcades, tunnels), or `exposed` (open-air streets/crossings).
  * Classify every edge's traversal mode into `walk`, `stairs`, `escalator`, or `lift`.
  * Tag ground-level / street-accessible entry nodes (`snap: 1`) so 2D pin drops and GPS coordinates do not accidentally snap to elevated footbridges or underground concourses.
  * Preserve opening hours where available (`HHMM-HHMM`).
* **Geometry Preservation:** Retain simplified intermediate `[lon, lat]` coordinates on curved edges so rendered routes follow real footbridges and corridors instead of cutting straight across buildings.
* **Output:** Export a compact, integer-indexed directed graph as `public/data/graph.json` (target size: < 2 MB gzipped).

### 3.2 Client-Side Routing Engine (Web Worker)

* **Non-Blocking Execution:** Load `graph.json`, build an in-memory adjacency list, and execute all pathfinding inside a dedicated **Web Worker** to keep map pan/zoom at 60fps.
* **3D-Aware Snapping:** When snapping Origin/Destination coordinates from map taps or GPS, prioritize nodes flagged as ground-level/street-accessible (`snap === 1`) within a reasonable radius before falling back to elevated/underground nodes.
* **Dual-Route Calculation:** Run A* pathfinding twice:
  1. **Baseline Route (Fastest):** Pure distance + realistic vertical transition cost.
  2. **Shaded / AC Route:** Weighted cover cost model.
* **Admissible Cost Function:**

$$W_e = L_e \times \alpha_{\text{cover}} \times \beta_{\text{env}} + C_{\text{vert}}$$

  * $L_e$: Edge length in meters.
  * $\alpha_{\text{cover}} \ge 1.0$ (strictly $\ge 1.0$ to preserve A* Euclidean/Haversine heuristic admissibility):
    * `indoor`: $1.0$
    * `covered`: $1.15$
    * `exposed`: $1.0 + P_{\text{user}}$ (where $P_{\text{user}} \in [0, 3.0]$ is controlled by the user's **Shade Priority** slider).
  * $C_{\text{vert}} \ge 0$: Non-negative effort/wait penalty for vertical transitions (`walk`: $0$, `escalator`: $12$, `stairs`: $25$, `lift`: $35$ equivalent meters) to prevent unnatural zig-zagging up/down footbridges for tiny shade gains.
  * $\beta_{\text{env}} \ge 1.0$: Environmental multiplier (default $1.0$ in Phase 1; hook ready for Phase 2 HKO UV/heat and 3D building shadow penalties).
* **Time-Aware Filtering:** Skip edges with an `open` time window if current local HKT time falls outside operating hours. Must handle **midnight wraparound** (e.g., `"0600-0100"` for late-night MTR subways).
* **Walking Time Estimate:** Compute estimated minutes using realistic walking speed (~1.25 m/s) plus vertical transition time for stairs/lifts.

### 3.3 Map & User Interface (PWA)

* **Map Rendering:** Use **MapLibre GL JS** with a zero-API-key vector basemap (e.g., OpenFreeMap Liberty/Positron or HK CSDI Vector Basemap).
  * Render the **Baseline Route** as a muted dashed line.
  * Render the **Shaded Route** as a bold solid line color-coded by cover type (`indoor` = cool cyan/blue, `covered` = emerald/teal, `exposed` = warm amber/orange).
* **Search & Location:**
  * Origin/Destination search bar proxying the **HK CSDI Location Search API** (bilingual English/Chinese building & mall search) + tap-on-map to set Origin/Destination pins.
  * On-demand **"Locate Me"** button (single GPS fetch, no continuous background tracking).
* **Route Comparison Card:** Display clear trade-off metrics:
  * Walking time (mins) & distance (m) for both routes.
  * **Covered/Indoor %** comparison (e.g., *"Walk +2 mins to increase AC/covered route from 31% to 88%"*).
  * **3D Level Transition Hints:** Compact step chips showing key vertical/indoor transitions (e.g., *"Ground → L2 Taikoo Place Bridge → Cityplaza AC → Ground"*).
* **Shade Priority Slider:** Interactive slider allowing users to dynamically re-run the Web Worker route calculation between **Fastest** and **Maximum AC / Shade**.

### 3.4 Environmental Context (Lightweight API)

* Lightweight Edge Function to fetch and cache (15-minute TTL) current temperature and UV index from the **Hong Kong Observatory (HKO) Open Data API** to display in the UI header.

---

## 4. Data Contract (`graph.json`)

Use a compact, integer-indexed format to minimize mobile payload size and parse latency:

```json
{
  "meta": {
    "region": "taikoo_quarry_bay",
    "name": "Taikoo / Quarry Bay (Pilot)",
    "bbox": [114.210, 22.283, 114.222, 22.290],
    "updated": "2026-12-12",
    "types": ["indoor", "covered", "exposed"],
    "modes": ["walk", "stairs", "escalator", "lift"]
  },
  "nodes": [
    [114.2168, 22.2861, 0, 1, "Taikoo MTR Exit E2 (G)"],
    [114.2175, 22.2864, 2, 0, "Cityplaza L2 Atrium"]
  ],
  "edges": [
    [0, 1, 78, 0, 2, "0700-2300", [[114.2171, 22.2862]]]
  ]
}
```

**Schema Reference:**
* `nodes[i]`: `[lon, lat, level, snap, label?]`
  * `level`: Integer floor level (`0` = ground, `2` = L2 footbridge/mall, `-1` = B1 subway).
  * `snap`: `1` if ground-level / street-accessible entry point, `0` otherwise.
  * `label` *(optional)*: Landmark name for level-transition hints.
* `edges[j]`: `[u, v, len, typeIdx, modeIdx, open, coords?]`
  * `u`, `v`: Integer indices into `nodes`.
  * `len`: Edge length in meters.
  * `typeIdx`: Index into `meta.types` (`0=indoor`, `1=covered`, `2=exposed`).
  * `modeIdx`: Index into `meta.modes` (`0=walk`, `1=stairs`, `2=escalator`, `3=lift`).
  * `open`: `"HHMM-HHMM"` in HKT, or `null` for 24/7 walkways.
  * `coords` *(optional)*: Array of intermediate `[lon, lat]` points for curved path rendering (excluding `u` and `v`).

---

## 5. Non-Functional Requirements & Constraints

* **iOS Safari PWA Compatibility:**
  * Configure `manifest.json` with `display: "standalone"`.
  * Include `viewport-fit=cover` and handle CSS `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` for iPhone notches and home indicators.
  * Do not rely on background geolocation APIs (unsupported in iOS PWA).
* **Offline Support:** Use `vite-plugin-pwa` (Workbox) to precache the app shell and `public/data/graph.json` for instant repeat loads.
* **Performance:** Route computation inside the Web Worker must complete in **< 300ms** on mid-range mobile devices.

---

## 6. Implementation Milestones

1. **Milestone 1: Repo Setup, Mock 3D Graph & Map Shell** — Initialize Vite + React + TypeScript + MapLibre GL JS + `vite-plugin-pwa`. Build a realistic mock `public/data/graph.json` for **Taikoo / Quarry Bay** (Cityplaza, Taikoo Place bridges, King's Road, MTR subway) with 3D levels and cover types, and render the interactive map with layer toggles and node/edge inspection.
2. **Milestone 2: Client-Side 3D Routing Engine (Web Worker)** — Implement the Web Worker with A* pathfinding, 3D-aware ground snapping, dual-route comparison, vertical penalties, midnight-safe time-window filtering, and unit tests verifying 3D level separation and heuristic admissibility.
3. **Milestone 3: CSDI Data Spike & Python ETL Pipeline** — Inspect real HK CSDI 3D Pedestrian Network attributes for Taikoo/Quarry Bay (verifying cover tags, levels, and MTR paid-area exclusion), then build the Python ETL script to generate production `public/data/graph.json`.
4. **Milestone 4: Full UI, CSDI Search, HKO Weather & Deployment** — Build the route comparison card, shade priority slider, 3D level-transition chips, CSDI Location Search proxy, HKO weather Edge Function, iOS safe-area polish, and deploy to Vercel/Cloudflare Pages.
