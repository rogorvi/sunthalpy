"""Texts the integration writes itself, in the languages of the i18n folder."""

from __future__ import annotations

import json
from pathlib import Path

TEXTS_DIR = Path(__file__).parent / "i18n"


def load_texts(language: str) -> dict[str, str]:
    """Return the texts of a language, completed with English. Reads files."""
    texts: dict[str, str] = {}
    for code in ("en", language.split("-", maxsplit=1)[0], language):
        path = TEXTS_DIR / f"{code}.json"
        if path.is_file():
            texts.update(json.loads(path.read_text(encoding="utf-8")))
    return texts
