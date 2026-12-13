"""Switches: heat pump settings and the dashboard's explanations."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.const import STATE_ON, EntityCategory
from homeassistant.helpers.restore_state import RestoreEntity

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
    """Add the switches."""
    coordinator = entry.runtime_data
    async_add_entities(
        [
            SettingSwitch(coordinator, "winter_mode"),
            SettingSwitch(coordinator, "at_home"),
            ExplanationsSwitch(coordinator, "show_explanations"),
        ]
    )


class SettingSwitch(SunthalpyEntity, SwitchEntity):
    """An on/off setting of the heat pump."""

    @property
    def is_on(self) -> bool | None:
        """Return the current setting."""
        return self.coordinator.data.get(self.translation_key)

    async def async_turn_on(self, **kwargs: Any) -> None:  # noqa: ARG002
        """Turn the setting on."""
        await self.coordinator.async_write(self.translation_key, value=True)

    async def async_turn_off(self, **kwargs: Any) -> None:  # noqa: ARG002
        """Turn the setting off."""
        await self.coordinator.async_write(self.translation_key, value=False)


class ExplanationsSwitch(SunthalpyEntity, RestoreEntity, SwitchEntity):
    """Whether the dashboard shows explanations."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_is_on = True

    async def async_added_to_hass(self) -> None:
        """Restore the last choice."""
        await super().async_added_to_hass()
        if state := await self.async_get_last_state():
            self._attr_is_on = state.state == STATE_ON

    @property
    def available(self) -> bool:
        """Always usable: it does not involve the heat pump."""
        return True

    async def async_turn_on(self, **kwargs: Any) -> None:  # noqa: ARG002
        """Show explanations."""
        self._attr_is_on = True
        self.async_write_ha_state()

    async def async_turn_off(self, **kwargs: Any) -> None:  # noqa: ARG002
        """Hide explanations."""
        self._attr_is_on = False
        self.async_write_ha_state()
