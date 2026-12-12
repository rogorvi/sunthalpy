// Cards of the Sunthalpy dashboard. Plain SVG, no external libraries.

const DHW_MODES = ["acs", "acs_heating_waiting", "acs_cooling_waiting"];
const REFRESH_MS = 60000;
const HOUR_MS = 3600000;
const RANGES = [
  [12, "12 h"],
  [36, "36 h"],
  [72, "3 days"],
];

// The theme colours of heating, hot water and cooling, as on the Energy view.
const HEATING = "var(--deep-orange-color, #ff6f22)";
const DHW = "var(--red-color, #f44336)";
const COOLING = "var(--blue-color, #2196f3)";

// [light, dark] colours; lines avoid the hues of the efficiency areas.
// axis: "t" = °C, "h" = %, "e" = efficiency (no labels, values in the tooltip)
const SERIES = [
  { key: "indoor", label: "Indoor", axis: "t", color: ["#6a3fb5", "#a98cf0"], width: 2.5 },
  { key: "outdoor", label: "Outdoor", axis: "t", color: ["#00897b", "#26a69a"], width: 2.5 },
  { key: "max", label: "Maximum (sent)", axis: "t", color: ["#5f6368", "#bdc1c6"], width: 1.5, dash: "7 4" },
  { key: "min", label: "Minimum", axis: "t", color: ["#5f6368", "#bdc1c6"], width: 1.5, dash: "2 3" },
  { key: "humidity", label: "Humidity", axis: "h", color: ["#a1662f", "#c8955f"], width: 1.5 },
  { key: "cop", label: "COP heating", axis: "e", color: [HEATING, HEATING], area: true },
  { key: "cop_dhw", label: "COP hot water", axis: "e", color: [DHW, DHW], area: true },
  { key: "eer", label: "EER cooling", axis: "e", color: [COOLING, COOLING], area: true },
];

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const numeric = (state) => {
  const value = Number.parseFloat(state);
  return Number.isFinite(value) ? value : null;
};

