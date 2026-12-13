"""Base entity for the Sunthalpy integration."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import SunthalpyCoordinator


class SunthalpyEntity(CoordinatorEntity[SunthalpyCoordinator]):
    """Base entity: all of them belong to one Sunthalpy device."""

    _attr_attribution = "Data provided by Sunthalpy"
    _attr_has_entity_name = True

    def __init__(self, coordinator: SunthalpyCoordinator, key: str) -> None:
        """Initialise common attributes."""
        super().__init__(coordinator)
        entry_id = coordinator.config_entry.entry_id
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)},
            name="Sunthalpy",
            manufacturer="Sunthalpy",
            model="Aerothermal home",
        )
