"""Constants for the Sunthalpy integration."""

from __future__ import annotations

from dataclasses import dataclass
from logging import Logger, getLogger
from typing import Final

from homeassistant.const import Platform

LOGGER: Logger = getLogger(__package__)

DOMAIN: Final = "sunthalpy"
VERSION: Final = "3.0.0"
PLATFORMS: Final = [
    Platform.BINARY_SENSOR,
    Platform.NUMBER,
    Platform.SELECT,
    Platform.SENSOR,
    Platform.SWITCH,
]

FRONTEND_URL: Final = "/sunthalpy_static"
FRONTEND_SCRIPTS: Final = ("sunthalpy-cards.js", "sunthalpy-strategy.js")
# Texts of the dashboard, one file per language in the i18n folder.
TEXTS_URL: Final = "/sunthalpy_i18n"

# Options
CONF_SCAN_INTERVAL: Final = "scan_interval"
DEFAULT_SCAN_INTERVAL_S: Final = 60
MIN_SCAN_INTERVAL_S: Final = 30
MAX_SCAN_INTERVAL_S: Final = 600

# Storage. The key and version are the same as in 2.x so totals carry over.
STORAGE_VERSION: Final = 1
STORAGE_KEY_FMT: Final = "sunthalpy_energy_{entry_id}"

# API
BASE_URL: Final = "https://cliente.sunthalpy.com:12345/api/client"
HTTP_TIMEOUT_S: Final = 10
TOKEN_MAX_AGE_S: Final = 3600

# One "device" in the API per group of addresses.
UUIDS: Final[dict[str, str]] = {
    "user_sets": "0e115d1a-9786-403b-831d-10ec07b7d906",
    "main_data": "be539f06-ed9c-4a84-96c2-0cf2b002ac31",
    "other_data": "5f1b91c4-2311-49eb-804c-7d73e6e7fbcc",
}


@dataclass(frozen=True)
class Point:
    """Where a value lives in the API and which readings are plausible."""

    bucket: str
    address: str
    low: float | None = None
    high: float | None = None
    boolean: bool = False


def _other(address: str, low: float | None = None, high: float | None = None) -> Point:
    return Point("other_data", address, low, high)


POINTS: Final[dict[str, Point]] = {
    # Settings
    "at_home": Point("user_sets", "0000", boolean=True),
    "winter_mode": Point("user_sets", "0100", boolean=True),
    "temperature_min": Point("user_sets", "1100", 17.9, 27.9),
    "temperature_max": Point("user_sets", "1101", 18.0, 28.0),
    # Room
    "indoor_temperature": Point("main_data", "103", 0, 60),
    "indoor_humidity": Point("main_data", "102", 0, 100),
    # Heat pump
    "outdoor_temperature": _other("20", -50, 60),
    "indoor_supply_temperature": _other("1", 0, 90),
    "indoor_return_temperature": _other("2", 0, 90),
    "outdoor_supply_temperature": _other("4", 0, 90),
    "outdoor_return_temperature": _other("5", 0, 90),
    "circuit_pressure": _other("6", 0, 5),
    "dhw_temperature": _other("11", 0, 90),
    "alarm": Point("other_data", "32", boolean=True),
    # The API sometimes reports impossible spikes, hence the upper limits.
    "power_heating": _other("133", 0, 50),
    "power_cooling": _other("134", 0, 50),
    "power_electric": _other("135", 0, 50),
    "cop": _other("136", 0, 10),
    "eer": _other("137", 0, 10),
    "setpoint_dhw": _other("168", 0, 90),
    "setpoint_heating": _other("170", 0, 90),
    "setpoint_cooling": _other("175", 0, 90),
    "compressor_rpm": _other("5002", 0),
    # Only used to work out the operating mode
    "winter_mode_online": Point("other_data", "202", boolean=True),
    "bus_demand_dg1": Point("other_data", "5183", boolean=True),
}

# Below this the water circuit needs refilling. The warning clears a little
# higher, so a reading hovering around the limit does not repeat notifications.
PRESSURE_LOW_BAR: Final = 1.0
PRESSURE_OK_BAR: Final = 1.05

# Gap enforced between the minimum and maximum temperature.
MIN_MAX_SPREAD_C: Final = 0.1

# Hot water (DHW) starts when the return water is this far above the heating
# setpoint, and lasts until it falls back below the second, lower limit. Two
# limits stop a temperature hovering around one from switching the mode.
DHW_RETURN_OFFSET_C: Final = 5.0
DHW_RETURN_OFFSET_END_C: Final = 3.0

# Operating modes
MODE_IDLE: Final = "idle"
MODE_COOLING: Final = "cooling"
MODE_HEATING: Final = "heating"
MODE_DHW: Final = "acs"
MODE_DHW_HEATING_WAITING: Final = "acs_heating_waiting"
MODE_DHW_COOLING_WAITING: Final = "acs_cooling_waiting"
MODE_UNKNOWN: Final = "unknown"

DHW_MODES: Final = frozenset(
    {MODE_DHW, MODE_DHW_HEATING_WAITING, MODE_DHW_COOLING_WAITING}
)
ACTIVE_MODES: Final = frozenset({MODE_HEATING, MODE_COOLING}) | DHW_MODES
MODES: Final = [
    MODE_IDLE,
    MODE_COOLING,
    MODE_HEATING,
    MODE_DHW,
    MODE_DHW_HEATING_WAITING,
    MODE_DHW_COOLING_WAITING,
    MODE_UNKNOWN,
]

# Accumulated totals: storage key -> unique id suffix (unchanged from 2.x)
TOTALS: Final[dict[str, str]] = {
    "thermal_heat_heating": "thermal_heat_heating_mode_total",
    "thermal_heat_acs": "thermal_heat_acs_total",
    "thermal_cool_cooling": "thermal_cool_cooling_mode_total",
    "electric_total": "electric_total_total",
    "electric_heating": "electric_heating_total",
    "electric_cooling": "electric_cooling_total",
    "electric_acs": "electric_acs_total",
    "runtime_hours": "runtime_total",
}

# Entities of 2.x that no longer exist. Daily values now come from Home
# Assistant's statistics of the totals.
OBSOLETE: Final[dict[str, tuple[str, ...]]] = {
    "sensor": (
        *(f"{suffix.removesuffix('_total')}_daily" for suffix in TOTALS.values()),
        "thermal_heat_total_daily",
        "thermal_heat_total_total",
        "thermal_cool_total_daily",
        "thermal_cool_total_total",
        "bus_demand_dhw",
        "bus_demand_dg1",
        "bus_program",
        "bus_pump_on",
    ),
    "binary_sensor": ("ngrok_online", "summer_mode_online", "winter_mode_online"),
}

# Additional sensors
SOURCE_SUNTHALPY: Final = "sunthalpy"
SOURCE_AVERAGE: Final = "average"

# Quantity -> the Sunthalpy value for it, if the heat pump measures it.
QUANTITIES: Final[dict[str, str | None]] = {
    "indoor_temperature": "indoor_temperature",
    "indoor_humidity": "indoor_humidity",
    "outdoor_temperature": "outdoor_temperature",
    "outdoor_humidity": None,
}


def extra_option(quantity: str) -> str:
    """Return the options key listing the extra sensors of a quantity."""
    return f"extra_{quantity}"
