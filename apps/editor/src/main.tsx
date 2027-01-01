// The development entry: the standalone editor's styles, then the editor itself (`spa.tsx`). A production build
// loads the same two halves separately: the styles from the shell (`shell.ts`), the editor from the SDK build.
// Tingly Box's bundled Latin typeface (see fontSans in @tingly/ui theme/fonts.ts, synced from
// frontend/packages/ui/src/theme/fonts.ts): the composer and the rest of the chrome measure
// the same text as Tingly Box does instead of falling to whatever sans the OS has.
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import './spa';
