"""Every language has the same texts as English, with the same placeholders."""

import json
import re
from pathlib import Path

import pytest

from custom_components.sunthalpy.texts import load_texts

ROOT = Path(__file__).parents[1] / "custom_components" / "sunthalpy"
LANGUAGES = sorted(path.stem for path in (ROOT / "i18n").glob("*.json"))


def _flat(node: dict, prefix: str = "") -> dict[str, str]:
    result = {}
    for key, value in node.items():
        if isinstance(value, dict):
            result.update(_flat(value, f"{prefix}{key}."))
        else:
            result[prefix + key] = value
    return result


def _read(folder: str, language: str) -> dict[str, str]:
    return _flat(json.loads((ROOT / folder / f"{language}.json").read_text("utf-8")))


@pytest.mark.parametrize("folder", ["translations", "i18n"])
@pytest.mark.parametrize("language", LANGUAGES)
def test_language_is_complete(folder: str, language: str) -> None:
    """No text is missing, extra, empty or lacking a placeholder."""
    english, other = _read(folder, "en"), _read(folder, language)
    assert other.keys() == english.keys()
    for key, text in english.items():
        assert other[key].strip(), key
        assert set(re.findall(r"\{\w+\}", other[key])) == set(
            re.findall(r"\{\w+\}", text)
        ), key


def test_load_texts() -> None:
    """Regional codes and unknown languages fall back sensibly."""
    assert load_texts("es-419")["average_of_all"] == "Media de todos"
    assert load_texts("zh-Hans")["average_of_all"] == "全部平均"
    assert load_texts("xx")["average_of_all"] == "Average of all"


def test_dashboard_uses_existing_texts() -> None:
    """Every text the scripts ask for by name exists."""
    english = _read("i18n", "en")
    for script in (ROOT / "frontend").glob("*.js"):
        for key in re.findall(r"\b(?:t|this\._t)\.([a-z_0-9]+)", script.read_text()):
            assert key in english, f"{script.name}: {key}"
