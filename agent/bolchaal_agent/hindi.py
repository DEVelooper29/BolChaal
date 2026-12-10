import re


_WORDS = (
    "शून्य", "एक", "दो", "तीन", "चार", "पाँच", "छह", "सात", "आठ", "नौ",
    "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह",
    "अठारह", "उन्नीस", "बीस", "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस",
    "छब्बीस", "सत्ताईस", "अट्ठाईस", "उनतीस", "तीस", "इकतीस", "बत्तीस",
    "तैंतीस", "चौंतीस", "पैंतीस", "छत्तीस", "सैंतीस", "अड़तीस", "उनतालीस",
    "चालीस", "इकतालीस", "बयालीस", "तैंतालीस", "चवालीस", "पैंतालीस",
    "छियालीस", "सैंतालीस", "अड़तालीस", "उनचास", "पचास", "इक्यावन",
    "बावन", "तिरपन", "चौवन", "पचपन", "छप्पन", "सत्तावन", "अट्ठावन",
    "उनसठ", "साठ", "इकसठ", "बासठ", "तिरसठ", "चौंसठ", "पैंसठ",
    "छियासठ", "सड़सठ", "अड़सठ", "उनहत्तर", "सत्तर", "इकहत्तर",
    "बहत्तर", "तिहत्तर", "चौहत्तर", "पचहत्तर", "छिहत्तर", "सतहत्तर",
    "अठहत्तर", "उन्नासी", "अस्सी", "इक्यासी", "बयासी", "तिरासी",
    "चौरासी", "पचासी", "छियासी", "सत्तासी", "अठासी", "नवासी",
    "नब्बे", "इक्यानवे", "बानवे", "तिरानवे", "चौरानवे", "पंचानवे",
    "छियानवे", "सत्तानवे", "अट्ठानवे", "निन्यानवे",
)


def _under_thousand(value: int) -> str:
    if value < 100:
        return _WORDS[value]
    hundreds, remainder = divmod(value, 100)
    result = f"{_WORDS[hundreds]} सौ"
    return f"{result} {_WORDS[remainder]}" if remainder else result


def hindi_number(value: int) -> str:
    """Spell a non-negative integer using standard Indian number groupings."""
    if value < 0:
        return f"माइनस {hindi_number(-value)}"
    if value < 1000:
        return _under_thousand(value)

    for threshold, label in (
        (10_000_000, "करोड़"),
        (100_000, "लाख"),
        (1_000, "हज़ार"),
    ):
        if value >= threshold:
            quotient, remainder = divmod(value, threshold)
            result = f"{hindi_number(quotient)} {label}"
            return f"{result} {_under_thousand(remainder)}" if remainder else result
    return _under_thousand(value)


def hindi_numeric_text(text: str) -> str:
    """Replace standalone Western numerals with Hindi words for Hindi speech."""
    pattern = re.compile(r"(?<![A-Za-z0-9_])\d[\d,]*(?:\.\d+)?(?![A-Za-z0-9_])")

    def replace(match: re.Match[str]) -> str:
        raw = match.group(0).replace(",", "")
        if "." in raw:
            whole, fraction = raw.split(".", 1)
            spoken_fraction = " ".join(_WORDS[int(digit)] for digit in fraction)
            return f"{hindi_number(int(whole))} दशमलव {spoken_fraction}"
        return hindi_number(int(raw))

    return pattern.sub(replace, text)
