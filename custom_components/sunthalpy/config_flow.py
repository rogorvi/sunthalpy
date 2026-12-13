"""Setup, sign-in renewal and options of the integration."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.config_entries import (
    SOURCE_REAUTH,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlowWithReload,
)
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util import slugify

from .api import (
    SunthalpyApiAuthenticationError,
    SunthalpyApiClient,
    SunthalpyApiError,
)
from .const import (
    CONF_SCAN_INTERVAL,
    DEFAULT_SCAN_INTERVAL_S,
    DOMAIN,
    LOGGER,
    MAX_SCAN_INTERVAL_S,
    MIN_SCAN_INTERVAL_S,
    QUANTITIES,
    extra_option,
)

if TYPE_CHECKING:
    from .coordinator import SunthalpyConfigEntry

PASSWORD = selector.TextSelector(
    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
)
EMAIL = selector.TextSelector(
    selector.TextSelectorConfig(type=selector.TextSelectorType.EMAIL)
)


class SunthalpyConfigFlow(ConfigFlow, domain=DOMAIN):
    """Sign in to Sunthalpy."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(
        config_entry: SunthalpyConfigEntry,  # noqa: ARG004
    ) -> SunthalpyOptionsFlow:
        """Return the options flow."""
        return SunthalpyOptionsFlow()

    async def _async_check(self, data: dict[str, Any]) -> str | None:
        """Return an error key, or ``None`` if signing in works."""
        client = SunthalpyApiClient(
            data[CONF_USERNAME],
            data[CONF_PASSWORD],
            async_get_clientsession(self.hass),
        )
        try:
            await client.async_login()
        except SunthalpyApiAuthenticationError:
            return "auth"
        except SunthalpyApiError as err:
            LOGGER.error("Cannot connect: %s", err)
            return "connection"
        return None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """First setup."""
        errors: dict[str, str] = {}
        if user_input is not None:
            await self.async_set_unique_id(slugify(user_input[CONF_USERNAME]))
            self._abort_if_unique_id_configured()
            if not (error := await self._async_check(user_input)):
                return self.async_create_entry(
                    title=user_input[CONF_USERNAME], data=user_input
                )
            errors["base"] = error
        schema = vol.Schema(
            {
                vol.Required(CONF_USERNAME): EMAIL,
                vol.Required(CONF_PASSWORD): PASSWORD,
            }
        )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(schema, user_input or {}),
            errors=errors,
        )

    async def async_step_reauth(self, _: dict[str, Any]) -> ConfigFlowResult:
        """Handle a password that stopped working."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the new password."""
        return await self._async_password_step("reauth_confirm", user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Change the password."""
        return await self._async_password_step("reconfigure", user_input)

    async def _async_password_step(
        self, step_id: str, user_input: dict[str, Any] | None
    ) -> ConfigFlowResult:
        entry = (
            self._get_reauth_entry()
            if self.source == SOURCE_REAUTH
            else self._get_reconfigure_entry()
        )
        errors: dict[str, str] = {}
        if user_input is not None:
            data = {**entry.data, **user_input}
            if not (error := await self._async_check(data)):
                return self.async_update_reload_and_abort(entry, data=data)
            errors["base"] = error
        return self.async_show_form(
            step_id=step_id,
            data_schema=vol.Schema({vol.Required(CONF_PASSWORD): PASSWORD}),
            description_placeholders={"email": entry.data[CONF_USERNAME]},
            errors=errors,
        )


class SunthalpyOptionsFlow(OptionsFlowWithReload):
    """Additional sensors and how often to poll."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show and save the options."""
        if user_input is not None:
            user_input[CONF_SCAN_INTERVAL] = int(user_input[CONF_SCAN_INTERVAL])
            return self.async_create_entry(data=user_input)

        # Our own entities would make the calculations circular.
        own = [
            e.entity_id
            for e in er.async_entries_for_config_entry(
                er.async_get(self.hass), self.config_entry.entry_id
            )
        ]
        fields: dict[Any, Any] = {}
        for quantity in QUANTITIES:
            device_class = quantity.rsplit("_", 1)[1]
            fields[vol.Optional(extra_option(quantity), default=[])] = (
                selector.EntitySelector(
                    selector.EntitySelectorConfig(
                        filter={"domain": "sensor", "device_class": device_class},
                        exclude_entities=own,
                        multiple=True,
                    )
                )
            )
        fields[vol.Required(CONF_SCAN_INTERVAL, default=DEFAULT_SCAN_INTERVAL_S)] = (
            selector.NumberSelector(
                selector.NumberSelectorConfig(
                    min=MIN_SCAN_INTERVAL_S,
                    max=MAX_SCAN_INTERVAL_S,
                    unit_of_measurement="s",
                    mode=selector.NumberSelectorMode.BOX,
                )
            )
        )
        return self.async_show_form(
            step_id="init",
            data_schema=self.add_suggested_values_to_schema(
                vol.Schema(fields), self.config_entry.options
            ),
        )
