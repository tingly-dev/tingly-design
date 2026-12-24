// No parser dependency: static card previews need only these defaults.
export const SLIDE_W = 1920;
export const SLIDE_H = 1080;

/**
 * Hide and lock, as the layers tree writes them: boolean attributes on the
 * element itself, so a hand edit, Claude Code and the editor all see the same
 * state. Hidden is not drawn anywhere (stage, play, export); locked can't be
 * picked, dragged, resized or retyped on the stage, and the panel shows its
 * properties read-only.
 * Both apply to everything inside the element.
 */
export const HIDE_ATTR = 'data-hide';
export const LOCK_ATTR = 'data-lock';
/** The stylesheet half of hide, shared by every runtime and the deck export. */
export const HIDE_CSS = `[${HIDE_ATTR}]{display:none!important}`;

/** The base stylesheet for the slide subset: tag defaults and what "no display" means. */
export const SLIDE_BASE_CSS = `
${HIDE_CSS}
.dc-slide-host{position:relative;width:${SLIDE_W}px;height:${SLIDE_H}px;overflow:hidden}
.dc-slide-host section{position:relative;width:${SLIDE_W}px;height:${SLIDE_H}px;overflow:hidden;box-sizing:border-box;font-size:32px;line-height:1.4;font-weight:400}
.dc-slide-host section *{box-sizing:border-box;margin:0}
.dc-slide-host section:not([style*=display]),.dc-slide-host section div:not([style*=display]){display:flex;flex-direction:column}
.dc-slide-host section div[style*=display]{display:flex}
.dc-slide-host section h1{font-size:96px;font-weight:600;line-height:1.1}
.dc-slide-host section h2{font-size:64px;font-weight:600;line-height:1.15}
.dc-slide-host section h3{font-size:44px;font-weight:600;line-height:1.2}
.dc-slide-host section h1,.dc-slide-host section h2,.dc-slide-host section h3,.dc-slide-host section p{overflow-wrap:break-word}
.dc-slide-host section ul,.dc-slide-host section ol{padding-left:1.2em}
.dc-slide-host section li+li{margin-top:.3em}
.dc-slide-host section [data-text]{gap:.5em}
.dc-slide-host section [data-text] ul,.dc-slide-host section [data-text] ol{padding-left:var(--dc-indent,1.2em)}
.dc-slide-host section img{display:block;max-width:none}
.dc-slide-host section svg{display:block}
.dc-slide-host section table{border-collapse:collapse;width:100%}
.dc-slide-host section th,.dc-slide-host section td{padding:.35em .6em;border-bottom:1px solid rgba(127,127,127,.35);text-align:left;vertical-align:top}
.dc-slide-host section th{font-weight:600}
.dc-slide-host section hr{border:0;border-top:2px solid currentColor;width:100%;height:0}
.dc-slide-host section a{color:inherit}
.dc-slide-host section aside{display:none}
.dc-slide-host section[hidden]{display:flex}
.dc-slide-host section[data-camera],.dc-slide-host section[data-scroll]{overflow:visible}
.dc-slide-host x-shape,.dc-slide-host x-icon,.dc-slide-host x-embed{display:block}
.dc-slide-host x-icon{width:48px;height:48px}
.dc-slide-host x-connector{display:block;position:absolute;left:0;top:0;width:0;height:0;overflow:visible}
`;
