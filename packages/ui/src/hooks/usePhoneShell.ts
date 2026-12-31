// Ported from tingly-box frontend/packages/ui/src/hooks/usePhoneShell.ts @ ccda4bc0b. Synced by packages/ui/scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import { createContext, useContext } from 'react';

/**
 * True inside the phone shell (`MobileShell`). Pages and shared components
 * switch their phone layout on this, not on the viewport: `?ui=mobile` on a
 * laptop must look like the phone, and a narrow desktop window must not.
 */
export const PhoneShellContext = createContext(false);

export function usePhoneShell(): boolean {
    return useContext(PhoneShellContext);
}
