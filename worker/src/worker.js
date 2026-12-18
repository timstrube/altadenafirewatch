/* ===================================================================
   ALTADENA FIRE WATCH — Cloudflare Worker
   fetch()     -> serves visitors the latest snapshot from KV. Instant,
                  no third-party API calls, safe for any traffic volume.
   scheduled() -> runs every 15 min (Cron Trigger), calls every data
                  source once, and writes the result to KV.
   =================================================================== */

export default {
  async fetch(request, env, ctx) {
    const cached = await env.FIREWATCH_KV.get("status");
    if (cached) {
      return new Response(cached, {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=60",
        },
      });
    }

    // Bootstrap path — only hit before the very first cron run ever fires.
    const status = await computeStatus(env);
    ctx.waitUntil(env.FIREWATCH_KV.put("status", JSON.stringify(status)));
    return new Response(JSON.stringify(status), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=60",
      },
    });
  },

  async scheduled(event, env, ctx) {
    const status = await computeStatus(env);
    await env.FIREWATCH_KV.put("status", JSON.stringify(status));
  },
};

async function computeStatus(env) {
  const [weather, air, redflag, incidents] = await Promise.all([
    getWeather(env),
    getAirQuality(env),
    getRedFlag(),
    getIncidents(),
  ]);
  return { weather, air, redflag, incidents, updated: new Date().toISOString() };
}

/* ---------------- Safe fetching ----------------
   A source that errors, times out, or answers with an error message must
   count as FAILED, never as "nothing to report". Several of these services
   (notably the ArcGIS feeds) send errors back as a normal-looking 200
   response, so the content is checked too, not just the HTTP status. */
const FETCH_TIMEOUT_MS = 15000;

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

// ArcGIS query: returns the features array, or throws if the service reported an error.
async function getArcgisFeatures(url) {
  const data = await getJson(url);
  if (!data || data.error || !Array.isArray(data.features)) {
    throw new Error(`ArcGIS error from ${new URL(url).host}: ${JSON.stringify(data && data.error || "no features array")}`);
  }
  return data.features;
}

const isNum = v => typeof v === "number" && Number.isFinite(v);

/* ---------------- Weather: your Ambient Weather station first,
   Open-Meteo pinned to ZIP 91001 (Altadena) as fallback ---------------- */
async function getWeather(env) {
  try {
    const url = `https://api.ambientweather.net/v1/devices?apiKey=${env.AMBIENT_API_KEY}&applicationKey=${env.AMBIENT_APP_KEY}`;
    const data = await getJson(url);
    const last = Array.isArray(data) && data[0] && data[0].lastData;
    if (!last || ![last.windgustmph, last.windspeedmph, last.humidity, last.tempf].every(isNum)) {
      throw new Error("station returned no usable readings");
    }
    return {
      source: "ambient",
      gustMph: Math.round(last.windgustmph),
      windSpeedMph: Math.round(last.windspeedmph),
      windDirDeg: last.winddir,
      humidity: Math.round(last.humidity),
      tempF: Math.round(last.tempf),
    };
  } catch (e) {
    console.log("Ambient Weather failed, falling back to Open-Meteo:", e.message);
  }

  try {
    // Centroid of ZIP 91001 (Altadena, CA).
    const url = "https://api.open-meteo.com/v1/forecast?latitude=34.196307&longitude=-118.135582" +
      "&current=wind_speed_10m,wind_gusts_10m,wind_direction_10m,relative_humidity_2m,temperature_2m" +
      "&wind_speed_unit=mph&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles";
    const data = await getJson(url);
    const c = data && data.current;
    if (!c || ![c.wind_gusts_10m, c.wind_speed_10m, c.relative_humidity_2m, c.temperature_2m].every(isNum)) {
      throw new Error("Open-Meteo returned no usable readings");
    }
    return {
      source: "open-meteo",
      gustMph: Math.round(c.wind_gusts_10m),
      windSpeedMph: Math.round(c.wind_speed_10m),
      windDirDeg: c.wind_direction_10m,
      humidity: Math.round(c.relative_humidity_2m),
      tempF: Math.round(c.temperature_2m),
    };
  } catch (e) {
    console.log("Open-Meteo failed:", e.message);
    return { source: "unavailable" };
  }
}

