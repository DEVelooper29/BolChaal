"""Central language catalogue and capability gates for BolChaal.

Each capability can be validated and promoted independently. A language is selectable
only when all required voice-navigation capabilities have passed validation.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any


_LANGUAGE_ROWS: tuple[dict[str, Any], ...] = (
    {"value": "English", "code": "en", "nativeName": "English", "locale": "en-IN", "script": "Latn", "sttCode": "en"},
    {"value": "Assamese", "code": "as", "nativeName": "অসমীয়া", "locale": "as-IN", "script": "Beng", "sttCode": "as"},
    {"value": "Bengali", "code": "bn", "nativeName": "বাংলা", "locale": "bn-IN", "script": "Beng", "sttCode": "bn"},
    {"value": "Bodo", "code": "brx", "nativeName": "बड़ो", "locale": "brx-IN", "script": "Deva", "sttCode": None},
    {"value": "Dogri", "code": "doi", "nativeName": "डोगरी", "locale": "doi-IN", "script": "Deva", "sttCode": None},
    {"value": "Gujarati", "code": "gu", "nativeName": "ગુજરાતી", "locale": "gu-IN", "script": "Gujr", "sttCode": "gu"},
    {"value": "Hindi", "code": "hi", "nativeName": "हिन्दी", "locale": "hi-IN", "script": "Deva", "sttCode": "hi"},
    {"value": "Kannada", "code": "kn", "nativeName": "ಕನ್ನಡ", "locale": "kn-IN", "script": "Knda", "sttCode": "kn"},
    {"value": "Kashmiri", "code": "ks", "nativeName": "کٲشُر", "locale": "ks-IN", "script": "Arab", "sttCode": "ks"},
    {"value": "Konkani", "code": "kok", "nativeName": "कोंकणी", "locale": "kok-IN", "script": "Deva", "sttCode": None},
    {"value": "Maithili", "code": "mai", "nativeName": "मैथिली", "locale": "mai-IN", "script": "Deva", "sttCode": None},
    {"value": "Malayalam", "code": "ml", "nativeName": "മലയാളം", "locale": "ml-IN", "script": "Mlym", "sttCode": "ml"},
    {"value": "Manipuri", "code": "mni", "nativeName": "ꯃꯩꯇꯩꯂꯣꯟ", "locale": "mni-IN", "script": "Mtei", "sttCode": None},
    {"value": "Marathi", "code": "mr", "nativeName": "मराठी", "locale": "mr-IN", "script": "Deva", "sttCode": "mr"},
    {"value": "Nepali", "code": "ne", "nativeName": "नेपाली", "locale": "ne-IN", "script": "Deva", "sttCode": "ne"},
    {"value": "Odia", "code": "or", "nativeName": "ଓଡ଼ିଆ", "locale": "or-IN", "script": "Orya", "sttCode": "or"},
    {"value": "Punjabi", "code": "pa", "nativeName": "ਪੰਜਾਬੀ", "locale": "pa-IN", "script": "Guru", "sttCode": "pa"},
    {"value": "Sanskrit", "code": "sa", "nativeName": "संस्कृतम्", "locale": "sa-IN", "script": "Deva", "sttCode": "sa"},
    {"value": "Santali", "code": "sat", "nativeName": "ᱥᱟᱱᱛᱟᱲᱤ", "locale": "sat-IN", "script": "Olck", "sttCode": None},
    {"value": "Sindhi", "code": "sd", "nativeName": "سنڌي", "locale": "sd-IN", "script": "Arab", "sttCode": "sd"},
    {"value": "Tamil", "code": "ta", "nativeName": "தமிழ்", "locale": "ta-IN", "script": "Taml", "sttCode": "ta"},
    {"value": "Telugu", "code": "te", "nativeName": "తెలుగు", "locale": "te-IN", "script": "Telu", "sttCode": "te"},
    {"value": "Urdu", "code": "ur", "nativeName": "اردو", "locale": "ur-IN", "script": "Arab", "sttCode": "ur"},
)

_PLANNED_CAPABILITIES = {
    "speechToText": "planned",
    "intentUnderstanding": "planned",
    "navigationText": "planned",
    "textToSpeech": "unverified",
}

# Update a language's individual fields only after validating that capability.
_LANGUAGE_CAPABILITIES: dict[str, dict[str, str]] = {
    name: {
        "speechToText": "available",
        "intentUnderstanding": "available",
        "navigationText": "available",
        "textToSpeech": "device-dependent",
    }
    for name in ("English", "Hindi", "Kannada", "Gujarati")
}


def _capabilities_for(value: str) -> dict[str, str]:
    return deepcopy(_LANGUAGE_CAPABILITIES.get(value, _PLANNED_CAPABILITIES))


def is_selectable(capabilities: dict[str, str]) -> bool:
    """Require all user-facing voice-navigation paths before enabling a language."""
    return (
        capabilities.get("speechToText") == "available"
        and capabilities.get("intentUnderstanding") == "available"
        and capabilities.get("navigationText") == "available"
        and capabilities.get("textToSpeech") in {"available", "device-dependent"}
    )


def language_catalog() -> list[dict[str, Any]]:
    """Return a copy safe for API serialization and callers."""
    result = []
    for row in _LANGUAGE_ROWS:
        item = deepcopy(row)
        capabilities = _capabilities_for(str(row["value"]))
        item["enabled"] = is_selectable(capabilities)
        item["capabilities"] = capabilities
        result.append(item)
    return result


def enabled_speech_codes() -> frozenset[str]:
    return frozenset(
        str(row["sttCode"])
        for row in _LANGUAGE_ROWS
        if row["sttCode"] and _capabilities_for(str(row["value"]))["speechToText"] == "available"
    )


def is_enabled_speech_code(code: str) -> bool:
    return code in enabled_speech_codes()
