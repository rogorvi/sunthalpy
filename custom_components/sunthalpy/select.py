"""Choice of the sensor shown for each room quantity."""

from __future__ import annotations

from typing import TYPE_CHECKING

from homeassistant.components.select import SelectEntity
from homeassistant.const import EntityCategory
from homeassistant.helpers import entity_registry as er

from .const import DOMAIN, QUANTITIES, SOURCE_AVERAGE, SOURCE_SUNTHALPY
from .entity import SunthalpyEntity
from .texts import load_texts

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

    from .coordinator import SunthalpyConfigEntry, SunthalpyCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: SunthalpyConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add a selector for every quantity with more than one sensor."""
    coordinator = entry.runtime_data
    wanted = [q for q in QUANTITIES if len(coordinator.sources(q)) > 1]

    # Remove selectors that no longer have anything to choose.
    registry = er.async_get(hass)
    for quantity in set(QUANTITIES) - set(wanted):
        if entity_id := registry.async_get_entity_id(
            "select", DOMAIN, f"{entry.entry_id}_{quantity}_source"
        ):
            registry.async_remove(entity_id)

    # Options cannot be translated per user, so they follow the server language.
    texts = await hass.async_add_executor_job(load_texts, hass.config.language)
    fixed = {SOURCE_SUNTHALPY: "Sunthalpy", SOURCE_AVERAGE: texts["average_of_all"]}
    async_add_entities(SourceSelect(coordinator, q, fixed) for q in wanted)


def _labels(
    coordinator: SunthalpyCoordinator, quantity: str, fixed: dict[str, str]
) -> dict[str, str]:
    """Name every choice after its sensor: ``{source: label}``."""
    hass = coordinator.hass
    registry = er.async_get(hass)
    labels: dict[str, str] = {}
    for source in [*coordinator.sources(quantity), SOURCE_AVERAGE]:
        label = fixed.get(source)
        if label is None:
            # The registry knows the name even before the sensor has a state,
            # so the label stays the same across restarts.
            entry = registry.async_get(source)
            state = hass.states.get(source)
            label = (
                (entry and er.async_get_full_entity_name(hass, entry))
                or (state and state.name)
                or source
            )
            if label in labels.values():
                label = f"{label} ({source})"
        labels[source] = label
    return labels


class SourceSelect(SunthalpyEntity, SelectEntity):
    """Which sensor provides a quantity."""

    _attr_entity_category = EntityCategory.CONFIG

    def __init__(
        self,
        coordinator: SunthalpyCoordinator,
        quantity: str,
        fixed: dict[str, str],
    ) -> None:
        """Initialise for one quantity."""
        super().__init__(coordinator, f"{quantity}_source")
        self._quantity = quantity
        self._labels = _labels(coordinator, quantity, fixed)
        self._attr_options = list(self._labels.values())

    @property
    def available(self) -> bool:
        """Always usable: it does not involve the heat pump."""
        return True

    @property
    def current_option(self) -> str | None:
        """Return the chosen sensor."""
        return self._labels.get(self.coordinator.selected_source(self._quantity))

    async def async_select_option(self, option: str) -> None:
        """Choose another sensor."""
        source = next(s for s, label in self._labels.items() if label == option)
        self.coordinator.async_select_source(self._quantity, source)
