/* ==========================================================================
   AirPulse Eco v4.0 — Avocado Studio 6-Tab Realtime Forecast Engine
   100% Compatible with Project 3 FastAPI Forecast Service (/health, /api/v1/*)
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "airpulse_theme_v4",
    motion: "airpulse_motion_v4",
    threshold: "airpulse_threshold_v4",
    pollMs: "airpulse_poll_ms_v4",
    station: "airpulse_station_v4",
    history: "airpulse_history_v4",
    tab: "airpulse_tab_v4",
  };

  const MAX_HISTORY_POINTS = 120;
  const TOTAL_STATIONS = 12;

  const BEIJING_STATIONS = {
    aotizhongxin: { coords: [39.982, 116.397], district: "Quận Triều Dương · Trung tâm Olympic" },
    changping: { coords: [40.217, 116.230], district: "Quận Xương Bình · Ngoại ô phía Bắc" },
    dingling: { coords: [40.292, 116.220], district: "Thập Tam Lăng · Trạm nền phía Bắc" },
    dongsi: { coords: [39.929, 116.417], district: "Quận Đông Thành · Trung tâm nội đô" },
    guanyuan: { coords: [39.929, 116.339], district: "Quận Tây Thành · Nội đô phía Tây" },
    gucheng: { coords: [39.914, 116.184], district: "Quận Thạch Cảnh Sơn · Phía Tây" },
    huairou: { coords: [40.328, 116.628], district: "Quận Hoài Nhu · Đông Bắc" },
    nongzhanguan: { coords: [39.937, 116.461], district: "Triển lãm Nông nghiệp · Triều Dương" },
    shunyi: { coords: [40.127, 116.655], district: "Quận Thuận Nghĩa · Đông Bắc" },
    tiantan: { coords: [39.886, 116.407], district: "Thiên Đàn · Nội đô phía Nam" },
    wanliu: { coords: [39.987, 116.287], district: "Quận Hải Điến · Tây Bắc" },
    wanshouxigong: { coords: [39.878, 116.352], district: "Tây Thành / Phong Đài · Tây Nam" },
  };

  const WIND_DEGREES = {
    N: 0, NNE: 22.5, NE: 45, ENE: 67.5,
    E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5,
    W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
  };

  const ENV_METRIC_DEFS = [
    { keys: ["pm10", "PM10"], label: "PM10", unit: "µg/m³", digits: 1 },
    { keys: ["so2", "SO2"], label: "SO₂", unit: "µg/m³", digits: 1 },
    { keys: ["no2", "NO2"], label: "NO₂", unit: "µg/m³", digits: 1 },
    { keys: ["co", "CO"], label: "CO", unit: "µg/m³", digits: 0 },
    { keys: ["o3", "O3"], label: "O₃", unit: "µg/m³", digits: 1 },
    { keys: ["temperature", "temp", "TEMP"], label: "Nhiệt độ", unit: "°C", digits: 1 },
    { keys: ["dew_point", "dewp", "DEWP"], label: "Điểm sương", unit: "°C", digits: 1 },
    { keys: ["pressure", "pres", "PRES"], label: "Áp suất", unit: "hPa", digits: 1 },
    { keys: ["wind_speed", "wspm", "WSPM"], label: "Tốc độ gió", unit: "m/s", digits: 1 },
    { keys: ["rain", "RAIN"], label: "Lượng mưa", unit: "mm", digits: 1 },
    { keys: ["wind_direction", "wd", "WD"], label: "Hướng gió", unit: "", digits: null },
  ];

  const TAB_ORDER = ["overview", "map", "atmosphere", "health", "simulator", "data"];

  const state = {
    theme: document.documentElement.getAttribute("data-theme") || "light",
    motionOn: document.documentElement.getAttribute("data-motion") !== "off",
    activeTab: "overview",
    paused: false,
    pollIntervalMs: 3000,
    nextPollAt: Date.now() + 3000,
    threshold: 150,
    selectedStation: "",
    compareStation: "",
    duelA: "",
    duelB: "",
    chartMode: "series",
    chartWindow: 24,
    mapLayer: "observed", // "observed" | "predicted" | "delta"
    healthProfile: "general", // "general" | "sensitive" | "asthma" | "runner"
    simWind: 2.5,
    simRain: 0.0,
    simTraffic: 0,
    searchQuery: "",
    sortBy: "observed_desc",

    sessionId: null,
    lastSequence: null,
    health: null,
    model: null,
    latestForecasts: [],
    latestByStation: {},
    latestObservationsByStation: {},
    historyByStation: {},

    endpoints: {
      model: true,
      observations: true,
      status: true,
      stationDetail: true,
    },
    hydratedStations: new Set(),

    mainChart: null,
    compareChart: null,
    radarChart: null,
    simChart: null,
    map: null,
    mapTileLayer: null,
    mapMarkers: {},
    mapFittedOnce: false,
    pollTimer: null,
    countdownTimer: null,
    toastTimer: null,
    isFetching: false,
  };

  /* ------------------------------------------------------------------------
     Utility & Formatting Helpers
     ------------------------------------------------------------------------ */

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function formatNum(value, digits = 1) {
    const n = toNumber(value);
    if (n === null) return "--";
    return n.toFixed(digits);
  }

  function parseTimestampMs(raw) {
    if (!raw) return null;
    if (typeof raw === "number") return raw > 1e12 ? raw : raw * 1000;
    const ms = Date.parse(String(raw));
    return Number.isFinite(ms) ? ms : null;
  }

  function formatTimeShort(raw) {
    const ms = parseTimestampMs(raw);
    if (ms === null) return raw ? String(raw) : "--";
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function formatDateTime(raw) {
    const ms = parseTimestampMs(raw);
    if (ms === null) return raw ? String(raw) : "--";
    const d = new Date(ms);
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function stationMeta(name) {
    const key = String(name || "").trim().toLowerCase();
    return BEIJING_STATIONS[key] || null;
  }

  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function showToast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.remove("hidden");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add("hidden"), 3000);
  }

  function readObsField(obs, keys) {
    if (!obs || typeof obs !== "object") return null;
    for (const k of keys) {
      if (obs[k] !== undefined && obs[k] !== null && obs[k] !== "") return obs[k];
    }
    return null;
  }

  /* ------------------------------------------------------------------------
     Subtle Organic Avocado Breeze Canvas Background
     ------------------------------------------------------------------------ */

  function initAvocadoCanvas() {
    const canvas = $("avocadoBgCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = (canvas.width = window.innerWidth);
    let h = (canvas.height = window.innerHeight);

    const orbs = Array.from({ length: 5 }, (_, i) => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 140 + (i % 3) * 65,
      vx: (Math.random() - 0.5) * 0.24,
      vy: (Math.random() - 0.5) * 0.18,
      hue: i % 2 === 0 ? 86 : 68,
    }));

    const wisps = Array.from({ length: 22 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      size: 4 + Math.random() * 6,
      vx: 0.35 + Math.random() * 0.55,
      vy: -0.15 + Math.random() * 0.38,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.018,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.16 + Math.random() * 0.28,
    }));

    window.addEventListener("resize", () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    });

    function tick() {
      ctx.clearRect(0, 0, w, h);
      if (!state.motionOn) {
        requestAnimationFrame(tick);
        return;
      }

      const isDark = state.theme === "dark";

      for (const o of orbs) {
        o.x += o.vx;
        o.y += o.vy;
        if (o.x < -o.r) o.x = w + o.r;
        if (o.x > w + o.r) o.x = -o.r;
        if (o.y < -o.r) o.y = h + o.r;
        if (o.y > h + o.r) o.y = -o.r;

        const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
        g.addColorStop(0, `hsla(${o.hue}, 64%, ${isDark ? 36 : 70}%, ${isDark ? 0.10 : 0.15})`);
        g.addColorStop(1, "transparent");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const p of wisps) {
        p.phase += 0.018;
        p.x += p.vx;
        p.y += p.vy + Math.sin(p.phase) * 0.26;
        p.angle += p.spin;
        if (p.x > w + 20) p.x = -20;
        if (p.y > h + 20) p.y = -20;
        if (p.y < -20) p.y = h + 20;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.globalAlpha = isDark ? p.alpha * 0.65 : p.alpha;
        ctx.fillStyle = isDark ? "#a3d95b" : "#6ca832";
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  /* ------------------------------------------------------------------------
     Spring-Sliding 6-Tab Navigation
     ------------------------------------------------------------------------ */

  function positionTabSlider(btn) {
    const slider = $("mainTabSlider");
    const rail = $("mainTabRail");
    if (!slider || !rail || !btn) return;
    slider.style.width = `${btn.offsetWidth}px`;
    slider.style.transform = `translateX(${btn.offsetLeft}px)`;
    slider.style.opacity = "1";
  }

  function switchTab(tabId, save = true) {
    if (!TAB_ORDER.includes(tabId)) tabId = "overview";
    state.activeTab = tabId;
    if (save) {
      try {
        localStorage.setItem(STORAGE_KEYS.tab, tabId);
      } catch (_) {}
    }

    let activeBtn = null;
    document.querySelectorAll("#mainTabRail .tab-btn").forEach((btn) => {
      const isAct = btn.dataset.tab === tabId;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
      if (isAct) activeBtn = btn;
    });
    if (activeBtn) {
      positionTabSlider(activeBtn);
      activeBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }

    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.dataset.tabPanel === tabId);
    });

    // Resize / render lazy canvases & Leaflet when tab becomes visible
    if (tabId === "overview") {
      requestAnimationFrame(() => renderMainChart());
    } else if (tabId === "map") {
      setTimeout(() => {
        if (state.map) {
          state.map.invalidateSize();
          if (!state.mapFittedOnce && state.latestForecasts.length >= 2) {
            const coords = Object.values(BEIJING_STATIONS).map((s) => s.coords);
            state.map.fitBounds(coords, { padding: [26, 26] });
            state.mapFittedOnce = true;
          }
        }
        renderMapMarkers();
        renderStationCompareChart();
        renderAqiDistribution();
      }, 60);
    } else if (tabId === "atmosphere") {
      requestAnimationFrame(() => renderAtmosphereTab());
    } else if (tabId === "health") {
      renderHealthTab();
    } else if (tabId === "simulator") {
      requestAnimationFrame(() => {
        renderSimulatorChart();
        renderStationDuel();
      });
    } else if (tabId === "data") {
      renderStationTable();
      renderModelMetadata();
    }
  }

  /* ------------------------------------------------------------------------
     US EPA PM2.5 -> AQI Calculation & Vietnamese Health Advisories
     ------------------------------------------------------------------------ */

  const EPA_BREAKPOINTS = [
    { cLo: 0.0, cHi: 12.0, iLo: 0, iHi: 50, cls: "aqi-good", cssVar: "--aqi-good", label: "Tốt", level: 1 },
    { cLo: 12.1, cHi: 35.4, iLo: 51, iHi: 100, cls: "aqi-moderate", cssVar: "--aqi-moderate", label: "Trung bình", level: 2 },
    { cLo: 35.5, cHi: 55.4, iLo: 101, iHi: 150, cls: "aqi-sensitive", cssVar: "--aqi-sensitive", label: "Kém", level: 3 },
    { cLo: 55.5, cHi: 150.4, iLo: 151, iHi: 200, cls: "aqi-unhealthy", cssVar: "--aqi-unhealthy", label: "Xấu", level: 4 },
    { cLo: 150.5, cHi: 250.4, iLo: 201, iHi: 300, cls: "aqi-very-unhealthy", cssVar: "--aqi-very-unhealthy", label: "Rất xấu", level: 5 },
    { cLo: 250.5, cHi: 500.4, iLo: 301, iHi: 500, cls: "aqi-hazardous", cssVar: "--aqi-hazardous", label: "Nguy hại", level: 6 },
  ];

  function evaluatePM25(pm25Raw) {
    const pm = toNumber(pm25Raw);
    if (pm === null || pm < 0) {
      return {
        aqi: null,
        aqiDisplay: "--",
        cls: "subtle-tag",
        color: getCssVar("--ink-muted") || "#6b7280",
        label: "Chưa có dữ liệu",
        level: 0,
        meterPct: 0,
        summary: "Chưa có dữ liệu PM2.5 cho trạm này.",
        tips: ["Đang đồng bộ luồng quan trắc từ máy chủ dự báo."],
      };
    }

    const c = Math.floor(pm * 10) / 10;
    let bp = EPA_BREAKPOINTS[EPA_BREAKPOINTS.length - 1];
    for (const row of EPA_BREAKPOINTS) {
      if (c <= row.cHi) {
        bp = row;
        break;
      }
    }

    const clampedC = Math.min(Math.max(c, bp.cLo), bp.cHi);
    const aqi = Math.round(((bp.iHi - bp.iLo) / (bp.cHi - bp.cLo)) * (clampedC - bp.cLo) + bp.iLo);
    const cappedAqi = c > 500.4 ? 500 : aqi;
    const color = getCssVar(bp.cssVar) || "#548b27";
    const meterPct = Math.min(100, Math.max(4, (cappedAqi / 500) * 100));

    const advisories = {
      1: {
        summary: "Không khí trong lành, lý tưởng cho mọi hoạt động ngoài trời và thông gió tự nhiên.",
        tips: [
          "Thoải mái chạy bộ, đạp xe và mở cửa sổ đón gió tự nhiên.",
          "Không cần đeo khẩu trang lọc bụi mịn.",
        ],
      },
      2: {
        summary: "Chất lượng không khí ở mức chấp nhận được; nhóm quá nhạy cảm nên lưu ý nhẹ.",
        tips: [
          "Đa số mọi người sinh hoạt ngoài trời bình thường.",
          "Người có tiền sử hen suyễn nên theo dõi xu hướng dự báo +1 giờ.",
        ],
      },
      3: {
        summary: "Mức ô nhiễm bắt đầu ảnh hưởng đến trẻ em, người cao tuổi và người có bệnh tim phổi.",
        tips: [
          "Nhóm nhạy cảm nên rút ngắn thời gian vận động mạnh ngoài trời.",
          "Nên đeo khẩu trang lọc bụi mịn khi di chuyển giờ cao điểm.",
        ],
      },
      4: {
        summary: "Không khí ở mức xấu; mọi người đều có thể cảm nhận kích ứng hô hấp nếu tiếp xúc lâu.",
        tips: [
          "Hạn chế tập thể dục ngoài trời và đóng kín cửa sổ hướng gió.",
          "Đeo khẩu trang đạt chuẩn KN95/N95 khi ra ngoài.",
          "Bật máy lọc không khí màng HEPA trong phòng kín.",
        ],
      },
      5: {
        summary: "Cảnh báo mức rất xấu — nguy cơ ảnh hưởng sức khỏe tăng cao với toàn bộ cư dân.",
        tips: [
          "Tránh hoàn toàn hoạt động thể thao ngoài trời; ưu tiên sinh hoạt trong nhà.",
          "Vận hành máy lọc HEPA liên tục và giữ kín cửa.",
          "Bắt buộc đeo khẩu trang N95/KN95 ôm khít nếu phải di chuyển.",
        ],
      },
      6: {
        summary: "Mức nguy hại khẩn cấp — toàn bộ dân số có nguy cơ chịu tác động nghiêm trọng.",
        tips: [
          "Ở trong nhà, đóng kín cửa và chạy lọc không khí công suất cao.",
          "Hủy mọi lịch trình ngoài trời; theo dõi sát sức khỏe trẻ nhỏ và người lớn tuổi.",
          "Đeo khẩu trang chuẩn N95/FFP2 ngay cả với quãng di chuyển ngắn.",
        ],
      },
    };

    const adv = advisories[bp.level];
    return {
      aqi: cappedAqi,
      aqiDisplay: c > 500.4 ? "500+" : String(cappedAqi),
      cls: bp.cls,
      color,
      label: bp.label,
      level: bp.level,
      meterPct,
      summary: adv.summary,
      tips: adv.tips,
    };
  }

  /* ------------------------------------------------------------------------
     API Fetching & Defensive Payload Normalizers
     ------------------------------------------------------------------------ */

  async function fetchJsonSafe(url, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) return { ok: false, status: res.status, data: null };
      const data = await res.json();
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err };
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeForecastRecord(raw) {
    if (!raw || typeof raw !== "object") return null;
    const station = raw.station ?? raw.station_name ?? raw.site;
    if (!station) return null;

    const observed = toNumber(raw.observed_pm25 ?? raw.actual_pm25 ?? raw.current_pm25 ?? raw.pm25 ?? raw.observed);
    const predicted = toNumber(raw.predicted_pm25 ?? raw.forecast_pm25 ?? raw.prediction ?? raw.yhat ?? raw.predicted);
    const observationTime = raw.observation_time ?? raw.source_datetime ?? raw.observed_at ?? raw.timestamp ?? null;
    const horizon = toNumber(raw.horizon_hours ?? raw.horizon) ?? 1;

    let forecastTime = raw.forecast_time ?? raw.target_time ?? raw.predicted_for ?? null;
    if (!forecastTime && observationTime) {
      const obsMs = parseTimestampMs(observationTime);
      if (obsMs !== null) forecastTime = new Date(obsMs + horizon * 3600 * 1000).toISOString();
    }

    return {
      station: String(station),
      observed_pm25: observed,
      predicted_pm25: predicted,
      observation_time: observationTime,
      forecast_time: forecastTime,
      horizon_hours: horizon,
      model_version: raw.model_version ?? null,
      source_session_id: raw.source_session_id ?? raw.session_id ?? null,
      source_sequence: toNumber(raw.source_sequence ?? raw.sequence),
    };
  }

  function normalizeForecastList(payload) {
    if (!payload) return [];
    let rows = [];
    if (Array.isArray(payload)) rows = payload;
    else if (Array.isArray(payload.forecasts)) rows = payload.forecasts;
    else if (Array.isArray(payload.data)) rows = payload.data;
    else if (Array.isArray(payload.items)) rows = payload.items;
    else if (typeof payload === "object") {
      rows = Object.entries(payload)
        .filter(([, v]) => v && typeof v === "object" && !Array.isArray(v))
        .map(([k, v]) => ({ station: k, ...v }));
    }
    return rows.map(normalizeForecastRecord).filter(Boolean);
  }

  function normalizeObservationsMap(payload) {
    const out = {};
    if (!payload) return out;
    let list = [];
    if (Array.isArray(payload)) list = payload;
    else if (Array.isArray(payload.observations)) list = payload.observations;
    else if (Array.isArray(payload.data)) list = payload.data;
    else if (typeof payload === "object") {
      for (const [k, v] of Object.entries(payload)) {
        if (v && typeof v === "object" && !Array.isArray(v)) out[k] = v;
      }
      return out;
    }
    for (const item of list) {
      if (item && typeof item === "object") {
        const st = item.station ?? item.station_name ?? item.site;
        if (st) out[String(st)] = item;
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------------
     History Persistence & Horizon-Aligned Residual Engine
     ------------------------------------------------------------------------ */

  function loadPersistedHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.history);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.historyByStation) {
        state.sessionId = parsed.sessionId || null;
        state.historyByStation = parsed.historyByStation;
      }
    } catch (_) {}
  }

  function persistHistory() {
    try {
      localStorage.setItem(
        STORAGE_KEYS.history,
        JSON.stringify({ sessionId: state.sessionId, historyByStation: state.historyByStation })
      );
    } catch (_) {}
  }

  function appendStationPoint(rec) {
    if (!rec || !rec.station) return;
    if (rec.observed_pm25 === null && rec.predicted_pm25 === null) return;

    const list = state.historyByStation[rec.station] || [];
    const obsMs = parseTimestampMs(rec.observation_time);
    const fcMs = parseTimestampMs(rec.forecast_time);
    const key = obsMs !== null ? `t:${obsMs}` : rec.source_sequence !== null ? `s:${rec.source_sequence}` : `k:${Date.now()}`;

    const point = {
      key,
      obsMs,
      fcMs,
      observation_time: rec.observation_time,
      forecast_time: rec.forecast_time,
      observed_pm25: rec.observed_pm25,
      predicted_pm25: rec.predicted_pm25,
      horizon_hours: rec.horizon_hours || 1,
      sequence: rec.source_sequence,
    };

    const idx = list.findIndex((p) => p.key === key);
    if (idx >= 0) list[idx] = point;
    else list.push(point);

    list.sort((a, b) => {
      if (a.obsMs !== null && b.obsMs !== null) return a.obsMs - b.obsMs;
      if (a.sequence !== null && b.sequence !== null) return a.sequence - b.sequence;
      return 0;
    });

    if (list.length > MAX_HISTORY_POINTS) list.splice(0, list.length - MAX_HISTORY_POINTS);
    state.historyByStation[rec.station] = list;
  }

  function computeHorizonAlignedErrors(history) {
    const predByTargetHour = new Map();
    const pairs = [];

    for (const pt of history) {
      if (pt.obsMs !== null && pt.observed_pm25 !== null) {
        const obsHourKey = Math.round(pt.obsMs / 3600000);
        if (predByTargetHour.has(obsHourKey)) {
          const priorPred = predByTargetHour.get(obsHourKey);
          const residual = pt.observed_pm25 - priorPred;
          pairs.push({
            obsMs: pt.obsMs,
            label: formatTimeShort(pt.observation_time),
            actual: pt.observed_pm25,
            predicted: priorPred,
            residual,
            absError: Math.abs(residual),
          });
        }
      }
      if (pt.predicted_pm25 !== null) {
        const targetMs =
          pt.fcMs !== null ? pt.fcMs : pt.obsMs !== null ? pt.obsMs + (pt.horizon_hours || 1) * 3600000 : null;
        if (targetMs !== null) predByTargetHour.set(Math.round(targetMs / 3600000), pt.predicted_pm25);
      }
    }

    if (!pairs.length) return { count: 0, mae: null, rmse: null, bias: null, pairs: [] };

    let sumAbs = 0;
    let sumSq = 0;
    let sumErr = 0;
    for (const p of pairs) {
      sumAbs += p.absError;
      sumSq += p.residual * p.residual;
      sumErr += p.residual;
    }

    return {
      count: pairs.length,
      mae: sumAbs / pairs.length,
      rmse: Math.sqrt(sumSq / pairs.length),
      bias: sumErr / pairs.length,
      pairs,
    };
  }

  /* ------------------------------------------------------------------------
     Chart Color Helper & EPA Reference Threshold Plugin
     ------------------------------------------------------------------------ */

  function chartColors() {
    return {
      text: getCssVar("--ink-secondary") || "#4d5d44",
      grid: getCssVar("--border-hairline") || "#d7e0cb",
      actual: getCssVar("--series-actual") || "#243b18",
      forecast: getCssVar("--series-forecast") || "#548b27",
      compare: getCssVar("--series-compare") || "#cf6d1d",
      sim: getCssVar("--series-sim") || "#1f9466",
      surface: getCssVar("--bg-surface") || "#ffffff",
      ink: getCssVar("--ink-primary") || "#1b2b12",
      danger: getCssVar("--aqi-unhealthy") || "#d12c38",
    };
  }

  const aqiReferencePlugin = {
    id: "aqiReferenceLines",
    beforeDatasetsDraw(chart) {
      if (state.chartMode !== "series") return;
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales?.y) return;

      const yScale = scales.y;
      const surface = getCssVar("--bg-surface") || "#ffffff";
      const lines = [
        { value: 250.4, label: "Nguy hại 250", color: getCssVar("--aqi-hazardous") },
        { value: 150.4, label: "Xấu 150", color: getCssVar("--aqi-unhealthy") },
        { value: 55.4, label: "Kém 55", color: getCssVar("--aqi-sensitive") },
        { value: 35.4, label: "Trung bình 35", color: getCssVar("--aqi-moderate") },
      ];

      ctx.save();
      ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";

      let lastLabelY = -Infinity;
      for (const line of lines) {
        if (line.value < yScale.min || line.value > yScale.max) continue;
        const y = yScale.getPixelForValue(line.value);
        if (y < chartArea.top + 14 || y > chartArea.bottom - 10) continue;

        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = line.color || "rgba(120,140,100,0.35)";
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1;
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();

        if (Math.abs(y - lastLabelY) < 20) continue;
        lastLabelY = y;

        const tw = ctx.measureText(line.label).width;
        const px = chartArea.left + 6;
        const py = y - 10;

        ctx.setLineDash([]);
        ctx.globalAlpha = 0.90;
        ctx.fillStyle = surface;
        ctx.fillRect(px - 3, py - 7, tw + 6, 14);
        ctx.fillStyle = line.color || "#5c6f52";
        ctx.fillText(line.label, px, py);
      }

      ctx.restore();
    },
  };

  /* ------------------------------------------------------------------------
     Tab 1: Main Time-Series & Residual Chart
     ------------------------------------------------------------------------ */

  function renderMainChart() {
    const canvas = $("forecastChart");
    if (!canvas || typeof Chart === "undefined") return;

    const station = state.selectedStation;
    const fullHistory = state.historyByStation[station] || [];
    const sliced = state.chartWindow > 0 && fullHistory.length > state.chartWindow ? fullHistory.slice(-state.chartWindow) : fullHistory;

    const c = chartColors();
    const chartTitle = $("chartTitle");
    const chartSub = $("chartSubtitle");

    if (state.chartMode === "error") {
      const evalData = computeHorizonAlignedErrors(fullHistory);
      const pairs = state.chartWindow > 0 && evalData.pairs.length > state.chartWindow ? evalData.pairs.slice(-state.chartWindow) : evalData.pairs;

      if (chartTitle) chartTitle.textContent = `Sai số dự báo Realtime — ${station || "--"}`;
      if (chartSub) {
        chartSub.textContent =
          pairs.length > 0
            ? `Độ lệch (Thực tế − Dự báo giờ trước) trên ${evalData.count} mốc khớp chân trời +1h`
            : "Chưa có mốc giờ khớp liên tiếp (+1h). Chọn tần suất 2 giây để bắt từng giờ mô phỏng.";
      }

      const labels = pairs.map((p) => p.label);
      const values = pairs.map((p) => Number(p.residual.toFixed(2)));
      const bgColors = values.map((v) => (v >= 0 ? "rgba(209, 44, 56, 0.72)" : "rgba(84, 139, 39, 0.78)"));

      if (state.mainChart) state.mainChart.destroy();
      state.mainChart = new Chart(canvas, {
        type: "bar",
        data: {
          labels,
          datasets: [{ label: "Sai số (Thực tế − Dự báo, µg/m³)", data: values, backgroundColor: bgColors, borderRadius: 5, maxBarThickness: 28 }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 220 },
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { labels: { color: c.text, font: { family: "Plus Jakarta Sans", weight: "600", size: 12 } } },
            tooltip: {
              backgroundColor: c.surface,
              titleColor: c.ink,
              bodyColor: c.ink,
              borderColor: c.grid,
              borderWidth: 1,
              padding: 10,
              callbacks: {
                afterBody(items) {
                  const p = pairs[items[0]?.dataIndex];
                  return p ? `Thực tế: ${p.actual.toFixed(1)} µg/m³\nDự báo: ${p.predicted.toFixed(1)} µg/m³` : "";
                },
              },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } } },
            y: {
              grid: { color: c.grid },
              ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } },
              title: { display: true, text: "Sai số (µg/m³)", color: c.text, font: { size: 11, weight: "600" } },
            },
          },
        },
      });
      return;
    }

    const rec = state.latestByStation[station];
    const horizon = rec?.horizon_hours || 1;
    if (chartTitle) chartTitle.textContent = station ? `Diễn biến PM2.5 & Dự báo (+${horizon}h) — ${station}` : "Diễn biến PM2.5 & Dự báo (+1h)";
    if (chartSub) {
      const meta = stationMeta(station);
      chartSub.textContent = meta ? `${meta.district} · Hiển thị ${sliced.length} mốc quan trắc gần nhất` : `Hiển thị ${sliced.length} mốc quan trắc gần nhất`;
    }

    const labels = sliced.map((p) => formatTimeShort(p.observation_time));
    const datasets = [
      {
        label: "Quan trắc thực tế",
        data: sliced.map((p) => p.observed_pm25),
        borderColor: c.actual,
        backgroundColor: "transparent",
        borderWidth: 2.5,
        pointRadius: sliced.length > 40 ? 2 : 3.5,
        pointHoverRadius: 6,
        tension: 0.28,
      },
      {
        label: `Mô hình dự báo (+${horizon}h)`,
        data: sliced.map((p) => p.predicted_pm25),
        borderColor: c.forecast,
        backgroundColor: state.theme === "dark" ? "rgba(139, 206, 70, 0.12)" : "rgba(96, 158, 38, 0.13)",
        borderWidth: 2.3,
        borderDash: [6, 4],
        fill: true,
        pointRadius: sliced.length > 40 ? 2 : 3.5,
        pointHoverRadius: 6,
        tension: 0.28,
      },
    ];

    if (state.compareStation && state.compareStation !== station) {
      const cmpHistory = state.historyByStation[state.compareStation] || [];
      const cmpByTime = new Map(cmpHistory.map((p) => [p.key, p.observed_pm25]));
      datasets.push({
        label: `So sánh: ${state.compareStation}`,
        data: sliced.map((p) => (cmpByTime.has(p.key) ? cmpByTime.get(p.key) : null)),
        borderColor: c.compare,
        backgroundColor: "transparent",
        borderWidth: 2,
        borderDash: [2, 3],
        pointRadius: 2.5,
        pointHoverRadius: 5,
        tension: 0.28,
        spanGaps: true,
      });
    }

    if (state.mainChart && state.mainChart.config.type === "line") {
      state.mainChart.data.labels = labels;
      state.mainChart.data.datasets = datasets;
      state.mainChart.options.scales.x.ticks.color = c.text;
      state.mainChart.options.scales.y.ticks.color = c.text;
      state.mainChart.options.scales.y.grid.color = c.grid;
      state.mainChart.options.plugins.legend.labels.color = c.text;
      state.mainChart.options.plugins.tooltip.backgroundColor = c.surface;
      state.mainChart.options.plugins.tooltip.titleColor = c.ink;
      state.mainChart.options.plugins.tooltip.bodyColor = c.ink;
      state.mainChart.options.plugins.tooltip.borderColor = c.grid;
      state.mainChart.update("none");
      return;
    }

    if (state.mainChart) state.mainChart.destroy();
    state.mainChart = new Chart(canvas, {
      type: "line",
      data: { labels, datasets },
      plugins: [aqiReferencePlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 240 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "top",
            align: "start",
            labels: {
              usePointStyle: true,
              pointStyle: "line",
              boxWidth: 22,
              boxHeight: 2,
              padding: 18,
              color: c.text,
              font: { family: "Plus Jakarta Sans", weight: "600", size: 12 },
            },
          },
          tooltip: {
            backgroundColor: c.surface,
            titleColor: c.ink,
            bodyColor: c.ink,
            borderColor: c.grid,
            borderWidth: 1,
            padding: 11,
            titleFont: { family: "JetBrains Mono", weight: "600" },
            bodyFont: { family: "JetBrains Mono", size: 12 },
            callbacks: {
              label(ctx) {
                const v = ctx.parsed.y;
                return v === null || v === undefined ? `${ctx.dataset.label}: --` : `${ctx.dataset.label}: ${v.toFixed(2)} µg/m³`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 14, font: { family: "JetBrains Mono", size: 11 } },
          },
          y: {
            beginAtZero: true,
            suggestedMax: 60,
            grace: "12%",
            grid: { color: c.grid },
            ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } },
            title: { display: true, text: "PM2.5 (µg/m³)", color: c.text, font: { family: "Plus Jakarta Sans", size: 11, weight: "600" } },
          },
        },
      },
    });
  }

  /* ------------------------------------------------------------------------
     Tab 2: Beijing Interactive Map, Layer Switcher & 12-Station Ranking
     ------------------------------------------------------------------------ */

  function initMap() {
    const el = $("beijingMap");
    if (!el || typeof L === "undefined" || state.map) return;

    state.map = L.map(el, {
      center: [40.04, 116.39],
      zoom: 10,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    state.mapTileLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(state.map);
  }

  function renderMapMarkers() {
    if (!state.map || typeof L === "undefined") return;

    const bounds = [];
    for (const rec of state.latestForecasts) {
      const meta = stationMeta(rec.station);
      if (!meta) continue;

      const delta = rec.observed_pm25 !== null && rec.predicted_pm25 !== null ? rec.predicted_pm25 - rec.observed_pm25 : 0;
      const metricVal = state.mapLayer === "predicted" ? rec.predicted_pm25 : rec.observed_pm25;
      const evalM = evaluatePM25(metricVal);

      let fillColor = evalM.color;
      let radius = Math.min(15, Math.max(8, 6 + (metricVal ?? 0) / 40));
      let tipLabel = `${rec.station}: ${formatNum(metricVal, 1)} µg/m³`;

      if (state.mapLayer === "delta") {
        fillColor = delta > 2 ? getCssVar("--aqi-unhealthy") : delta < -2 ? getCssVar("--aqi-good") : getCssVar("--accent-primary");
        radius = Math.min(16, Math.max(8, 8 + Math.abs(delta) * 0.45));
        tipLabel = `${rec.station}: ${delta >= 0 ? "+" : ""}${delta.toFixed(1)} µg/m³ (+1h)`;
      }

      const isSelected = rec.station === state.selectedStation;
      if (isSelected) radius = Math.max(radius, 13);
      const strokeColor = isSelected ? (state.theme === "dark" ? "#ffffff" : "#1b2b12") : "#ffffff";

      const popupHtml = `
        <div class="map-popup">
          <div class="map-popup-title">${escapeHtml(rec.station)}</div>
          <div class="map-popup-sub">${escapeHtml(meta.district)}</div>
          <div class="map-popup-metrics">
            <div><small>Hiện tại</small><br><strong>${formatNum(rec.observed_pm25, 1)}</strong> µg/m³</div>
            <div><small>Dự báo +${rec.horizon_hours || 1}h</small><br><strong>${formatNum(rec.predicted_pm25, 1)}</strong> µg/m³</div>
          </div>
          <div style="margin-top:8px;font-size:0.75rem;font-weight:700;color:${evalM.color}">
            AQI ${evalM.aqiDisplay} · ${evalM.label}
          </div>
        </div>
      `;

      let marker = state.mapMarkers[rec.station];
      if (!marker) {
        marker = L.circleMarker(meta.coords, {
          radius,
          color: strokeColor,
          weight: isSelected ? 3 : 1.8,
          fillColor,
          fillOpacity: 0.9,
        }).addTo(state.map);

        marker.bindTooltip(tipLabel, { direction: "top", offset: [0, -8] });
        marker.bindPopup(popupHtml);
        marker.on("click", () => selectStation(rec.station, false));
        state.mapMarkers[rec.station] = marker;
      } else {
        marker.setStyle({ radius, color: strokeColor, weight: isSelected ? 3 : 1.8, fillColor, fillOpacity: isSelected ? 0.96 : 0.86 });
        marker.setTooltipContent(tipLabel);
        marker.setPopupContent(popupHtml);
        if (isSelected) marker.bringToFront();
      }
      bounds.push(meta.coords);
    }

    if (state.activeTab === "map" && !state.mapFittedOnce && bounds.length >= 2) {
      state.map.fitBounds(bounds, { padding: [26, 26] });
      state.mapFittedOnce = true;
    }
  }

  function renderStationCompareChart() {
    const canvas = $("stationCompareChart");
    if (!canvas || typeof Chart === "undefined") return;

    const sorted = [...state.latestForecasts].sort((a, b) => (b.observed_pm25 ?? -1) - (a.observed_pm25 ?? -1));
    const spreadTag = $("compareSpreadTag");
    if (sorted.length >= 2 && spreadTag) {
      spreadTag.textContent = `Biên độ: ${((sorted[0].observed_pm25 ?? 0) - (sorted[sorted.length - 1].observed_pm25 ?? 0)).toFixed(1)} µg/m³`;
    }

    const c = chartColors();
    const labels = sorted.map((r) => r.station);
    const observedVals = sorted.map((r) => r.observed_pm25 ?? 0);
    const predictedVals = sorted.map((r) => r.predicted_pm25 ?? 0);
    const barColors = sorted.map((r) => evaluatePM25(r.observed_pm25).color);
    const predFill = state.theme === "dark" ? "rgba(139, 206, 70, 0.36)" : "rgba(92, 152, 38, 0.30)";

    if (state.compareChart) {
      state.compareChart.data.labels = labels;
      state.compareChart.data.datasets[0].data = observedVals;
      state.compareChart.data.datasets[0].backgroundColor = barColors;
      state.compareChart.data.datasets[1].data = predictedVals;
      state.compareChart.data.datasets[1].backgroundColor = predFill;
      state.compareChart.data.datasets[1].borderColor = c.forecast;
      state.compareChart.options.scales.x.ticks.color = c.text;
      state.compareChart.options.scales.x.grid.color = c.grid;
      state.compareChart.options.scales.y.ticks.color = c.ink;
      state.compareChart.options.plugins.legend.labels.color = c.text;
      state.compareChart.update("none");
      return;
    }

    state.compareChart = new Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          { label: "PM2.5 Hiện tại", data: observedVals, backgroundColor: barColors, borderRadius: 4, barPercentage: 0.72 },
          { label: "Dự báo (+1h)", data: predictedVals, backgroundColor: predFill, borderColor: c.forecast, borderWidth: 1.2, borderRadius: 4, barPercentage: 0.72 },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 220 },
        onClick(_evt, elements) {
          if (!elements.length) return;
          const target = sorted[elements[0].index]?.station;
          if (target) selectStation(target, true);
        },
        plugins: {
          legend: { position: "top", align: "start", labels: { usePointStyle: true, boxWidth: 8, color: c.text, font: { family: "Plus Jakarta Sans", weight: "600", size: 11.5 } } },
          tooltip: { backgroundColor: c.surface, titleColor: c.ink, bodyColor: c.ink, borderColor: c.grid, borderWidth: 1, padding: 10, bodyFont: { family: "JetBrains Mono", size: 11.5 } },
        },
        scales: {
          x: { beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10.5 } } },
          y: { grid: { display: false }, ticks: { color: c.ink, font: { family: "Plus Jakarta Sans", weight: "600", size: 11 } } },
        },
      },
    });
  }

  function renderAqiDistribution() {
    const bar = $("aqiDistBar");
    const chips = $("aqiDistChips");
    const summary = $("aqiDistSummary");
    if (!bar || !chips) return;

    const counts = new Map();
    for (const bp of EPA_BREAKPOINTS) counts.set(bp.level, { label: bp.label, color: getCssVar(bp.cssVar), count: 0 });

    let validTotal = 0;
    for (const r of state.latestForecasts) {
      const ev = evaluatePM25(r.observed_pm25);
      if (ev.level > 0 && counts.has(ev.level)) {
        counts.get(ev.level).count += 1;
        validTotal += 1;
      }
    }

    if (summary) summary.textContent = validTotal ? `${validTotal} trạm` : "--";
    if (!validTotal) {
      bar.innerHTML = "";
      chips.innerHTML = "";
      return;
    }

    const activeBuckets = [...counts.values()].filter((b) => b.count > 0);
    bar.innerHTML = activeBuckets
      .map((b) => `<div class="aqi-dist-seg" style="flex:${b.count};background:${b.color}" title="${escapeHtml(b.label)}: ${b.count} trạm"></div>`)
      .join("");
    chips.innerHTML = activeBuckets
      .map((b) => `<span class="aqi-dist-chip"><i style="background:${b.color}"></i>${escapeHtml(b.label)}: <strong>${b.count}</strong></span>`)
      .join("");
  }

  /* ------------------------------------------------------------------------
     Tab 3: Meteorology, Live Wind Compass & 6-Pollutant Radar Chart
     ------------------------------------------------------------------------ */

  function getActiveAtmosphereData() {
    const rec = state.latestByStation[state.selectedStation];
    const pm25 = rec?.observed_pm25 ?? 65;
    const rawObs = state.latestObservationsByStation[state.selectedStation];

    if (rawObs && typeof rawObs === "object") {
      return {
        isLiveSensor: true,
        pm25,
        pm10: toNumber(readObsField(rawObs, ["pm10", "PM10"])) ?? pm25 * 1.24,
        so2: toNumber(readObsField(rawObs, ["so2", "SO2"])) ?? 18,
        no2: toNumber(readObsField(rawObs, ["no2", "NO2"])) ?? 52,
        co: toNumber(readObsField(rawObs, ["co", "CO"])) ?? 1400,
        o3: toNumber(readObsField(rawObs, ["o3", "O3"])) ?? 32,
        temp: toNumber(readObsField(rawObs, ["temperature", "temp", "TEMP"])),
        dewp: toNumber(readObsField(rawObs, ["dew_point", "dewp", "DEWP"])),
        pres: toNumber(readObsField(rawObs, ["pressure", "pres", "PRES"])),
        wspm: toNumber(readObsField(rawObs, ["wind_speed", "wspm", "WSPM"])) ?? 2.0,
        rain: toNumber(readObsField(rawObs, ["rain", "RAIN"])) ?? 0.0,
        wd: String(readObsField(rawObs, ["wind_direction", "wd", "WD"]) || "NW").toUpperCase(),
        raw: rawObs,
      };
    }

    // Graceful estimated fallback if backend lacks /api/v1/observations/latest
    return {
      isLiveSensor: false,
      pm25,
      pm10: round1(pm25 * 1.26),
      so2: round1(Math.min(80, 10 + pm25 * 0.14)),
      no2: round1(Math.min(140, 28 + pm25 * 0.25)),
      co: Math.round(700 + pm25 * 9.5),
      o3: round1(Math.max(12, 58 - pm25 * 0.12)),
      temp: 4.5,
      dewp: -4.0,
      pres: 1022.0,
      wspm: round1(Math.max(0.8, 4.6 - pm25 / 80)),
      rain: 0.0,
      wd: "NW",
      raw: null,
    };
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function renderAtmosphereTab() {
    const atm = getActiveAtmosphereData();
    const st = state.selectedStation || "--";

    if ($("windStationSub")) {
      $("windStationSub").textContent = atm.isLiveSensor
        ? `Cảm biến khí tượng thực tế tại ${st}`
        : `Dữ liệu tham chiếu suy luận từ PM2.5 tại ${st}`;
    }
    if ($("radarSourceTag")) {
      $("radarSourceTag").textContent = atm.isLiveSensor ? "Cảm biến Realtime" : "Ước tính tham chiếu";
    }

    const deg = WIND_DEGREES[atm.wd] ?? 315;
    const needle = $("windCompassNeedle");
    if (needle) needle.style.transform = `rotate(${deg}deg)`;

    if ($("windSpeedReadout")) $("windSpeedReadout").textContent = formatNum(atm.wspm, 1);
    if ($("windDirReadout")) $("windDirReadout").textContent = `Hướng ${atm.wd} (${Math.round(deg)}°)`;

    const badge = $("windDispersionBadge");
    const note = $("windDispersionNote");
    if (atm.wspm >= 4.0) {
      if (badge) {
        badge.className = "aqi-pill aqi-good";
        badge.textContent = "Khuếch tán tốt";
      }
      if (note) note.textContent = `Gió ${atm.wd} đạt ${atm.wspm.toFixed(1)} m/s giúp thổi loãng bụi mịn PM2.5 nhanh chóng qua khu vực ${st}.`;
    } else if (atm.wspm >= 2.0) {
      if (badge) {
        badge.className = "aqi-pill aqi-moderate";
        badge.textContent = "Khuếch tán trung bình";
      }
      if (note) note.textContent = `Gió ${atm.wd} mức vừa (${atm.wspm.toFixed(1)} m/s); bụi mịn khuếch tán chậm theo hướng xuôi gió.`;
    } else {
      if (badge) {
        badge.className = "aqi-pill aqi-unhealthy";
        badge.textContent = "Lặng gió · Tích tụ bụi";
      }
      if (note) note.textContent = `Gió yếu (${atm.wspm.toFixed(1)} m/s) tạo điều kiện nghịch nhiệt tầng thấp — bụi mịn PM2.5 dễ tích tụ cục bộ tại ${st}.`;
    }

    // Magnus Relative Humidity estimation from T & Dew Point
    if (atm.temp !== null && atm.dewp !== null) {
      const rh = Math.min(100, Math.max(5, 100 * Math.exp((17.625 * atm.dewp) / (243.04 + atm.dewp)) / Math.exp((17.625 * atm.temp) / (243.04 + atm.temp))));
      if ($("calcHumidityVal")) $("calcHumidityVal").textContent = `${rh.toFixed(0)}%`;
      if ($("calcDewSpreadVal")) $("calcDewSpreadVal").textContent = `${(atm.temp - atm.dewp).toFixed(1)} °C`;
    } else {
      if ($("calcHumidityVal")) $("calcHumidityVal").textContent = "--";
      if ($("calcDewSpreadVal")) $("calcDewSpreadVal").textContent = "--";
    }

    const ratio = atm.pm10 > 0 ? Math.min(100, (atm.pm25 / atm.pm10) * 100) : null;
    if ($("calcPmRatioVal")) $("calcPmRatioVal").textContent = ratio !== null ? `${ratio.toFixed(0)}% (bụi mịn)` : "--";

    // Render 6-Pollutant Radar Chart
    const canvas = $("pollutantRadarChart");
    if (canvas && typeof Chart !== "undefined") {
      const c = chartColors();
      const pcts = [
        Math.min(150, (atm.pm25 / 150) * 100),
        Math.min(150, (atm.pm10 / 250) * 100),
        Math.min(150, (atm.no2 / 120) * 100),
        Math.min(150, (atm.so2 / 80) * 100),
        Math.min(150, (atm.co / 4000) * 100),
        Math.min(150, (atm.o3 / 160) * 100),
      ].map((v) => Number(v.toFixed(1)));

      if (state.radarChart) {
        state.radarChart.data.datasets[0].data = pcts;
        state.radarChart.options.scales.r.grid.color = c.grid;
        state.radarChart.options.scales.r.angleLines.color = c.grid;
        state.radarChart.options.scales.r.pointLabels.color = c.ink;
        state.radarChart.options.scales.r.ticks.color = c.text;
        state.radarChart.update("none");
      } else {
        state.radarChart = new Chart(canvas, {
          type: "radar",
          data: {
            labels: ["PM2.5", "PM10", "NO₂", "SO₂", "CO", "O₃"],
            datasets: [
              {
                label: "% Ngưỡng tham chiếu",
                data: pcts,
                borderColor: c.forecast,
                backgroundColor: state.theme === "dark" ? "rgba(139, 206, 70, 0.24)" : "rgba(84, 139, 39, 0.20)",
                borderWidth: 2.2,
                pointBackgroundColor: c.forecast,
                pointRadius: 3.5,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                backgroundColor: c.surface,
                titleColor: c.ink,
                bodyColor: c.ink,
                borderColor: c.grid,
                borderWidth: 1,
                callbacks: {
                  label: (ctx) => `${ctx.label}: ${ctx.parsed.r}% ngưỡng tham chiếu`,
                },
              },
            },
            scales: {
              r: {
                beginAtZero: true,
                suggestedMax: 100,
                grid: { color: c.grid },
                angleLines: { color: c.grid },
                pointLabels: { color: c.ink, font: { family: "Plus Jakarta Sans", weight: "700", size: 12 } },
                ticks: { display: false, stepSize: 25 },
              },
            },
          },
        });
      }
    }

    // Multi-Sensor Metric Grid
    const grid = $("envGrid");
    if (grid) {
      const srcObj = atm.raw || {
        pm10: atm.pm10,
        so2: atm.so2,
        no2: atm.no2,
        co: atm.co,
        o3: atm.o3,
        temperature: atm.temp,
        dew_point: atm.dewp,
        pressure: atm.pres,
        wind_speed: atm.wspm,
        rain: atm.rain,
        wind_direction: atm.wd,
      };
      const cards = [];
      for (const def of ENV_METRIC_DEFS) {
        const val = readObsField(srcObj, def.keys);
        if (val === null) continue;
        const disp = def.digits === null ? escapeHtml(String(val)) : formatNum(val, def.digits);
        cards.push(`
          <div class="env-metric">
            <span class="env-metric-label">${escapeHtml(def.label)}</span>
            <span class="env-metric-value">${disp}<span class="env-metric-unit">${escapeHtml(def.unit)}</span></span>
          </div>
        `);
      }
      grid.innerHTML = cards.join("");
      if ($("envStationSub")) {
        $("envStationSub").textContent = atm.isLiveSensor
          ? `11 chỉ số trực tiếp tại ${st} từ /api/v1/observations/latest`
          : `Bảng thông số ước tính tham chiếu cho ${st} (bật /api/v1/observations/latest để đồng bộ cảm biến gốc)`;
      }
    }
  }

  /* ------------------------------------------------------------------------
     Tab 4: Personalized Health Planner & PM2.5 Exposure Calculator
     ------------------------------------------------------------------------ */

  function renderHealthTab() {
    const rec = state.latestByStation[state.selectedStation];
    const pmNow = rec?.observed_pm25 ?? 50;
    const pmNext = rec?.predicted_pm25 ?? pmNow;
    const effectivePm = Math.max(pmNow, pmNext);

    // Sensitivity multiplier by personal health profile
    const profileMult = { general: 1.0, sensitive: 1.45, asthma: 1.75, runner: 1.55 }[state.healthProfile] || 1.0;
    const scorePm = effectivePm * profileMult;

    const maskBadge = $("healthMaskBadge");
    if (maskBadge) {
      if (scorePm <= 35) {
        maskBadge.className = "aqi-pill aqi-good";
        maskBadge.textContent = "Khẩu trang: Không cần";
      } else if (scorePm <= 75) {
        maskBadge.className = "aqi-pill aqi-moderate";
        maskBadge.textContent = "Khẩu trang: Y tế / Lọc nhẹ";
      } else if (scorePm <= 165) {
        maskBadge.className = "aqi-pill aqi-sensitive";
        maskBadge.textContent = "Khẩu trang: Khuyên dùng KN95";
      } else {
        maskBadge.className = "aqi-pill aqi-unhealthy";
        maskBadge.textContent = "Khẩu trang: Bắt buộc N95/FFP2";
      }
    }

    if ($("healthStationSub")) {
      $("healthStationSub").textContent = `Đánh giá cho ${state.selectedStation || "--"} · Hiện tại ${formatNum(pmNow, 1)} µg/m³ → Dự báo +1h ${formatNum(pmNext, 1)} µg/m³`;
    }

    function rateActivity(goodCap, warnCap, goodText, warnText, badText) {
      if (scorePm <= goodCap) return { cls: "aqi-good", tag: "An toàn", text: goodText };
      if (scorePm <= warnCap) return { cls: "aqi-moderate", tag: "Cân nhắc", text: warnText };
      return { cls: "aqi-unhealthy", tag: "Nên tránh", text: badText };
    }

    const items = [
      {
        name: "Chạy bộ / Thể thao ngoài trời",
        ...rateActivity(
          42, 95,
          "Phổi hấp thụ lượng khí sạch tốt, có thể tập luyện bình thường.",
          "Giảm cường độ hoặc rút ngắn dưới 30 phút; chọn khu vực nhiều cây xanh.",
          "Chuyển sang tập gym trong nhà vì nhịp thở mạnh sẽ hít gấp 4–5 lần bụi mịn."
        ),
      },
      {
        name: "Đạp xe / Di chuyển ngoài trời",
        ...rateActivity(
          55, 130,
          "Thuận lợi để di chuyển bằng xe đạp hoặc đi bộ.",
          "Nên đeo khẩu trang KN95 nếu đi qua các trục đường đông xe.",
          "Hạn chế đi xe mở; dùng phương tiện kín và đeo khẩu trang N95 ôm sát mũi."
        ),
      },
      {
        name: "Mở cửa sổ thông gió tự nhiên",
        ...rateActivity(
          38, 80,
          "Mở cửa 15–30 phút để trao đổi oxy và giảm CO₂ trong phòng.",
          "Chỉ mở hé ngắn khi gió đang giảm bụi; theo dõi chỉ số dự báo +1h.",
          "Đóng kín cửa sổ để ngăn bụi mịn PM2.5 từ ngoài tràn vào phòng."
        ),
      },
      {
        name: "Trẻ nhỏ & Người cao tuổi ra ngoài",
        ...rateActivity(
          36, 75,
          "Thích hợp đi dạo công viên và sinh hoạt nhẹ ngoài trời.",
          "Rút ngắn thời gian ra ngoài, tránh khu vực ngã tư đông phương tiện.",
          "Ở trong nhà, bổ sung đủ nước và theo dõi triệu chứng ho hoặc khó thở."
        ),
      },
      {
        name: "Máy lọc không khí (HEPA)",
        ...rateActivity(
          35, 90,
          "Chế độ tự động / tiết kiệm điện là đủ duy trì không khí sạch.",
          "Bật chế độ trung bình tại phòng ngủ và phòng làm việc.",
          "Chạy chế độ cao (Turbo/High) liên tục để kéo PM2.5 trong phòng xuống < 15 µg/m³."
        ),
      },
      {
        name: "Phơi quần áo ngoài trời",
        ...rateActivity(
          50, 120,
          "Phơi ngoài trời bình thường, ít bám bụi mịn và mùi khói.",
          "Nên thu đồ sớm trước khi PM2.5 tăng theo khung giờ dự báo.",
          "Nên sấy khô hoặc phơi trong không gian kín để tránh bụi mịn bám sợi vải."
        ),
      },
    ];

    const grid = $("activityMatrixGrid");
    if (grid) {
      grid.innerHTML = items
        .map(
          (it) => `
          <div class="activity-card">
            <div class="activity-card-head">
              <span class="activity-name">${escapeHtml(it.name)}</span>
              <span class="aqi-pill ${it.cls}">${escapeHtml(it.tag)}</span>
            </div>
            <p class="activity-note">${escapeHtml(it.text)}</p>
          </div>
        `
        )
        .join("");
    }

    // Exposure & Mask Filter Calculator
    const hours = Number($("expHoursRange")?.value || 2);
    const filterEff = Number($("expMaskSelect")?.value || 0.92);
    const breathRate = Number($("expIntensitySelect")?.value || 1.15);

    if ($("expHoursLabel")) $("expHoursLabel").textContent = `${hours.toFixed(1)} giờ`;
    const avgPm = (pmNow + pmNext) / 2;
    const unmaskedUg = avgPm * breathRate * hours;
    const inhaledUg = unmaskedUg * (1 - filterEff);
    // Berkeley Earth equivalence: 22 ug/m3 for 24h (~18 m3 air = ~396 ug) ~ 1 cigarette
    const cigEq = inhaledUg / 396;
    const cigUnmasked = unmaskedUg / 396;
    const savedPct = Math.round(filterEff * 100);

    if ($("expInhaledVal")) $("expInhaledVal").textContent = `${inhaledUg.toFixed(1)} µg`;
    if ($("expUnmaskedVal")) $("expUnmaskedVal").textContent = `${unmaskedUg.toFixed(1)} µg`;
    if ($("expCigaretteVal")) $("expCigaretteVal").textContent = `${cigEq.toFixed(2)} điếu`;

    const savedBadge = $("expSavedBadge");
    if (savedBadge) {
      savedBadge.className = savedPct >= 80 ? "aqi-pill aqi-good" : savedPct > 0 ? "aqi-pill aqi-moderate" : "aqi-pill aqi-unhealthy";
      savedBadge.textContent = savedPct > 0 ? `Lọc được ${savedPct}% bụi` : "Chưa đeo khẩu trang";
    }

    if ($("expSummaryNote")) {
      $("expSummaryNote").textContent =
        filterEff > 0
          ? `Trong ${hours.toFixed(1)} giờ tại ${state.selectedStation || "--"} (TB ${avgPm.toFixed(1)} µg/m³), khẩu trang giúp bạn chặn lại ${(unmaskedUg - inhaledUg).toFixed(1)} µg bụi mịn (giảm từ ${cigUnmasked.toFixed(2)} xuống còn ${cigEq.toFixed(2)} điếu quy đổi).`
          : `Ở ngoài trời ${hours.toFixed(1)} giờ không đeo khẩu trang tại ${state.selectedStation || "--"} khiến phổi tiếp nhận khoảng ${unmaskedUg.toFixed(1)} µg PM2.5 (~${cigUnmasked.toFixed(2)} điếu quy đổi).`;
    }
  }

  /* ------------------------------------------------------------------------
     Tab 5: Interactive What-If Scenario Simulator & Station Duel
     ------------------------------------------------------------------------ */

  function renderSimulatorChart() {
    const canvas = $("simulatorChart");
    if (!canvas || typeof Chart === "undefined") return;

    const rec = state.latestByStation[state.selectedStation];
    const atm = getActiveAtmosphereData();
    const pmNow = rec?.observed_pm25 ?? 120;
    const pm1h = rec?.predicted_pm25 ?? pmNow;
    const trend = (pm1h - pmNow) * 0.55;

    const baseWind = Math.max(0.8, atm.wspm || 2.5);
    const windFactor = Math.pow(baseWind / Math.max(0.5, state.simWind), 0.36);
    const rainFactor = Math.exp(-0.065 * state.simRain);
    const trafficFactor = 1 + state.simTraffic / 100;

    const labels = ["Hiện tại", "+1h", "+2h", "+3h", "+4h", "+5h", "+6h"];
    const baseline = [pmNow];
    const simulated = [pmNow];

    for (let h = 1; h <= 6; h++) {
      const bVal = h === 1 ? pm1h : Math.max(6, baseline[h - 1] + trend * Math.pow(0.74, h - 1));
      baseline.push(round1(bVal));

      // Progressive atmospheric adjustment over horizons +1h..+6h
      const blend = Math.min(1, 0.32 + h * 0.14);
      const targetMult = windFactor * rainFactor * trafficFactor;
      const mult = 1 + (targetMult - 1) * blend;
      simulated.push(round1(Math.max(5, Math.min(500, bVal * mult))));
    }

    const endBase = baseline[6];
    const endSim = simulated[6];
    const deltaPct = endBase > 0 ? ((endSim - endBase) / endBase) * 100 : 0;

    if ($("simStationSub")) {
      $("simStationSub").textContent = `Neo vào dự báo ML của ${state.selectedStation || "--"} (${pmNow.toFixed(1)} → ${pm1h.toFixed(1)} µg/m³) · Mô phỏng độ nhạy khí quyển +6h`;
    }
    if ($("simDeltaBadge")) {
      const sign = deltaPct > 0 ? "+" : "";
      $("simDeltaBadge").textContent = `Sau +6h: ${sign}${deltaPct.toFixed(1)}%`;
    }
    if ($("simResultSummary")) {
      const evSim = evaluatePM25(endSim);
      const belowText = endSim < state.threshold ? `giảm xuống dưới ngưỡng cảnh báo (${state.threshold} µg/m³)` : `vẫn cao hơn ngưỡng cảnh báo (${state.threshold} µg/m³)`;
      $("simResultSummary").textContent = `Kịch bản giả lập đưa PM2.5 tại +6h từ ${endBase.toFixed(1)} thành ${endSim.toFixed(1)} µg/m³ (mức ${evSim.label}), ${belowText}.`;
    }

    const c = chartColors();
    const thresholdLine = labels.map(() => state.threshold);

    if (state.simChart) {
      state.simChart.data.labels = labels;
      state.simChart.data.datasets[0].data = baseline;
      state.simChart.data.datasets[1].data = simulated;
      state.simChart.data.datasets[2].data = thresholdLine;
      state.simChart.options.scales.x.ticks.color = c.text;
      state.simChart.options.scales.y.ticks.color = c.text;
      state.simChart.options.scales.y.grid.color = c.grid;
      state.simChart.options.plugins.legend.labels.color = c.text;
      state.simChart.update("none");
      return;
    }

    state.simChart = new Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Dự phóng gốc từ ML (Baseline)",
            data: baseline,
            borderColor: c.actual,
            borderWidth: 2.2,
            borderDash: [5, 4],
            pointRadius: 3.5,
            tension: 0.3,
          },
          {
            label: "Kịch bản mô phỏng (What-If)",
            data: simulated,
            borderColor: c.forecast,
            backgroundColor: state.theme === "dark" ? "rgba(139, 206, 70, 0.16)" : "rgba(84, 139, 39, 0.16)",
            fill: true,
            borderWidth: 2.8,
            pointRadius: 4,
            tension: 0.3,
          },
          {
            label: `Ngưỡng cảnh báo (${state.threshold} µg/m³)`,
            data: thresholdLine,
            borderColor: c.danger,
            borderWidth: 1.5,
            borderDash: [3, 4],
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "top", align: "start", labels: { color: c.text, font: { family: "Plus Jakarta Sans", weight: "600", size: 11.5 } } },
          tooltip: { backgroundColor: c.surface, titleColor: c.ink, bodyColor: c.ink, borderColor: c.grid, borderWidth: 1, padding: 10 },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } } },
          y: { beginAtZero: true, grace: "12%", grid: { color: c.grid }, ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } } },
        },
      },
    });
  }

  function renderStationDuel() {
    const grid = $("duelCardsGrid");
    const tag = $("duelSummaryTag");
    if (!grid) return;

    const recA = state.latestByStation[state.duelA];
    const recB = state.latestByStation[state.duelB];
    if (!recA || !recB) {
      grid.innerHTML = `<div class="duel-card">Đang chờ dữ liệu của 2 trạm để so sánh...</div>`;
      return;
    }

    const pmA = recA.observed_pm25 ?? 0;
    const pmB = recB.observed_pm25 ?? 0;
    const diff = Math.abs(pmA - pmB);
    const cleaner = pmA <= pmB ? recA.station : recB.station;
    if (tag) tag.textContent = `${cleaner} sạch hơn ${diff.toFixed(1)} µg/m³`;

    function buildDuelCard(rec, isWinner) {
      const ev = evaluatePM25(rec.observed_pm25);
      const meta = stationMeta(rec.station);
      const hist = state.historyByStation[rec.station] || [];
      const vals = hist.map((p) => p.observed_pm25).filter((v) => v !== null);
      const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : rec.observed_pm25;
      const d1h = (rec.predicted_pm25 ?? 0) - (rec.observed_pm25 ?? 0);
      return `
        <div class="duel-card ${isWinner ? "is-winner" : ""}">
          <div class="kpi-head">
            <strong>${escapeHtml(rec.station)}</strong>
            <span class="aqi-pill ${isWinner ? "aqi-good" : ev.cls}">${isWinner ? "Sạch hơn · " : ""}${ev.label}</span>
          </div>
          <div class="panel-sub" style="margin:0">${escapeHtml(meta?.district || "Beijing Network")}</div>
          <div class="kpi-value-row" style="margin:4px 0">
            <strong class="kpi-number" style="font-size:1.7rem">${formatNum(rec.observed_pm25, 1)}</strong>
            <span class="kpi-unit">µg/m³</span>
          </div>
          <dl class="stat-rows">
            <div class="stat-row"><dt>Dự báo (+1h)</dt><dd>${formatNum(rec.predicted_pm25, 2)} µg/m³</dd></div>
            <div class="stat-row"><dt>Biến động +1h</dt><dd>${d1h >= 0 ? "+" : ""}${d1h.toFixed(1)} µg/m³</dd></div>
            <div class="stat-row"><dt>US EPA AQI</dt><dd>${ev.aqiDisplay}</dd></div>
            <div class="stat-row"><dt>Trung bình phiên</dt><dd>${formatNum(avg, 1)} µg/m³</dd></div>
          </dl>
        </div>
      `;
    }

    grid.innerHTML = buildDuelCard(recA, pmA <= pmB) + buildDuelCard(recB, pmB < pmA);
  }

  /* ------------------------------------------------------------------------
     Shared UI Renderers (Selectors, Chips, Telemetry, KPIs, Table, Model)
     ------------------------------------------------------------------------ */

  function syncStationSelectors() {
    const stations = state.latestForecasts.map((r) => r.station).sort((a, b) => a.localeCompare(b));
    if (!stations.length) return;

    if (!state.selectedStation || !stations.includes(state.selectedStation)) {
      const saved = localStorage.getItem(STORAGE_KEYS.station);
      state.selectedStation = saved && stations.includes(saved) ? saved : stations[0];
    }
    if (!state.duelA || !stations.includes(state.duelA)) state.duelA = stations[0];
    if (!state.duelB || !stations.includes(state.duelB)) state.duelB = stations[stations.length - 1] || stations[0];

    const sig = stations.join("|");
    const selectEl = $("stationSelect");
    const compareEl = $("compareSelect");
    const duelAEl = $("duelSelectA");
    const duelBEl = $("duelSelectB");

    if (selectEl && selectEl.dataset.sig !== sig) {
      selectEl.innerHTML = stations
        .map((st) => {
          const meta = stationMeta(st);
          const suffix = meta ? ` — ${meta.district.split("·")[0].trim()}` : "";
          return `<option value="${escapeHtml(st)}">${escapeHtml(st)}${escapeHtml(suffix)}</option>`;
        })
        .join("");
      selectEl.dataset.sig = sig;
    }
    if (selectEl) selectEl.value = state.selectedStation;

    const plainOpts = stations.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join("");
    if (compareEl && compareEl.dataset.sig !== sig) {
      compareEl.innerHTML = `<option value="">Không so sánh</option>` + plainOpts;
      compareEl.dataset.sig = sig;
    }
    if (compareEl) compareEl.value = state.compareStation;

    if (duelAEl && duelAEl.dataset.sig !== sig) {
      duelAEl.innerHTML = plainOpts;
      duelAEl.dataset.sig = sig;
    }
    if (duelAEl) duelAEl.value = state.duelA;

    if (duelBEl && duelBEl.dataset.sig !== sig) {
      duelBEl.innerHTML = plainOpts;
      duelBEl.dataset.sig = sig;
    }
    if (duelBEl) duelBEl.value = state.duelB;
  }

  function renderQuickStationStrip() {
    const strip = $("quickStationStrip");
    if (!strip || !state.latestForecasts.length) return;
    const sorted = [...state.latestForecasts].sort((a, b) => (b.observed_pm25 ?? -1) - (a.observed_pm25 ?? -1));
    strip.innerHTML = sorted
      .map((r) => {
        const ev = evaluatePM25(r.observed_pm25);
        const active = r.station === state.selectedStation ? "active" : "";
        return `
          <button type="button" class="station-chip ${active}" data-quick-station="${escapeHtml(r.station)}">
            <span class="chip-dot" style="background:${ev.color}"></span>
            <span>${escapeHtml(r.station)}</span>
            <span class="chip-val">${formatNum(r.observed_pm25, 0)}</span>
          </button>
        `;
      })
      .join("");
  }

  function renderTopTelemetry(connectedOk) {
    const pill = $("liveStatusPill");
    const text = $("liveStatusText");
    const h = state.health || {};
    const count = state.latestForecasts.length;
    const readyCount = toNumber(h.buffer_ready_stations ?? h.ready_stations) ?? count;

    pill.classList.remove("is-live", "is-warming", "is-paused", "is-offline");
    if (state.paused) {
      pill.classList.add("is-paused");
      text.textContent = "Đã tạm dừng";
    } else if (!connectedOk) {
      pill.classList.add("is-offline");
      text.textContent = "Mất kết nối API";
    } else if (count === 0 || String(h.status).toLowerCase() === "warming_up") {
      pill.classList.add("is-warming");
      text.textContent = `Đang nạp đệm (${readyCount}/${TOTAL_STATIONS})`;
    } else if (h.consumer_connected === false) {
      pill.classList.add("is-warming");
      text.textContent = "Đang kết nối lại stream";
    } else {
      pill.classList.add("is-live");
      text.textContent = "Trực tuyến (Live)";
    }

    const firstRec = state.latestForecasts[0];
    const sid = h.source_session_id ?? h.session_id ?? firstRec?.source_session_id ?? state.sessionId;
    const seq = h.last_sequence ?? h.sequence ?? firstRec?.source_sequence ?? state.lastSequence;
    const obsTime = firstRec?.observation_time ?? h.latest_forecast_at;

    $("teleSession").textContent = sid ? String(sid).slice(0, 14) : "--";
    $("teleSequence").textContent = seq !== null && seq !== undefined ? `#${seq}` : "--";
    $("teleBuffer").textContent = `${readyCount} / ${TOTAL_STATIONS}`;
    $("teleObsTime").textContent = formatDateTime(obsTime);

    const warmupBanner = $("warmupBanner");
    if (count === 0 && connectedOk) {
      warmupBanner.classList.remove("hidden");
      const pct = Math.min(100, Math.round((readyCount / TOTAL_STATIONS) * 100));
      $("warmupCountText").textContent = `${readyCount} / ${TOTAL_STATIONS} trạm`;
      $("warmupPctText").textContent = `${pct}%`;
      $("warmupProgressBar").style.width = `${pct}%`;
    } else {
      warmupBanner.classList.add("hidden");
    }

    $("footerSyncMeta").textContent = `Đồng bộ lần cuối lúc ${new Date().toLocaleTimeString("vi-VN")}`;
  }

  function renderAlertBanner() {
    const banner = $("alertBanner");
    if (!banner) return;

    const breaches = state.latestForecasts
      .filter((r) => (r.observed_pm25 !== null && r.observed_pm25 >= state.threshold) || (r.predicted_pm25 !== null && r.predicted_pm25 >= state.threshold))
      .sort((a, b) => Math.max(b.observed_pm25 ?? 0, b.predicted_pm25 ?? 0) - Math.max(a.observed_pm25 ?? 0, a.predicted_pm25 ?? 0));

    $("breachCountTag").textContent = `${breaches.length} vượt ngưỡng`;
    if (!breaches.length) {
      banner.classList.add("hidden");
      return;
    }

    const worst = breaches[0];
    const topNames = breaches.slice(0, 4).map((b) => `${b.station} (${formatNum(b.observed_pm25, 0)})`).join(", ");
    const more = breaches.length > 4 ? ` và ${breaches.length - 4} trạm khác` : "";

    $("alertTitle").textContent = `Cảnh báo: ${breaches.length}/${state.latestForecasts.length} trạm vượt ngưỡng ${state.threshold} µg/m³`;
    $("alertDesc").textContent = `Cao nhất: ${topNames}${more}. Dự báo +${worst.horizon_hours || 1}h tại ${worst.station}: ${formatNum(worst.predicted_pm25, 1)} µg/m³.`;
    const jumpBtn = $("alertJumpBtn");
    jumpBtn.dataset.station = worst.station;
    jumpBtn.textContent = `Xem ${worst.station}`;
    banner.classList.remove("hidden");
  }

  function renderKpisAndAdvisory() {
    const rec = state.latestByStation[state.selectedStation];
    const history = state.historyByStation[state.selectedStation] || [];
    const obsEval = evaluatePM25(rec?.observed_pm25);
    const fcEval = evaluatePM25(rec?.predicted_pm25);
    const horizon = rec?.horizon_hours || 1;

    $("observedPm25").textContent = rec ? formatNum(rec.observed_pm25, 1) : "--";
    $("predictedPm25").textContent = rec ? formatNum(rec.predicted_pm25, 2) : "--";
    $("forecastCardLabel").textContent = `Dự báo (+${horizon} Giờ)`;

    const obsBadge = $("observedAqiBadge");
    obsBadge.className = `aqi-pill ${obsEval.cls}`;
    obsBadge.textContent = obsEval.label;

    $("observedAqiNum").textContent = `US EPA AQI: ${obsEval.aqiDisplay}`;
    $("observedTimeShort").textContent = rec?.observation_time ? formatTimeShort(rec.observation_time) : "--";
    $("observedMeterFill").style.width = `${obsEval.meterPct}%`;
    $("observedMeterFill").style.backgroundColor = obsEval.color;

    $("forecastAqiNum").textContent = `Dự kiến AQI: ${fcEval.aqiDisplay} (${fcEval.label})`;
    $("forecastTimeShort").textContent = rec?.forecast_time ? `→ ${formatTimeShort(rec.forecast_time)}` : "--";
    $("forecastMeterFill").style.width = `${fcEval.meterPct}%`;
    $("forecastMeterFill").style.backgroundColor = fcEval.color;

    const deltaChip = $("forecastDeltaChip");
    if (rec && rec.observed_pm25 !== null && rec.predicted_pm25 !== null) {
      const diff = rec.predicted_pm25 - rec.observed_pm25;
      const pct = rec.observed_pm25 > 0.5 ? (diff / rec.observed_pm25) * 100 : 0;
      const sign = diff > 0 ? "+" : "";
      const arrow = diff > 1 ? "↑" : diff < -1 ? "↓" : "→";
      deltaChip.className = `trend-chip ${diff > 1 ? "trend-up" : diff < -1 ? "trend-down" : "trend-flat"}`;
      deltaChip.textContent = `${arrow} ${sign}${diff.toFixed(1)} (${sign}${pct.toFixed(1)}%)`;
    } else {
      deltaChip.className = "trend-chip";
      deltaChip.textContent = "--";
    }

    const liveEval = computeHorizonAlignedErrors(history);
    $("liveEvalSamples").textContent = `${liveEval.count} mẫu khớp`;
    $("liveMaeValue").textContent = liveEval.mae !== null ? liveEval.mae.toFixed(2) : "--";
    $("liveRmseText").textContent = liveEval.rmse !== null ? `RMSE: ${liveEval.rmse.toFixed(2)} µg/m³` : "RMSE: chờ khớp +1h";
    $("liveBiasText").textContent = liveEval.bias !== null ? `Bias: ${liveEval.bias >= 0 ? "+" : ""}${liveEval.bias.toFixed(1)}` : "Đặt polling 2s để khớp";

    if ($("modelLiveSamplesTag")) $("modelLiveSamplesTag").textContent = `${liveEval.count} mẫu`;
    if ($("modelActiveStation")) $("modelActiveStation").textContent = state.selectedStation || "--";
    if ($("modelLiveMae")) $("modelLiveMae").textContent = liveEval.mae !== null ? `${liveEval.mae.toFixed(2)} µg/m³` : "--";
    if ($("modelLiveRmse")) $("modelLiveRmse").textContent = liveEval.rmse !== null ? `${liveEval.rmse.toFixed(2)} µg/m³` : "--";
    if ($("modelLiveBias")) $("modelLiveBias").textContent = liveEval.bias !== null ? `${liveEval.bias >= 0 ? "+" : ""}${liveEval.bias.toFixed(2)} µg/m³` : "--";

    const validObs = state.latestForecasts.filter((r) => r.observed_pm25 !== null);
    if (validObs.length) {
      const avg = validObs.reduce((acc, r) => acc + r.observed_pm25, 0) / validObs.length;
      const sorted = [...validObs].sort((a, b) => b.observed_pm25 - a.observed_pm25);
      $("networkAvgPm25").textContent = avg.toFixed(1);
      $("networkPeakText").textContent = `${sorted[0].station} · ${sorted[0].observed_pm25.toFixed(0)}`;
      $("networkBestText").textContent = `${sorted[sorted.length - 1].station} · ${sorted[sorted.length - 1].observed_pm25.toFixed(0)}`;
    }

    const meta = stationMeta(state.selectedStation);
    $("advisoryStationName").textContent = state.selectedStation ? (meta ? `${state.selectedStation} · ${meta.district}` : state.selectedStation) : "--";
    const worstEval = fcEval.level > obsEval.level ? fcEval : obsEval;
    const advPill = $("advisoryLevelPill");
    advPill.className = `aqi-pill ${worstEval.cls}`;
    advPill.textContent = worstEval.label;

    let lead = "";
    if (rec && rec.observed_pm25 !== null && rec.predicted_pm25 !== null) {
      const d = rec.predicted_pm25 - rec.observed_pm25;
      if (d >= 10) lead = ` Lưu ý: mô hình dự báo PM2.5 tăng thêm +${d.toFixed(1)} µg/m³ trong ${horizon} giờ tới.`;
      else if (d <= -10) lead = ` Tín hiệu tích cực: dự báo PM2.5 giảm ${Math.abs(d).toFixed(1)} µg/m³ trong ${horizon} giờ tới.`;
    }
    $("advisorySummary").textContent = `${obsEval.summary}${lead}`;
    $("advisoryList").innerHTML = worstEval.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join("");

    const obsValues = history.map((p) => p.observed_pm25).filter((v) => v !== null);
    $("historyPointsTag").textContent = `${history.length} điểm`;
    if (obsValues.length) {
      $("statSessionMax").textContent = `${Math.max(...obsValues).toFixed(1)} µg/m³`;
      $("statSessionMin").textContent = `${Math.min(...obsValues).toFixed(1)} µg/m³`;
      $("statSessionAvg").textContent = `${(obsValues.reduce((a, b) => a + b, 0) / obsValues.length).toFixed(1)} µg/m³`;
    }
    if (obsValues.length >= 2) {
      const vel = obsValues[obsValues.length - 1] - obsValues[obsValues.length - 2];
      $("statVelocity").textContent = `${vel > 0 ? "+" : ""}${vel.toFixed(1)} µg/m³`;
    }
    if (validObs.length && rec) {
      const sorted = [...validObs].sort((a, b) => b.observed_pm25 - a.observed_pm25);
      const rank = sorted.findIndex((r) => r.station === rec.station) + 1;
      $("statRank").textContent = rank > 0 ? `#${rank} / ${sorted.length} (ô nhiễm)` : "--";
    }
  }

  function renderStationTable() {
    const tbody = $("forecastTable");
    if (!tbody) return;
    if (!state.latestForecasts.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Đang chờ đủ 24 giờ dữ liệu để hiển thị dự báo...</td></tr>`;
      return;
    }

    const q = state.searchQuery.trim().toLowerCase();
    const rows = state.latestForecasts.filter((r) => {
      if (!q) return true;
      const meta = stationMeta(r.station);
      return `${r.station} ${meta?.district || ""}`.toLowerCase().includes(q);
    });

    rows.sort((a, b) => {
      const dA = (a.predicted_pm25 ?? 0) - (a.observed_pm25 ?? 0);
      const dB = (b.predicted_pm25 ?? 0) - (b.observed_pm25 ?? 0);
      switch (state.sortBy) {
        case "observed_asc": return (a.observed_pm25 ?? Infinity) - (b.observed_pm25 ?? Infinity);
        case "predicted_desc": return (b.predicted_pm25 ?? -1) - (a.predicted_pm25 ?? -1);
        case "delta_desc": return dB - dA;
        case "name_asc": return a.station.localeCompare(b.station);
        default: return (b.observed_pm25 ?? -1) - (a.observed_pm25 ?? -1);
      }
    });

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Không tìm thấy trạm phù hợp với "${escapeHtml(state.searchQuery)}"</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((r) => {
        const meta = stationMeta(r.station);
        const ev = evaluatePM25(r.observed_pm25);
        const diff = r.observed_pm25 !== null && r.predicted_pm25 !== null ? r.predicted_pm25 - r.observed_pm25 : null;
        const deltaClass = diff === null ? "trend-flat" : diff > 1 ? "trend-up" : diff < -1 ? "trend-down" : "trend-flat";
        const deltaText = diff === null ? "--" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}`;
        return `
          <tr class="${r.station === state.selectedStation ? "is-selected" : ""}" data-station="${escapeHtml(r.station)}">
            <td>
              <div class="station-cell">
                <span class="station-name">${escapeHtml(r.station)}</span>
                <span class="station-district">${escapeHtml(meta?.district || "Beijing Multi-Site")}</span>
              </div>
            </td>
            <td class="num"><strong>${formatNum(r.observed_pm25, 1)}</strong></td>
            <td class="num">${formatNum(r.predicted_pm25, 2)}</td>
            <td class="num"><span class="trend-chip ${deltaClass}">${deltaText}</span></td>
            <td class="num">${ev.aqiDisplay}</td>
            <td><span class="aqi-pill ${ev.cls}">${ev.label}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  function renderModelMetadata() {
    const m = state.model || {};
    const h = state.health || {};
    const firstRec = state.latestForecasts[0];
    const metrics = m.metrics && typeof m.metrics === "object" ? m.metrics : m;

    const loaded = h.model_loaded !== undefined ? Boolean(h.model_loaded) : state.latestForecasts.length > 0;
    const loadedTag = $("modelLoadedTag");
    if (loadedTag) {
      loadedTag.textContent = loaded ? "Đã nạp Artifact" : "Đang tải";
      loadedTag.className = loaded ? "aqi-pill aqi-good" : "subtle-tag";
    }

    $("modelVersion").textContent = String(m.model_version ?? m.version ?? firstRec?.model_version ?? "rf-ensemble-v1");
    const mType = m.model_type ?? m.model_name ?? m.algorithm ?? m.best_model;
    if (mType) $("modelType").textContent = String(mType);
    $("modelHorizon").textContent = `+${toNumber(m.horizon_hours ?? firstRec?.horizon_hours) ?? 1} giờ (Lookback 24h)`;

    const mae = toNumber(metrics.mae ?? metrics.test_mae ?? metrics.MAE);
    const rmse = toNumber(metrics.rmse ?? metrics.test_rmse ?? metrics.RMSE);
    const r2 = toNumber(metrics.r2 ?? metrics.test_r2 ?? metrics.R2);

    $("modelMae").textContent = mae !== null ? `${mae.toFixed(2)} µg/m³` : "--";
    $("modelRmse").textContent = rmse !== null ? `${rmse.toFixed(2)} µg/m³` : "--";
    $("modelR2").textContent = r2 !== null ? r2.toFixed(4) : "--";

    const baseRmse = toNumber(metrics.baseline_rmse ?? m.baseline?.rmse);
    if (baseRmse !== null && rmse !== null && baseRmse > 0) {
      $("modelBaselineLift").textContent = `Giảm ${(((baseRmse - rmse) / baseRmse) * 100).toFixed(1)}% RMSE`;
      $("modelBaselineRow").classList.remove("hidden");
    }

    const trainRange = m.train_range ?? m.training_period;
    if (trainRange) {
      $("modelTrainRange").textContent = typeof trainRange === "object" ? `${trainRange.start || ""} → ${trainRange.end || ""}` : String(trainRange);
      $("modelTrainRangeRow").classList.remove("hidden");
    }

    const featCount = toNumber(m.feature_count) ?? (Array.isArray(m.feature_columns) ? m.feature_columns.length : null);
    if (featCount !== null) {
      $("modelFeaturesCount").textContent = `${featCount} đặc trưng`;
      $("modelFeaturesRow").classList.remove("hidden");
    }
  }

  function renderAll(connectedOk = true) {
    syncStationSelectors();
    renderQuickStationStrip();
    renderTopTelemetry(connectedOk);
    renderAlertBanner();
    renderKpisAndAdvisory();
    renderStationTable();
    renderModelMetadata();
    renderAqiDistribution();

    if (state.activeTab === "overview") renderMainChart();
    if (state.activeTab === "map") {
      renderMapMarkers();
      renderStationCompareChart();
    }
    if (state.activeTab === "atmosphere") renderAtmosphereTab();
    if (state.activeTab === "health") renderHealthTab();
    if (state.activeTab === "simulator") {
      renderSimulatorChart();
      renderStationDuel();
    }
  }

  /* ------------------------------------------------------------------------
     Interactive Actions, Exports & Polling Orchestrator
     ------------------------------------------------------------------------ */

  async function hydrateStationHistoryIfAvailable(station) {
    if (!station || !state.endpoints.stationDetail || state.hydratedStations.has(station)) return;
    state.hydratedStations.add(station);

    const res = await fetchJsonSafe(`/api/v1/forecasts/${encodeURIComponent(station)}`);
    if (!res.ok) {
      if (res.status === 404 || res.status === 405) state.endpoints.stationDetail = false;
      return;
    }

    const d = res.data;
    const arr = Array.isArray(d) ? d : Array.isArray(d?.history) ? d.history : Array.isArray(d?.forecasts) ? d.forecasts : null;
    if (arr && arr.length > 1) {
      for (const item of arr) {
        const rec = normalizeForecastRecord({ station, ...item });
        if (rec) appendStationPoint(rec);
      }
      persistHistory();
      renderKpisAndAdvisory();
      if (state.activeTab === "overview") renderMainChart();
    }
  }

  function selectStation(station, panMap = true) {
    if (!station || station === state.selectedStation) return;
    state.selectedStation = station;
    try {
      localStorage.setItem(STORAGE_KEYS.station, station);
    } catch (_) {}

    if ($("stationSelect")) $("stationSelect").value = station;

    if (panMap && state.map && state.activeTab === "map") {
      const meta = stationMeta(station);
      if (meta) {
        state.map.panTo(meta.coords, { animate: true });
        state.mapMarkers[station]?.openPopup();
      }
    }

    renderAll(true);
    hydrateStationHistoryIfAvailable(station);
  }

  function exportCsv() {
    if (!state.latestForecasts.length) {
      showToast("Chưa có dữ liệu để xuất CSV.");
      return;
    }

    const lines = ["SECTION,STATION,OBSERVATION_TIME,FORECAST_TIME,OBSERVED_PM25,PREDICTED_PM25,DELTA_1H,US_EPA_AQI,AQI_LEVEL"];
    for (const r of state.latestForecasts) {
      const ev = evaluatePM25(r.observed_pm25);
      const delta = r.observed_pm25 !== null && r.predicted_pm25 !== null ? (r.predicted_pm25 - r.observed_pm25).toFixed(2) : "";
      lines.push(
        ["SNAPSHOT_12_STATIONS", r.station, r.observation_time || "", r.forecast_time || "", r.observed_pm25 ?? "", r.predicted_pm25 ?? "", delta, ev.aqiDisplay, ev.label]
          .map((v) => `"${String(v).replaceAll('"', '""')}"`)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `airpulse-eco-${state.selectedStation || "beijing"}-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Đã xuất tệp báo cáo CSV thành công!");
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, state.theme);
    } catch (_) {}

    $("themeIconSun")?.classList.toggle("hidden", state.theme === "dark");
    $("themeIconMoon")?.classList.toggle("hidden", state.theme !== "dark");

    renderMainChart();
    renderStationCompareChart();
    renderMapMarkers();
    renderAqiDistribution();
    if (state.activeTab === "atmosphere") renderAtmosphereTab();
    if (state.activeTab === "simulator") renderSimulatorChart();
  }

  function applyMotion(on) {
    state.motionOn = Boolean(on);
    if (state.motionOn) document.documentElement.removeAttribute("data-motion");
    else document.documentElement.setAttribute("data-motion", "off");
    try {
      localStorage.setItem(STORAGE_KEYS.motion, state.motionOn ? "on" : "off");
    } catch (_) {}
    if ($("motionBtnLabel")) $("motionBtnLabel").textContent = state.motionOn ? "Gió nền: Bật" : "Gió nền: Tắt";
  }

  async function pollOnce() {
    if (state.isFetching) return;
    state.isFetching = true;

    try {
      const [healthRes, forecastRes, modelRes, obsRes] = await Promise.all([
        fetchJsonSafe("/health"),
        fetchJsonSafe("/api/v1/forecasts/latest"),
        state.endpoints.model && !state.model ? fetchJsonSafe("/api/v1/model") : Promise.resolve(null),
        state.endpoints.observations ? fetchJsonSafe("/api/v1/observations/latest") : Promise.resolve(null),
      ]);

      const connectedOk = Boolean(healthRes?.ok || forecastRes?.ok);
      if (healthRes?.ok && healthRes.data) state.health = healthRes.data;
      if (modelRes) {
        if (modelRes.ok && modelRes.data) state.model = modelRes.data;
        else if (modelRes.status === 404 || modelRes.status === 405) state.endpoints.model = false;
      }
      if (obsRes) {
        if (obsRes.ok && obsRes.data) state.latestObservationsByStation = normalizeObservationsMap(obsRes.data);
        else if (obsRes.status === 404 || obsRes.status === 405) state.endpoints.observations = false;
      }

      if (forecastRes?.ok && forecastRes.data) {
        const records = normalizeForecastList(forecastRes.data);
        const incomingSession = state.health?.source_session_id ?? state.health?.session_id ?? records[0]?.source_session_id ?? null;
        if (incomingSession && state.sessionId && incomingSession !== state.sessionId) {
          state.historyByStation = {};
          state.hydratedStations.clear();
          showToast("Phát hiện phiên stream mới — đã làm mới bộ đệm biểu đồ.");
        }
        if (incomingSession) state.sessionId = incomingSession;

        const seq = state.health?.last_sequence ?? records[0]?.source_sequence ?? null;
        if (seq !== null) state.lastSequence = seq;

        state.latestForecasts = records;
        state.latestByStation = {};
        for (const rec of records) {
          state.latestByStation[rec.station] = rec;
          appendStationPoint(rec);
        }
        if (records.length) persistHistory();
      }

      renderAll(connectedOk);
      if (state.selectedStation) hydrateStationHistoryIfAvailable(state.selectedStation);
    } finally {
      state.isFetching = false;
      state.nextPollAt = Date.now() + state.pollIntervalMs;
    }
  }

  function schedulePolling() {
    clearInterval(state.pollTimer);
    clearInterval(state.countdownTimer);
    if (state.paused) {
      $("teleCountdown").textContent = "Tạm dừng";
      return;
    }
    state.nextPollAt = Date.now() + state.pollIntervalMs;
    state.pollTimer = setInterval(pollOnce, state.pollIntervalMs);
    state.countdownTimer = setInterval(() => {
      if (state.paused) return;
      const remain = Math.max(0, Math.ceil((state.nextPollAt - Date.now()) / 1000));
      $("teleCountdown").textContent = `${remain}s`;
    }, 350);
  }

  /* ------------------------------------------------------------------------
     Event Bindings & Bootstrap
     ------------------------------------------------------------------------ */

  function setSimValues(wind, rain, traffic) {
    state.simWind = wind;
    state.simRain = rain;
    state.simTraffic = traffic;
    if ($("simWindSlider")) $("simWindSlider").value = String(wind);
    if ($("simRainSlider")) $("simRainSlider").value = String(rain);
    if ($("simTrafficSlider")) $("simTrafficSlider").value = String(traffic);
    if ($("simWindVal")) $("simWindVal").textContent = `${wind.toFixed(1)} m/s`;
    if ($("simRainVal")) $("simRainVal").textContent = `${rain.toFixed(1)} mm/h`;
    if ($("simTrafficVal")) $("simTrafficVal").textContent = `${traffic > 0 ? "+" : ""}${traffic}%`;
    renderSimulatorChart();
  }

  function bindEvents() {
    document.querySelectorAll("#mainTabRail .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    window.addEventListener("resize", () => {
      const act = document.querySelector("#mainTabRail .tab-btn.active");
      if (act) positionTabSlider(act);
    });

    document.addEventListener("keydown", (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < TAB_ORDER.length && !e.ctrlKey && !e.metaKey && !e.altKey) {
        switchTab(TAB_ORDER[idx]);
      }
    });

    $("quickStationStrip")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-quick-station]");
      if (btn) selectStation(btn.dataset.quickStation, true);
    });

    $("stationSelect")?.addEventListener("change", (e) => selectStation(e.target.value, true));
    $("compareSelect")?.addEventListener("change", (e) => {
      state.compareStation = e.target.value;
      renderMainChart();
    });

    $("thresholdInput")?.addEventListener("change", (e) => {
      const val = Math.min(500, Math.max(10, Number(e.target.value) || 150));
      state.threshold = val;
      e.target.value = String(val);
      localStorage.setItem(STORAGE_KEYS.threshold, String(val));
      renderAlertBanner();
      if (state.activeTab === "simulator") renderSimulatorChart();
      showToast(`Đã cập nhật ngưỡng cảnh báo: ${val} µg/m³`);
    });

    $("pollIntervalSelect")?.addEventListener("change", (e) => {
      state.pollIntervalMs = Math.max(1000, Number(e.target.value) || 3000);
      localStorage.setItem(STORAGE_KEYS.pollMs, String(state.pollIntervalMs));
      schedulePolling();
      showToast(`Tần suất cập nhật: mỗi ${state.pollIntervalMs / 1000} giây`);
    });

    $("pauseBtn")?.addEventListener("click", () => {
      state.paused = !state.paused;
      $("pauseBtn").classList.toggle("is-active", state.paused);
      $("pauseBtnLabel").textContent = state.paused ? "Tiếp tục" : "Tạm dừng";
      $("pauseIcon").innerHTML = state.paused
        ? '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />'
        : '<rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" />';
      schedulePolling();
      renderTopTelemetry(true);
      if (!state.paused) pollOnce();
    });

    $("refreshBtn")?.addEventListener("click", () => {
      pollOnce();
      showToast("Đang làm mới dữ liệu trực tiếp...");
    });

    $("exportCsvBtn")?.addEventListener("click", exportCsv);
    $("motionBtn")?.addEventListener("click", () => {
      applyMotion(!state.motionOn);
      showToast(state.motionOn ? "Đã bật hiệu ứng gió nền nhẹ!" : "Đã tắt hiệu ứng gió nền.");
    });
    $("themeToggleBtn")?.addEventListener("click", () => applyTheme(state.theme === "dark" ? "light" : "dark"));

    $("alertJumpBtn")?.addEventListener("click", (e) => {
      const target = e.currentTarget.dataset.station;
      if (target) {
        selectStation(target, true);
        switchTab("overview");
      }
    });

    document.querySelectorAll("[data-chart-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartMode = btn.dataset.chartMode;
        document.querySelectorAll("[data-chart-mode]").forEach((b) => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-selected", String(b === btn));
        });
        renderMainChart();
      });
    });

    document.querySelectorAll("[data-window]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartWindow = Number(btn.dataset.window) || 0;
        document.querySelectorAll("[data-window]").forEach((b) => b.classList.toggle("active", b === btn));
        renderMainChart();
      });
    });

    document.querySelectorAll("[data-map-layer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mapLayer = btn.dataset.mapLayer;
        document.querySelectorAll("[data-map-layer]").forEach((b) => b.classList.toggle("active", b === btn));
        renderMapMarkers();
      });
    });

    $("clearHistoryBtn")?.addEventListener("click", () => {
      if (!state.selectedStation) return;
      const latest = state.latestByStation[state.selectedStation];
      state.historyByStation[state.selectedStation] = [];
      if (latest) appendStationPoint(latest);
      persistHistory();
      renderKpisAndAdvisory();
      renderMainChart();
      showToast(`Đã làm mới lịch sử biểu đồ của trạm ${state.selectedStation}.`);
    });

    $("resetMapBtn")?.addEventListener("click", () => {
      if (!state.map) return;
      state.map.fitBounds(Object.values(BEIJING_STATIONS).map((s) => s.coords), { padding: [26, 26] });
    });

    // Tab 4: Health Profile & Exposure Calculator
    document.querySelectorAll("[data-health-profile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.healthProfile = btn.dataset.healthProfile;
        document.querySelectorAll("[data-health-profile]").forEach((b) => b.classList.toggle("active", b === btn));
        renderHealthTab();
      });
    });
    $("expHoursRange")?.addEventListener("input", renderHealthTab);
    $("expMaskSelect")?.addEventListener("change", renderHealthTab);
    $("expIntensitySelect")?.addEventListener("change", renderHealthTab);

    // Tab 5: What-If Simulator & Duel
    $("simWindSlider")?.addEventListener("input", (e) => setSimValues(Number(e.target.value), state.simRain, state.simTraffic));
    $("simRainSlider")?.addEventListener("input", (e) => setSimValues(state.simWind, Number(e.target.value), state.simTraffic));
    $("simTrafficSlider")?.addEventListener("input", (e) => setSimValues(state.simWind, state.simRain, Number(e.target.value)));

    document.querySelectorAll("[data-sim-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.dataset.simPreset;
        if (p === "rainstorm") setSimValues(4.5, 10.0, -10);
        else if (p === "coldfront") setSimValues(9.5, 0.5, 0);
        else if (p === "greenpolicy") setSimValues(3.0, 0.0, -35);
        else if (p === "inversion") setSimValues(0.5, 0.0, 35);
        else setSimValues(2.5, 0.0, 0);
      });
    });

    $("duelSelectA")?.addEventListener("change", (e) => {
      state.duelA = e.target.value;
      renderStationDuel();
    });
    $("duelSelectB")?.addEventListener("change", (e) => {
      state.duelB = e.target.value;
      renderStationDuel();
    });

    // Tab 6: Table & JSON Copy
    $("stationSearchInput")?.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderStationTable();
    });
    $("stationSortSelect")?.addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderStationTable();
    });
    $("forecastTable")?.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-station]");
      if (tr) {
        selectStation(tr.dataset.station, true);
        showToast(`Đã chuyển sang theo dõi trạm ${tr.dataset.station}`);
      }
    });
    $("copyJsonBtn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(state.latestForecasts, null, 2));
        showToast("Đã sao chép JSON 12 trạm vào Clipboard!");
      } catch (_) {
        showToast("Trình duyệt chưa cấp quyền Clipboard.");
      }
    });
  }

  async function initAqiAuthHeader() {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.authenticated && data.user) {
        const chip = $("aqiUserChip");
        const label = $("aqiUserLabel");
        const logoutBtn = $("aqiLogoutBtn");
        if (label) label.textContent = data.user.full_name || data.user.email;
        chip?.classList.remove("hidden");
        logoutBtn?.classList.remove("hidden");
        logoutBtn?.addEventListener("click", async () => {
          try {
            await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
          } catch (_) {}
          window.location.href = "/login";
        });
      }
    } catch (_) {}
  }

  function init() {
    loadPersistedHistory();

    const savedThreshold = toNumber(localStorage.getItem(STORAGE_KEYS.threshold));
    if (savedThreshold !== null && savedThreshold >= 10) {
      state.threshold = savedThreshold;
      if ($("thresholdInput")) $("thresholdInput").value = String(savedThreshold);
    }

    const savedPoll = toNumber(localStorage.getItem(STORAGE_KEYS.pollMs));
    if (savedPoll !== null && savedPoll >= 1000) {
      state.pollIntervalMs = savedPoll;
      if ($("pollIntervalSelect")) $("pollIntervalSelect").value = String(savedPoll);
    }

    applyTheme(state.theme);
    applyMotion(state.motionOn);
    initAvocadoCanvas();
    initMap();
    bindEvents();
    initAqiAuthHeader();

    const savedTab = localStorage.getItem(STORAGE_KEYS.tab);
    switchTab(savedTab && TAB_ORDER.includes(savedTab) ? savedTab : "overview", false);

    pollOnce();
    schedulePolling();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
