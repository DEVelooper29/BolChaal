def localized(language, english, hindi, kannada):
    # Planned languages stay unavailable in the UI until their navigation copy is reviewed.
    # English is a safe internal fallback rather than raising a KeyError for new registry entries.
    return {"English": english, "Hindi": hindi, "Kannada": kannada}.get(language, english)


def route_cues(language, destination, route):
    def say(en, hi, kn):
        return localized(language, en, hi, kn)

    output = []
    turns = {
        "left": ("Turn left", "बाएँ मुड़ें", "ಎಡಕ್ಕೆ ತಿರುಗಿ"),
        "right": ("Turn right", "दाएँ मुड़ें", "ಬಲಕ್ಕೆ ತಿರುಗಿ"),
        "slight left": ("Bear left", "हल्का बाएँ मुड़ें", "ಸ್ವಲ್ಪ ಎಡಕ್ಕೆ ತಿರುಗಿ"),
        "slight right": ("Bear right", "हल्का दाएँ मुड़ें", "ಸ್ವಲ್ಪ ಬಲಕ್ಕೆ ತಿರುಗಿ"),
        "sharp left": ("Turn sharply left", "तेज़ बाएँ मुड़ें", "ತೀವ್ರವಾಗಿ ಎಡಕ್ಕೆ ತಿರುಗಿ"),
        "sharp right": ("Turn sharply right", "तेज़ दाएँ मुड़ें", "ತೀವ್ರವಾಗಿ ಬಲಕ್ಕೆ ತಿರುಗಿ"),
        "uturn": ("Make a U-turn", "यू-टर्न लें", "ಯು-ಟರ್ನ್ ತೆಗೆದುಕೊಳ್ಳಿ"),
        "straight": ("Continue straight", "सीधे बढ़ें", "ನೇರವಾಗಿ ಮುಂದುವರಿಯಿರಿ"),
    }
    by_step = {}
    events = []
    for landmark in route.landmarks:
        if landmark.name.casefold().strip() == destination.casefold().strip():
            continue
        if landmark.maneuverIndex is None:
            events.append((landmark.distanceAlongRoute, 0, landmark))
        else:
            by_step.setdefault(landmark.maneuverIndex, []).append(landmark)
    for step in route.steps:
        if step.type not in {"depart", "arrive"} and not (
            step.type in {"continue", "new name"} and step.modifier in {None, "straight"}
        ):
            events.append((step.distanceAlongRoute, 1, step))

    for _, kind, item in sorted(events, key=lambda event: event[:2]):
        if not kind:
            output.append(say(
                f"when you reach {item.name}, keep going past it",
                f"{item.name} के पास पहुँचकर आगे बढ़ें",
                f"{item.name} ತಲುಪಿದ ಮೇಲೆ ಅದನ್ನು ದಾಟಿ ಮುಂದೆ ಹೋಗಿ",
            ))
        else:
            maneuver = turns.get(item.modifier)
            if item.type in {"roundabout", "rotary", "roundabout turn"}:
                maneuver = ("Enter the roundabout", "गोल चक्कर में प्रवेश करें", "ವೃತ್ತವನ್ನು ಪ್ರವೇಶಿಸಿ")
            elif item.type in {"exit roundabout", "exit rotary"}:
                maneuver = ("Exit the roundabout", "गोल चक्कर से निकलें", "ವೃತ್ತದಿಂದ ಹೊರಬನ್ನಿ")
            if item.exit and item.type in {"roundabout", "rotary", "roundabout turn", "exit roundabout", "exit rotary"}:
                maneuver = (
                    f"Take exit {item.exit} at the roundabout",
                    f"गोल चक्कर से निकास {item.exit} लें",
                    f"ವೃತ್ತದಲ್ಲಿ ನಿರ್ಗಮನ {item.exit} ತೆಗೆದುಕೊಳ್ಳಿ",
                )
            if maneuver is None:
                maneuver = ("Continue", "आगे बढ़ें", "ಮುಂದುವರಿಯಿರಿ")
            action = maneuver[0][0].lower() + maneuver[0][1:]
            if item.index in by_step:
                name = by_step[item.index][0].name
                output.append(say(f"at {name}, {action}",
                                  f"{name} पर {maneuver[1]}", f"{name} ಬಳಿ {maneuver[2]}"))
            else:
                output.append(say(action, maneuver[1], maneuver[2]))
    output.append(say(f"you'll reach {destination}", f"आप {destination} पहुँच जाएँगे",
                      f"ನೀವು {destination} ತಲುಪುತ್ತೀರಿ"))
    return output


def directions(language, destination, route):
    cues = route_cues(language, destination, route)
    opening = localized(language, f"Okay, let's get you to {destination}.",
                        f"ठीक है, चलिए {destination} चलते हैं।", f"ಸರಿ, {destination} ಕಡೆಗೆ ಹೋಗೋಣ.")
    legs = []
    punctuation = localized(language, ".", "।", ".")

    for cue in cues[:-1]:
        legs.append(cue[0].upper() + cue[1:] + punctuation)
    ending = localized(language, f"From there, {cues[-1]}." if legs else f"Keep going and {cues[-1]}.",
                       f"आगे बढ़ें, और {cues[-1]}।", f"ಮುಂದೆ ಸಾಗಿದರೆ {cues[-1]}.")
    return " ".join([opening, *legs, ending])
