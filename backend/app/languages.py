"""Central language catalogue and capability gates for BolChaal.

A language is selectable only after its speech, intent, navigation and voice paths
have been validated. Adding an entry to the catalogue does not automatically enable it.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any


_LANGUAGE_ROWS: tuple[dict[str, Any], ...] = (
    {
        "value": "English", "code": "en", "nativeName": "English",
        "locale": "en-IN", "script": "Latn", "sttCode": "en", "enabled": True,
    },
    {
        "value": "Assamese", "code": "as", "nativeName": "অসমীয়া",
        "locale": "as-IN", "script": "Beng", "sttCode": None, "enabled": False,
    },
    {
        "value": "Bengali", "code": "bn", "nativeName": "বাংলা",
        "locale": "bn-IN", "script": "Beng", "sttCode": None, "enabled": False,
    },
    {
        "value": "Bodo", "code": "brx", "nativeName": "बड़ो",
        "locale": "brx-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Dogri", "code": "doi", "nativeName": "डोगरी",
        "locale": "doi-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Gujarati", "code": "gu", "nativeName": "ગુજરાતી",
        "locale": "gu-IN", "script": "Gujr", "sttCode": None, "enabled": False,
    },
    {
        "value": "Hindi", "code": "hi", "nativeName": "हिन्दी",
        "locale": "hi-IN", "script": "Deva", "sttCode": "hi", "enabled": True,
    },
    {
        "value": "Kannada", "code": "kn", "nativeName": "ಕನ್ನಡ",
        "locale": "kn-IN", "script": "Knda", "sttCode": "kn", "enabled": True,
    },
    {
        "value": "Kashmiri", "code": "ks", "nativeName": "کٲشُر",
        "locale": "ks-IN", "script": "Arab", "sttCode": None, "enabled": False,
    },
    {
        "value": "Konkani", "code": "kok", "nativeName": "कोंकणी",
        "locale": "kok-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Maithili", "code": "mai", "nativeName": "मैथिली",
        "locale": "mai-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Malayalam", "code": "ml", "nativeName": "മലയാളം",
        "locale": "ml-IN", "script": "Mlym", "sttCode": None, "enabled": False,
    },
    {
        "value": "Manipuri", "code": "mni", "nativeName": "ꯃꯩꯇꯩꯂꯣꯟ",
        "locale": "mni-IN", "script": "Mtei", "sttCode": None, "enabled": False,
    },
    {
        "value": "Marathi", "code": "mr", "nativeName": "मराठी",
        "locale": "mr-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Nepali", "code": "ne", "nativeName": "नेपाली",
        "locale": "ne-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Odia", "code": "or", "nativeName": "ଓଡ଼ିଆ",
        "locale": "or-IN", "script": "Orya", "sttCode": None, "enabled": False,
    },
    {
        "value": "Punjabi", "code": "pa", "nativeName": "ਪੰਜਾਬੀ",
        "locale": "pa-IN", "script": "Guru", "sttCode": None, "enabled": False,
    },
    {
        "value": "Sanskrit", "code": "sa", "nativeName": "संस्कृतम्",
        "locale": "sa-IN", "script": "Deva", "sttCode": None, "enabled": False,
    },
    {
        "value": "Santali", "code": "sat", "nativeName": "ᱥᱟᱱᱛᱟᱲᱤ",
        "locale": "sat-IN", "script": "Olck", "sttCode": None, "enabled": False,
    },
    {
        "value": "Sindhi", "code": "sd", "nativeName": "سنڌي",
        "locale": "sd-IN", "script": "Arab", "sttCode": None, "enabled": False,
    },
    {
        "value": "Tamil", "code": "ta", "nativeName": "தமிழ்",
        "locale": "ta-IN", "script": "Taml", "sttCode": None, "enabled": False,
    },
    {
        "value": "Telugu", "code": "te", "nativeName": "తెలుగు",
        "locale": "te-IN", "script": "Telu", "sttCode": None, "enabled": False,
    },
    {
        "value": "Urdu", "code": "ur", "nativeName": "اردو",
        "locale": "ur-IN", "script": "Arab", "sttCode": None, "enabled": False,
    },
)

def language_catalog() -> list[dict[str, Any]]:
    """Return a copy safe for API serialization and callers."""
    result = []
    for row in _LANGUAGE_ROWS:
        item = deepcopy(row)
        item["capabilities"] = {
            "speechToText": "available" if row["enabled"] else "planned",
            "intentUnderstanding": "available" if row["enabled"] else "planned",
            "navigationText": "available" if row["enabled"] else "planned",
            "textToSpeech": "device-dependent" if row["enabled"] else "unverified",
        }
        result.append(item)
    return result


def enabled_speech_codes() -> frozenset[str]:
    return frozenset(
        str(row["sttCode"])
        for row in _LANGUAGE_ROWS
        if row["enabled"] and row["sttCode"]
    )


def is_enabled_speech_code(code: str) -> bool:
    return code in enabled_speech_codes()
