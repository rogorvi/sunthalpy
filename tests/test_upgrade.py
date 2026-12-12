"""Upgrading from 2.x must keep the history of everything that stays."""

from homeassistant.helpers import entity_registry as er

from custom_components.sunthalpy.const import OBSOLETE, TOTALS


async def test_upgrade_keeps_ids_and_totals(hass, hass_storage, api, entry) -> None:
    """Kept entities keep their entity_id and totals, obsolete ones go."""
    registry = er.async_get(hass)
    old = {
        "sensor": [
            ("electric_total_total", "sunthalpy_electric_energy"),
            ("indoor_temperature", "sunthalpy_indoor_temperature"),
            ("electric_total_daily", "sunthalpy_electric_energy_today"),
            ("thermal_heat_total_total", "sunthalpy_heating_thermal_energy"),
        ],
        "binary_sensor": [("ngrok_online", "sunthalpy_ngrok_online")],
    }
    for platform, entities in old.items():
        for suffix, object_id in entities:
            registry.async_get_or_create(
                platform,
                "sunthalpy",
                f"{entry.entry_id}_{suffix}",
                config_entry=entry,
                suggested_object_id=object_id,
            )
    key = f"sunthalpy_energy_{entry.entry_id}"
    hass_storage[key] = {
        "version": 1,
        "key": key,
        "data": {
            "total": {"electric_total": 123.4, "thermal_heat_total": 500},
            "daily": {"electric_total": 1},
        },
    }

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert hass.states.get("sensor.sunthalpy_electric_energy").state == "123.4"
    assert hass.states.get("sensor.sunthalpy_indoor_temperature").state == "21.0"
    assert registry.async_get("sensor.sunthalpy_electric_energy_today") is None
    assert registry.async_get("sensor.sunthalpy_heating_thermal_energy") is None
    assert registry.async_get("binary_sensor.sunthalpy_ngrok_online") is None


def test_no_kept_total_is_marked_obsolete() -> None:
    """Guard against removing a total by mistake."""
    assert not set(TOTALS.values()) & set(OBSOLETE["sensor"])
