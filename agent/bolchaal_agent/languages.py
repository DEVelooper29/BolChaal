"""Known conversation-language names.

UI enablement is controlled by the backend catalogue. This broader allow-list lets the
agent accept a future language once the frontend capability gates are promoted.
"""

LANGUAGE_NAMES = frozenset({
    "English",
    "Assamese",
    "Bengali",
    "Bodo",
    "Dogri",
    "Gujarati",
    "Hindi",
    "Kannada",
    "Kashmiri",
    "Konkani",
    "Maithili",
    "Malayalam",
    "Manipuri",
    "Marathi",
    "Nepali",
    "Odia",
    "Punjabi",
    "Sanskrit",
    "Santali",
    "Sindhi",
    "Tamil",
    "Telugu",
    "Urdu",
})


def is_known_language(value: str) -> bool:
    return value in LANGUAGE_NAMES
