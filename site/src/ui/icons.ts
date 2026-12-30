// Ported from Tingly Box's homepage (homepage/src/ui/icons.ts, ef996d0ba).
// Tabler icons (same family as the editor) inlined into `<i data-icon="name">`.
import adjustmentsHorizontal from '@tabler/icons/outline/adjustments-horizontal.svg?raw';
import arrowUpRight from '@tabler/icons/outline/arrow-up-right.svg?raw';
import artboard from '@tabler/icons/outline/artboard.svg?raw';
import book from '@tabler/icons/outline/book.svg?raw';
import brandGithub from '@tabler/icons/outline/brand-github.svg?raw';
import bug from '@tabler/icons/outline/bug.svg?raw';
import chartHistogram from '@tabler/icons/outline/chart-histogram.svg?raw';
import components from '@tabler/icons/outline/components.svg?raw';
import fileText from '@tabler/icons/outline/file-text.svg?raw';
import fileZip from '@tabler/icons/outline/file-zip.svg?raw';
import history from '@tabler/icons/outline/history.svg?raw';
import movie from '@tabler/icons/outline/movie.svg?raw';
import playerPlay from '@tabler/icons/outline/player-play.svg?raw';
import plugConnected from '@tabler/icons/outline/plug-connected.svg?raw';
import presentation from '@tabler/icons/outline/presentation.svg?raw';
import route from '@tabler/icons/outline/route.svg?raw';
import terminal2 from '@tabler/icons/outline/terminal-2.svg?raw';
import user from '@tabler/icons/outline/user.svg?raw';

const ICONS: Record<string, string> = {
  'adjustments-horizontal': adjustmentsHorizontal,
  'arrow-up-right': arrowUpRight,
  'artboard': artboard,
  'book': book,
  'brand-github': brandGithub,
  'bug': bug,
  'chart-histogram': chartHistogram,
  'components': components,
  'file-text': fileText,
  'file-zip': fileZip,
  'history': history,
  'movie': movie,
  'player-play': playerPlay,
  'plug-connected': plugConnected,
  'presentation': presentation,
  'route': route,
  'terminal-2': terminal2,
  'user': user,
};

export function iconSvg(name: string): string {
  const svg = ICONS[name];
  if (!svg) throw new Error(`unknown icon: ${name}`);
  return svg;
}

export function mountIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-icon]')) {
    if (!el.firstElementChild) el.innerHTML = iconSvg(el.dataset.icon ?? '');
  }
}
