// The standalone editor's stylesheet in a production build: what `main.tsx` imports in development, plus KaTeX's,
// which the SDK build's editor loads with every other style instead of on first use. No script: `index.html`
// runs the editor from the SDK build (`sdk/spa.js`).
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import 'katex/dist/katex.min.css';
