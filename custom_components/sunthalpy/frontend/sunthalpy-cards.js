// Cards of the Sunthalpy dashboard. Plain SVG, no external libraries.

const DHW_MODES = ["acs", "acs_heating_waiting", "acs_cooling_waiting"];
const REFRESH_MS = 60000;
const HOUR_MS = 3600000;
const RANGES = [
  [12, "12 h"],
  [36, "36 h"],
  [72, "3 days"],
];

// [light, dark] colours, checked for colour-blind separation.
// axis: "t" = °C, "h" = %, "e" = efficiency
const SERIES = [
  { key: "indoor", label: "Indoor", axis: "t", color: ["#eb6834", "#d95926"], width: 2.5 },
  { key: "outdoor", label: "Outdoor", axis: "t", color: ["#eda100", "#c98500"], width: 2.5 },
  { key: "max", label: "Maximum", axis: "t", color: ["#5f6368", "#bdc1c6"], width: 1.5, dash: "7 4" },
  { key: "min", label: "Minimum", axis: "t", color: ["#5f6368", "#bdc1c6"], width: 1.5, dash: "2 3" },
  { key: "humidity", label: "Humidity", axis: "h", color: ["#2a78d6", "#3987e5"], width: 1.5 },
  { key: "cop", label: "COP heating", axis: "e", color: ["#008300", "#008300"], area: true },
  { key: "cop_dhw", label: "COP hot water", axis: "e", color: ["#e87ba4", "#d55181"], area: true },
  { key: "eer", label: "EER cooling", axis: "e", color: ["#4a3aa7", "#9085e9"], area: true },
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
  setConfig(config) {
    if (!config.entities) throw new Error("No entities");
    this._config = config;
    this._hours = config.hours || 36;
    this._data = null;
    this._fetched = 0;
    this._hidden = new Set();
    try {
      this._hidden = new Set(JSON.parse(localStorage.getItem("sunthalpy-hidden")) || []);
    } catch {
      // Storage may be unavailable: everything is shown.
    }
  }

  set hass(hass) {
    const darkBefore = this._hass?.themes?.darkMode;
    this._hass = hass;
    if (!this.shadowRoot) this._build();
    if (Date.now() - this._fetched > REFRESH_MS) this._fetch();
    else if (darkBefore !== hass.themes?.darkMode) this._render();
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
    for (const [hours, label] of RANGES) {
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
    const ids = Object.values(this._config.entities).filter(Boolean);
    let history;
    try {
      history = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
    } catch (error) {
      this.shadowRoot.querySelector(".chart").innerHTML =
        `<div class="empty">History is not available: ${error.message}</div>`;
      return;
    }
    if (hours !== this._hours) return; // another range was picked meanwhile
    const read = (key, convert = numeric) =>
      (history[this._config.entities[key]] || []).map((row) => [
        (row.lc ?? row.lu) * 1000,
        convert(row.s),
      ]);
    const data = {};
    for (const key of ["indoor", "outdoor", "max", "min", "humidity", "eer"]) data[key] = read(key);
    [data.cop, data.cop_dhw] = splitCop(read("cop"), read("mode", (s) => s));
    this._data = data;
    this._span = [start, end];
    this._render();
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
    const available = SERIES.filter((s) => this._config.entities[s.key === "cop_dhw" ? "cop" : s.key]);
    const shown = available.filter((s) => !this._hidden.has(s.key));
    this._shown = shown;
    this._renderLegend(available, dark);

    const width = Math.max(root.querySelector(".plot").clientWidth, 260);
    const height = clamp(Math.round(width * 0.4), 240, 380);
    const left = 34;
    const right = 80;
    const top = 16;
    const bottom = height - 22;
    const [start, end] = this._span;
    const x = (time) => left + ((time - start) / (end - start)) * (width - left - right);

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
        <text x="${width - right + 28}" y="${py + 4}" text-anchor="end">${value("h")}</text>
        <text x="${width}" y="${py + 4}" text-anchor="end">${+value("e").toFixed(1)}</text>`;
    }
    svg += `<text x="${left - 5}" y="6" text-anchor="end">°C</text>
      <text x="${width - right + 28}" y="6" text-anchor="end">%</text>
      <text x="${width}" y="6" text-anchor="end">COP/EER</text>`;

    // Time labels on round local hours.
    const every = [1, 2, 3, 6, 12, 24].find((h) => (width - left - right) / (this._hours / h) >= 55) || 24;
    const mark = new Date(start);
    mark.setMinutes(0, 0, 0);
    mark.setHours(mark.getHours() + 1);
    const locale = this._hass.locale?.language;
    for (; mark.getTime() < end; mark.setHours(mark.getHours() + 1)) {
      if (mark.getHours() % every) continue;
      const label = mark.getHours()
        ? mark.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
        : mark.toLocaleDateString(locale, { day: "numeric", month: "short" });
      svg += `<text x="${x(mark.getTime())}" y="${height - 6}" text-anchor="middle">${label}</text>`;
    }

    // Efficiency areas first, so that lines stay readable on top.
    for (const s of [...shown].sort((a, b) => Boolean(b.area) - Boolean(a.area))) {
      const color = s.color[dark];
      const path = stepPath(data[s.key], x, y(s.axis), start, end, s.area ? bottom : undefined);
      svg += s.area
        ? `<path d="${path}" fill="${color}" fill-opacity="${dark ? 0.55 : 0.4}"/>`
        : `<path d="${path}" fill="none" stroke="${color}" stroke-width="${s.width}"
             stroke-linejoin="round" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""}/>`;
    }
    svg += `<line class="cursor grid" y1="${top}" y2="${bottom}" style="display:none;stroke:var(--primary-text-color)"/>`;
    root.querySelector(".chart").innerHTML =
      `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img"
         aria-label="Temperature, humidity and efficiency over time">${svg}</svg>`;
    this._geometry = { width, left, right, x };
    this._hover();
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
            localStorage.setItem("sunthalpy-hidden", JSON.stringify([...this._hidden]));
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
    const unit = { t: " °C", h: " %", e: "" };
    const rows = this._shown
      .map((s) => [s, at(this._data[s.key], time)?.[1]])
      // Idle efficiency (zero) is noise in the tooltip.
      .filter(([s, value]) => value !== null && value !== undefined && !(s.area && !value))
      .map(([s, value]) => `<div>${s.label}: <b>${+value.toFixed(1)}${unit[s.axis]}</b></div>`);
    const when = new Date(time).toLocaleString(this._hass.locale?.language, {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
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
}

// Heat delivered per unit of electricity, as one bar per use.
class SunthalpyEfficiencyCard extends HTMLElement {
  setConfig(config) {
    if (!config.rows) throw new Error("No rows");
    this._config = config;
    this._last = "";
  }

  set hass(hass) {
    const value = (entity) => numeric(hass.states[entity]?.state);
    const rows = this._config.rows.map((row) => {
      const delivered = value(row.delivered);
      const used = value(row.used);
      return { ...row, delivered, used, ratio: used > 0 && delivered !== null ? delivered / used : null };
    });
    const key = JSON.stringify(rows);
    if (key === this._last) return;
    this._last = key;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const top = Math.max(6, ...rows.map((r) => Math.ceil(r.ratio || 0)));
    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px; }
        .title { font-size: var(--ha-card-header-font-size, 20px); }
        .note, small { color: var(--secondary-text-color); font-size: 12px; }
        .row { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin-top: 16px; align-items: end; }
        .value { font-size: 28px; line-height: 1; }
        .track { grid-column: 1 / -1; height: 10px; border-radius: 4px; background: var(--divider-color); }
        .bar { height: 100%; border-radius: 4px; }
      </style>
      <ha-card>
        <div class="title">${this._config.title}</div>
        <div class="note">kWh delivered for each kWh of electricity, since installation</div>
        ${rows
          .map(
            (r) => `<div class="row">
              <div>${r.name}<br><small>${
                r.ratio === null ? "No data yet" : `${r.delivered.toFixed(1)} kWh from ${r.used.toFixed(1)} kWh`
              }</small></div>
              <div class="value">${r.ratio === null ? "–" : r.ratio.toFixed(1)}</div>
              <div class="track"><div class="bar" style="width:${((r.ratio || 0) / top) * 100}%;background:${r.color}"></div></div>
            </div>`,
          )
          .join("")}
      </ha-card>`;
  }

  getCardSize() {
    return 4;
  }

  getGridOptions() {
    return { columns: "full" };
  }
}

for (const [tag, card] of [
  ["sunthalpy-history-card", SunthalpyHistoryCard],
  ["sunthalpy-efficiency-card", SunthalpyEfficiencyCard],
]) {
  if (!customElements.get(tag)) customElements.define(tag, card);
}
