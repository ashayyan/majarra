// Brand fonts (BRAND.md §4), all SIL OFL, bundled by Vite into dist/assets. No font is fetched at runtime.
// Each CSS file declares per-subset @font-face rules with unicode-range, so only the subsets in use load.
// The variable package registers its family as "Readex Pro Variable".
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource-variable/readex-pro/wght.css';
