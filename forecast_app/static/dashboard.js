/* ==========================================================================
   AirPulse Beijing — Upgraded Realtime Dashboard Engine
   Compatible with Dự án 3 FastAPI Forecast Service (/health, /api/v1/*)
   ========================================================================== */

(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "airpulse_theme_v3",
    threshold: "airpulse_threshold_v3",
    pollMs: "airpulse_poll_ms_v3",
    station: "airpulse_station_v3",
    history: "airpulse_history_v3",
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

  const state = {
    theme: "light",
    paused: false,
    pollIntervalMs: 3000,
    nextPollAt: Date.now() + 3000,
    threshold: 150,
    selectedStation: "",
    compareStation: "",
    chartMode: "series", // "series" | "error"
    chartWindow: 24,     // 12 | 24 | 0 (all)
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

    // Endpoint auto-discovery flags (avoid repeated 404 noise)
    endpoints: {
      model: true,
      observations: true,
      status: true,
      stationDetail: true,
    },
    hydratedStations: new Set(),

    // UI instances
    mainChart: null,
    compareChart: null,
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
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  function formatDateTime(raw) {
    const ms = parseTimestampMs(raw);
    if (ms === null) return raw ? String(raw) : "--";
    const d = new Date(ms);
    const dd = String(d.getDate()).padStart(2, "0");
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${dd}/${mo}/${yyyy} ${hh}:${mm}`;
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
    state.toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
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
        cls: "subtle-tag",
        color: getCssVar("--ink-muted") || "#64748b",
        label: "Chưa có dữ liệu",
        level: 0,
        meterPct: 0,
        summary: "Chưa có dữ liệu PM2.5 cho trạm này.",
        tips: ["Chờ hệ thống đồng bộ luồng quan trắc từ Dự án 1."],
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
    const color = getCssVar(bp.cssVar) || "#0284c7";
    const meterPct = Math.min(100, Math.max(4, (cappedAqi / 500) * 100));

    const advisories = {
      1: {
        summary: "Chất lượng không khí rất tốt, hầu như không gây ảnh hưởng đến sức khỏe cộng đồng.",
        tips: [
          "Thuận lợi cho mọi hoạt động thể thao và sinh hoạt ngoài trời.",
          "Có thể mở cửa sổ thông gió tự nhiên trong nhà.",
        ],
      },
      2: {
        summary: "Chất lượng không khí ở mức chấp nhận được; nhóm quá nhạy cảm nên lưu ý nhẹ.",
        tips: [
          "Đa số mọi người có thể hoạt động ngoài trời bình thường.",
          "Người có bệnh hô hấp nên theo dõi xu hướng dự báo 1 giờ tới.",
        ],
      },
      3: {
        summary: "Mức ô nhiễm bắt đầu ảnh hưởng đến trẻ em, người cao tuổi và người có bệnh tim phổi.",
        tips: [
          "Nhóm nhạy cảm nên giảm thời gian vận động mạnh ngoài trời.",
          "Cân nhắc đeo khẩu trang lọc bụi mịn PM2.5 khi di chuyển lâu.",
        ],
      },
      4: {
        summary: "Không khí ở mức xấu; mọi người đều có thể bắt đầu cảm nhận tác động sức khỏe.",
        tips: [
          "Hạn chế hoạt động thể lực kéo dài ngoài trời và đóng kín cửa sổ.",
          "Đeo khẩu trang đạt chuẩn N95/KN95 khi bắt buộc phải ra ngoài.",
          "Bật máy lọc không khí (màng lọc HEPA) trong phòng kín.",
        ],
      },
      5: {
        summary: "Cảnh báo mức rất xấu — nguy cơ ảnh hưởng sức khỏe tăng cao với toàn bộ cư dân.",
        tips: [
          "Tránh hoàn toàn hoạt động thể thao ngoài trời; ưu tiên ở trong nhà.",
          "Sử dụng máy lọc không khí liên tục và kiểm tra độ kín cửa.",
          "Bắt buộc dùng khẩu trang N95/KN95 nếu phải di chuyển bên ngoài.",
        ],
      },
      6: {
        summary: "Mức nguy hại khẩn cấp — toàn bộ dân số có nguy cơ chịu ảnh hưởng nghiêm trọng.",
        tips: [
          "Ở trong nhà, đóng kín toàn bộ cửa và bật lọc không khí công suất cao.",
          "Hủy mọi hoạt động ngoài trời; theo dõi sát sức khỏe trẻ nhỏ và người lớn tuổi.",
          "Chủ động mang khẩu trang chuẩn N95/FFP2 ngay cả khi di chuyển quãng ngắn.",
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
      if (!res.ok) {
        return { ok: false, status: res.status, data: null };
      }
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

    const observed = toNumber(
      raw.observed_pm25 ?? raw.actual_pm25 ?? raw.current_pm25 ?? raw.pm25 ?? raw.observed
    );
    const predicted = toNumber(
      raw.predicted_pm25 ?? raw.forecast_pm25 ?? raw.prediction ?? raw.yhat ?? raw.predicted
    );
    const observationTime =
      raw.observation_time ?? raw.source_datetime ?? raw.observed_at ?? raw.timestamp ?? null;
    const horizon = toNumber(raw.horizon_hours ?? raw.horizon) ?? 1;

    let forecastTime = raw.forecast_time ?? raw.target_time ?? raw.predicted_for ?? null;
    if (!forecastTime && observationTime) {
      const obsMs = parseTimestampMs(observationTime);
      if (obsMs !== null) {
        forecastTime = new Date(obsMs + horizon * 3600 * 1000).toISOString();
      }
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
    if (Array.isArray(payload)) {
      rows = payload;
    } else if (Array.isArray(payload.forecasts)) {
      rows = payload.forecasts;
    } else if (Array.isArray(payload.data)) {
      rows = payload.data;
    } else if (Array.isArray(payload.items)) {
      rows = payload.items;
    } else if (typeof payload === "object") {
      // Fallback if keyed by station name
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
    if (Array.isArray(payload)) {
      list = payload;
    } else if (Array.isArray(payload.observations)) {
      list = payload.observations;
    } else if (Array.isArray(payload.data)) {
      list = payload.data;
    } else if (typeof payload === "object") {
      for (const [key, val] of Object.entries(payload)) {
        if (val && typeof val === "object" && !Array.isArray(val)) {
          out[key] = val;
        }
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
     History Persistence & Live Accuracy (Horizon-Aligned Residual Engine)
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
    } catch (_) {
      // Ignore corrupt localStorage
    }
  }

  function persistHistory() {
    try {
      localStorage.setItem(
        STORAGE_KEYS.history,
        JSON.stringify({
          sessionId: state.sessionId,
          historyByStation: state.historyByStation,
        })
      );
    } catch (_) {
      // Storage quota full — ignore gracefully
    }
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

    const existingIdx = list.findIndex((p) => p.key === key);
    if (existingIdx >= 0) {
      list[existingIdx] = point;
    } else {
      list.push(point);
    }

    list.sort((a, b) => {
      if (a.obsMs !== null && b.obsMs !== null) return a.obsMs - b.obsMs;
      if (a.sequence !== null && b.sequence !== null) return a.sequence - b.sequence;
      return 0;
    });

    if (list.length > MAX_HISTORY_POINTS) {
      list.splice(0, list.length - MAX_HISTORY_POINTS);
    }
    state.historyByStation[rec.station] = list;
  }

  function computeHorizonAlignedErrors(history) {
    // Pairs prior predicted_pm25 (whose forecast_time == T) against actual observed_pm25 at time T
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
          pt.fcMs !== null
            ? pt.fcMs
            : pt.obsMs !== null
            ? pt.obsMs + (pt.horizon_hours || 1) * 3600000
            : null;
        if (targetMs !== null) {
          const targetHourKey = Math.round(targetMs / 3600000);
          predByTargetHour.set(targetHourKey, pt.predicted_pm25);
        }
      }
    }

    if (pairs.length === 0) {
      return { count: 0, mae: null, rmse: null, bias: null, pairs: [] };
    }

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
     Chart.js Custom Plugin: Subtle US EPA PM2.5 Reference Thresholds
     ------------------------------------------------------------------------ */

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
        ctx.strokeStyle = line.color || "rgba(148,163,184,0.35)";
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1;
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();

        // Skip colliding labels when scale is compressed
        if (Math.abs(y - lastLabelY) < 20) continue;
        lastLabelY = y;

        const text = line.label;
        const tw = ctx.measureText(text).width;
        const px = chartArea.left + 6;
        const py = y - 10;

        ctx.setLineDash([]);
        ctx.globalAlpha = 0.88;
        ctx.fillStyle = surface;
        ctx.fillRect(px - 3, py - 7, tw + 6, 14);

        ctx.globalAlpha = 0.85;
        ctx.fillStyle = line.color || "#64748b";
        ctx.fillText(text, px, py);
      }

      ctx.restore();
    },
  };

  /* ------------------------------------------------------------------------
     Charts Initialization & Rendering
     ------------------------------------------------------------------------ */

  function chartColors() {
    return {
      text: getCssVar("--ink-secondary") || "#64748b",
      grid: getCssVar("--border-hairline") || "#e2e8f0",
      actual: getCssVar("--series-actual") || "#1e293b",
      forecast: getCssVar("--series-forecast") || "#0284c7",
      compare: getCssVar("--series-compare") || "#ea580c",
      good: getCssVar("--aqi-good") || "#16a34a",
      bad: getCssVar("--aqi-unhealthy") || "#dc2626",
      surface: getCssVar("--bg-surface") || "#ffffff",
      ink: getCssVar("--ink-primary") || "#0f172a",
    };
  }

  function renderMainChart() {
    const canvas = $("forecastChart");
    if (!canvas || typeof Chart === "undefined") return;

    const station = state.selectedStation;
    const fullHistory = state.historyByStation[station] || [];
    const sliced =
      state.chartWindow > 0 && fullHistory.length > state.chartWindow
        ? fullHistory.slice(-state.chartWindow)
        : fullHistory;

    const c = chartColors();
    const chartTitle = $("chartTitle");
    const chartSub = $("chartSubtitle");

    if (state.chartMode === "error") {
      const evalData = computeHorizonAlignedErrors(fullHistory);
      const pairs =
        state.chartWindow > 0 && evalData.pairs.length > state.chartWindow
          ? evalData.pairs.slice(-state.chartWindow)
          : evalData.pairs;

      if (chartTitle) chartTitle.textContent = `Sai số dự báo Realtime — ${station || "--"}`;
      if (chartSub) {
        chartSub.textContent =
          pairs.length > 0
            ? `Độ lệch (Thực tế − Dự báo giờ trước) trên ${evalData.count} mốc khớp chân trời +1h`
            : "Chưa có mốc giờ khớp liên tiếp (+1h). Chọn tần suất 2 giây để bắt từng giờ mô phỏng.";
      }

      const labels = pairs.map((p) => p.label);
      const values = pairs.map((p) => Number(p.residual.toFixed(2)));
      const bgColors = values.map((v) => (v >= 0 ? "rgba(220, 38, 38, 0.72)" : "rgba(2, 132, 199, 0.72)"));

      const config = {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Sai số (Thực tế − Dự báo, µg/m³)",
              data: values,
              backgroundColor: bgColors,
              borderRadius: 5,
              maxBarThickness: 28,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 220 },
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: {
              labels: { color: c.text, font: { family: "Plus Jakarta Sans", weight: "600", size: 12 } },
            },
            tooltip: {
              backgroundColor: c.surface,
              titleColor: c.ink,
              bodyColor: c.ink,
              borderColor: c.grid,
              borderWidth: 1,
              padding: 10,
              callbacks: {
                afterBody(items) {
                  const idx = items[0]?.dataIndex;
                  const p = pairs[idx];
                  if (!p) return "";
                  return `Thực tế: ${p.actual.toFixed(1)} µg/m³\nDự báo: ${p.predicted.toFixed(1)} µg/m³`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } },
            },
            y: {
              grid: { color: c.grid },
              ticks: { color: c.text, font: { family: "JetBrains Mono", size: 11 } },
              title: { display: true, text: "Sai số (µg/m³)", color: c.text, font: { size: 11, weight: "600" } },
            },
          },
        },
      };

      if (state.mainChart) state.mainChart.destroy();
      state.mainChart = new Chart(canvas, config);
      return;
    }

    // Time-Series Mode
    const rec = state.latestByStation[station];
    const horizon = rec?.horizon_hours || 1;
    if (chartTitle) {
      chartTitle.textContent = station
        ? `Diễn biến PM2.5 & Dự báo (+${horizon}h) — ${station}`
        : "Diễn biến PM2.5 & Dự báo (+1h)";
    }
    if (chartSub) {
      const meta = stationMeta(station);
      chartSub.textContent = meta
        ? `${meta.district} · Hiển thị ${sliced.length} mốc quan trắc gần nhất`
        : `Hiển thị ${sliced.length} mốc quan trắc gần nhất`;
    }

    const labels = sliced.map((p) => formatTimeShort(p.observation_time));
    const actualSeries = sliced.map((p) => p.observed_pm25);
    const forecastSeries = sliced.map((p) => p.predicted_pm25);

    const datasets = [
      {
        label: "Quan trắc thực tế",
        data: actualSeries,
        borderColor: c.actual,
        backgroundColor: "transparent",
        borderWidth: 2.4,
        pointRadius: sliced.length > 40 ? 2 : 3.5,
        pointHoverRadius: 6,
        tension: 0.28,
      },
      {
        label: `Mô hình dự báo (+${horizon}h)`,
        data: forecastSeries,
        borderColor: c.forecast,
        backgroundColor: state.theme === "dark" ? "rgba(56, 189, 248, 0.08)" : "rgba(2, 132, 199, 0.08)",
        borderWidth: 2.2,
        borderDash: [5, 4],
        fill: true,
        pointRadius: sliced.length > 40 ? 2 : 3.5,
        pointHoverRadius: 6,
        tension: 0.28,
      },
    ];

    // Optional Compare Station Overlay
    if (state.compareStation && state.compareStation !== station) {
      const cmpHistory = state.historyByStation[state.compareStation] || [];
      const cmpByTime = new Map();
      for (const p of cmpHistory) {
        cmpByTime.set(p.key, p.observed_pm25);
      }
      const cmpValues = sliced.map((p) => (cmpByTime.has(p.key) ? cmpByTime.get(p.key) : null));
      datasets.push({
        label: `So sánh: ${state.compareStation}`,
        data: cmpValues,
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
                if (v === null || v === undefined) return `${ctx.dataset.label}: --`;
                return `${ctx.dataset.label}: ${v.toFixed(2)} µg/m³`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: c.text,
              maxRotation: 0,
              autoSkipPadding: 14,
              font: { family: "JetBrains Mono", size: 11 },
            },
          },
          y: {
            beginAtZero: true,
            suggestedMax: 60,
            grace: "12%",
            grid: { color: c.grid },
            ticks: {
              color: c.text,
              font: { family: "JetBrains Mono", size: 11 },
            },
            title: {
              display: true,
              text: "PM2.5 (µg/m³)",
              color: c.text,
              font: { family: "Plus Jakarta Sans", size: 11, weight: "600" },
            },
          },
        },
      },
    });
  }

  function renderStationCompareChart() {
    const canvas = $("stationCompareChart");
    if (!canvas || typeof Chart === "undefined") return;

    const sorted = [...state.latestForecasts].sort(
      (a, b) => (b.observed_pm25 ?? -1) - (a.observed_pm25 ?? -1)
    );

    const spreadTag = $("compareSpreadTag");
    if (sorted.length >= 2 && spreadTag) {
      const hi = sorted[0].observed_pm25 ?? 0;
      const lo = sorted[sorted.length - 1].observed_pm25 ?? 0;
      spreadTag.textContent = `Biên độ: ${(hi - lo).toFixed(1)} µg/m³`;
    }

    const c = chartColors();
    const labels = sorted.map((r) => r.station);
    const observedVals = sorted.map((r) => r.observed_pm25 ?? 0);
    const predictedVals = sorted.map((r) => r.predicted_pm25 ?? 0);
    const barColors = sorted.map((r) => evaluatePM25(r.observed_pm25).color);

    if (state.compareChart) {
      state.compareChart.data.labels = labels;
      state.compareChart.data.datasets[0].data = observedVals;
      state.compareChart.data.datasets[0].backgroundColor = barColors;
      state.compareChart.data.datasets[1].data = predictedVals;
      state.compareChart.data.datasets[1].backgroundColor =
        state.theme === "dark" ? "rgba(56, 189, 248, 0.36)" : "rgba(2, 132, 199, 0.28)";
      state.compareChart.data.datasets[1].borderColor = c.forecast;
      state.compareChart.options.scales.x.ticks.color = c.text;
      state.compareChart.options.scales.x.grid.color = c.grid;
      state.compareChart.options.scales.y.ticks.color = c.ink;
      state.compareChart.options.plugins.legend.labels.color = c.text;
      state.compareChart.options.plugins.tooltip.backgroundColor = c.surface;
      state.compareChart.options.plugins.tooltip.titleColor = c.ink;
      state.compareChart.options.plugins.tooltip.bodyColor = c.ink;
      state.compareChart.options.plugins.tooltip.borderColor = c.grid;
      state.compareChart.update("none");
      return;
    }

    state.compareChart = new Chart(canvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "PM2.5 Hiện tại",
            data: observedVals,
            backgroundColor: barColors,
            borderRadius: 4,
            barPercentage: 0.72,
          },
          {
            label: "Dự báo (+1h)",
            data: predictedVals,
            backgroundColor:
              state.theme === "dark" ? "rgba(56, 189, 248, 0.36)" : "rgba(2, 132, 199, 0.28)",
            borderColor: c.forecast,
            borderWidth: 1.2,
            borderRadius: 4,
            barPercentage: 0.72,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 220 },
        onClick(_evt, elements) {
          if (!elements.length) return;
          const idx = elements[0].index;
          const target = sorted[idx]?.station;
          if (target) selectStation(target, true);
        },
        plugins: {
          legend: {
            position: "top",
            align: "start",
            labels: {
              usePointStyle: true,
              boxWidth: 8,
              color: c.text,
              font: { family: "Plus Jakarta Sans", weight: "600", size: 11.5 },
            },
          },
          tooltip: {
            backgroundColor: c.surface,
            titleColor: c.ink,
            bodyColor: c.ink,
            borderColor: c.grid,
            borderWidth: 1,
            padding: 10,
            bodyFont: { family: "JetBrains Mono", size: 11.5 },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: c.grid },
            ticks: { color: c.text, font: { family: "JetBrains Mono", size: 10.5 } },
          },
          y: {
            grid: { display: false },
            ticks: { color: c.ink, font: { family: "Plus Jakarta Sans", weight: "600", size: 11 } },
          },
        },
      },
    });
  }

  /* ------------------------------------------------------------------------
     Interactive Leaflet Map of 12 Beijing Monitoring Stations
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

    updateMapTiles();
  }

  function updateMapTiles() {
    if (!state.map || typeof L === "undefined") return;
    if (state.mapTileLayer) return;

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

      const evalObs = evaluatePM25(rec.observed_pm25);
      const isSelected = rec.station === state.selectedStation;
      const radius = isSelected ? 12 : Math.min(13, Math.max(7, 6 + (rec.observed_pm25 ?? 0) / 45));
      const strokeColor = isSelected ? (state.theme === "dark" ? "#ffffff" : "#0f172a") : "#ffffff";

      const popupHtml = `
        <div class="map-popup">
          <div class="map-popup-title">${escapeHtml(rec.station)}</div>
          <div class="map-popup-sub">${escapeHtml(meta.district)}</div>
          <div class="map-popup-metrics">
            <div><small>Hiện tại</small><br><strong>${formatNum(rec.observed_pm25, 1)}</strong> µg/m³</div>
            <div><small>Dự báo +${rec.horizon_hours || 1}h</small><br><strong>${formatNum(rec.predicted_pm25, 1)}</strong> µg/m³</div>
          </div>
          <div style="margin-top:8px;font-size:0.75rem;font-weight:700;color:${evalObs.color}">
            AQI ${evalObs.aqiDisplay || "--"} · ${evalObs.label}
          </div>
        </div>
      `;

      let marker = state.mapMarkers[rec.station];
      if (!marker) {
        marker = L.circleMarker(meta.coords, {
          radius,
          color: strokeColor,
          weight: isSelected ? 3 : 1.8,
          fillColor: evalObs.color,
          fillOpacity: 0.88,
        }).addTo(state.map);

        marker.bindTooltip(`${rec.station}: ${formatNum(rec.observed_pm25, 0)} µg/m³`, {
          direction: "top",
          offset: [0, -8],
        });
        marker.bindPopup(popupHtml);
        marker.on("click", () => selectStation(rec.station, false));
        state.mapMarkers[rec.station] = marker;
      } else {
        marker.setStyle({
          radius,
          color: strokeColor,
          weight: isSelected ? 3 : 1.8,
          fillColor: evalObs.color,
          fillOpacity: isSelected ? 0.96 : 0.85,
        });
        marker.setTooltipContent(`${rec.station}: ${formatNum(rec.observed_pm25, 0)} µg/m³`);
        marker.setPopupContent(popupHtml);
        if (isSelected) marker.bringToFront();
      }

      bounds.push(meta.coords);
    }

    if (!state.mapFittedOnce && bounds.length >= 2) {
      state.map.fitBounds(bounds, { padding: [26, 26] });
      state.mapFittedOnce = true;
    }
  }

  /* ------------------------------------------------------------------------
     UI Section Renderers
     ------------------------------------------------------------------------ */

  function syncStationSelectors() {
    const stations = state.latestForecasts.map((r) => r.station).sort((a, b) => a.localeCompare(b));
    if (!stations.length) return;

    const selectEl = $("stationSelect");
    const compareEl = $("compareSelect");

    if (!state.selectedStation || !stations.includes(state.selectedStation)) {
      const saved = localStorage.getItem(STORAGE_KEYS.station);
      state.selectedStation = saved && stations.includes(saved) ? saved : stations[0];
    }

    const currentSignature = stations.join("|");
    if (selectEl && selectEl.dataset.sig !== currentSignature) {
      selectEl.innerHTML = stations
        .map((st) => {
          const meta = stationMeta(st);
          const suffix = meta ? ` — ${meta.district.split("·")[0].trim()}` : "";
          return `<option value="${escapeHtml(st)}">${escapeHtml(st)}${escapeHtml(suffix)}</option>`;
        })
        .join("");
      selectEl.dataset.sig = currentSignature;
    }
    if (selectEl) selectEl.value = state.selectedStation;

    if (compareEl && compareEl.dataset.sig !== currentSignature) {
      compareEl.innerHTML =
        `<option value="">Không so sánh</option>` +
        stations.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join("");
      compareEl.dataset.sig = currentSignature;
    }
    if (compareEl) compareEl.value = state.compareStation;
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

    // Telemetry strip values
    const firstRec = state.latestForecasts[0];
    const sid = h.source_session_id ?? h.session_id ?? firstRec?.source_session_id ?? state.sessionId;
    const seq = h.last_sequence ?? h.sequence ?? firstRec?.source_sequence ?? state.lastSequence;
    const obsTime = firstRec?.observation_time ?? h.latest_forecast_at;

    $("teleSession").textContent = sid ? String(sid).slice(0, 14) : "--";
    $("teleSequence").textContent = seq !== null && seq !== undefined ? `#${seq}` : "--";
    $("teleBuffer").textContent = `${readyCount} / ${TOTAL_STATIONS}`;
    $("teleObsTime").textContent = formatDateTime(obsTime);

    // Warm-up banner visibility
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
      .filter(
        (r) =>
          (r.observed_pm25 !== null && r.observed_pm25 >= state.threshold) ||
          (r.predicted_pm25 !== null && r.predicted_pm25 >= state.threshold)
      )
      .sort(
        (a, b) =>
          Math.max(b.observed_pm25 ?? 0, b.predicted_pm25 ?? 0) -
          Math.max(a.observed_pm25 ?? 0, a.predicted_pm25 ?? 0)
      );

    $("breachCountTag").textContent = `${breaches.length} vượt ngưỡng`;

    if (!breaches.length) {
      banner.classList.add("hidden");
      return;
    }

    const worst = breaches[0];
    const topNames = breaches
      .slice(0, 4)
      .map((b) => `${b.station} (${formatNum(b.observed_pm25, 0)})`)
      .join(", ");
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

    // 1 & 2. Observed and Forecast KPI Cards
    const obsEval = evaluatePM25(rec?.observed_pm25);
    const fcEval = evaluatePM25(rec?.predicted_pm25);
    const horizon = rec?.horizon_hours || 1;

    $("observedPm25").textContent = rec ? formatNum(rec.observed_pm25, 1) : "--";
    $("predictedPm25").textContent = rec ? formatNum(rec.predicted_pm25, 2) : "--";
    $("forecastCardLabel").textContent = `Dự báo (+${horizon} Giờ)`;

    const obsBadge = $("observedAqiBadge");
    obsBadge.className = `aqi-pill ${obsEval.cls}`;
    obsBadge.textContent = obsEval.label;

    $("observedAqiNum").textContent = `US EPA AQI: ${obsEval.aqiDisplay || "--"}`;
    $("observedTimeShort").textContent = rec?.observation_time ? formatTimeShort(rec.observation_time) : "--";
    const obsMeter = $("observedMeterFill");
    obsMeter.style.width = `${obsEval.meterPct}%`;
    obsMeter.style.backgroundColor = obsEval.color;

    $("forecastAqiNum").textContent = `Dự kiến AQI: ${fcEval.aqiDisplay || "--"} (${fcEval.label})`;
    $("forecastTimeShort").textContent = rec?.forecast_time ? `→ ${formatTimeShort(rec.forecast_time)}` : "--";
    const fcMeter = $("forecastMeterFill");
    fcMeter.style.width = `${fcEval.meterPct}%`;
    fcMeter.style.backgroundColor = fcEval.color;

    // Trend chip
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

    // 3. Live Forecast Accuracy KPI
    const liveEval = computeHorizonAlignedErrors(history);
    $("liveEvalSamples").textContent = `${liveEval.count} mẫu khớp`;
    $("liveMaeValue").textContent = liveEval.mae !== null ? liveEval.mae.toFixed(2) : "--";
    $("liveRmseText").textContent =
      liveEval.rmse !== null ? `RMSE: ${liveEval.rmse.toFixed(2)} µg/m³` : "RMSE: chờ khớp +1h";
    $("liveBiasText").textContent =
      liveEval.bias !== null
        ? `Bias: ${liveEval.bias >= 0 ? "+" : ""}${liveEval.bias.toFixed(1)}`
        : "Đặt polling 2s để khớp";

    // 4. Citywide Network Summary KPI
    const validObs = state.latestForecasts.filter((r) => r.observed_pm25 !== null);
    if (validObs.length) {
      const avg = validObs.reduce((acc, r) => acc + r.observed_pm25, 0) / validObs.length;
      const sorted = [...validObs].sort((a, b) => b.observed_pm25 - a.observed_pm25);
      const peak = sorted[0];
      const cleanest = sorted[sorted.length - 1];
      $("networkAvgPm25").textContent = avg.toFixed(1);
      $("networkPeakText").textContent = `${peak.station} · ${peak.observed_pm25.toFixed(0)}`;
      $("networkBestText").textContent = `${cleanest.station} · ${cleanest.observed_pm25.toFixed(0)}`;
    } else {
      $("networkAvgPm25").textContent = "--";
      $("networkPeakText").textContent = "--";
      $("networkBestText").textContent = "--";
    }

    // Advisory Panel + Session Diagnostics
    const meta = stationMeta(state.selectedStation);
    $("advisoryStationName").textContent = state.selectedStation
      ? meta
        ? `${state.selectedStation} · ${meta.district}`
        : state.selectedStation
      : "--";

    const worstEval = fcEval.level > obsEval.level ? fcEval : obsEval;
    const advPill = $("advisoryLevelPill");
    advPill.className = `aqi-pill ${worstEval.cls}`;
    advPill.textContent = worstEval.label;

    let forecastLeadNote = "";
    if (rec && rec.observed_pm25 !== null && rec.predicted_pm25 !== null) {
      const diff = rec.predicted_pm25 - rec.observed_pm25;
      if (diff >= 10) {
        forecastLeadNote = ` Lưu ý: mô hình dự báo PM2.5 sẽ tăng thêm +${diff.toFixed(1)} µg/m³ trong ${horizon} giờ tới.`;
      } else if (diff <= -10) {
        forecastLeadNote = ` Tín hiệu tích cực: dự báo PM2.5 sẽ giảm ${Math.abs(diff).toFixed(1)} µg/m³ trong ${horizon} giờ tới.`;
      }
    }

    $("advisorySummary").textContent = `${obsEval.summary}${forecastLeadNote}`;
    $("advisoryList").innerHTML = worstEval.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join("");

    // Session Stats for Active Station
    const obsValues = history.map((p) => p.observed_pm25).filter((v) => v !== null);
    $("historyPointsTag").textContent = `${history.length} điểm`;

    if (obsValues.length) {
      const maxV = Math.max(...obsValues);
      const minV = Math.min(...obsValues);
      const avgV = obsValues.reduce((a, b) => a + b, 0) / obsValues.length;
      $("statSessionMax").textContent = `${maxV.toFixed(1)} µg/m³`;
      $("statSessionMin").textContent = `${minV.toFixed(1)} µg/m³`;
      $("statSessionAvg").textContent = `${avgV.toFixed(1)} µg/m³`;
    } else {
      $("statSessionMax").textContent = "--";
      $("statSessionMin").textContent = "--";
      $("statSessionAvg").textContent = "--";
    }

    if (obsValues.length >= 2) {
      const velocity = obsValues[obsValues.length - 1] - obsValues[obsValues.length - 2];
      const sign = velocity > 0 ? "+" : "";
      $("statVelocity").textContent = `${sign}${velocity.toFixed(1)} µg/m³`;
    } else {
      $("statVelocity").textContent = "--";
    }

    if (validObs.length && rec) {
      const sorted = [...validObs].sort((a, b) => b.observed_pm25 - a.observed_pm25);
      const rank = sorted.findIndex((r) => r.station === rec.station) + 1;
      $("statRank").textContent = rank > 0 ? `#${rank} / ${sorted.length} (ô nhiễm)` : "--";
    } else {
      $("statRank").textContent = "--";
    }
  }

  function renderEnvPanel() {
    const panel = $("envPanel");
    const grid = $("envGrid");
    if (!panel || !grid) return;

    const obs = state.latestObservationsByStation[state.selectedStation];
    if (!obs || typeof obs !== "object") {
      panel.classList.add("hidden");
      return;
    }

    const cards = [];
    for (const def of ENV_METRIC_DEFS) {
      let val = null;
      for (const k of def.keys) {
        if (obs[k] !== undefined && obs[k] !== null && obs[k] !== "") {
          val = obs[k];
          break;
        }
      }
      if (val === null) continue;
      const displayVal = def.digits === null ? escapeHtml(String(val)) : formatNum(val, def.digits);
      cards.push(`
        <div class="env-metric">
          <span class="env-metric-label">${escapeHtml(def.label)}</span>
          <span class="env-metric-value">${displayVal}<span class="env-metric-unit">${escapeHtml(def.unit)}</span></span>
        </div>
      `);
    }

    if (!cards.length) {
      panel.classList.add("hidden");
      return;
    }

    $("envStationSub").textContent = `Cảm biến tại ${state.selectedStation} · Đồng bộ từ /api/v1/observations/latest`;
    grid.innerHTML = cards.join("");
    panel.classList.remove("hidden");
  }

  function renderStationTable() {
    const tbody = $("forecastTable");
    if (!tbody) return;

    if (!state.latestForecasts.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Đang chờ đủ 24 giờ dữ liệu để hiển thị dự báo...</td></tr>`;
      return;
    }

    const q = state.searchQuery.trim().toLowerCase();
    let rows = state.latestForecasts.filter((r) => {
      if (!q) return true;
      const meta = stationMeta(r.station);
      const hay = `${r.station} ${meta?.district || ""}`.toLowerCase();
      return hay.includes(q);
    });

    rows.sort((a, b) => {
      const dA = (a.predicted_pm25 ?? 0) - (a.observed_pm25 ?? 0);
      const dB = (b.predicted_pm25 ?? 0) - (b.observed_pm25 ?? 0);
      switch (state.sortBy) {
        case "observed_asc":
          return (a.observed_pm25 ?? Infinity) - (b.observed_pm25 ?? Infinity);
        case "predicted_desc":
          return (b.predicted_pm25 ?? -1) - (a.predicted_pm25 ?? -1);
        case "delta_desc":
          return dB - dA;
        case "name_asc":
          return a.station.localeCompare(b.station);
        case "observed_desc":
        default:
          return (b.observed_pm25 ?? -1) - (a.observed_pm25 ?? -1);
      }
    });

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">Không tìm thấy trạm phù hợp với "${escapeHtml(state.searchQuery)}"</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((r) => {
        const meta = stationMeta(r.station);
        const evalObs = evaluatePM25(r.observed_pm25);
        const diff =
          r.observed_pm25 !== null && r.predicted_pm25 !== null ? r.predicted_pm25 - r.observed_pm25 : null;
        const deltaClass =
          diff === null ? "trend-flat" : diff > 1 ? "trend-up" : diff < -1 ? "trend-down" : "trend-flat";
        const deltaText =
          diff === null ? "--" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)}`;
        const selectedCls = r.station === state.selectedStation ? "is-selected" : "";

        return `
          <tr class="${selectedCls}" data-station="${escapeHtml(r.station)}">
            <td>
              <div class="station-cell">
                <span class="station-name">${escapeHtml(r.station)}</span>
                <span class="station-district">${escapeHtml(meta?.district || "Beijing Multi-Site")}</span>
              </div>
            </td>
            <td class="num"><strong>${formatNum(r.observed_pm25, 1)}</strong></td>
            <td class="num">${formatNum(r.predicted_pm25, 2)}</td>
            <td class="num"><span class="trend-chip ${deltaClass}">${deltaText}</span></td>
            <td class="num">${evalObs.aqiDisplay || "--"}</td>
            <td><span class="aqi-pill ${evalObs.cls}">${evalObs.label}</span></td>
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
    loadedTag.textContent = loaded ? "Đã nạp Artifact" : "Đang tải";
    loadedTag.className = loaded ? "aqi-pill aqi-good" : "subtle-tag";

    const version = m.model_version ?? m.version ?? firstRec?.model_version ?? "rf-ensemble-v1";
    $("modelVersion").textContent = String(version);

    const modelType = m.model_type ?? m.model_name ?? m.algorithm ?? m.best_model;
    if (modelType) $("modelType").textContent = String(modelType);

    const horizon = toNumber(m.horizon_hours ?? firstRec?.horizon_hours) ?? 1;
    $("modelHorizon").textContent = `+${horizon} giờ (Lookback 24h)`;

    const mae = toNumber(metrics.mae ?? metrics.test_mae ?? metrics.MAE);
    const rmse = toNumber(metrics.rmse ?? metrics.test_rmse ?? metrics.RMSE);
    const r2 = toNumber(metrics.r2 ?? metrics.test_r2 ?? metrics.R2);

    $("modelMae").textContent = mae !== null ? `${mae.toFixed(2)} µg/m³` : "--";
    $("modelRmse").textContent = rmse !== null ? `${rmse.toFixed(2)} µg/m³` : "--";
    $("modelR2").textContent = r2 !== null ? r2.toFixed(4) : "--";

    const baseRmse = toNumber(metrics.baseline_rmse ?? m.baseline?.rmse);
    if (baseRmse !== null && rmse !== null && baseRmse > 0) {
      const gain = ((baseRmse - rmse) / baseRmse) * 100;
      $("modelBaselineLift").textContent = `Giảm ${gain.toFixed(1)}% RMSE`;
      $("modelBaselineRow").classList.remove("hidden");
    }

    const trainRange = m.train_range ?? m.training_period;
    if (trainRange) {
      $("modelTrainRange").textContent =
        typeof trainRange === "object"
          ? `${trainRange.start || ""} → ${trainRange.end || ""}`
          : String(trainRange);
      $("modelTrainRangeRow").classList.remove("hidden");
    }

    const featCount =
      toNumber(m.feature_count) ?? (Array.isArray(m.feature_columns) ? m.feature_columns.length : null);
    if (featCount !== null) {
      $("modelFeaturesCount").textContent = `${featCount} đặc trưng`;
      $("modelFeaturesRow").classList.remove("hidden");
    }
  }

  function renderAqiDistribution() {
    const bar = $("aqiDistBar");
    const chips = $("aqiDistChips");
    const summary = $("aqiDistSummary");
    if (!bar || !chips) return;

    const counts = new Map();
    for (const bp of EPA_BREAKPOINTS) {
      counts.set(bp.level, { label: bp.label, color: getCssVar(bp.cssVar), count: 0 });
    }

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
      .map(
        (b) =>
          `<div class="aqi-dist-seg" style="flex:${b.count};background:${b.color}" title="${escapeHtml(b.label)}: ${b.count} trạm"></div>`
      )
      .join("");

    chips.innerHTML = activeBuckets
      .map(
        (b) =>
          `<span class="aqi-dist-chip"><i style="background:${b.color}"></i>${escapeHtml(b.label)}: <strong>${b.count}</strong></span>`
      )
      .join("");
  }

  function renderAll(connectedOk = true) {
    syncStationSelectors();
    renderTopTelemetry(connectedOk);
    renderAlertBanner();
    renderKpisAndAdvisory();
    renderEnvPanel();
    renderMainChart();
    renderStationCompareChart();
    renderMapMarkers();
    renderStationTable();
    renderModelMetadata();
    renderAqiDistribution();
  }

  /* ------------------------------------------------------------------------
     Interactive Actions
     ------------------------------------------------------------------------ */

  async function hydrateStationHistoryIfAvailable(station) {
    if (!station || !state.endpoints.stationDetail || state.hydratedStations.has(station)) return;
    state.hydratedStations.add(station);

    const res = await fetchJsonSafe(`/api/v1/forecasts/${encodeURIComponent(station)}`);
    if (!res.ok) {
      if (res.status === 404 || res.status === 405) {
        state.endpoints.stationDetail = false;
      }
      return;
    }

    const d = res.data;
    const arr = Array.isArray(d)
      ? d
      : Array.isArray(d?.history)
      ? d.history
      : Array.isArray(d?.forecasts)
      ? d.forecasts
      : null;

    if (arr && arr.length > 1) {
      for (const item of arr) {
        const rec = normalizeForecastRecord({ station, ...item });
        if (rec) appendStationPoint(rec);
      }
      persistHistory();
      renderKpisAndAdvisory();
      renderMainChart();
    }
  }

  function selectStation(station, panMap = true) {
    if (!station || station === state.selectedStation) return;
    state.selectedStation = station;
    localStorage.setItem(STORAGE_KEYS.station, station);

    const sel = $("stationSelect");
    if (sel) sel.value = station;

    if (panMap && state.map) {
      const meta = stationMeta(station);
      if (meta) {
        state.map.panTo(meta.coords, { animate: true });
        state.mapMarkers[station]?.openPopup();
      }
    }

    renderKpisAndAdvisory();
    renderEnvPanel();
    renderMainChart();
    renderMapMarkers();
    renderStationTable();
    hydrateStationHistoryIfAvailable(station);
  }

  function exportCsv() {
    if (!state.latestForecasts.length) {
      showToast("Chưa có dữ liệu để xuất CSV.");
      return;
    }

    const lines = [];
    lines.push("SECTION,STATION,OBSERVATION_TIME,FORECAST_TIME,OBSERVED_PM25,PREDICTED_PM25,DELTA_1H,US_EPA_AQI,AQI_LEVEL");

    for (const r of state.latestForecasts) {
      const ev = evaluatePM25(r.observed_pm25);
      const delta =
        r.observed_pm25 !== null && r.predicted_pm25 !== null
          ? (r.predicted_pm25 - r.observed_pm25).toFixed(2)
          : "";
      lines.push(
        [
          "SNAPSHOT_12_STATIONS",
          r.station,
          r.observation_time || "",
          r.forecast_time || "",
          r.observed_pm25 ?? "",
          r.predicted_pm25 ?? "",
          delta,
          ev.aqiDisplay || "",
          ev.label,
        ]
          .map((v) => `"${String(v).replaceAll('"', '""')}"`)
          .join(",")
      );
    }

    const activeHistory = state.historyByStation[state.selectedStation] || [];
    for (const p of activeHistory) {
      const ev = evaluatePM25(p.observed_pm25);
      const delta =
        p.observed_pm25 !== null && p.predicted_pm25 !== null
          ? (p.predicted_pm25 - p.observed_pm25).toFixed(2)
          : "";
      lines.push(
        [
          "STATION_HISTORY",
          state.selectedStation,
          p.observation_time || "",
          p.forecast_time || "",
          p.observed_pm25 ?? "",
          p.predicted_pm25 ?? "",
          delta,
          ev.aqiDisplay || "",
          ev.label,
        ]
          .map((v) => `"${String(v).replaceAll('"', '""')}"`)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
    a.href = url;
    a.download = `air-quality-${state.selectedStation || "beijing"}-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Đã xuất tệp báo cáo CSV thành công.");
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem(STORAGE_KEYS.theme, state.theme);

    $("themeIconSun")?.classList.toggle("hidden", state.theme === "dark");
    $("themeIconMoon")?.classList.toggle("hidden", state.theme !== "dark");

    updateMapTiles();
    renderMainChart();
    renderStationCompareChart();
    renderMapMarkers();
    renderAqiDistribution();
  }

  /* ------------------------------------------------------------------------
     Polling Orchestrator
     ------------------------------------------------------------------------ */

  async function pollOnce() {
    if (state.isFetching) return;
    state.isFetching = true;

    try {
      const tasks = [
        fetchJsonSafe("/health"),
        fetchJsonSafe("/api/v1/forecasts/latest"),
        state.endpoints.model && !state.model ? fetchJsonSafe("/api/v1/model") : Promise.resolve(null),
        state.endpoints.observations ? fetchJsonSafe("/api/v1/observations/latest") : Promise.resolve(null),
      ];

      const [healthRes, forecastRes, modelRes, obsRes] = await Promise.all(tasks);

      const connectedOk = Boolean(healthRes?.ok || forecastRes?.ok);

      if (healthRes?.ok && healthRes.data) {
        state.health = healthRes.data;
      }

      if (modelRes) {
        if (modelRes.ok && modelRes.data) {
          state.model = modelRes.data;
        } else if (modelRes.status === 404 || modelRes.status === 405) {
          state.endpoints.model = false;
        }
      }

      if (obsRes) {
        if (obsRes.ok && obsRes.data) {
          state.latestObservationsByStation = normalizeObservationsMap(obsRes.data);
        } else if (obsRes.status === 404 || obsRes.status === 405) {
          state.endpoints.observations = false;
        }
      }

      if (forecastRes?.ok && forecastRes.data) {
        const records = normalizeForecastList(forecastRes.data);

        // Detect session switch -> reset local history cleanly per Project 3 spec
        const incomingSession =
          state.health?.source_session_id ??
          state.health?.session_id ??
          records[0]?.source_session_id ??
          null;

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

      // Optional /api/v1/status fallback if health lacked session metadata
      if (
        state.endpoints.status &&
        connectedOk &&
        !state.sessionId &&
        state.health &&
        state.health.source_session_id === undefined
      ) {
        const stRes = await fetchJsonSafe("/api/v1/status");
        if (stRes.ok && stRes.data) {
          state.health = { ...state.health, ...stRes.data };
        } else if (stRes.status === 404 || stRes.status === 405) {
          state.endpoints.status = false;
        }
      }

      renderAll(connectedOk);

      if (state.selectedStation) {
        hydrateStationHistoryIfAvailable(state.selectedStation);
      }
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

  function bindEvents() {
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

    $("themeToggleBtn")?.addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    $("alertJumpBtn")?.addEventListener("click", (e) => {
      const target = e.currentTarget.dataset.station;
      if (target) {
        selectStation(target, true);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.querySelectorAll("[data-chart-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.chartMode = btn.dataset.chartMode;
        document.querySelectorAll("[data-chart-mode]").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", String(active));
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
      const coords = Object.values(BEIJING_STATIONS).map((s) => s.coords);
      state.map.fitBounds(coords, { padding: [26, 26] });
    });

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
      }
    });
  }

  function init() {
    loadPersistedHistory();

    // Restore user preferences
    const savedTheme = localStorage.getItem(STORAGE_KEYS.theme);
    if (savedTheme === "dark" || savedTheme === "light") {
      state.theme = savedTheme;
    } else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
      state.theme = "dark";
    }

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

    initMap();
    applyTheme(state.theme);
    bindEvents();
    pollOnce();
    schedulePolling();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
