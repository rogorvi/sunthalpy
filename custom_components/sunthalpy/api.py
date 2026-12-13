"""HTTP client for the Sunthalpy cloud API."""

from __future__ import annotations

import asyncio
from time import monotonic
from typing import Any

import aiohttp

from .const import BASE_URL, HTTP_TIMEOUT_S, TOKEN_MAX_AGE_S, UUIDS

HEADERS = {"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"}


class SunthalpyApiError(Exception):
    """Base class for Sunthalpy API errors."""


class SunthalpyApiCommunicationError(SunthalpyApiError):
    """The server could not be reached or answered with an HTTP error."""


class SunthalpyApiAuthenticationError(SunthalpyApiError):
    """The credentials or the token were rejected."""


class SunthalpyApiClient:
    """
    Client for the Sunthalpy cloud API.

    The login token is reused between polls and renewed when it is old or
    when a read stops working with it.
    """

    def __init__(
        self, username: str, password: str, session: aiohttp.ClientSession
    ) -> None:
        """Initialise with credentials and an aiohttp session."""
        self._username = username
        self._password = password
        self._session = session
        self._token: str | None = None
        self._token_time = 0.0
        self._login_lock = asyncio.Lock()

    async def async_login(self) -> str:
        """Log in and remember the new token."""
        body = await self._request(
            "/login", {"email": self._username, "pass": self._password}
        )
        obj = body.get("obj") if isinstance(body, dict) else None
        token = obj.get("token") if isinstance(obj, dict) else None
        if not isinstance(token, str) or not token:
            msg = "Login response did not contain a token"
            raise SunthalpyApiAuthenticationError(msg)
        self._token = token
        self._token_time = monotonic()
        return token

    async def _async_token(self, rejected: str | None = None) -> str:
        """Return a usable token, logging in once if several callers need it."""
        async with self._login_lock:
            if (
                self._token is None
                or self._token == rejected
                or monotonic() - self._token_time > TOKEN_MAX_AGE_S
            ):
                return await self.async_login()
            return self._token

    async def async_get_data(self) -> dict[str, dict[str, Any]]:
        """Return ``{bucket: {address: value}}`` with the latest readings."""
        payloads = await asyncio.gather(*(self._async_read(u) for u in UUIDS.values()))
        return dict(zip(UUIDS, payloads, strict=True))

    async def _async_read(self, uuid: str) -> dict[str, Any]:
        """Read one device, renewing the token once if it no longer works."""
        token = await self._async_token()
        try:
            return await self._async_read_with(uuid, token)
        except SunthalpyApiCommunicationError:
            raise
        except SunthalpyApiError:
            token = await self._async_token(rejected=token)
            return await self._async_read_with(uuid, token)

    async def _async_read_with(self, uuid: str, token: str) -> dict[str, Any]:
        body = await self._request("/get/device-data/last", {"uuid": uuid}, token)
        obj = body.get("obj") if isinstance(body, dict) else None
        measure = obj.get("lastMeasure") if isinstance(obj, dict) else None
        if not isinstance(measure, dict):
            msg = "Response did not contain any readings"
            raise SunthalpyApiError(msg)
        return measure

    async def async_send(
        self,
        bucket: str,
        address: str,
        value: bool | float,  # noqa: FBT001
    ) -> None:
        """
        Write a value to a device address.

        Writes are rare, so each one logs in again: a command sent with a
        stale token must never be lost without notice.
        """
        token = await self.async_login()
        await self._request(
            "/send/device/command",
            {"uuid": UUIDS[bucket], "value": value, "deviceInternalAddress": address},
            token,
        )

    async def _request(
        self, path: str, data: dict[str, Any], token: str | None = None
    ) -> Any:
        """POST ``data`` and translate failures to typed errors."""
        headers = {**HEADERS, "auth": token} if token else HEADERS
        try:
            async with (
                asyncio.timeout(HTTP_TIMEOUT_S),
                self._session.post(
                    f"{BASE_URL}{path}",
                    json=data,
                    headers=headers,
                    # Certificate checking is off, as in 2.x.
                    ssl=False,
                ) as response,
            ):
                if response.status in (401, 403):
                    msg = "Invalid credentials"
                    raise SunthalpyApiAuthenticationError(msg)
                response.raise_for_status()
                return await response.json(content_type=None)
        except (TimeoutError, aiohttp.ClientError, ValueError) as err:
            msg = f"Error contacting Sunthalpy: {err!r}"
            raise SunthalpyApiCommunicationError(msg) from err
