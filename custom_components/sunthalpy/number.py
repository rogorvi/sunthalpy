"""Temperature limits of the heat pump and the user's wanted maximum."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.components.number import (
    NumberDeviceClass,
    NumberEntity,
    NumberMode,
    RestoreNumber,
)
from homeassistant.const import EntityCategory, UnitOfTemperature

from .const import POINTS
from .entity import SunthalpyEntity

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

    from .coordinator import SunthalpyConfigEntry, SunthalpyCoordinator

# The helper that 2.x users created by hand. Its value is taken over once.
LEGACY_INPUT = "input_number.sunthalpy_maximum_temperature_input"


async def async_setup_entry(
    hass: HomeAssistant,  # noqa: ARG001
    entry: SunthalpyConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the numbers."""
    coordinator = entry.runtime_data
    async_add_entities(
        [
            TemperatureLimit(coordinator, "temperature_min"),
            TemperatureLimit(coordinator, "temperature_max"),
            MaximumTemperatureInput(coordinator),
        ]
    )


class _Temperature(SunthalpyEntity, NumberEntity):
    _attr_device_class = NumberDeviceClass.TEMPERATURE
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_native_step = 0.1
    _attr_mode = NumberMode.BOX

    def __init__(
        self, coordinator: SunthalpyCoordinator, key: str, limits: str
    ) -> None:
        super().__init__(coordinator, key)
        self._attr_native_min_value = POINTS[limits].low
        self._attr_native_max_value = POINTS[limits].high


class TemperatureLimit(_Temperature):
    """A temperature limit as the heat pump has it."""

    def __init__(self, coordinator: SunthalpyCoordinator, key: str) -> None:
        """Initialise for one limit."""
        super().__init__(coordinator, key, key)
        # The maximum sent to the heat pump is meant for automations, so it
        # sits under "Configuration" on the device page.
        if key == "temperature_max":
            self._attr_entity_category = EntityCategory.CONFIG

    @property
    def native_value(self) -> float | None:
        """Return the value on the device."""
        return self.coordinator.data.get(self.translation_key)

    async def async_set_native_value(self, value: float) -> None:
        """Send a new limit."""
        await self.coordinator.async_write_temperature(self.translation_key, value)


class MaximumTemperatureInput(_Temperature, RestoreNumber):
    """
    The maximum temperature the user wants.

    Changing it also sends it to the heat pump. An automation may afterwards
    set ``temperature_max`` to something else (for example to use surplus
    solar power) without losing what the user asked for.
    """

    def __init__(self, coordinator: SunthalpyCoordinator) -> None:
        """Initialise the input."""
        super().__init__(coordinator, "temperature_max_input", "temperature_max")
        self._value: float | None = None

    async def async_added_to_hass(self) -> None:
        """Restore the value, or take it from the old helper or the device."""
        await super().async_added_to_hass()
        last = await self.async_get_last_number_data()
        if last and last.native_value is not None:
            self._value = last.native_value
            return
        self._value = self.coordinator.data.get("temperature_max")
        if legacy := self.hass.states.get(LEGACY_INPUT):
            try:
                self._value = float(legacy.state)
            except ValueError:
                return

    @property
    def native_value(self) -> float | None:
        """Return what the user asked for."""
        return self._value

    @property
    def available(self) -> bool:
        """The wish can be read even while the cloud is down."""
        return True

    async def async_set_native_value(self, value: float) -> None:
        """Remember the wish and send it to the heat pump."""
        self._value = round(value, 1)
        try:
            await self.coordinator.async_write_temperature("temperature_max", value)
        finally:
            # Published after writing, so automations reacting to it run last.
            self.async_write_ha_state()
