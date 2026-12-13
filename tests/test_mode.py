"""Telling hot water apart from heating."""

import pytest

from custom_components.sunthalpy.coordinator import operating_mode


def _values(returning: float | None, setpoint: float | None = 30.0) -> dict:
    return {
        "power_heating": 3.0,
        "power_cooling": 0.0,
        "indoor_return_temperature": returning,
        "setpoint_heating": setpoint,
    }


@pytest.mark.parametrize(
    ("returning", "before", "expected"),
    [
        (35.1, False, "acs"),
        (35.0, False, "heating"),
        # Once making hot water, a small drop does not end it.
        (34.0, True, "acs"),
        (33.0, True, "heating"),
    ],
)
def test_two_limits(returning: float, before: bool, expected: str) -> None:  # noqa: FBT001
    """Hot water starts above +5 °C and ends at +3 °C."""
    assert operating_mode(_values(returning), before) == expected


@pytest.mark.parametrize("before", [True, False])
def test_missing_reading_changes_nothing(before: bool) -> None:  # noqa: FBT001
    """A value the server left out does not switch the mode."""
    expected = "acs" if before else "heating"
    assert operating_mode(_values(None), before) == expected
    assert operating_mode(_values(40.0, None), before) == expected
