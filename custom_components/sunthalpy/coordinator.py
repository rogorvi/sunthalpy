"""Data update coordinator for the Sunthalpy integration."""

from __future__ import annotations

from datetime import timedelta
from math import exp, log
from typing import TYPE_CHECKING, Any

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, UnitOfTemperature
from homeassistant.core import Event, callback
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import (
    DataUpdateCoordinator,
    UpdateFailed,
)
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import TemperatureConverter

from .api import (
    SunthalpyApiAuthenticationError,
    SunthalpyApiClient,
    SunthalpyApiError,
)
from .const import (
    ACTIVE_MODES,
    CONF_SCAN_INTERVAL,
    DEFAULT_SCAN_INTERVAL_S,
    DHW_MODES,
    DHW_RETURN_OFFSET_C,
    DHW_RETURN_OFFSET_END_C,
    DOMAIN,
    LOGGER,
    MIN_MAX_SPREAD_C,
    MODE_COOLING,
    MODE_DHW,
    MODE_DHW_COOLING_WAITING,
    MODE_DHW_HEATING_WAITING,
    MODE_HEATING,
    MODE_IDLE,
    MODE_UNKNOWN,
    POINTS,
    QUANTITIES,
    SOURCE_AVERAGE,
    SOURCE_SUNTHALPY,
    STORAGE_KEY_FMT,
    STORAGE_VERSION,
    TOTALS,
    Point,
    extra_option,
)

if TYPE_CHECKING:
    from datetime import datetime

    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import CALLBACK_TYPE, EventStateChangedData, HomeAssistant

type SunthalpyConfigEntry = ConfigEntry[SunthalpyCoordinator]

SAVE_DELAY_S = 20
TRUTHY = {"1", "true", "on"}


def storage(hass: HomeAssistant, entry_id: str) -> Store[dict[str, Any]]:
    """Return the store holding the totals of a config entry."""
    return Store(hass, STORAGE_VERSION, STORAGE_KEY_FMT.format(entry_id=entry_id))


def parse(value: Any, point: Point) -> float | bool | None:
    """Turn a raw API value into a float or bool, or ``None`` if implausible."""
    if value is None:
        return None
    if point.boolean:
        if isinstance(value, (int, float)):
            return value == 1
        return str(value).strip().lower() in TRUTHY
    try:
        number = float(value)
    except TypeError, ValueError:
        return None
    if (point.low is not None and number < point.low) or (
        point.high is not None and number > point.high
    ):
        LOGGER.debug("Discarding implausible reading %s of %s", number, point)
        return None
    return number


def operating_mode(  # noqa: PLR0911
    values: dict[str, Any],
    hot_water: bool = False,  # noqa: FBT001, FBT002
) -> str:
    """
    Work out what the heat pump is doing.

    ``hot_water`` tells whether it was making hot water at the last reading.
    """
    heat = values.get("power_heating")
    cool = values.get("power_cooling")
    if heat is None or cool is None:
        return MODE_UNKNOWN
    if cool > 0:
        return MODE_COOLING
    if heat <= 0:
        return MODE_IDLE
    returning = values.get("indoor_return_temperature")
    setpoint = values.get("setpoint_heating")
    # The server sometimes leaves values out: then nothing has changed.
    if returning is not None and setpoint is not None:
        offset = DHW_RETURN_OFFSET_END_C if hot_water else DHW_RETURN_OFFSET_C
        hot_water = returning > setpoint + offset
    if not hot_water:
        return MODE_HEATING
    if not values.get("bus_demand_dg1"):
        return MODE_DHW
    # Making hot water while the house is also asking for heating or cooling.
    if values.get("winter_mode_online"):
        return MODE_DHW_HEATING_WAITING
    return MODE_DHW_COOLING_WAITING


def dew_point(temperature: float | None, humidity: float | None) -> float | None:
    """Dew point in °C (Magnus-Tetens approximation)."""
    if temperature is None or humidity is None or not 0 < humidity <= 100:  # noqa: PLR2004
        return None
    gamma = log(humidity / 100) + (17.625 * temperature) / (243.04 + temperature)
    return 243.04 * gamma / (17.625 - gamma)


