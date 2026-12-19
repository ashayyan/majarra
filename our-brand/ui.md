# UI

**Owner's picks:** UI-01 Floating pill nav · UI-03 Terminal bar pinned to the
bottom · UI-06 Bottom tab bar with a shaped active state · UI-08
Inset-highlight chip buttons · UI-09 White pill as the single light object ·
UI-14 Tier chips · UI-17 Real UI as the illustration.

## Proposed decisions (shown in the prototype)

- **One bottom pill dock** — the single navigation control: Sky / Focus /
  Usage / GitHub with 1.5 px line icons + text. This merges UI-01 (floating
  pill), UI-03 (bottom-pinned bar), UI-06 (shaped active segment = ivory inset
  fill). There is exactly one menu — not three.
- **Ivory pill as the light object** (UI-09): on dark, the Review button and
  the active dock segment are the only ivory fills on the screen.
- **Inset-highlight chips** (UI-08): pill buttons (Review, Pause work) carry a
  faint top inset; secondary actions stay text/ghost.
- **UI-17:** the product is its own illustration — the sky scene *is* the
  interface, so no marketing illustration exists anywhere.
- **Masthead 62 px:** engraved sun mark + "Majarra", "Sample data"
  discriminator, language toggle (English/العربية), motion control labelled
  "Pause motion"/"Resume motion" (localized; reports a system reduced-motion
  preference distinctly), day/night.
- Touch targets ≥ 40 px; planet labels are real buttons; dock reachable on
  mobile above safe-area.

## Guidance (not yet built)

- UI-14 tier chips for bot roles/capability levels in a future settings or
  roster detail.
- Icons: consistent 1.5 px stroke inline SVG, no emoji anywhere.
