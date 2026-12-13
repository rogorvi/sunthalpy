"""Sensors: readings, room values and energy totals."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import (
    PERCENTAGE,
    REVOLUTIONS_PER_MINUTE,
    EntityCategory,
    UnitOfDensity,
    UnitOfEnergy,
    UnitOfPower,
    UnitOfPressure,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.helpers import entity_registry as er

from .const import DOMAIN, MODES, QUANTITIES, TOTALS
from .coordinator import absolute_humidity, dew_point
from .entity import SunthalpyEntity

if TYPE_CHECKING:
    from collections.abc import Callable

    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

    from .coordinator import SunthalpyConfigEntry, SunthalpyCoordinator


def _measurement(
    key: str,
    unit: str | None,
    device_class: SensorDeviceClass | None,
    precision: int,
    category: EntityCategory | None = None,
) -> SensorEntityDescription:
    return SensorEntityDescription(
        key=key,
        native_unit_of_measurement=unit,
        device_class=device_class,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=precision,
        entity_category=category,
    )


def _temperature(key: str) -> SensorEntityDescription:
    return _measurement(
        key, UnitOfTemperature.CELSIUS, SensorDeviceClass.TEMPERATURE, 1
    )


def _power(key: str) -> SensorEntityDescription:
    return _measurement(key, UnitOfPower.KILO_WATT, SensorDeviceClass.POWER, 2)


# Values read directly from the API. Keys are those of ``POINTS``.
READINGS: tuple[SensorEntityDescription, ...] = (
    _temperature("indoor_temperature"),
    _measurement("indoor_humidity", PERCENTAGE, SensorDeviceClass.HUMIDITY, 0),
    _temperature("outdoor_temperature"),
    _temperature("indoor_supply_temperature"),
    _temperature("indoor_return_temperature"),
    _temperature("outdoor_supply_temperature"),
    _temperature("outdoor_return_temperature"),
    _temperature("dhw_temperature"),
    _measurement("circuit_pressure", UnitOfPressure.BAR, SensorDeviceClass.PRESSURE, 2),
    _power("power_heating"),
    _power("power_cooling"),
    _power("power_electric"),
    _measurement("cop", None, None, 2),
    _measurement("eer", None, None, 2),
    _temperature("setpoint_dhw"),
    _temperature("setpoint_heating"),
    _temperature("setpoint_cooling"),
    _measurement(
        "compressor_rpm", REVOLUTIONS_PER_MINUTE, None, 0, EntityCategory.DIAGNOSTIC
    ),
)


@dataclass(frozen=True, kw_only=True)
class RoomDescription(SensorEntityDescription):
    """A value calculated from the selected room sensors."""

    value_fn: Callable[[SunthalpyCoordinator], float | None]
    exists_fn: Callable[[SunthalpyCoordinator], bool] = lambda _: True
    quantity: str | None = None


def _selected(quantity: str) -> RoomDescription:
    temperature = quantity.endswith("temperature")
    return RoomDescription(
        key=f"selected_{quantity}",
        quantity=quantity,
        native_unit_of_measurement=(
            UnitOfTemperature.CELSIUS if temperature else PERCENTAGE
        ),
        device_class=(
            SensorDeviceClass.TEMPERATURE if temperature else SensorDeviceClass.HUMIDITY
        ),
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1 if temperature else 0,
        value_fn=lambda c: c.room_value(quantity),
        exists_fn=lambda c: bool(c.sources(quantity)),
    )


def _absolute_humidity(place: str) -> RoomDescription:
    return RoomDescription(
        key=f"{place}_absolute_humidity",
        native_unit_of_measurement=UnitOfDensity.GRAMS_PER_CUBIC_METER,
        device_class=SensorDeviceClass.ABSOLUTE_HUMIDITY,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda c: absolute_humidity(
            c.room_value(f"{place}_temperature"), c.room_value(f"{place}_humidity")
        ),
        exists_fn=lambda c: bool(c.sources(f"{place}_humidity")),
    )


ROOM: tuple[RoomDescription, ...] = (
    *(_selected(quantity) for quantity in QUANTITIES),
    RoomDescription(
        key="indoor_dew_point",
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        device_class=SensorDeviceClass.TEMPERATURE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda c: dew_point(
            c.room_value("indoor_temperature"), c.room_value("indoor_humidity")
        ),
    ),
    _absolute_humidity("indoor"),
    _absolute_humidity("outdoor"),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: SunthalpyConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add all sensors."""
    coordinator = entry.runtime_data

    # Remove room sensors whose additional sensors were taken away.
    registry = er.async_get(hass)
    for description in ROOM:
        if not description.exists_fn(coordinator) and (
            entity_id := registry.async_get_entity_id(
                "sensor", DOMAIN, f"{entry.entry_id}_{description.key}"
            )
        ):
            registry.async_remove(entity_id)

    async_add_entities(
        [
            *(ReadingSensor(coordinator, d) for d in READINGS),
            *(RoomSensor(coordinator, d) for d in ROOM if d.exists_fn(coordinator)),
            *(TotalSensor(coordinator, key) for key in TOTALS),
            ModeSensor(coordinator, "aerothermal_state"),
        ]
    )


class ReadingSensor(SunthalpyEntity, SensorEntity):
    """A value read from the heat pump."""

    def __init__(
        self,
        coordinator: SunthalpyCoordinator,
        description: SensorEntityDescription,
    ) -> None:
        """Initialise from a description."""
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> float | None:
        """Return the latest reading."""
        return self.coordinator.data.get(self.entity_description.key)

    @property
    def available(self) -> bool:
        """Unavailable when the API gives no plausible value."""
        return super().available and self.native_value is not None


class RoomSensor(SunthalpyEntity, SensorEntity):
    """A value from the selected room sensors. Works without the cloud."""

    entity_description: RoomDescription

    def __init__(
        self, coordinator: SunthalpyCoordinator, description: RoomDescription
    ) -> None:
        """Initialise from a description."""
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> float | None:
        """Return the calculated value."""
        value = self.entity_description.value_fn(self.coordinator)
        return None if value is None else round(value, 2)

    @property
    def available(self) -> bool:
        """
        Do not depend on the cloud: the selected sensors may be local.

        Without a value the state is "unknown" and keeps its attributes.
        """
        return True

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """List the sources, for the dashboard."""
        if (quantity := self.entity_description.quantity) is None:
            return None
        return {
            "source": self.coordinator.selected_source(quantity),
            "extra_sensors": self.coordinator.extras(quantity),
        }


class ModeSensor(SunthalpyEntity, SensorEntity):
    """What the heat pump is doing."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = MODES

    @property
    def native_value(self) -> str:
        """Return the operating mode."""
        return self.coordinator.data["mode"]


class TotalSensor(SunthalpyEntity, SensorEntity):
    """Energy or runtime accumulated since installation."""

    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_suggested_display_precision = 2

    def __init__(self, coordinator: SunthalpyCoordinator, category: str) -> None:
        """Initialise for one accumulator."""
        super().__init__(coordinator, TOTALS[category])
        self._category = category
        if category == "runtime_hours":
            self._attr_device_class = SensorDeviceClass.DURATION
            self._attr_native_unit_of_measurement = UnitOfTime.HOURS
        else:
            self._attr_device_class = SensorDeviceClass.ENERGY
            self._attr_native_unit_of_measurement = UnitOfEnergy.KILO_WATT_HOUR

    @property
    def native_value(self) -> float:
        """Return the accumulated value."""
        return round(self.coordinator.totals[self._category], 4)
