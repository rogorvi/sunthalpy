// Dashboard strategy for Sunthalpy. Custom cards are in sunthalpy-cards.js.
//
// Settings > Dashboards > Add dashboard > Sunthalpy, or put this in the raw
// configuration editor of an empty dashboard:
//   strategy:
//     type: custom:sunthalpy
//     extra_controls:        # optional: your own entities under "Controls"
//       - input_select.ventilador

import { fill, loadTexts } from "./sunthalpy-i18n.js";

const PLATFORM = "sunthalpy";
const SETUP_PATH = "/config/integrations/integration/sunthalpy";

const COLORS = {
  heating: "deep-orange",
  cooling: "blue",
  dhw: "red",
  total: "green",
};

// Entity ids of one Sunthalpy device, by translation key.
function collect(hass, deviceId) {
  const ids = {};
  for (const entry of Object.values(hass.entities)) {
    if (entry.platform !== PLATFORM || !entry.device_id) continue;
    deviceId = deviceId || entry.device_id;
    if (entry.device_id === deviceId) ids[entry.translation_key] = entry.entity_id;
  }
  return { ids, deviceId };
}

// Cards for entities that do not exist (or are disabled) are left out.
const entry = (entity, name, extra = {}) =>
  entity ? { entity, name, ...extra } : null;

const present = (items) => items.filter(Boolean);

const section = (cards, extra = {}) => ({
  type: "grid",
  cards: present(cards),
  ...extra,
});

const heading = (text, badges) => ({
  type: "heading",
  heading: text,
  ...(badges ? { badges: present(badges) } : {}),
});

const subheading = (text) => ({
  type: "heading",
  heading: text,
  heading_style: "subtitle",
});

const markdown = (content, extra = {}) => ({
  type: "markdown",
  content,
  text_only: true,
  ...extra,
});

const tile = (entity, name, extra = {}) =>
  entity && { type: "tile", entity, name, ...extra };

const stepper = {
  features: [{ type: "numeric-input", style: "buttons" }],
  grid_options: { columns: 12 },
};

const toggle = {
  features: [{ type: "toggle" }],
  features_position: "inline",
  grid_options: { columns: 12 },
};

const when = (card, entity, state) =>
  card && entity
    ? { ...card, visibility: [{ condition: "state", entity, state }] }
    : null;

const list = (title, rows) => {
  const entities = present(rows);
  return entities.length
    ? { type: "entities", title, show_header_toggle: false, entities }
    : null;
};

const history = (title, hours, rows) => {
  const entities = present(rows);
  return entities.length
    ? {
        type: "history-graph",
        title,
        hours_to_show: hours,
        entities,
        grid_options: { columns: "full" },
      }
    : null;
};

const statistics = (title, rows, extra) => {
  const entities = present(rows);
  return entities.length
    ? {
        type: "statistics-graph",
        title,
        entities,
        grid_options: { columns: "full" },
        ...extra,
      }
    : null;
};

const bars = (title, rows, period, days) =>
  statistics(title, rows, {
    chart_type: "bar-stack",
    stat_types: ["change"],
    period,
    days_to_show: days,
    hide_legend: present(rows).length === 1,
  });

const today = (entity, name) =>
  entity && {
    type: "statistic",
    entity,
    name,
    stat_type: "change",
    period: { calendar: { period: "day" } },
    grid_options: { columns: 6, rows: 2 },
  };

// Explanations follow the "Show explanations" switch.
const explainer = (ids) => (content) =>
  markdown(
    content,
    ids.show_explanations
      ? {
          visibility: [
            { condition: "state", entity: ids.show_explanations, state_not: "off" },
          ],
        }
      : {},
  );

const helpBadge = (ids) =>
  ids.show_explanations && {
    type: "entity",
    entity: ids.show_explanations,
    icon: "mdi:help-circle-outline",
    color: "state",
    show_state: false,
    tap_action: { action: "toggle" },
  };

const drierOutside = (ids, t) => {
  const inside = ids.indoor_absolute_humidity;
  const outside = ids.outdoor_absolute_humidity;
  if (!inside || !outside) return null;
  return markdown(`{% set i = states('${inside}')|float(none) %}{% set o = states('${outside}')|float(none) %}
{% if i is not none and o is not none %}{% if o < i %}<ha-icon icon="mdi:window-open-variant"></ha-icon> ${t.air_drier}{% else %}<ha-icon icon="mdi:window-closed-variant"></ha-icon> ${t.air_humid}{% endif %}{% endif %}`);
};

