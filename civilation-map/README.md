# Civilations territory map — Leaflet bridge (thru-274 companion)

Leaflet.js + GeoJSON + Canvas renderer, synced to Civilations' **live** territory ownership.

- `civilations-territories.geojson` — 775 territories exported from the game world
  (`src/data/finishedMap.json` → lat/lng via the verified equirect projection:
  x = (lon+180)/360·1000, y = (90−lat)/180·500).
- `civilation-sync.js` — paints each territory by its owner's color and re-syncs
  every 30 s from `GET https://db.civilations.com/rest/v1/parlementer_territory_ownership`
  (public read-only PostgREST view; anon role = SELECT only — zero writes to the game).
- Click a territory → name + owner popup. Search box → fly to territory.
- Flat ocean canvas (no tile imagery), `preferCanvas` (paints O(visible), not O(775)).
- Offline: last ownership cached in localStorage; geometry is local.

Run: start any static file server in this folder and open index.html
(e.g. `python3 -m http.server 4319` → http://127.0.0.1:4319/index.html).
