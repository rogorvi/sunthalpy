"""Token handling."""

import pytest

from custom_components.sunthalpy.api import (
    SunthalpyApiAuthenticationError,
    SunthalpyApiClient,
)


class FakeClient(SunthalpyApiClient):
    """A client whose requests are answered in memory."""

    def __init__(self) -> None:
        """Start with no token."""
        super().__init__("me", "secret", session=None)
        self.logins = 0
        self.valid = None

    async def _request(self, path, data, token=None):
        if path == "/login":
            self.logins += 1
            self.valid = f"token{self.logins}"
            return {"obj": {"token": self.valid}}
        if token != self.valid:
            return {"status": "error"}
        return {"obj": {"lastMeasure": {"1": 1}}}


async def test_token_is_reused_and_renewed() -> None:
    """One login serves many polls; a dead token causes one new login."""
    client = FakeClient()
    await client.async_get_data()
    await client.async_get_data()
    assert client.logins == 1

    client.valid = "something else"
    assert (await client.async_get_data())["main_data"] == {"1": 1}
    assert client.logins == 2


async def test_login_without_token() -> None:
    """A login answer without a token is an authentication failure."""

    class NoToken(FakeClient):
        async def _request(self, path, data, token=None):
            return {}

    with pytest.raises(SunthalpyApiAuthenticationError):
        await NoToken().async_get_data()
