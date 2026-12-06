---
paths:
  - "web/**"
---

# Design rules for `web/`

OpsPilot's UI is used by on-call engineers, often at night and under pressure. Every screen
must answer "what needs my attention right now?" at a glance.

## Visual hierarchy

- One primary action per view. Secondary actions use a quieter style (outline or text button).
- Order content by urgency: open incidents and critical alerts first, history and stats last.
- Express severity with more than color: pair it with a label and an icon
  (`critical`, `warning`, `info`).
- Use a type scale, not ad hoc sizes: `12 / 14 / 16 / 20 / 24 / 32` px. Body text is 14 or 16 px.
- At most three font weights (400, 500, 600) and one typeface family plus a monospace for IDs,
  timestamps and log snippets.
- Each page has exactly one `h1`; headings never skip levels.

## Spacing on a scale

- All margins, paddings and gaps come from a 4 px based scale exposed as tokens:
  `--space-1: 4px`, `--space-2: 8px`, `--space-3: 12px`, `--space-4: 16px`, `--space-6: 24px`,
  `--space-8: 32px`, `--space-12: 48px`.
- Never hard-code a pixel value outside the scale. If a layout needs one, add a token or pick
  the nearest step.
- Related items sit closer together than unrelated ones: spacing inside a group is smaller than
  spacing between groups.
- Prefer `gap` on flex/grid containers over margins on children.
- Border radius and shadows also come from tokens (`--radius-sm`, `--radius-md`, `--shadow-1`).

## Empty, loading and error states

Every view that shows data handles four states explicitly: loading, empty, error and populated.

- **Loading**: skeletons that match the final layout; avoid full-page spinners. Do not show
  skeletons for responses that arrive in under ~300 ms.
- **Empty**: say what is empty, why that may be good news ("No open incidents"), and offer the
  next action when there is one. Never render a blank area or a bare table header.
- **Error**: state what failed in plain language, keep any data already on screen, and offer a
  retry. Do not show stack traces or raw HTTP bodies; map domain errors to user messages.
- **Partial failure**: if one panel fails, the rest of the page keeps working.
- Destructive or irreversible actions (resolving an incident, silencing an alert) require a
  confirmation step and report success or failure afterwards.

## Dark mode

- Colors are semantic tokens on `:root` (`--color-bg`, `--color-surface`, `--color-text`,
  `--color-text-muted`, `--color-border`, `--color-accent`, `--color-critical`,
  `--color-warning`, `--color-ok`). Components never use raw hex values.
- Dark values are redefined under `@media (prefers-color-scheme: dark)` and under
  `:root[data-theme="dark"]`, so the system setting is respected and a manual toggle can
  override it. `:root[data-theme="light"]` forces light.
- Dark surfaces are dark gray, not pure black; elevation is shown with lighter surfaces, not
  heavier shadows.
- Severity colors are tuned per theme so they keep contrast on both backgrounds.
- Check every new component in both themes before considering it done.

## Accessibility

- Target WCAG 2.2 AA: text contrast at least 4.5:1 (3:1 for large text and UI component
  borders/icons), in both themes.
- Use semantic HTML first (`button`, `a`, `nav`, `main`, `table`, `label`). Add ARIA only when no
  native element fits.
- Everything works with the keyboard: logical tab order, visible `:focus-visible` outline, no
  keyboard traps, `Esc` closes dialogs and returns focus to the trigger.
- Every input has a visible label; errors are announced and linked with `aria-describedby`.
- New alerts or status changes that appear without a page load are announced through an
  `aria-live="polite"` region (`assertive` only for critical incidents).
- Icons that carry meaning have an accessible name; decorative ones use `aria-hidden="true"`.
- Hit targets are at least 24 x 24 px (44 x 44 px preferred on touch layouts).
- Respect `prefers-reduced-motion`: disable non-essential animation and pulsing indicators.
- Timestamps show a readable relative time with the absolute time available (for example via
  `<time datetime>` and a `title`).
