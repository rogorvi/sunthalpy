"""Binary sensors: alarm and running."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)

from .const import ACTIVE_MODES
from .entity import SunthalpyEntity

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

    from .coordinator import SunthalpyConfigEntry


async def async_setup_entry(
    hass: HomeAssistant,  # noqa: ARG001
    entry: SunthalpyConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the binary sensors."""
    coordinator = entry.runtime_data
    async_add_entities(
        [AlarmSensor(coordinator, "alarm"), RunningSensor(coordinator, "running")]
    )


class AlarmSensor(SunthalpyEntity, BinarySensorEntity):
    """The heat pump reports a problem."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    @property
    def is_on(self) -> bool | None:
        """Return whether there is an alarm."""
        return self.coordinator.data.get("alarm")

    @property
    def available(self) -> bool:
        """Unavailable when the API does not report it."""
        return super().available and self.is_on is not None


class RunningSensor(SunthalpyEntity, BinarySensorEntity):
    """The heat pump is working."""

    _attr_device_class = BinarySensorDeviceClass.RUNNING

    @property
    def is_on(self) -> bool:
        """Return whether it is heating, cooling or making hot water."""
        return self.coordinator.data["mode"] in ACTIVE_MODES
