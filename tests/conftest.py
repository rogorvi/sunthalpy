"""Shared fixtures."""

from unittest.mock import patch

import pytest
from homeassistant.const import CONF_PASSWORD, CONF_USERNAME
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.sunthalpy.const import DOMAIN

READINGS = {
    "user_sets": {"0000": "1", "0100": "1", "1100": "20.0", "1101": "22.0"},
    "main_data": {"102": 55, "103": 21},
    "other_data": {
        "1": 33, "2": 29, "4": 8, "5": 6, "6": 1.6, "11": 47, "20": 11, "32": "0",
        "133": 3.2, "134": 0, "135": 0.8, "136": 4, "137": 0, "168": 48, "170": 32,
        "175": 18, "202": "1", "5002": 2400, "5183": "0",
    },
}  # fmt: skip


@pytest.fixture(autouse=True)
def _custom_integrations(enable_custom_integrations: None) -> None:
    """Allow loading this integration."""


@pytest.fixture
def api():
    """Replace the cloud with fixed readings."""
    base = "custom_components.sunthalpy.api.SunthalpyApiClient"
    with (
        patch(f"{base}.async_get_data", return_value=READINGS) as get,
        patch(f"{base}.async_send") as send,
        patch(f"{base}.async_login", return_value="token") as login,
    ):
        get.send, get.login = send, login
        yield get


@pytest.fixture
def entry(hass) -> MockConfigEntry:
    """Return a configured but not yet loaded entry."""
    mock = MockConfigEntry(
        domain=DOMAIN,
        unique_id="me_example_com",
        data={CONF_USERNAME: "me@example.com", CONF_PASSWORD: "secret"},
    )
    mock.add_to_hass(hass)
    return mock
