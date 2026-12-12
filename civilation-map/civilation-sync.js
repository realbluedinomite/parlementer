/* civilation-sync.js — Leaflet bridge to Civilations' live territory ownership.
 *
 * Data flow (read-only, zero writes to the game):
 *   1. load civilations-territories.geojson (geometry, exported from the game world)
 *   2. GET https://db.civilations.com/rest/v1/parlementer_territory_ownership
 *      — public read-only PostgREST view (the bridge API: anon SELECT grant only)
 *   3. color each territory by owner_color; popup shows name + owner
 *   4. re-poll every 30 s — in-game conquests recolor automatically
 *   5. cache last ownership in localStorage so the map paints instantly offline
 */
"use strict";

const DB_URL = "https://db.civilations.com/rest/v1/parlementer_territory_ownership";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxpcnl2cXZpcWxxYmZoeXF5a2JrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIwODkyODIsImV4cCI6MjEwNzY2NTI4Mn0.0wEKVG1kHDAUVo6w77lbx_6rU02VP7PI8F7p3yWyHRY";  // injected at setup time from repo .env (never hardcoded by hand)
const NEUTRAL = "#24344b";
const POLL_MS = 30000;

const map = L.map("map", {
  center: [-2, 118],                  // game's default region area (Indonesia)
  zoom: 4,
  minZoom: 2,
  maxZoom: 11,
  crs: L.CRS.EPSG4326,                // square equirect world — matches the game's projection
  preferCanvas: true,                 // canvas batch renderer: paints O(visible), not O(all 775)
});

let geoLayer = null;
let ownership = JSON.parse(localStorage.getItem("civ_bridge_ownership") || "{}");

function styleFor(props) {
  const o = ownership[props.id];
  return {
    fillColor: (o && o.owner_color) || NEUTRAL,
    color: "#0b1a2b",
    weight: 0.4,
    fillOpacity: (o && o.owner_color) ? 0.9 : 0.55,
    stroke: true,
  };
}

function onEachFeature(feature, layer) {
  layer.bindPopup(() => {
    const o = ownership[feature.properties.id];
    const owner = o && o.owner_name ? o.owner_name : "Independent";
    const col = o && o.owner_color ? o.owner_color : "#9aa7b8";
    return `<strong>${feature.properties.name}</strong><br>` +
           `<span style="display:inline-block;width:10px;height:10px;background:${col};` +
           `border:1px solid #fff2;border-radius:2px;vertical-align:-1px"></span> ${owner}`;
  });
}

fetch("./civilations-territories.geojson")
  .then(r => r.json())
  .then(gj => {
    geoLayer = L.geoJSON(gj, {
      style: f => styleFor(f.properties),
      onEachFeature,
    }).addTo(map);
    document.getElementById("sync-state").textContent =
      `geometry: ${gj.features.length} territories — syncing ownership…`;
    syncNow();
    setInterval(syncNow, POLL_MS);
    setupSearch(gj);
  })
  .catch(e => { document.getElementById("sync-state").textContent = "geometry load failed: " + e; });

async function syncNow() {
  try {
    const r = await fetch(`${DB_URL}?select=id,owner_name,owner_color&owner_name=not.is.null`, {
      headers: { apikey: ANON_KEY, Accept: "application/json" },
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const rows = await r.json();
    const next = {};
    for (const row of rows) next[row.id] = { owner_name: row.owner_name, owner_color: row.owner_color };
    ownership = next;
    localStorage.setItem("civ_bridge_ownership", JSON.stringify(next));
    if (geoLayer) {
      const t0 = performance.now();
      geoLayer.setStyle(styleFor);      // canvas repaint: O(visible features)
      const ms = (performance.now() - t0).toFixed(1);
      document.getElementById("sync-state").textContent =
        `synced ${Object.keys(next).length} owned · ${new Date().toLocaleTimeString()} · repaint ${ms}ms`;
    }
  } catch (e) {
    document.getElementById("sync-state").textContent = "sync failed (using cache): " + e.message;
  }
}

function setupSearch(gj) {
  const input = document.getElementById("search");
  const list = document.getElementById("results");
  const byName = gj.features.map(f => ({ n: f.properties.name.toLowerCase(), p: f.properties }));
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = "";
    if (!q) return;
    let hits = 0;
    for (const item of byName) {
      if (item.n.includes(q) && hits++ < 6) {
        const li = document.createElement("li");
        li.textContent = item.p.name;
        li.onclick = () => {
          const layer = geoLayer.getLayers().find(x => x.feature.properties.id === item.p.id);
          if (layer) map.fitBounds(layer.getBounds());
          list.innerHTML = "";
        };
        list.appendChild(li);
      }
    }
  });
}
