"""Binary sensors: alarm, running and low circuit pressure."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)

from .const import ACTIVE_MODES, PRESSURE_LOW_BAR, PRESSURE_OK_BAR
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
        [
            AlarmSensor(coordinator, "alarm"),
            RunningSensor(coordinator, "running"),
            LowPressureSensor(coordinator, "low_circuit_pressure"),
        ]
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


class LowPressureSensor(SunthalpyEntity, BinarySensorEntity):
    """The water circuit has lost pressure."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _low = False

    @property
    def is_on(self) -> bool | None:
        """Return whether the pressure is too low."""
        pressure = self.coordinator.data.get("circuit_pressure")
        if pressure is None:
            return None
        limit = PRESSURE_OK_BAR if self._low else PRESSURE_LOW_BAR
        self._low = pressure < limit
        return self._low

    @property
    def available(self) -> bool:
        """Unavailable when the API does not report the pressure."""
        return (
            super().available
            and self.coordinator.data.get("circuit_pressure") is not None
        )