// Last point at or before a moment, in a list sorted by time.
const at = (points, time) => {
  let low = 0;
  let high = points.length - 1;
  let found = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (points[middle][0] <= time) {
      found = points[middle];
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
};

// The COP sensor is one number; the operating mode tells what it was for.
function splitCop(cop, mode) {
  const times = [...new Set([...cop, ...mode].map(([t]) => t))].sort((a, b) => a - b);
  const heating = [];
  const water = [];
  for (const time of times) {
    const value = at(cop, time)?.[1] ?? null;
    const isWater = DHW_MODES.includes(at(mode, time)?.[1]);
    heating.push([time, value === null ? null : isWater ? 0 : value]);
    water.push([time, value === null ? null : isWater ? value : 0]);
  }
  return [heating, water];
}

// Path of a step line (or a filled area down to y0). Gaps where there is no value.
function stepPath(points, x, y, start, end, y0) {
  let path = "";
  points.forEach(([time, value], index) => {
    const next = points[index + 1]?.[0] ?? end;
    if (value === null || next <= start) return;
    const from = x(Math.max(time, start)).toFixed(1);
    const to = x(Math.min(next, end)).toFixed(1);
    const height = y(value).toFixed(1);
    if (y0 !== undefined) {
      if (value > 0) path += `M${from} ${y0}V${height}H${to}V${y0}Z`;
      return;
    }
    const joined = index > 0 && points[index - 1][1] !== null && path;
    path += `${joined ? `V${height}` : `M${from} ${height}`}H${to}`;
  });
  return path;
}

class SunthalpyHistoryCard extends HTMLElement {
  _ranges = RANGES;
  _defaultHours = 36;
  _storageKey = "sunthalpy-hidden";

  setConfig(config) {
    if (!config.entities) throw new Error("No entities");
    this._config = config;
    this._hours = config.hours || this._defaultHours;
    this._data = null;
    this._fetched = 0;
    this._hidden = new Set();
    try {
      this._hidden = new Set(JSON.parse(localStorage.getItem(this._storageKey)) || []);
    } catch {
      // Storage may be unavailable: everything is shown.
    }
  }

  set hass(hass) {
    const darkBefore = this._hass?.themes?.darkMode;
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    if (Date.now() - this._fetched > this._refresh()) this._fetch();
    else if (darkBefore !== hass.themes?.darkMode) this._render();
  }

  _refresh() {
    return REFRESH_MS;
  }

  getCardSize() {
    return 8;
  }

  getGridOptions() {
    return { columns: "full" };
  }

  connectedCallback() {
    this._observer = new ResizeObserver(() => this._render());
    this._observer.observe(this);
  }

  disconnectedCallback() {
    this._observer?.disconnect();
  }

  _build() {
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 16px; }
        .head { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: center; }
        .title { font-size: var(--ha-card-header-font-size, 20px); }
        button { font: inherit; color: var(--primary-text-color); background: none; cursor: pointer;
          border: 1px solid var(--divider-color); border-radius: 16px; padding: 4px 10px; }
        .ranges button[aria-pressed="true"] { background: var(--primary-color); border-color: var(--primary-color);
          color: var(--text-primary-color); }
        .plot { position: relative; margin-top: 8px; touch-action: pan-y; }
        svg { display: block; width: 100%; overflow: visible; }
        svg text { fill: var(--secondary-text-color); font-size: 11px; }
        .grid { stroke: var(--divider-color); stroke-width: 1; }
        .tip { position: absolute; top: 4px; display: none; pointer-events: none; white-space: nowrap;
          background: var(--card-background-color); border: 1px solid var(--divider-color);
          border-radius: 8px; padding: 6px 10px; font-size: 12px; z-index: 1; }
        .legend { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .legend button { display: flex; align-items: center; gap: 6px; font-size: 12px; }
        .legend button[aria-pressed="false"] { opacity: 0.45; }
        i { width: 14px; height: 0; border-top: 3px solid; display: inline-block; }
        .empty { padding: 40px 0; text-align: center; color: var(--secondary-text-color); }
      </style>
      <ha-card>
        <div class="head"><div class="title"></div><div class="ranges"></div></div>
        <div class="plot"><div class="chart"></div><div class="tip"></div></div>
        <div class="legend"></div>
      </ha-card>`;
    const ranges = this.shadowRoot.querySelector(".ranges");
    for (const [hours, label] of this._ranges) {
      const button = document.createElement("button");
      button.textContent = label;
      button.dataset.hours = hours;
      button.addEventListener("click", () => {
        this._hours = hours;
        this._data = null;
        this._fetch();
      });
      ranges.append(button);
    }
    const plot = this.shadowRoot.querySelector(".plot");
    plot.addEventListener("pointermove", (event) => this._hover(event));
    plot.addEventListener("pointerdown", (event) => this._hover(event));
    plot.addEventListener("pointerleave", () => this._hover());
  }

  async _fetch() {
    this._fetched = Date.now();
    const hours = this._hours;
    const end = Date.now();
    const start = end - hours * HOUR_MS;
    let data;
    try {
      data = await this._load(start, end);
    } catch (error) {
      this.shadowRoot.querySelector(".chart").innerHTML =
        `<div class="empty">History is not available: ${error.message}</div>`;
      return;
    }
    if (hours !== this._hours) return; // another range was picked meanwhile
    this._data = data;
    this._span = [start, end];
    this._render();
  }

  // Recorded states as {key: [[time, value], ...]}.
  async _history(start, end, keys) {
    const history = await this._hass.callWS({
      type: "history/history_during_period",
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      entity_ids: keys.map((key) => this._config.entities[key]).filter(Boolean),
      minimal_response: true,
      no_attributes: true,
      significant_changes_only: false,
    });
    return (key, convert = numeric) =>
      (history[this._config.entities[key]] || []).map((row) => [
        (row.lc ?? row.lu) * 1000,
        convert(row.s),
      ]);
  }

  async _load(start, end) {
    const read = await this._history(start, end, Object.keys(this._config.entities));
    const data = {};
    for (const key of ["indoor", "outdoor", "max", "min", "humidity", "eer"]) data[key] = read(key);
    [data.cop, data.cop_dhw] = splitCop(read("cop"), read("mode", (s) => s));
    return data;
  }

  _render() {
    if (!this.shadowRoot) return;
    const root = this.shadowRoot;
    root.querySelector(".title").textContent = this._config.title || "History";
    for (const button of root.querySelectorAll(".ranges button")) {
      button.setAttribute("aria-pressed", Number(button.dataset.hours) === this._hours);
    }
    const data = this._data;
    if (!data) return;
    const dark = this._hass.themes?.darkMode ? 1 : 0;
    const available = this._available();
    const shown = available.filter((s) => !this._hidden.has(s.key));
    this._shown = shown;
    this._renderLegend(available, dark);

    const width = Math.max(root.querySelector(".plot").clientWidth, 260);
    const height = clamp(Math.round(width * 0.4), 240, 380);
    const left = 34;
    const right = 30;
    const top = 16;
    const bottom = height - 22;
    const [start, end] = this._span;
    const x = (time) => left + ((time - start) / (end - start)) * (width - left - right);
    const frame = { width, height, left, right, top, bottom, start, end, x };

    let svg = this._draw(data, shown, dark, frame);
    svg += this._timeAxis(frame);
    svg += `<line class="cursor grid" y1="${top}" y2="${bottom}" style="display:none;stroke:var(--primary-text-color)"/>`;
    root.querySelector(".chart").innerHTML =
      `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="${this._label()}">${svg}</svg>`;
    this._geometry = { width, left, right, x };
    this._hover();
  }

  _available() {
    return SERIES.filter((s) => this._config.entities[s.key === "cop_dhw" ? "cop" : s.key]);
  }

  _label() {
    return "Temperature, humidity and efficiency over time";
  }

  _draw(data, shown, dark, { width, left, right, top, bottom, start, end, x }) {
    const limits = (axis, fallback) => {
      const values = shown
        .filter((s) => s.axis === axis)
        .flatMap((s) => data[s.key].map((p) => p[1]))
        .filter((v) => v !== null);
      return values.length ? [Math.min(...values), Math.max(...values)] : fallback;
    };
    const [tLow, tHigh] = limits("t", [10, 30]);
    const step = Math.max(1, Math.ceil((tHigh - tLow + 2) / 4));
    const tMin = Math.floor((tLow - 1) / step) * step;
    // Headroom keeps the efficiency areas below the temperature lines.
    const eMax = Math.max(8, Math.ceil((limits("e", [0, 4])[1] * 1.6) / 4) * 4);
    const scales = {
      t: [tMin, tMin + 4 * step],
      h: [0, 100],
      e: [0, eMax],
    };
    while (scales.t[1] < tHigh) scales.t[1] += step;
    const y = (axis) => (value) => {
      const [low, high] = scales[axis];
      return bottom - ((value - low) / (high - low)) * (bottom - top);
    };

    let svg = "";
    for (let i = 0; i <= 4; i++) {
      const py = bottom - (i / 4) * (bottom - top);
      const value = (axis) => scales[axis][0] + (i / 4) * (scales[axis][1] - scales[axis][0]);
      svg += `<line class="grid" x1="${left}" x2="${width - right}" y1="${py}" y2="${py}"/>
        <text x="${left - 5}" y="${py + 4}" text-anchor="end">${+value("t").toFixed(1)}</text>
        <text x="${width}" y="${py + 4}" text-anchor="end">${value("h")}</text>`;
    }
    svg += `<text x="${left - 5}" y="6" text-anchor="end">°C</text>
      <text x="${width}" y="6" text-anchor="end">%</text>`;

    // Efficiency areas first, so that lines stay readable on top.
    for (const s of [...shown].sort((a, b) => Boolean(b.area) - Boolean(a.area))) {
      const color = s.color[dark];
      const path = stepPath(data[s.key], x, y(s.axis), start, end, s.area ? bottom : undefined);
      svg += s.area
        ? `<path d="${path}" style="fill:${color}" fill-opacity="${dark ? 0.55 : 0.4}"/>`
        : `<path d="${path}" fill="none" style="stroke:${color}" stroke-width="${s.width}"
             stroke-linejoin="round" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""}/>`;
    }
    return svg;
  }

  _timeAxis({ width, height, left, right, start, end, x }) {
    const locale = this._hass.locale?.language;
    const room = width - left - right;
    const day = (date) => date.toLocaleDateString(locale, { day: "numeric", month: "short" });
    const text = (date, label) =>
      `<text x="${x(date.getTime())}" y="${height - 6}" text-anchor="middle">${label}</text>`;
    let svg = "";
    const mark = new Date(start);
    mark.setMinutes(0, 0, 0);

    if (this._hours <= 72) {
      // Round local hours.
      const every = [1, 2, 3, 6, 12, 24].find((h) => room / (this._hours / h) >= 55) || 24;
      mark.setHours(mark.getHours() + 1);
      for (; mark.getTime() < end; mark.setHours(mark.getHours() + 1)) {
        if (mark.getHours() % every) continue;
        svg += text(
          mark,
          mark.getHours() ? mark.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) : day(mark),
        );
      }
      return svg;
    }

    mark.setHours(0);
    mark.setDate(mark.getDate() + 1);
    if (this._hours <= 720) {
      const every = Math.ceil(this._hours / 24 / Math.max(1, Math.floor(room / 60)));
      for (; mark.getTime() < end; mark.setDate(mark.getDate() + every)) svg += text(mark, day(mark));
      return svg;
    }

    const every = Math.ceil(this._hours / 730 / Math.max(1, Math.floor(room / 45)));
    if (mark.getDate() > 1) mark.setMonth(mark.getMonth() + 1, 1);
    for (; mark.getTime() < end; mark.setMonth(mark.getMonth() + every)) {
      svg += text(mark, mark.toLocaleDateString(locale, { month: "short" }));
    }
    return svg;
  }

  _renderLegend(available, dark) {
    const legend = this.shadowRoot.querySelector(".legend");
    legend.replaceChildren(
      ...available.map((s) => {
        const button = document.createElement("button");
        const on = !this._hidden.has(s.key);
        button.setAttribute("aria-pressed", on);
        button.innerHTML = `<i style="border-color:${s.color[dark]};${s.dash ? "border-top-style:dashed" : ""}"></i>${s.label}`;
        button.addEventListener("click", () => {
          if (on) this._hidden.add(s.key);
          else this._hidden.delete(s.key);
          try {
            localStorage.setItem(this._storageKey, JSON.stringify([...this._hidden]));
          } catch {
            // Not remembered, still applied.
          }
          this._render();
        });
        return button;
      }),
    );
  }

  _hover(event) {
    const root = this.shadowRoot;
    const tip = root.querySelector(".tip");
    const cursor = root.querySelector(".cursor");
    if (!this._geometry || !cursor) return;
    const { width, left, right, x } = this._geometry;
    const box = root.querySelector(".chart").getBoundingClientRect();
    const px = event ? ((event.clientX - box.left) / box.width) * width : -1;
    if (px < left || px > width - right) {
      tip.style.display = cursor.style.display = "none";
      return;
    }
    const [start, end] = this._span;
    const time = start + ((px - left) / (width - left - right)) * (end - start);
    const rows = this._rows(time);
    const when = this._when(time);
    tip.innerHTML = `<div>${when}</div>${rows.join("")}`;
    tip.style.display = "block";
    const half = width / 2;
    const scale = box.width / width;
    tip.style.left = px < half ? `${px * scale + 12}px` : "";
    tip.style.right = px < half ? "" : `${(width - px) * scale + 12}px`;
    cursor.setAttribute("x1", x(time));
    cursor.setAttribute("x2", x(time));
    cursor.style.display = "";
  }

  _rows(time) {
    const unit = { t: " °C", h: " %", e: "" };
    return (
      this._shown
        .map((s) => [s, at(this._data[s.key], time)?.[1]])
        // Idle efficiency (zero) is noise in the tooltip.
        .filter(([s, value]) => value !== null && value !== undefined && !(s.area && !value))
        .map(([s, value]) => `<div>${s.label}: <b>${+value.toFixed(1)}${unit[s.axis]}</b></div>`)
    );
  }

  _when(time) {
    return new Date(time).toLocaleString(this._hass.locale?.language, {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}

const PRESSURE_RANGES = [
  [24, "1 day"],
  [72, "3 days"],
  [168, "1 week"],
  [720, "1 month"],
  [2160, "3 months"],
  [4320, "6 months"],
  [8760, "1 year"],
];

const PRESSURE_SERIES = [
  { key: "heating", label: "Heating", color: [HEATING, HEATING] },
  { key: "dhw", label: "Hot water", color: [DHW, DHW] },
  { key: "cooling", label: "Cooling", color: [COOLING, COOLING] },
  { key: "pressure", label: "Circuit pressure", color: ["#212121", "#f1f1f1"] },
];

const useOf = (mode) => {
  if (mode === "heating" || mode === "cooling") return mode;
  return DHW_MODES.includes(mode) ? "dhw" : null;
};

// What the heat pump did, as coloured background, with the circuit pressure.
// Up to a week it is read from history (exact times). Longer ranges use the
// long-term statistics, which Home Assistant never purges: each hour or day is
// split according to the energy delivered for each use.
class SunthalpyPressureCard extends SunthalpyHistoryCard {
  _ranges = PRESSURE_RANGES;
  _defaultHours = 72;
  _storageKey = "sunthalpy-hidden-pressure";

  _exact() {
    return this._hours <= 168;
  }

  _refresh() {
    return this._exact() ? REFRESH_MS : 5 * REFRESH_MS;
  }

  _available() {
    return PRESSURE_SERIES;
  }

  _label() {
    return "Operating mode and circuit pressure over time";
  }

  _load(start, end) {
    return this._exact() ? this._loadHistory(start, end) : this._loadStatistics(start, end);
  }

  async _loadHistory(start, end) {
    const read = await this._history(start, end, ["mode", "pressure"]);
    const modes = read("mode", (state) => state);
    const bands = [];
    modes.forEach(([time, mode], index) => {
      const key = useOf(mode);
      if (key) bands.push({ key, from: Math.max(time, start), to: modes[index + 1]?.[0] ?? end, low: 0, high: 1 });
    });
    return { bands, pressure: read("pressure") };
  }

  async _loadStatistics(start, end) {
    const entities = this._config.entities;
    const uses = ["heating", "dhw", "cooling"].filter((key) => entities[key]);
    const statistics = await this._hass.callWS({
      type: "recorder/statistics_during_period",
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      statistic_ids: [entities.pressure, ...uses.map((key) => entities[key])].filter(Boolean),
      period: this._hours <= 720 ? "hour" : "day",
      types: ["mean", "min", "max", "change"],
    });

    const buckets = new Map();
    for (const key of uses) {
      for (const point of statistics[entities[key]] || []) {
        if (!(point.change > 0)) continue;
        const bucket = buckets.get(point.start) || { to: point.end, energy: [] };
        bucket.energy.push([key, point.change]);
        buckets.set(point.start, bucket);
      }
    }
    const bands = [];
    for (const [from, { to, energy }] of buckets) {
      const total = energy.reduce((sum, [, kwh]) => sum + kwh, 0);
      let low = 0;
      for (const [key, kwh] of energy) {
        bands.push({ key, from, to, low, high: low + kwh / total, kwh });
        low += kwh / total;
      }
    }

    const pressure = [];
    const points = statistics[entities.pressure] || [];
    points.forEach((point, index) => {
      pressure.push([point.start, point.mean, point.min, point.max]);
      // A gap where statistics are missing.
      if (points[index + 1]?.start !== point.end) pressure.push([point.end, null]);
    });
    return { bands, pressure };
  }

  _draw(data, shown, dark, { width, left, right, top, bottom, start, end, x }) {
    const visible = new Set(shown.map((s) => s.key));
    const limit = this._config.limit ?? 1;
    const values = data.pressure.flatMap(([, value, min, max]) => [value, min, max]).filter((v) => v != null);
    const low = Math.floor((Math.min(limit, ...values) - 0.2) * 2) / 2;
    let high = Math.ceil((Math.max(limit + 0.8, ...values) + 0.2) * 2) / 2;
    const step = Math.ceil((high - low) / 2) / 2; // whole half bars
    high = low + 4 * step;
    const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - top);

    let svg = "";
    for (const band of data.bands) {
      if (!visible.has(band.key) || band.to <= start) continue;
      const color = PRESSURE_SERIES.find((s) => s.key === band.key).color[dark];
      const from = x(Math.max(band.from, start));
      const base = bottom - band.low * (bottom - top);
      const height = (band.high - band.low) * (bottom - top);
      svg += `<rect x="${from.toFixed(1)}" y="${(base - height).toFixed(1)}"
        width="${Math.max(x(Math.min(band.to, end)) - from, 0.5).toFixed(1)}" height="${height.toFixed(1)}"
        style="fill:${color}" fill-opacity="${dark ? 0.55 : 0.4}"/>`;
    }
    for (let i = 0; i <= 4; i++) {
      const value = low + i * step;
      svg += `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}"/>
        <text x="${left - 5}" y="${y(value) + 4}" text-anchor="end">${value.toFixed(1)}</text>`;
    }
    svg += `<text x="${left - 5}" y="6" text-anchor="end">bar</text>
      <line x1="${left}" x2="${width - right}" y1="${y(limit)}" y2="${y(limit)}" stroke-width="1.5"
        stroke-dasharray="6 4" style="stroke:var(--error-color, #db4437)"/>`;

    if (visible.has("pressure")) {
      const color = PRESSURE_SERIES.find((s) => s.key === "pressure").color[dark];
      // Lowest to highest of each hour or day, so that a short drop still shows.
      data.pressure.forEach(([time, , min, max], index) => {
        const next = data.pressure[index + 1]?.[0] ?? end;
        if (min == null) return;
        svg += `<rect x="${x(Math.max(time, start)).toFixed(1)}" y="${y(max).toFixed(1)}"
          width="${Math.max(x(next) - x(Math.max(time, start)), 0.5).toFixed(1)}" height="${(y(min) - y(max)).toFixed(1)}"
          style="fill:${color}" fill-opacity="0.25"/>`;
      });
      svg += `<path d="${stepPath(data.pressure, x, y, start, end)}" fill="none" stroke-width="2"
        stroke-linejoin="round" style="stroke:${color}"/>`;
    }
    return svg;
  }

  _rows(time) {
    const shown = new Map(this._shown.map((s) => [s.key, s.label]));
    const rows = this._data.bands
      .filter((band) => shown.has(band.key) && band.from <= time && time < band.to)
      .map((band) =>
        band.kwh === undefined
          ? `<div><b>${shown.get(band.key)}</b></div>`
          : `<div>${shown.get(band.key)}: <b>${band.kwh.toFixed(1)} kWh</b></div>`,
      );
    const point = at(this._data.pressure, time);
    if (shown.has("pressure") && point?.[1] != null) {
      const [, value, min] = point;
      const lowest = min == null ? "" : ` (lowest ${min.toFixed(2)})`;
      rows.push(`<div>Pressure: <b>${value.toFixed(2)} bar</b>${lowest}</div>`);
    }
    return rows;
  }

  _when(time) {
    if (this._hours <= 168) return super._when(time);
    return new Date(time).toLocaleString(this._hass.locale?.language, {
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(this._hours <= 720 ? { hour: "2-digit", minute: "2-digit" } : {}),
    });
  }

  // The arrow of the built-in graphs: the same entities in Home Assistant's history.
  _build() {
    super._build();
    const link = document.createElement("button");
    link.className = "open";
    link.title = "Open in history";
    link.setAttribute("aria-label", link.title);
    link.innerHTML = `<ha-icon icon="mdi:chevron-right"></ha-icon>`;
    link.style.cssText = "border: none; padding: 0; line-height: 0;";
    link.addEventListener("click", () => {
      const query = new URLSearchParams({
        entity_id: `${this._config.entities.mode},${this._config.entities.pressure}`,
        start_date: new Date(Date.now() - this._hours * HOUR_MS).toISOString(),
      });
      history.pushState(null, "", `/history?${query}`);
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    const head = this.shadowRoot.querySelector(".head");
    const title = head.querySelector(".title");
    const top = document.createElement("div");
    top.style.cssText = "display: flex; width: 100%; justify-content: space-between; align-items: center;";
    top.append(title, link);
    head.prepend(top);
  }
}

const PERIODS = [
  ["all", "All time"],
  ["6m", "6 months"],
  ["3m", "3 months"],
  ["30d", "30 days"],
  ["today", "Today"],
];

const monthsAgo = (months) => {
  const date = new Date();
  date.setMonth(date.getMonth() - months);
  date.setHours(0, 0, 0, 0);
  return date;
};

// The window of a period, as Home Assistant's statistics expect it.
const windowOf = (period) => {
  if (period === "today") return { calendar: { period: "day" } };
  if (period === "30d") return { rolling_window: { duration: { days: 30 } } };
  return { fixed_period: { start_time: monthsAgo(period === "3m" ? 3 : 6).toISOString() } };
};

// Below this the ratio says nothing.
const MIN_KWH = 0.05;
const ratio = (delivered, used) =>
  used >= MIN_KWH && delivered !== null && delivered !== undefined ? delivered / used : null;

// Heat delivered per kWh of electricity: one number per use, and its trend.
class SunthalpyEfficiencyCard extends HTMLElement {
  setConfig(config) {
    if (!config.rows) throw new Error("No rows");
    this._config = config;
    this._period = "30d";
    try {
      const saved = localStorage.getItem("sunthalpy-period");
      if (PERIODS.some(([key]) => key === saved)) this._period = saved;
    } catch {
      // Storage may be unavailable.
    }
    this._energy = null; // {period, values: {entity: kWh}}
    this._months = null;
    this._fetched = 0;
    this._last = "";
  }

  set hass(hass) {
    this._hass = hass;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (Date.now() - this._fetched > 5 * REFRESH_MS) this._fetch();
    this._render();
  }

  connectedCallback() {
    this._observer = new ResizeObserver(() => this._render());
    this._observer.observe(this);
  }

  disconnectedCallback() {
    this._observer?.disconnect();
  }

  _ids() {
    return this._config.rows.flatMap((row) => [row.delivered, row.used]);
  }

  async _fetch() {
    this._fetched = Date.now();
    const period = this._period;
    const ids = this._ids();
    try {
      if (period !== "all") {
        const results = await Promise.all(
          ids.map((id) =>
            this._hass.callWS({
              type: "recorder/statistic_during_period",
              statistic_id: id,
              types: ["change"],
              ...windowOf(period),
            }),
          ),
        );
        if (period !== this._period) return;
        this._energy = {
          period,
          values: Object.fromEntries(ids.map((id, i) => [id, results[i]?.change ?? null])),
        };
      }
      const start = monthsAgo(11);
      start.setDate(1);
      this._months = await this._hass.callWS({
        type: "recorder/statistics_during_period",
        start_time: start.toISOString(),
        statistic_ids: ids,
        period: "month",
        types: ["change"],
      });
      this._error = null;
    } catch (error) {
      this._error = error.message;
    }
    this._render();
  }

  _values() {
    if (this._period === "all") {
      // The totals themselves: everything since installation.
      return Object.fromEntries(
        this._ids().map((id) => [id, numeric(this._hass.states[id]?.state)]),
      );
    }
    return this._energy?.period === this._period ? this._energy.values : null;
  }

  _render() {
    if (!this.shadowRoot || !this._hass) return;
    const values = this._values();
    const width = Math.max(this.clientWidth - 32, 260);
    const key = JSON.stringify([this._period, values, this._months, this._error, width]);
    if (key === this._last) return;
    this._last = key;

    const tiles = this._config.rows
      .map((row) => {
        const delivered = values?.[row.delivered] ?? null;
        const used = values?.[row.used] ?? null;
        const result = ratio(delivered, used);
        const detail = !values
          ? "Loading…"
          : result === null
            ? "Not used"
            : `${delivered.toFixed(1)} kWh from ${used.toFixed(1)} kWh`;
        return `<div><div class="name"><i style="background:${row.color}"></i>${row.name}</div>
          <div class="value">${result === null ? "–" : result.toFixed(1)}</div>
          <small>${detail}</small></div>`;
      })
      .join("");

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 16px; }
        .title { font-size: var(--ha-card-header-font-size, 20px); }
        .note, small, .subtitle { color: var(--secondary-text-color); font-size: 12px; }
        .periods { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
        button { font: inherit; font-size: 13px; color: var(--primary-text-color); background: none; cursor: pointer;
          border: 1px solid var(--divider-color); border-radius: 16px; padding: 4px 10px; }
        button[aria-pressed="true"] { background: var(--primary-color); border-color: var(--primary-color);
          color: var(--text-primary-color); }
        .values { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
        .name { display: flex; align-items: center; gap: 6px; font-size: 13px; }
        i { width: 10px; height: 10px; border-radius: 50%; flex: none; }
        .value { font-size: 32px; line-height: 1.4; }
        .subtitle { margin: 16px 0 4px; }
        svg { display: block; width: 100%; overflow: visible; }
        svg text { fill: var(--secondary-text-color); font-size: 11px; }
      </style>
      <ha-card>
        <div class="title">${this._config.title}</div>
        <div class="note">kWh delivered for each kWh of electricity</div>
        <div class="periods">${PERIODS.map(
          ([period, label]) =>
            `<button data-period="${period}" aria-pressed="${period === this._period}">${label}</button>`,
        ).join("")}</div>
        <div class="values">${tiles}</div>
        ${this._error ? `<div class="note">Statistics are not available: ${this._error}</div>` : this._trend(width)}
      </ha-card>`;

    for (const button of this.shadowRoot.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        this._period = button.dataset.period;
        try {
          localStorage.setItem("sunthalpy-period", this._period);
        } catch {
          // Not remembered.
        }
        this._render();
        this._fetch();
      });
    }
  }

  // Efficiency of each month of the last year.
  _trend(width) {
    if (!this._months) return "";
    const energy = (id, start) =>
      this._months[id]?.find((point) => point.start === start)?.change ?? null;
    const months = [
      ...new Set(Object.values(this._months).flatMap((points) => points.map((p) => p.start))),
    ].sort((a, b) => a - b);
    const lines = this._config.rows.map((row) => ({
      ...row,
      values: months.map((m) => ratio(energy(row.delivered, m), energy(row.used, m))),
    }));
    const all = lines.flatMap((line) => line.values).filter((v) => v !== null);
    if (!all.length) return "";
    const height = 140;
    const top = Math.max(4, Math.ceil(Math.max(...all) / 2) * 2);
    const x = (i) => 28 + ((i + 0.5) / months.length) * (width - 28);
    const y = (v) => height - 20 - (Math.min(v, top) / top) * (height - 30);
    const locale = this._hass.locale?.language;
    const label = (m) => new Date(m).toLocaleDateString(locale, { month: "short" });
    let svg = [0, top / 2, top]
      .map(
        (v) => `<line x1="28" x2="${width}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--divider-color)"/>
          <text x="22" y="${y(v) + 4}" text-anchor="end">${v}</text>`,
      )
      .join("");
    svg += months
      .map((m, i) => `<text x="${x(i)}" y="${height - 4}" text-anchor="middle">${label(m)}</text>`)
      .join("");
    for (const line of lines) {
      let path = "";
      let drawing = false;
      line.values.forEach((v, i) => {
        if (v === null) {
          drawing = false;
          return;
        }
        path += `${drawing ? "L" : "M"}${x(i)} ${y(v)}`;
        drawing = true;
        svg += `<circle cx="${x(i)}" cy="${y(v)}" r="4" style="fill:${line.color}"><title>${line.name}, ${label(months[i])}: ${v.toFixed(1)}</title></circle>`;
      });
      svg += `<path d="${path}" fill="none" stroke-width="2" style="stroke:${line.color}"/>`;
    }
    return `<div class="subtitle">By month</div>
      <svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Efficiency by month">${svg}</svg>`;
  }

  getCardSize() {
    return 6;
  }

  getGridOptions() {
    return { columns: "full" };
  }
}

for (const [tag, card] of [
  ["sunthalpy-history-card", SunthalpyHistoryCard],
  ["sunthalpy-pressure-card", SunthalpyPressureCard],
  ["sunthalpy-efficiency-card", SunthalpyEfficiencyCard],
]) {
  if (!customElements.get(tag)) customElements.define(tag, card);
}
