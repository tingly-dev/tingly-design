// Ported from tingly-box frontend/packages/composer/src/icons.tsx @ 73a3adc7e. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import { IconArrowUp, IconPaperclip, IconPlayerStopFilled, IconPlus } from '@tabler/icons-react';
import { tablerMui, tablerMuiFilled } from '../icons';

// The composer's icons. Most come from @tingly/ui; these four are drawn the
// way Projects drew them before the composer had its own package.
export { ChevronRight, Close, Description, ExpandMore, Settings } from '../icons';
export const ArrowUpward = tablerMui(IconArrowUp);
export const Stop = tablerMuiFilled(IconPlayerStopFilled);
export const Attach = tablerMui(IconPaperclip);
export const Add = tablerMui(IconPlus);
