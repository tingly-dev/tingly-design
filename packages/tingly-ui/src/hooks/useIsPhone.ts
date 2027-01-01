// Ported from tingly-box frontend/packages/ui/src/hooks/useIsPhone.ts @ 7b537badd. Synced by scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import { useMediaQuery } from '@mui/material';
import { PHONE_QUERY } from '../theme/mobile';

/** Whether this is a phone-sized touch screen (see `PHONE_QUERY`). Read synchronously, so there is no desktop flash. */
export function useIsPhone(): boolean {
    return useMediaQuery(PHONE_QUERY, { noSsr: true });
}
