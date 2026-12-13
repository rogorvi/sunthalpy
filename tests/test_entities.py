"""Settings, additional sensors and derived values."""

import copy

from pytest_homeassistant_custom_component.common import (
    async_fire_time_changed,
)

from .conftest import READINGS


async def _setup(hass, entry) -> None:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()


def _state(hass, entity_id: str) -> str:
    return hass.states.get(entity_id).state


async def _set(hass, domain: str, service: str, entity_id: str, **data) -> None:
    await hass.services.async_call(
        domain, service, {"entity_id": entity_id, **data}, blocking=True
    )


async def test_maximum_input_is_kept_apart(hass, api, entry) -> None:
    """The input writes to the device; overriding the device keeps the input."""
    hass.states.async_set("input_number.sunthalpy_maximum_temperature_input", "23.5")
    await _setup(hass, entry)
    wanted = "number.sunthalpy_maximum_temperature_input"
    sent = "number.sunthalpy_maximum_temperature"
    assert _state(hass, wanted) == "23.5"

    await _set(hass, "number", "set_value", wanted, value=24)
    assert _state(hass, sent) == "24.0"
    api.send.assert_called_with("user_sets", "1101", 24.0)

    await _set(hass, "number", "set_value", sent, value=25)
    assert _state(hass, wanted) == "24.0"
    assert _state(hass, sent) == "25.0"


async def test_minimum_pushes_maximum(hass, api, entry) -> None:
    """The minimum always stays below the maximum."""
    await _setup(hass, entry)
    await _set(
        hass, "number", "set_value", "number.sunthalpy_minimum_temperature", value=25
    )
    assert _state(hass, "number.sunthalpy_maximum_temperature") == "25.1"


async def test_sources_and_average(hass, api, entry) -> None:
    """Additional sensors can replace or be averaged with the heat pump's."""
    hass.states.async_set(
        "sensor.living",
        "66.2",
        {"unit_of_measurement": "°F", "friendly_name": "Living"},
    )
    hass.config_entries.async_update_entry(
        entry, options={"extra_indoor_temperature": ["sensor.living"]}
    )
    await _setup(hass, entry)
    shown = "sensor.sunthalpy_selected_indoor_temperature"
    select = "select.sunthalpy_indoor_temperature_source"
    assert _state(hass, shown) == "21.0"

    await _set(hass, "select", "select_option", select, option="Living")
    assert _state(hass, shown) == "19.0"

    await _set(hass, "select", "select_option", select, option="Average of all")
    assert _state(hass, shown) == "20.0"

    hass.states.async_set("sensor.living", "unavailable")
    await hass.async_block_till_done()
    assert _state(hass, shown) == "21.0"


async def test_energy_accumulates(hass, api, entry, freezer) -> None:
    """Power is integrated between polls."""
    await _setup(hass, entry)
    for _ in range(3):
        freezer.tick(60)
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    value = float(_state(hass, "sensor.sunthalpy_electric_energy_used_for_heating"))
    assert 0.02 < value < 0.05


async def test_removed_extra_sensor_leaves_nothing(hass, api, entry) -> None:
    """Taking the extra sensors away also removes what depended on them."""
    hass.states.async_set("sensor.terrace", "70", {"unit_of_measurement": "%"})
    hass.config_entries.async_update_entry(
        entry, options={"extra_outdoor_humidity": ["sensor.terrace"]}
    )
    await _setup(hass, entry)
    assert hass.states.get("sensor.sunthalpy_outdoor_absolute_humidity")

    hass.config_entries.async_update_entry(entry, options={})
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.sunthalpy_outdoor_absolute_humidity") is None
    assert hass.states.get("sensor.sunthalpy_selected_outdoor_humidity") is None


async def test_low_pressure(hass, api, entry, freezer) -> None:
    """The warning starts below 1.0 bar and clears from 1.05."""
    await _setup(hass, entry)
    low = "binary_sensor.sunthalpy_low_circuit_pressure"
    assert _state(hass, low) == "off"

    for pressure, expected in ((0.9, "on"), (1.02, "on"), (1.1, "off"), (1.0, "off")):
        readings = copy.deepcopy(READINGS)
        readings["other_data"]["6"] = pressure
        api.return_value = readings
        freezer.tick(60)
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
        assert _state(hass, low) == expected, pressure
