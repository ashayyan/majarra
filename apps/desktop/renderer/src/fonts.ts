// The app's two fonts, both SIL OFL 1.1, bundled by Vite into dist/assets. No font is fetched at runtime.
// Mona Sans is every word of the interface; its width axis draws the wider titles (--wide in tokens.css).
// JetBrains Mono is for code only. Each file declares its subsets with unicode-range, so only what is
// used loads. The families register as "Mona Sans Variable" and "JetBrains Mono Variable".
import '@fontsource-variable/mona-sans/wdth.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
