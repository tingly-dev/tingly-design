// The homepage's one script: the nav, icons, tabs, copy buttons, the design
// hero and the promo videos. Laid out like Tingly Box's homepage
// (homepage/src/main.ts, ef996d0ba), with only what Tingly Design's page uses.
import './styles.css';
import { startDesignGraph } from './hero/design';
import { mountCopyButtons } from './ui/copy';
import { mountIcons } from './ui/icons';
import { mountNavHighlight } from './ui/nav';
import { mountReveal } from './ui/reveal';
import { mountSwitchers } from './ui/switcher';
import { mountTabs } from './ui/tabs';
import { mountVideos } from './ui/videos';

mountSwitchers();
mountIcons();
mountTabs();
mountCopyButtons();
mountNavHighlight();
mountReveal('.section-head, .feature, .frame:not(.hero .frame), .doc-links a, .next-steps li, .promo figure');
mountVideos();

const designGraph = document.querySelector<SVGSVGElement>('#td-graph');
if (designGraph) startDesignGraph(designGraph);
