"""The Sunthalpy custom integration."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import TYPE_CHECKING

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import SunthalpyApiClient
from .const import (
    DOMAIN,
    FRONTEND_SCRIPTS,
    FRONTEND_URL,
    OBSOLETE,
    PLATFORMS,
    TEXTS_URL,
    VERSION,
)
from .coordinator import SunthalpyCoordinator, storage
from .texts import TEXTS_DIR

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.typing import ConfigType

    from .coordinator import SunthalpyConfigEntry

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


def _digest(path: Path) -> str:
    return hashlib.sha1(path.read_bytes(), usedforsecurity=False).hexdigest()[:10]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:  # noqa: ARG001
    """Serve and load the dashboard."""
    folder = Path(__file__).parent / "frontend"
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(FRONTEND_URL, str(folder), cache_headers=False),
            StaticPathConfig(TEXTS_URL, str(TEXTS_DIR), cache_headers=False),
        ]
    )
    for name in FRONTEND_SCRIPTS:
        # The address changes with the file, so browsers never keep an old copy.
        digest = await hass.async_add_executor_job(_digest, folder / name)
        add_extra_js_url(hass, f"{FRONTEND_URL}/{name}?v={VERSION}-{digest}")
    return True


async def async_setup_entry(hass: HomeAssistant, entry: SunthalpyConfigEntry) -> bool:
    """Set up Sunthalpy from a config entry."""
    client = SunthalpyApiClient(
        entry.data[CONF_USERNAME],
        entry.data[CONF_PASSWORD],
        async_get_clientsession(hass),
    )
    coordinator = SunthalpyCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator

    _remove_obsolete_entities(hass, entry)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    if unsubscribe := coordinator.async_track_extras():
        entry.async_on_unload(unsubscribe)
    return True


def _remove_obsolete_entities(hass: HomeAssistant, entry: SunthalpyConfigEntry) -> None:
    """Drop entities of earlier versions. Their recorded history stays."""
    registry = er.async_get(hass)
    for platform, suffixes in OBSOLETE.items():
        for suffix in suffixes:
            if entity_id := registry.async_get_entity_id(
                platform, DOMAIN, f"{entry.entry_id}_{suffix}"
            ):
                registry.async_remove(entity_id)


async def async_unload_entry(hass: HomeAssistant, entry: SunthalpyConfigEntry) -> bool:
    """Unload a Sunthalpy config entry."""
    if unloaded := await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        await entry.runtime_data.async_save()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: SunthalpyConfigEntry) -> None:
    """Delete the saved totals."""
    await storage(hass, entry.entry_id).async_remove()