/* ---------------- Air quality: your PurpleAir sensors ---------------- */
async function getAirQuality(env) {
  // Fill in your three canyon sensor IDs from map.purpleair.com.
  const SENSOR_IDS = [263867,253397,288792];
  if (SENSOR_IDS.length === 0) return { source: "unavailable" };
  try {
    const ids = SENSOR_IDS.join(",");
    const url = `https://api.purpleair.com/v1/sensors?show_only=${ids}&fields=pm2.5_10minute`;
    const data = await getJson(url, { headers: { "X-API-Key": env.PURPLEAIR_API_KEY } });
    if (!data || data.error || !Array.isArray(data.data)) throw new Error(`PurpleAir error: ${data && data.error}`);
    const readings = data.data.map(r => r[1]).filter(isNum);
    if (readings.length === 0) throw new Error("no sensor readings");
    const avgPM = Math.round((readings.reduce((a, b) => a + b, 0) / readings.length) * 10) / 10;
    return { source: "purpleair", avgPM25: avgPM, sensorCount: readings.length };
  } catch (e) {
    console.log("PurpleAir failed:", e.message);
    return { source: "unavailable" };
  }
}

/* ---------------- Red flag warning: NWS ----------------
   Checks Altadena itself AND the adjacent San Gabriel Mountains,
   since Altadena's own zone rarely gets a Red Flag Warning even
   when the foothills immediately above it are under one. */
const REDFLAG_POINTS = [
  { lat: 34.196307, lon: -118.135582, label: "altadena" },     // ZIP 91001 centroid — matches weather fallback
  { lat: 34.2130,    lon: -118.0970,  label: "sg_mountains" }, // Angeles NF foothills just north of town
];

