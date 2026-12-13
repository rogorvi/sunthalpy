"""Diagnostics download: what the API sends and what is made of it."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

    from .coordinator import SunthalpyConfigEntry


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant,  # noqa: ARG001
    entry: SunthalpyConfigEntry,
) -> dict[str, Any]:
    """Return diagnostics for a config entry."""
    coordinator = entry.runtime_data
    return {
        "data": async_redact_data(dict(entry.data), {CONF_USERNAME, CONF_PASSWORD}),
        "options": dict(entry.options),
        "raw": coordinator.raw,
        "values": coordinator.data,
        "totals": coordinator.totals,
        "selection": coordinator.selection,
    }