function overview(ids, config, help, deviceId, t) {
  const own = config.extra_controls || [];
  const now = section([
    heading(undefined, [
      entry(ids.aerothermal_state, undefined, {
        type: "entity",
        show_icon: true,
        state_content: ["state", "last_changed"],
      }),
      ids.alarm && {
        type: "entity",
        entity: ids.alarm,
        color: "red",
        visibility: [{ condition: "state", entity: ids.alarm, state: "on" }],
      },
      helpBadge(ids),
    ]),
    when(
      tile(ids.circuit_pressure, t.low_circuit_pressure, {
        color: "red",
        icon: "mdi:gauge-low",
        grid_options: { columns: 12 },
      }),
      ids.low_circuit_pressure,
      "on",
    ),
    tile(ids.at_home, t.at_home, toggle),
    tile(ids.winter_mode, t.winter_mode, toggle),
    // Minimum and maximum side by side.
    tile(ids.temperature_min, t.minimum, { ...stepper, grid_options: { columns: 6 } }),
    tile(ids.temperature_max_input, t.maximum, { ...stepper, grid_options: { columns: 6 } }),
    own.length ? list(undefined, own) : null,
    help(fill(t.maximum_help, { link: `[${t.device_page}](/config/devices/device/${deviceId})` })),
  ]);

  const conditions = section([
    tile(ids.indoor_absolute_humidity, t.indoor_moisture),
    tile(ids.outdoor_absolute_humidity, t.outdoor_moisture),
    tile(ids.indoor_dew_point, t.dew_point),
    tile(ids.dhw_temperature, t.hot_water_tank),
    when(tile(ids.indoor_supply_temperature, t.cooling_supply), ids.winter_mode, "off"),
    drierOutside(ids, t),
    help(`${t.conditions_help} ${t.hide_help}`),
  ]);

  const recent = section(
    [
      {
        type: "custom:sunthalpy-history-card",
        title: t.comfort_title,
        entities: {
          indoor: ids.selected_indoor_temperature,
          outdoor: ids.selected_outdoor_temperature,
          humidity: ids.selected_indoor_humidity,
          max: ids.temperature_max,
          min: ids.temperature_min,
          cop: ids.cop,
          eer: ids.eer,
          mode: ids.aerothermal_state,
        },
      },
      help(t.history_help),
    ],
    { column_span: 2 },
  );

  return {
    title: t.overview,
    path: "overview",
    icon: "mdi:home-thermometer",
    type: "sections",
    max_columns: 2,
    sections: [now, conditions, recent],
  };
}

// Heat delivered divided by electricity used.
const efficiency = (ids, t) => {
  const rows = [
    [t.heating_cop, ids.thermal_heat_heating_mode_total, ids.electric_heating_total, COLORS.heating],
    [t.hot_water_cop, ids.thermal_heat_acs_total, ids.electric_acs_total, COLORS.dhw],
    [t.cooling_eer, ids.thermal_cool_cooling_mode_total, ids.electric_cooling_total, COLORS.cooling],
  ]
    .filter(([, delivered, used]) => delivered && used)
    .map(([name, delivered, used, color]) => ({
      name,
      delivered,
      used,
      color: `var(--${color}-color)`,
    }));
  return rows.length
    ? { type: "custom:sunthalpy-efficiency-card", title: t.efficiency_title, rows }
    : null;
};

function energy(ids, help, t) {
  const electric = [
    entry(ids.electric_heating_total, t.heating, { color: COLORS.heating }),
    entry(ids.electric_cooling_total, t.cooling, { color: COLORS.cooling }),
    entry(ids.electric_acs_total, t.hot_water, { color: COLORS.dhw }),
  ];
  const thermal = [
    entry(ids.thermal_heat_heating_mode_total, t.heating, { color: COLORS.heating }),
    entry(ids.thermal_cool_cooling_mode_total, t.cooling, { color: COLORS.cooling }),
    entry(ids.thermal_heat_acs_total, t.hot_water, { color: COLORS.dhw }),
  ];
  const running = [entry(ids.runtime_total, t.running, { color: COLORS.total })];
  // The same three graphs for both periods, side by side.
  const graphs = (period, days) => [
    bars(t[`electricity_per_${period}`], electric, period, days),
    bars(t[`delivered_per_${period}`], thermal, period, days),
    bars(t[`hours_per_${period}`], running, period, days),
  ];
  const day = [
    // Electricity is always in the right-hand column.
    today(ids.runtime_total, t.running),
    today(ids.electric_total_total, t.electricity),
    today(ids.thermal_heat_heating_mode_total, t.heating),
    today(ids.electric_heating_total, t.heating_electricity),
    today(ids.thermal_cool_cooling_mode_total, t.cooling),
    today(ids.electric_cooling_total, t.cooling_electricity),
    today(ids.thermal_heat_acs_total, t.hot_water),
    today(ids.electric_acs_total, t.hot_water_electricity),
  ];
  return {
    title: t.energy,
    path: "energy",
    icon: "mdi:lightning-bolt",
    type: "sections",
    max_columns: 2,
    sections: [
      section([heading(t.today, [helpBadge(ids)]), ...day]),
      section([heading(t.efficiency), efficiency(ids, t)]),
      section([
        heading(t.last_30_days),
        ...graphs("day", 30),
        help(`${fill(t.energy_help, { link: `[${t.energy_dashboard}](/config/energy)` })} ${t.hide_help}`),
      ]),
      section([heading(t.long_term), ...graphs("month", 365)]),
    ],
  };
}

