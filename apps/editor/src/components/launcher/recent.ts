import { goTo } from '../../host';
import { rememberOpen, readRecent } from '@dc/portal/recent';

/** The portal remembers recents; opening one is this app's navigation (host.goTo). */
export { readRecent };
export function open(name: string): void {
  rememberOpen(name);
  goTo(name);
}
