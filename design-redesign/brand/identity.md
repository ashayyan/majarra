# Majarra Abyss identity

The product is an Arabic-first desktop workspace. Abyss should feel calm while idle and legible in motion. This slice establishes colors and identity; it does not replace screen layouts or contract semantics.

## Color roles

| Role | Abyss dark (default) | Daylight |
| --- | --- | --- |
| Background / surface / raised / hover | `#06111B` / `#0E1D2B` / `#14273A` / `#1A3248` | `#F3F8FB` / `#FFFFFF` / `#E8F1F6` / `#DCE9F1` |
| Primary / soft | `#22C7EE` / 14% cyan | `#0284A8` / 10% cerulean |
| Accent / soft | `#FF8A78` / 14% coral | `#D9533F` / 10% terracotta |
| Text / muted / subtle | `#E7F7FB` / `#8BA8BA` / `#5A7A8F` | `#071624` / `#3E5C70` / `#688496` |
| Subtle / active borders | Ice-white 8% / cyan 28% | Ink 9% / cerulean 30% |
| Success / warning / danger / info | `#34D399` / `#FBBF24` / `#FF6B6B` / `#22C7EE` | `#17704F` / `#825500` / `#B23638` / `#006885` |

The daylight cerulean is **4.31:1 against white**, below the 4.5:1 threshold for normal text. Keep the exact cerulean for the identity and focus ring, and use `--primary-ink: #006885` (6.33:1 against white) for daylight primary text and white-on-cerulean buttons. Subtle text colors are not for essential small text. The focus indicator combines a 2 px outline with a soft outer halo.

The dark chart sequence is cyan `#22C7EE`, coral `#FF8A78`, mint `#6EE7B7`, lilac `#A78BFA`, amber `#FCD34D`, and blue `#60A5FA`. Daylight has deeper counterparts. Pair series with labels or distinguishing shapes. Existing CSS names remain aliases; author new surfaces using semantic roles in `apps/desktop/renderer/src/styles/tokens.css`.

## Mark, type and character

- **Majarra mark:** one asymmetric sweep inspired by Meem (م), around a single warm solar core. No dots in orbit, glow, or gradients needed for the silhouette. `sprites/MajarraMark.tsx` uses fixed cyan/coral (`#22C7EE` / `#FF8A78`) or `currentColor` in monochrome; use it next to a text label. The vector is designed for 16–256 px; check both extremes visually before treating them as approved. The desktop icon and installer are not changed in this slice.
- **Typography:** Readex Pro for headings and IBM Plex Sans Arabic for UI/body; Pixelify Sans for the existing Latin wordmark and Jersey 10 for display numbers only. Use ordinary tabular numbers in dense rows. Keep copy in both locale files and honor RTL logical placement.
- **Living character:** Suhail is the guide, not the logo. Bot planets retain identities across themes; waiting and error need readable labels, and comets indicate handoffs without replacing the underlying event. Keep the rail's “You” affordance distinct from Majarra branding.
- **Motion:** 100 / 180 / 280 / 480 ms, with expo-out and restrained spring. The title mark enters once; the drawer and onboarding marks stay static. Motion respects system and in-app reduce-motion settings and never gates interaction.
