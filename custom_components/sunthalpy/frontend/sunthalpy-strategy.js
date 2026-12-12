// Dashboard strategy for Sunthalpy. Uses built-in cards only.
//
// Settings > Dashboards > Add dashboard > Sunthalpy, or put this in the raw
// configuration editor of an empty dashboard:
//   strategy:
//     type: custom:sunthalpy
//     extra_controls:        # optional: your own entities under "Controls"
//       - input_select.ventilador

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
  return ids;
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

const trend = { features: [{ type: "trend-graph", hours_to_show: 24 }] };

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
    show_state: false,
    tap_action: { action: "toggle" },
  };

// One sentence about what the heat pump is doing right now.
const statusText = (ids) => {
  const mode = ids.aerothermal_state;
  if (!mode) return null;
  const value = (entity) => (entity ? `states('${entity}')|float(0)` : "0");
  return markdown(`{% set mode = states('${mode}') %}
## {{ state_translated('${mode}') }}
{% if mode == 'cooling' %}Removing **{{ ${value(ids.power_cooling)}|round(1) }} kW** of heat using {{ ${value(ids.power_electric)}|round(2) }} kW of electricity (EER {{ ${value(ids.eer)}|round(1) }}).
{% elif mode in ['heating', 'acs', 'acs_heating_waiting', 'acs_cooling_waiting'] %}Delivering **{{ ${value(ids.power_heating)}|round(1) }} kW** of heat using {{ ${value(ids.power_electric)}|round(2) }} kW of electricity (COP {{ ${value(ids.cop)}|round(1) }}).
{% elif mode == 'idle' %}The compressor is resting.
{% else %}No data from Sunthalpy.
{% endif %}`);
};

const drierOutside = (ids) => {
  const inside = ids.indoor_absolute_humidity;
  const outside = ids.outdoor_absolute_humidity;
  if (!inside || !outside) return null;
  return markdown(`{% set i = states('${inside}')|float(none) %}{% set o = states('${outside}')|float(none) %}
{% if i is not none and o is not none %}{% if o < i %}<ha-icon icon="mdi:window-open-variant"></ha-icon> Outdoor air is **drier**: airing the house lowers indoor humidity.{% else %}<ha-icon icon="mdi:window-closed-variant"></ha-icon> Outdoor air is **more humid**: airing the house raises indoor humidity.{% endif %}{% endif %}`);
};

