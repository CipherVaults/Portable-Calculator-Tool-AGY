# Accessibility of guides, help and the Trust Center (draft for v4.0)

Copyright 2026 Ahmed Emara. Licensed under the Apache License, Version 2.0.

**Status:** draft requirements for the people building these screens. Nothing here has been tested on a real device or with a real screen reader yet. Requirement IDs: STD-12, A4-038, A4-040, A4-041.

## The target, in plain words

PCT aims to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA **where they apply to a calculator**. WCAG is the W3C's reference for making software usable by people with disabilities. "Where applicable" matters: some criteria (for example captions for video) have nothing to apply to, and a few calculator displays need a reasoned exception, which must be written down rather than assumed.

Saying PCT *aims for* or *follows* WCAG 2.2 AA is accurate. Saying it *complies* would need a test on every real surface, which has not been done.

## Touch and click target size

- **WCAG 2.2 AA minimum:** 24 × 24 CSS pixels (success criterion 2.5.8, Target Size (Minimum)), with exceptions, for example when targets are spaced far enough apart or the size is set by the browser.
- **PCT project goal:** 44 × 44 CSS pixels for guide and help controls (the size in the stricter level AAA criterion 2.5.5). This is a goal PCT sets for itself, not the AA minimum. Never describe 44 px as an AA requirement.

## Themes

PCT has three themes, **Terminal, Daylight and Retro**, plus a device option that follows the system's light/dark and contrast setting. High contrast is the default.

- Every guide highlight, diagram and picture must work in all of them.
- Highlights use the active theme's own focus and accent colours (design tokens), never a fixed colour picked for one theme.
- Contrast in every theme: at least 4.5:1 for normal text and 3:1 for large text (1.4.3), and at least 3:1 for the highlight outline and other meaningful graphics against what is next to them (1.4.11).
- Nothing is shown by colour alone (1.4.1). A highlighted control also gets an outline and is announced.
- A guide that uses a picture of the screen must have one per theme, or be drawn from live, themed components instead. A picture taken in one theme must not appear in another.

## Guides

- **Keyboard:** every guide step can be done with the keyboard alone, in a logical order, with a visible focus indicator that is not hidden by the guide's own overlay (2.1.1, 2.4.7, 2.4.11).
- **Screen readers:** each step's instruction and its alternative text are announced when the step opens. Highlights are announced, not only drawn. Results the guide checks are read out as text, including maths in a form a screen reader can speak (A4-040 asks for real screen-reader testing on Calculate, Graph and Geometry).
- **No hover, colour or animation alone:** an instruction never depends on hovering, a colour name or watching an animation.
- **No dragging required:** any step that can be done by dragging (moving a point, panning a graph) can also be done without dragging, for example by typing coordinates or using the arrow keys (2.5.7, Dragging Movements).
- **Step changes are announced:** when a step completes or a check passes, the message is announced to screen readers without moving focus (4.1.3, Status Messages).
- **Reduced motion:** when the system asks for reduced motion, the guide uses no animated pointer or camera moves; Agent Control's demo shows still frames.
- **Timing:** guides never time out. The minutes on each recipe are a design aim, not a timer (2.2.1).
- **Skip, back, pause, replay, reset** are always available (A4-038). Reset clears guide progress only.
- **Interruption:** if a guide is interrupted, it resumes or restarts on request; it never leaves the user in a half-changed screen.

## Languages, right-to-left and digits

- All 12 languages: Arabic, Chinese (Simplified), English, French, German, Italian, Japanese, Korean, Portuguese (Brazil), Russian, Spanish and Turkish.
- **Arabic:** navigation, guide panels and help pages mirror to right-to-left. Mathematical expressions, units and code keep their left-to-right reading order inside the right-to-left text, isolated so the two directions do not mix.
- **Digits:** guide and help values are stored once in canonical form (for example `0.0721`). The app formats them for display, so a user who chose Arabic-Indic digits sees them in those digits, and decimal separators follow the app's number settings. Translators never retype numbers.
- Guide ids, help ids, command ids and the canonical maths are the same in every language (A4-041).
- Typing in Chinese, Japanese and Korean uses the system input method (IME); a guide must not check a field until composition has finished.

## Phones and tablets

- Guides work on touch screens with the same steps, using taps instead of keys.
- Guide panels reflow at narrow widths without horizontal scrolling (1.4.10) and work in both orientations (1.3.4).
- Desktop-only items (Minis, Agent Control) do not appear on the web, tablet or phone app.

## Not done yet (open)

- No testing with a real screen reader (VoiceOver, TalkBack, NVDA or JAWS) on any v4 surface.
- No measurement of contrast in the three themes for guide highlights, because the screens do not exist yet.
- No real-device check of target sizes, reflow or IME behaviour.
- Translations of these strings are pending review by fluent speakers.
