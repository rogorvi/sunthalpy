# Sunthalpy for Home Assistant

Monitor and control your [Sunthalpy](https://sunthalpy.com/) aerothermal
installation in [Home Assistant](https://www.home-assistant.io), with a
ready-made dashboard.

> Not developed or supported by Sunthalpy Engineering, S.L. Provided as is; use
> it at your own risk.

<p align="center">
  <img src="screenshots/01-dashboard_main.png" alt="Dashboard overview: current state, controls, room conditions and history graph" width="49%">
  <img src="screenshots/02-dashboard_energy.png" alt="Dashboard energy view: today, average efficiency and energy per day and month" width="49%">
  <img src="screenshots/03-dashboard_energy.png" alt="Dashboard energy view: today, average efficiency and energy per day and month" width="49%">
</p>

Requires Home Assistant 2026.11 or newer.

Available in English, Arabic, Catalan, Chinese (Simplified), French, German,
Hindi, Japanese, Russian and Spanish.

## Install

1. Open **Settings → Marketplace** (HACS), add `rogorvi/sunthalpy` as a custom
   repository of type *Integration* and download it.
2. Restart Home Assistant.
3. **Settings → Devices & services → Add integration → Sunthalpy**, and sign in
   with your Sunthalpy account.
4. **Settings → Dashboards → Add dashboard → Sunthalpy**, then reload the page
   if it is not listed yet.

## Dashboard

| View | Contents |
| --- | --- |
| Overview | Current state, controls, room conditions and one history graph |
| Energy | Today's energy, average efficiency (all time, 6 or 3 months, 30 days, today), and electricity, energy delivered and hours running per day and month |
| Details | Every reading, setpoints and circuit pressure history |
| Sensors | Which sensor is shown, and all sensors side by side |

The history, efficiency and pressure graphs are cards shipped with the integration;
everything else is built into Home Assistant. To add your own entities under *Controls*, edit the
dashboard's raw configuration:

```yaml
strategy:
  type: custom:sunthalpy
  extra_controls:
    - input_select.ventilador
```

The **?** button hides the explanations.

## Language

The graphs of this integration use a 24-hour clock. Built-in Home Assistant
graphs use the *Time format* of your user profile.

The dashboard follows the language of your user profile. Entity names, and the
*Average of all* option of the sensor selectors, follow the language of the
Home Assistant server. Entity IDs that already exist do not change. A new
installation in another language may get translated entity IDs: check them
before copying the examples below.

## Your own sensors

Press **Configure** on the integration to add indoor and outdoor temperature and
humidity sensors. On the dashboard's *Sensors* view you then pick which one is
shown, or the average of all of them. The result is available as
`sensor.sunthalpy_selected_*`, and also sets the dew point and the moisture
(g/m³) sensors.

The same dialog sets how often Sunthalpy is polled (60 s by default).

## Maximum temperature and solar surplus

| Entity | Meaning |
| --- | --- |
| `number.sunthalpy_maximum_temperature_input` | What **you** want. Changing it sends it to the heat pump. |
| `number.sunthalpy_maximum_temperature` | What the heat pump has. On the device page, under *Configuration*; not on the dashboard. |

An automation can change `number.sunthalpy_maximum_temperature` (for example
while there is surplus solar power) without losing your choice. Have it read the
input, and trigger it on changes of the input too.

## Low circuit pressure

The Details view draws the pressure over what the heat pump was doing, from 8
hours to 1 week.

`binary_sensor.sunthalpy_low_circuit_pressure` turns on below 1.0 bar and off
again from 1.05 bar. To be notified:

```yaml
alias: Sunthalpy low pressure
triggers:
  - trigger: state
    entity_id: binary_sensor.sunthalpy_low_circuit_pressure
    from: "off"
    to: "on"
actions:
  - action: notify.notify
    data:
      message: >
        Heat pump circuit pressure is
        {{ states('sensor.sunthalpy_circuit_pressure') }} bar.
```

## Energy and history

Only totals are recorded: electricity (in total and for heating, cooling and hot
water), thermal energy (heating, cooling, hot water) and runtime. Daily, weekly
or monthly values come from Home Assistant's statistics, for example with the
*Statistic* and *Statistics graph* cards. For the Energy dashboard, add
`sensor.sunthalpy_electric_energy`.

Energy is integrated from the power readings, so it is an estimate.

## Upgrading from 2.x

Update and restart; **do not remove the integration first**. Sensors that stay
keep their entity ID, so their history and statistics continue, and the totals
carry on from where they were. No migration script is needed. Making a Home
Assistant backup before updating is still a good idea.

Then:

- **Automations:** replace `input_number.sunthalpy_maximum_temperature_input`
  with `number.sunthalpy_maximum_temperature_input`. It starts with the old
  helper's value, after which you can delete the helper.
- **Own dashboards and templates:** these entities no longer exist:

  | Removed | Use instead |
  | --- | --- |
  | `sensor.sunthalpy_*_today` | Statistics of the matching total, per day |
  | `sensor.sunthalpy_heating_thermal_energy` | Thermal energy used for heating plus for DHW |
  | `sensor.sunthalpy_cooling_thermal_energy` | `sensor.sunthalpy_thermal_energy_used_for_cooling` |
  | Internal bus sensors (were disabled by default) | **Download diagnostics** on the integration |

- **Statistics of removed sensors:** Home Assistant may list them under
  *Developer tools → Statistics* as having no entity. Their old data is kept
  unless you delete it there.

## Troubleshooting

- A changed password raises a *sign in again* prompt.
- **Download diagnostics** on the integration shows the raw readings (without
  your credentials).
- The Sunthalpy server's certificate is not verified by this integration.
