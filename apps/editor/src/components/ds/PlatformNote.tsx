import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { checkPlatform, docLookFromSystem, platformOf, type DsTokens, type PlatformFinding } from '@dc/core';

/**
 * What a platform profile says about this system (`platform` in tokens.json, `.design/platform-profile.md`): the platform's
 * name and what it changes or draws badly for the theme shown. Nothing renders for a system with no platform.
 */
export function PlatformNote({ t, theme }: { t: DsTokens; theme: string }) {
  const { t: tr } = useTranslation();
  const profile = platformOf(t.platform);
  const findings = useMemo(() => (profile ? checkPlatform(profile, docLookFromSystem(t, theme, undefined), t) : []), [profile, t, theme]);
  if (!profile) return null;
  return (
    <div className="dssection platform-note" data-testid="ds-platform" data-platform={profile.id}>
      <h3>{tr('ds.platform.title', { name: tr('ds.platform.name.wechat') /* the one profile today; a second adds its key and a switch here */ })}</h3>
      <p className="hint">{tr('ds.platform.intro', { column: profile.column })}</p>
      {findings.length ? <PlatformFindings findings={findings} /> : <p className="hint">{tr('ds.platform.none')}</p>}
    </div>
  );
}

/** The findings as list items (the design system's pages and the WeChat preview draw the same lines). */
export function PlatformFindings({ findings, className = 'platform-list' }: { findings: PlatformFinding[]; className?: string }) {
  const { t: tr } = useTranslation();
  return (
    <ul className={className} data-testid="platform-findings">
      {findings.map((f, n) => (
        <li key={n} className={f.severity === 'warn' ? 'error' : 'note'} data-code={f.code}>
          {tr(`ds.platform.code.${f.code}`, { ...f, element: 'element' in f ? f.element : '', role: 'role' in f ? tr(`ds.platform.role.${f.role}`) : '' })}
        </li>
      ))}
    </ul>
  );
}