function details(ids, help, t) {
  const rows = (pairs) => pairs.map(([key, name]) => entry(ids[key], t[name]));
  return {
    title: t.details,
    path: "details",
    icon: "mdi:format-list-bulleted",
    type: "sections",
    max_columns: 3,
    sections: [
      section([
        heading(t.heat_pump, [helpBadge(ids)]),
        list(t.state, rows([
          ["aerothermal_state", "mode"],
          ["running", "running"],
          ["alarm", "alarm"],
          ["compressor_rpm", "compressor"],
          ["circuit_pressure", "circuit_pressure"],
          ["low_circuit_pressure", "low_pressure"],
        ])),
        help(`${t.low_pressure_help} ${t.hide_help}`),
        list(t.setpoints, rows([
          ["setpoint_heating", "heating"],
          ["setpoint_cooling", "cooling"],
          ["setpoint_dhw", "hot_water"],
        ])),
      ]),
      section([
        heading(t.temperatures),
        list(t.water_circuits, rows([
          ["indoor_supply_temperature", "indoor_supply"],
          ["indoor_return_temperature", "indoor_return"],
          ["outdoor_supply_temperature", "outdoor_supply"],
          ["outdoor_return_temperature", "outdoor_return"],
          ["dhw_temperature", "hot_water_tank"],
        ])),
        list(t.heat_pump_sensors, rows([
          ["indoor_temperature", "indoor"],
          ["indoor_humidity", "indoor_humidity"],
          ["outdoor_temperature", "outdoor"],
        ])),
      ]),
      section([
        heading(t.power),
        list(t.now, rows([
          ["power_electric", "electricity"],
          ["power_heating", "heating"],
          ["power_cooling", "cooling"],
          ["cop", "cop"],
          ["eer", "eer"],
        ])),
        list(t.since_installation, rows([
          ["electric_total_total", "electricity"],
          ["runtime_total", "time_running"],
        ])),
      ]),
      section(
        [
          heading(t.maintenance),
          ids.circuit_pressure && {
            type: "custom:sunthalpy-pressure-card",
            title: t.operation_title,
            entities: {
              mode: ids.aerothermal_state,
              pressure: ids.circuit_pressure,
              heating: ids.thermal_heat_heating_mode_total,
              dhw: ids.thermal_heat_acs_total,
              cooling: ids.thermal_cool_cooling_mode_total,
            },
          },
          help(t.operation_help),
        ],
        { column_span: 3 },
      ),
    ],
  };
}

function sensors(hass, ids, help, t) {
  const graph = (title, quantity, builtin) => {
    const selected = ids[`selected_${quantity}`];
    const extras = hass.states[selected]?.attributes.extra_sensors || [];
    return history(title, 48, [
      entry(ids[builtin], "Sunthalpy"),
      ...extras,
      // Only worth a line of its own when there is something to choose.
      extras.length ? entry(selected, t.shown) : null,
    ]);
  };
  const selects = list(t.shown_on_dashboard, [
    entry(ids.indoor_temperature_source, t.indoor_temperature),
    entry(ids.indoor_humidity_source, t.indoor_humidity),
    entry(ids.outdoor_temperature_source, t.outdoor_temperature),
    entry(ids.outdoor_humidity_source, t.outdoor_humidity),
  ]);
  return {
    title: t.sensors,
    path: "sensors",
    icon: "mdi:thermometer-lines",
    type: "sections",
    max_columns: 2,
    sections: [
      section([
        heading(t.your_sensors, [helpBadge(ids)]),
        selects,
        markdown(fill(t.manage_sensors, { link: `[${t.add_remove_sensors}](${SETUP_PATH})` })),
        help(`${t.sensors_help} ${t.hide_help}`),
      ]),
      section([
        heading(t.last_48_hours),
        graph(t.indoor_temperature, "indoor_temperature", "indoor_temperature"),
        graph(t.indoor_humidity, "indoor_humidity", "indoor_humidity"),
        graph(t.outdoor_temperature, "outdoor_temperature", "outdoor_temperature"),
        graph(t.outdoor_humidity, "outdoor_humidity"),
      ]),
    ],
  };
}

class SunthalpyDashboard extends HTMLElement {
  static noEditor = true;

  static async generate(config, hass) {
    const { ids, deviceId } = collect(hass, config.device_id);
    const t = await loadTexts(hass.locale?.language || hass.language);
    if (!Object.keys(ids).length) {
      return {
        title: "Sunthalpy",
        views: [
          {
            title: "Sunthalpy",
            cards: [markdown(fill(t.setup_first, { link: `[${t.integration}](${SETUP_PATH})` }))],
          },
        ],
      };
    }
    const help = explainer(ids);
    return {
      title: "Sunthalpy",
      views: [
        overview(ids, config, help, deviceId, t),
        energy(ids, help, t),
        details(ids, help, t),
        sensors(hass, ids, help, t),
      ],
    };
  }
}

const TAG = "ll-strategy-dashboard-sunthalpy";
if (!customElements.get(TAG)) {
  customElements.define(TAG, SunthalpyDashboard);
  window.customStrategies = window.customStrategies || [];
  window.customStrategies.push({
    type: "sunthalpy",
    strategyType: "dashboard",
    name: "Sunthalpy",
    description: "Your aerothermal heat pump: comfort, controls and energy.",
  });
}