// NWS rate-limits its API (the limit is not public), and shared servers such as
// Cloudflare's hit it more often. A refused or failed request is retried after a
// short pause before the red flag state is reported as unknown.
const NWS_RETRY_DELAYS_MS = [2000, 5000];
const NWS_HEADERS = {
  "Accept": "application/geo+json",
  // NWS asks for an identifying User-Agent with a contact (a website is accepted).
  "User-Agent": "altaready.info (https://altaready.info)",
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getNwsAlerts(p) {
  // NWS points are documented to four decimal places.
  const url = `https://api.weather.gov/alerts/active?point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  let lastError;
  for (let attempt = 0; attempt <= NWS_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await sleep(NWS_RETRY_DELAYS_MS[attempt - 1]);
    let res;
    try {
      res = await fetch(url, { headers: NWS_HEADERS, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (e) {
      lastError = `${e.name === "TimeoutError" ? "timeout" : "network error"} (${p.label})`;
      continue;
    }
    if (!res.ok) {
      lastError = `HTTP ${res.status} from api.weather.gov (${p.label})`;
      // Only a rate limit (429) or a server-side problem (5xx) is worth retrying.
      if (res.status === 429 || res.status >= 500) continue;
      break;
    }
    const data = await res.json().catch(() => null);
    if (data && Array.isArray(data.features)) return data.features;
    lastError = `no alert list from api.weather.gov (${p.label})`;
  }
  throw new Error(lastError);
}

async function getRedFlag() {
  let active = false, watch = false, nearby = false;

  try {
    // Both points must answer properly; one failed point means the alert state is unknown.
    for (const p of REDFLAG_POINTS) {
      const features = await getNwsAlerts(p);
      const events = features.map(f => f && f.properties && f.properties.event);

      if (events.includes("Red Flag Warning")) {
        active = true;
        if (p.label === "sg_mountains") nearby = true;
      }
      if (events.includes("Fire Weather Watch")) {
        watch = true;
      }
    }
    return { active, watch, nearby };
  } catch (e) {
    console.log("NWS failed:", e.message);
    // errorDetail is kept in the snapshot so a failure can be diagnosed later.
    return { active: false, watch: false, nearby: false, error: true, errorDetail: e.message };
  }
}

/* ---------------- Incidents: NIFC current fires + Cal OES evac zones ---------------- */
async function getIncidents() {
  const envelope = "-118.21,34.14,-118.07,34.26";
  let nifcCount = 0, nifcOk = false;
  let evacActive = false, evacNote = "", evacOk = false, evac = null;

  try {
    const url = "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/" +
      "WFIGS_Incident_Locations_Current/FeatureServer/0/query" +
      `?where=1%3D1&geometry=${envelope}&geometryType=esriGeometryEnvelope` +
      "&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=IncidentName&returnGeometry=false&f=json";
    const features = await getArcgisFeatures(url);
    nifcCount = features.length;
    nifcOk = true;
  } catch (e) { console.log("NIFC fetch failed:", e.message); }

  try {
    const url = "https://services.arcgis.com/BLN4oKB0N1YSgvY8/arcgis/rest/services/" +
      "CA_EVACUATIONS_CalOESHosted_view/FeatureServer/0/query" +
      `?where=1%3D1&geometry=${envelope}&geometryType=esriGeometryEnvelope` +
      "&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=STATUS,ZONE_NAME,ZONE_ID,EVENT_TYPE,NOTES,PUBLIC_INFO&returnGeometry=false&f=json";
    const features = await getArcgisFeatures(url);
    const active = features.map(f => f.attributes || {}).filter(a => {
      return a.STATUS && String(a.STATUS).trim().toUpperCase() !== "NORMAL";
    });
    evacActive = active.length > 0;
    if (evacActive) {
      evac = summarizeEvacuations(active);
      evacNote = evac.headline;
    }
    evacOk = true;
  } catch (e) { console.log("Cal OES evac fetch failed:", e.message); }

  return { nifcCount, nifcOk, evacActive, evacNote, evacOk, evac };
}

/* ---------------- Evacuation details ----------------
   Turns the active Cal OES zones into: a short headline for the row
   ("Evacuation Warning: Debris flow risk"), every zone with a readable name,
   and the official note, for the page's details pop-over. */
const EVAC_SEVERITY = ["EVACUATION ORDER", "SHELTER IN PLACE", "EVACUATION WARNING"];

function titleCase(s) {
  return String(s).trim().toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/ In /g, " in ");
}

// Cal OES often leaves ZONE_NAME blank. ZONE_ID ("US-CA-XLA-ALD-EATONCANYON")
// carries the zone code that Genasys and alertla.org show ("ALD-EATONCANYON").
function zoneLabel(a) {
  const name = typeof a.ZONE_NAME === "string" ? a.ZONE_NAME.trim() : "";
  if (name) return name;
  const id = typeof a.ZONE_ID === "string" ? a.ZONE_ID.trim() : "";
  if (id) return id.replace(/^US-CA-[A-Z]{3}-/i, "");
  return "Unnamed zone";
}

function hazardOf(text) {
  if (/debris|mud\s*flow|mudslide|mud or debris/i.test(text)) return "Debris flow risk";
  if (/flood/i.test(text)) return "Flood risk";
  if (/hazmat|hazardous material|gas leak/i.test(text)) return "Hazardous materials";
  if (/\bfire\b|wildfire/i.test(text)) return "Fire";
  return null;
}

function summarizeEvacuations(active) {
  const rank = s => {
    const i = EVAC_SEVERITY.indexOf(String(s).trim().toUpperCase());
    return i === -1 ? EVAC_SEVERITY.length : i;
  };
  const worst = active.reduce((w, a) => (rank(a.STATUS) < rank(w) ? a.STATUS : w), active[0].STATUS);
  const status = titleCase(worst);

  const zones = [];
  const seen = new Set();
  for (const a of [...active].sort((x, y) => rank(x.STATUS) - rank(y.STATUS))) {
    const name = zoneLabel(a);
    const key = name + "|" + a.STATUS;
    if (seen.has(key)) continue;
    seen.add(key);
    zones.push({ name, status: titleCase(a.STATUS) });
  }

  const notes = [...new Set(active.map(a => String(a.NOTES || a.PUBLIC_INFO || "").trim()).filter(Boolean))];
  const info = notes.length ? notes[0].slice(0, 600) : "";
  // EVENT_TYPE first; otherwise the hazard named in the official note. A debris-flow
  // warning on a burn scar mentions "fire" too, so debris/flood are checked first.
  const hazard = hazardOf(String(active.find(a => a.EVENT_TYPE)?.EVENT_TYPE || "")) || hazardOf(notes.join(" "));

  return { status, hazard, zones, info, headline: hazard ? `${status}: ${hazard}` : status };
}