function overview(ids, config, help) {
  const now = section([
    heading("Now", [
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
    statusText(ids),
    tile(ids.selected_indoor_temperature, "Indoor", trend),
    tile(ids.selected_outdoor_temperature, "Outdoor", trend),
    tile(ids.selected_indoor_humidity, "Indoor humidity"),
    tile(ids.selected_outdoor_humidity, "Outdoor humidity"),
    tile(ids.indoor_absolute_humidity, "Indoor moisture"),
    tile(ids.outdoor_absolute_humidity, "Outdoor moisture"),
    tile(ids.indoor_dew_point, "Dew point"),
    when(tile(ids.setpoint_heating, "Heating setpoint"), ids.winter_mode, "on"),
    when(tile(ids.indoor_supply_temperature, "Cooling supply"), ids.winter_mode, "off"),
    drierOutside(ids),
    help(
      "The **dew point** is the temperature at which the indoor air condenses: a cooling floor should stay above it. **Moisture** (grams of water per m³ of air) can be compared between inside and outside.",
    ),
  ]);

  const controls = section([
    heading("Controls"),
    tile(ids.at_home, "At home", toggle),
    tile(ids.winter_mode, "Winter mode", toggle),
    tile(ids.temperature_max_input, "Maximum temperature", stepper),
    tile(ids.temperature_min, "Minimum temperature", stepper),
    list(undefined, [
      entry(ids.temperature_max, "Sent maximum"),
      ...(config.extra_controls || []),
    ]),
    help(
      "**Maximum temperature** is what you want; changing it sends it to the heat pump. An automation can then change only the value *sent*, for example to store surplus solar energy, and your choice is kept.",
    ),
  ]);

  const day = section([
    heading("Today"),
    today(ids.electric_total_total, "Electricity"),
    today(ids.runtime_total, "Running"),
    today(ids.thermal_heat_heating_mode_total, "Heating"),
    today(ids.thermal_cool_cooling_mode_total, "Cooling"),
    today(ids.thermal_heat_acs_total, "Hot water"),
    tile(ids.dhw_temperature, "Hot water tank", { grid_options: { columns: 6, rows: 2 } }),
  ]);

  const recent = section(
    [
      heading("Last 36 hours"),
      history("Temperatures", 36, [
        entry(ids.selected_indoor_temperature, "Indoor"),
        entry(ids.selected_outdoor_temperature, "Outdoor"),
        entry(ids.temperature_max, "Maximum"),
        entry(ids.temperature_min, "Minimum"),
      ]),
      history("Humidity", 36, [
        entry(ids.selected_indoor_humidity, "Indoor"),
        entry(ids.selected_outdoor_humidity, "Outdoor"),
      ]),
      history("Power", 36, [
        entry(ids.power_electric, "Electricity"),
        entry(ids.power_heating, "Heating"),
        entry(ids.power_cooling, "Cooling"),
      ]),
      history("Efficiency", 36, [entry(ids.cop, "COP"), entry(ids.eer, "EER")]),
    ],
    { column_span: 3 },
  );

  return {
    title: "Overview",
    path: "overview",
    icon: "mdi:home-thermometer",
    type: "sections",
    max_columns: 3,
    sections: [now, controls, day, recent],
  };
}

// Heat delivered divided by electricity used, since installation.
const performance = (ids) => {
  const rows = [
    ["Heating", ids.thermal_heat_heating_mode_total, ids.electric_heating_total],
    ["Hot water", ids.thermal_heat_acs_total, ids.electric_acs_total],
    ["Cooling", ids.thermal_cool_cooling_mode_total, ids.electric_cooling_total],
  ].filter(([, heat, electric]) => heat && electric);
  if (!rows.length) return null;
  const lines = rows.map(
    ([name, heat, electric]) =>
      `| ${name} | {% set e = states('${electric}')|float(0) %}{{ (states('${heat}')|float(0) / e)|round(2) if e > 0 else '–' }} |`,
  );
  return markdown(
    ["| Since installation | Average performance |", "|:--|--:|", ...lines].join("\n"),
    { text_only: false },
  );
};

function energy(ids, help) {
  const electric = [
    entry(ids.electric_heating_total, "Heating", { color: COLORS.heating }),
    entry(ids.electric_cooling_total, "Cooling", { color: COLORS.cooling }),
    entry(ids.electric_acs_total, "Hot water", { color: COLORS.dhw }),
  ];
  const thermal = [
    entry(ids.thermal_heat_heating_mode_total, "Heating", { color: COLORS.heating }),
    entry(ids.thermal_cool_cooling_mode_total, "Cooling", { color: COLORS.cooling }),
    entry(ids.thermal_heat_acs_total, "Hot water", { color: COLORS.dhw }),
  ];
  return {
    title: "Energy",
    path: "energy",
    icon: "mdi:lightning-bolt",
    type: "sections",
    max_columns: 2,
    sections: [
      section([
        heading("Last 30 days", [helpBadge(ids)]),
        bars("Electricity used per day", electric, "day", 30),
        bars("Energy delivered per day", thermal, "day", 30),
        bars(
          "Hours running per day",
          [entry(ids.runtime_total, "Running", { color: COLORS.total })],
          "day",
          30,
        ),
        help(
          "Energy is worked out from the power readings of each update, so it is an estimate. Add **Electric energy** to the [Energy dashboard](/config/energy) to see it with the rest of your home.",
        ),
      ]),
      section([
        heading("Long term"),
        bars("Electricity used per month", electric, "month", 365),
        bars("Energy delivered per month", thermal, "month", 365),
        performance(ids),
      ]),
    ],
  };
}

function details(ids) {
  const rows = (pairs) => pairs.map(([key, name]) => entry(ids[key], name));
  return {
    title: "Details",
    path: "details",
    icon: "mdi:format-list-bulleted",
    type: "sections",
    max_columns: 3,
    sections: [
      section([
        heading("Heat pump", [helpBadge(ids)]),
        list("State", rows([
          ["aerothermal_state", "Mode"],
          ["running", "Running"],
          ["alarm", "Alarm"],
          ["compressor_rpm", "Compressor"],
          ["circuit_pressure", "Circuit pressure"],
        ])),
        list("Setpoints", rows([
          ["setpoint_heating", "Heating"],
          ["setpoint_cooling", "Cooling"],
          ["setpoint_dhw", "Hot water"],
        ])),
      ]),
      section([
        heading("Temperatures"),
        list("Water circuits", rows([
          ["indoor_supply_temperature", "Indoor supply"],
          ["indoor_return_temperature", "Indoor return"],
          ["outdoor_supply_temperature", "Outdoor supply"],
          ["outdoor_return_temperature", "Outdoor return"],
          ["dhw_temperature", "Hot water tank"],
        ])),
        list("Heat pump sensors", rows([
          ["indoor_temperature", "Indoor"],
          ["indoor_humidity", "Indoor humidity"],
          ["outdoor_temperature", "Outdoor"],
        ])),
      ]),
      section([
        heading("Power"),
        list("Now", rows([
          ["power_electric", "Electricity"],
          ["power_heating", "Heating"],
          ["power_cooling", "Cooling"],
          ["cop", "COP"],
          ["eer", "EER"],
        ])),
        list("Since installation", rows([
          ["electric_total_total", "Electricity"],
          ["runtime_total", "Time running"],
        ])),
      ]),
      section(
        [
          heading("Maintenance"),
          history("Last 3 days", 72, [
            entry(ids.aerothermal_state, "Mode"),
            entry(ids.circuit_pressure, "Circuit pressure"),
          ]),
          statistics(
            "Circuit pressure, last 90 days",
            [entry(ids.circuit_pressure, "Pressure")],
            { stat_types: ["min", "mean", "max"], period: "day", days_to_show: 90 },
          ),
        ],
        { column_span: 3 },
      ),
    ],
  };
}

function sensors(hass, ids, help) {
  const graph = (title, quantity, builtin) => {
    const selected = ids[`selected_${quantity}`];
    const extras = hass.states[selected]?.attributes.extra_sensors || [];
    return history(title, 48, [
      entry(ids[builtin], "Sunthalpy"),
      ...extras,
      // Only worth a line of its own when there is something to choose.
      extras.length ? entry(selected, "Shown") : null,
    ]);
  };
  const selects = list("Shown on the dashboard", [
    entry(ids.indoor_temperature_source, "Indoor temperature"),
    entry(ids.indoor_humidity_source, "Indoor humidity"),
    entry(ids.outdoor_temperature_source, "Outdoor temperature"),
    entry(ids.outdoor_humidity_source, "Outdoor humidity"),
  ]);
  return {
    title: "Sensors",
    path: "sensors",
    icon: "mdi:thermometer-lines",
    type: "sections",
    max_columns: 2,
    sections: [
      section([
        heading("Your sensors", [helpBadge(ids)]),
        selects,
        markdown(
          `[Add or remove sensors](${SETUP_PATH}) with the **Configure** button of the integration, then reload this page.`,
        ),
        help(
          "Pick one sensor or **Average of all**. The choice also sets the dew point and the moisture values.",
        ),
      ]),
      section([
        heading("Last 48 hours"),
        graph("Indoor temperature", "indoor_temperature", "indoor_temperature"),
        graph("Indoor humidity", "indoor_humidity", "indoor_humidity"),
        graph("Outdoor temperature", "outdoor_temperature", "outdoor_temperature"),
        graph("Outdoor humidity", "outdoor_humidity"),
      ]),
    ],
  };
}

class SunthalpyDashboard extends HTMLElement {
  static noEditor = true;

  static async generate(config, hass) {
    const ids = collect(hass, config.device_id);
    if (!Object.keys(ids).length) {
      return {
        title: "Sunthalpy",
        views: [
          {
            title: "Sunthalpy",
            cards: [markdown(`Set up the [Sunthalpy integration](${SETUP_PATH}) first.`)],
          },
        ],
      };
    }
    const help = explainer(ids);
    return {
      title: "Sunthalpy",
      views: [
        overview(ids, config, help),
        energy(ids, help),
        details(ids),
        sensors(hass, ids, help),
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