def absolute_humidity(
    temperature: float | None, humidity: float | None
) -> float | None:
    """Water in the air in g/m³."""
    if temperature is None or humidity is None or not 0 <= humidity <= 100:  # noqa: PLR2004
        return None
    pressure = 6.112 * exp(17.67 * temperature / (temperature + 243.5))
    return pressure * humidity * 2.1674 / (273.15 + temperature)


class SunthalpyCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """
    Poll the API, accumulate energy, and combine the room sensors.

    ``data`` maps the keys of ``POINTS`` (plus ``mode``) to parsed values.
    ``totals`` holds the accumulated kWh and hours.
    """

    config_entry: SunthalpyConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: SunthalpyConfigEntry,
        client: SunthalpyApiClient,
    ) -> None:
        """Initialise the coordinator."""
        self.interval_s: int = int(
            entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL_S)
        )
        super().__init__(
            hass,
            LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=timedelta(seconds=self.interval_s),
        )
        self.client = client
        self.raw: dict[str, dict[str, Any]] = {}
        self.totals: dict[str, float] = dict.fromkeys(TOTALS, 0.0)
        self.selection: dict[str, str] = {}
        self._hot_water = False
        self._store = storage(hass, entry.entry_id)
        self._previous: tuple[datetime, dict[str, float], str] | None = None
        # Written values the API does not report back yet: key -> (value, until)
        self._pending: dict[str, tuple[Any, datetime]] = {}

    async def _async_setup(self) -> None:
        """Restore what was saved before the first refresh."""
        stored = await self._store.async_load() or {}
        self.totals.update(
            {k: float(v) for k, v in stored.get("total", {}).items() if k in TOTALS}
        )
        self.selection = dict(stored.get("selection", {}))

    def _stored_data(self) -> dict[str, Any]:
        return {"total": self.totals, "selection": self.selection}

    async def async_save(self) -> None:
        """Write totals to disk now."""
        await self._store.async_save(self._stored_data())

    async def _async_update_data(self) -> dict[str, Any]:
        try:
            self.raw = await self.client.async_get_data()
        except SunthalpyApiAuthenticationError as err:
            raise ConfigEntryAuthFailed(err) from err
        except SunthalpyApiError as err:
            raise UpdateFailed(err) from err
        if not any(self.raw.values()):
            msg = "Sunthalpy returned no readings"
            raise UpdateFailed(msg)

        now = dt_util.utcnow()
        values = {
            key: parse(self.raw.get(p.bucket, {}).get(p.address), p)
            for key, p in POINTS.items()
        }
        for key, (value, until) in list(self._pending.items()):
            if values[key] == value or now > until:
                del self._pending[key]
            else:
                values[key] = value
        values["mode"] = operating_mode(values, self._hot_water)
        # Without power readings the mode is unknown: keep what we knew.
        if values["mode"] != MODE_UNKNOWN:
            self._hot_water = values["mode"] in DHW_MODES
        self._accumulate(now, values)
        return values

    def _accumulate(self, now: datetime, values: dict[str, Any]) -> None:
        """Integrate power over the time since the previous poll (trapezoidal)."""
        powers = {
            name: values.get(f"power_{name}") or 0.0
            for name in ("heating", "cooling", "electric")
        }
        mode = values["mode"]
        previous, self._previous = self._previous, (now, powers, mode)
        if previous is None:
            return
        then, old_powers, old_mode = previous
        seconds = (now - then).total_seconds()
        # After a long gap we do not know what happened, so count nothing.
        if not 0 < seconds <= self.interval_s * 2:
            return
        hours = seconds / 3600
        energy = {k: (old_powers[k] + powers[k]) / 2 * hours for k in powers}

        add = {"electric_total": energy["electric"]}
        # The interval in which the unit stops still belongs to the old mode.
        worked = mode if mode in ACTIVE_MODES else old_mode
        if worked == MODE_HEATING:
            add["thermal_heat_heating"] = energy["heating"]
            add["electric_heating"] = energy["electric"]
        elif worked == MODE_COOLING:
            add["thermal_cool_cooling"] = energy["cooling"]
            add["electric_cooling"] = energy["electric"]
        elif worked in DHW_MODES:
            add["thermal_heat_acs"] = energy["heating"]
            add["electric_acs"] = energy["electric"]
        if mode in ACTIVE_MODES and old_mode in ACTIVE_MODES:
            add["runtime_hours"] = hours

        if not any(value > 0 for value in add.values()):
            return
        for key, value in add.items():
            self.totals[key] += max(value, 0.0)
        self._store.async_delay_save(self._stored_data, SAVE_DELAY_S)

    # Writing

    async def async_write(self, key: str, value: bool | float) -> None:  # noqa: FBT001
        """Send a setting to the heat pump and show it straight away."""
        point = POINTS[key]
        try:
            await self.client.async_send(point.bucket, point.address, value)
        except SunthalpyApiError as err:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="write_failed"
            ) from err
        # The server takes a while to report the new value.
        until = dt_util.utcnow() + timedelta(seconds=self.interval_s * 2)
        self._pending[key] = (value, until)
        if self.data is not None:
            self.data = {**self.data, key: value}
            self.async_update_listeners()

    async def async_write_temperature(self, key: str, value: float) -> None:
        """Write the minimum or maximum temperature, keeping minimum < maximum."""
        value = round(float(value), 1)
        data = self.data or {}
        if key == "temperature_max":
            other = data.get("temperature_min")
            if other is not None and value <= other:
                await self.async_write(
                    "temperature_min", round(value - MIN_MAX_SPREAD_C, 1)
                )
        else:
            other = data.get("temperature_max")
            if other is not None and value >= other:
                await self.async_write(
                    "temperature_max", round(value + MIN_MAX_SPREAD_C, 1)
                )
        await self.async_write(key, value)

    # Room sensors

    def extras(self, quantity: str) -> list[str]:
        """Return the additional sensors configured for a quantity."""
        return list(self.config_entry.options.get(extra_option(quantity), []))

    def sources(self, quantity: str) -> list[str]:
        """Return everything that can provide a quantity."""
        builtin = [SOURCE_SUNTHALPY] if QUANTITIES[quantity] else []
        return builtin + self.extras(quantity)

    def selected_source(self, quantity: str) -> str | None:
        """Return the chosen source, or the first one if the choice is gone."""
        sources = self.sources(quantity)
        chosen = self.selection.get(quantity)
        if chosen in sources or (chosen == SOURCE_AVERAGE and len(sources) > 1):
            return chosen
        return sources[0] if sources else None

    @callback
    def async_select_source(self, quantity: str, source: str) -> None:
        """Change which sensor provides a quantity."""
        self.selection[quantity] = source
        self._store.async_delay_save(self._stored_data, 1)
        self.async_update_listeners()

    def _read_source(self, quantity: str, source: str) -> float | None:
        if source == SOURCE_SUNTHALPY:
            if not self.last_update_success or self.data is None:
                return None
            return self.data.get(QUANTITIES[quantity])
        state = self.hass.states.get(source)
        if state is None:
            return None
        try:
            value = float(state.state)
        except ValueError:
            return None
        unit = state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
        if quantity.endswith("temperature") and unit not in (
            None,
            UnitOfTemperature.CELSIUS,
        ):
            try:
                value = TemperatureConverter.convert(
                    value, unit, UnitOfTemperature.CELSIUS
                )
            except HomeAssistantError:
                return None
        return value

    def room_value(self, quantity: str) -> float | None:
        """Return the value of the selected source, or the mean of all."""
        source = self.selected_source(quantity)
        if source is None:
            return None
        if source != SOURCE_AVERAGE:
            return self._read_source(quantity, source)
        readings = [self._read_source(quantity, s) for s in self.sources(quantity)]
        usable = [r for r in readings if r is not None]
        return sum(usable) / len(usable) if usable else None

    @callback
    def async_track_extras(self) -> CALLBACK_TYPE | None:
        """Refresh entities as soon as an additional sensor changes."""
        entity_ids = [e for quantity in QUANTITIES for e in self.extras(quantity)]
        if not entity_ids:
            return None

        @callback
        def changed(_: Event[EventStateChangedData]) -> None:
            self.async_update_listeners()

        return async_track_state_change_event(self.hass, entity_ids, changed)
