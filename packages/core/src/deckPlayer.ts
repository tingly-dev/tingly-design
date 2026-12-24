/**
 * The player inside a deck's single-file HTML export (.design/single-page-html.md §9): one script and one
 * stylesheet, written as strings so the file stands alone. Two views of the same pages: paged (one slide,
 * scaled to the window) and long (every page stacked, scaled to the width, revealed as it comes into view,
 * with a progress bar and autoplay); plus an overview grid.
 *
 * The rules that both this player and the editor's Present need (which key pages, what counts as a swipe,
 * how fragments group) are plain functions here; the player gets their source through `toString()`, so
 * each is self-contained (no calls to other functions in this file) and there is one copy.
 */
import { fragmentGroups, fragmentIndex } from './slideFormat';

export type PlayAction = 'next' | 'prev' | 'first' | 'last';

/** What a key does to the page, or null when it is not a paging key. */
export function playKeyAction(key: string): PlayAction | null {
  if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || key === ' ') return 'next';
  if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp') return 'prev';
  if (key === 'Home') return 'first';
  if (key === 'End') return 'last';
  return null;
}

/** Where a paged deck is: a page and how many of its click steps (builds) are shown. */
export interface PagePos {
  index: number;
  step: number;
}

/**
 * One press forward (`1`) or back (`-1`) in paged view, shared by Present and the exported player so the two page alike
 * (`.design/single-page-html.md` §10.3). Forward shows the next step, then the next page. Back takes a step off first,
 * then goes to the previous page *finished* (every step shown), as PowerPoint and Keynote do. `null`: nothing to do (the
 * first page, no step left); `'end'`: forward past the last page. `builds(i)` is page `i`'s step count. Self-contained:
 * the player gets its source through `toString()`.
 */
export function pageStep(pos: PagePos, dir: 1 | -1, pages: number, builds: (index: number) => number): PagePos | 'end' | null {
  if (dir > 0) {
    if (pos.step < builds(pos.index)) return { index: pos.index, step: pos.step + 1 };
    return pos.index + 1 >= pages ? 'end' : { index: pos.index + 1, step: 0 };
  }
  if (pos.step > 0) return { index: pos.index, step: pos.step - 1 };
  if (pos.index <= 0) return null;
  return { index: pos.index - 1, step: builds(pos.index - 1) };
}

/** A finished touch (distance and time) as a page step: 1 next, -1 back, 0 not a swipe. */
export function swipeAction(dx: number, dy: number, ms: number): -1 | 0 | 1 {
  if (ms < 800 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) return dx > 0 ? -1 : 1;
  return 0;
}

/** The words the player's own controls carry (the editor fills them from its language). */
export interface PlayerLabels {
  view: string;
  overview: string;
  auto: string;
  notes: string;
  fullscreen: string;
  page: string;
  long: string;
  /** shown once on a phone-width window when the deck is landscape and the long view is open */
  landscape: string;
  dismiss: string;
}

export interface PlayerOptions {
  /** the deck has `<aside>` speaker notes in its pages and `N` shows them */
  notes: boolean;
  labels: PlayerLabels;
  /** how the long view is dressed (`deck.json` `longStyle`); absent is clean */
  style?: LongStyle;
}

/** The long view's looks (`.design/single-page-html.md` §10): clean is plain stacked pages; story adds a section label and a scroll-driven rise; cinematic adds a zoom-in and depth drift. */
export const LONG_STYLES = ['clean', 'story', 'cinematic'] as const;
export type LongStyle = (typeof LONG_STYLES)[number];

/** A page's entrance in the long view (a section's `data-long`): the style gives each page a default. */
export const LONG_ENTRANCES = ['none', 'fade', 'rise', 'zoom'] as const;

/** The style a deck asks for, clean when absent or unknown. */
export function longStyleOf(deck: { longStyle?: unknown }): LongStyle {
  return (LONG_STYLES as readonly unknown[]).includes(deck.longStyle) ? (deck.longStyle as LongStyle) : 'clean';
}

/** Each page's section name (`deck.json` sections: a section runs from its `start` page to the next start), by page id. */
export function sectionLabels(deck: { order: string[]; sections?: Record<string, { description: string; start: string }> }, ids: string[]): Record<string, string> {
  const starts = new Map<string, string>();
  for (const sec of Object.values(deck.sections ?? {})) if (sec?.start) starts.set(sec.start, sec.description ?? '');
  const out: Record<string, string> = {};
  let label = '';
  for (const id of deck.order) {
    if (starts.has(id)) label = starts.get(id) ?? '';
    if (ids.includes(id)) out[id] = label;
  }
  return out;
}

/** Width below which a page opens in the long view (as reveal.js's scroll view does). */
export const LONG_BELOW = 435;

/** Does a landscape deck's long view need the "text is small" hint in a window this wide (under 600px; `.design/single-page-html.md` §10.4)? Self-contained: the player carries its source. */
export function wantsLandscapeHint(W: number, H: number, width: number): boolean {
  return W >= H * 1.2 && width < 600;
}

const fn = (name: string, f: unknown) => `var ${name}=${String(f)};`;

/** The player's stylesheet, for a deck of `W`×`H`. */
export function deckPlayerCss(W: number, H: number): string {
  return `html,body{margin:0;height:100%;background:#111;overflow:hidden}
.deck{position:absolute;left:50%;top:50%;width:${W}px;height:${H}px;transform:translate(-50%,-50%) scale(var(--k,1))}
html[data-view=long],html[data-view=grid]{height:auto;overflow:auto}
html[data-view=long] body,html[data-view=grid] body{height:auto;overflow:visible}
html[data-view=long]{scroll-snap-type:y proximity}
html[data-view=long] .deck,html[data-view=grid] .deck{position:static;width:auto;height:auto;transform:none}
html[data-view=long] .dc-slide-host{display:block!important;width:calc(${W}px*var(--kw,1));height:calc(${H}px*var(--kw,1));margin:0 auto;scroll-snap-align:start}
html[data-view=long] .dc-slide-host>section,html[data-view=grid] .dc-slide-host>section{transform:scale(var(--kw,1));transform-origin:0 0}
html[data-view=grid] .deck{display:grid;grid-template-columns:repeat(auto-fill,calc(${W}px*var(--kg,.2)));gap:20px;padding:24px;justify-content:center}
html[data-view=grid] .dc-slide-host{display:block!important;width:calc(${W}px*var(--kg,.2));height:calc(${H}px*var(--kg,.2));cursor:pointer;outline:2px solid transparent;outline-offset:3px}
html[data-view=grid] .dc-slide-host>section{transform:scale(var(--kg,.2))}
html[data-view=grid] .dc-slide-host *{pointer-events:none}
html[data-view=grid] .dc-slide-host.on{outline-color:#6aa7ff}
.dc-slide-host.pre *{animation-play-state:paused!important}
.dp-bar{position:fixed;left:0;top:0;height:3px;width:0;background:#6aa7ff;z-index:9;display:none}
html[data-view=long] .dp-bar{display:block}
.dp-count{position:fixed;left:12px;bottom:10px;font:12px/1 system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.55);padding:5px 9px;border-radius:12px;z-index:9;opacity:0;transition:opacity .25s;pointer-events:none}
.dp-ui{position:fixed;right:12px;bottom:10px;display:flex;gap:6px;z-index:9;opacity:0;transition:opacity .25s}
.dp-ui button{width:32px;height:32px;border:0;border-radius:16px;background:rgba(0,0,0,.55);color:#fff;font:14px/1 system-ui,sans-serif;cursor:pointer}
.dp-ui button[aria-pressed=true]{background:#2f6fe0}
.dp-ui.show,.dp-count.show{opacity:1}
.dp-notes{position:fixed;left:0;right:0;bottom:0;max-height:34vh;overflow:auto;padding:14px 18px 16px;background:rgba(0,0,0,.82);color:#fff;font:16px/1.5 system-ui,sans-serif;z-index:8;display:none;white-space:pre-wrap}
.dp-notes.show{display:block}
html[data-view=long] .dc-slide-host[data-lo=fade].pre{opacity:0}
html[data-view=long] .dc-slide-host[data-lo=rise].pre{opacity:0;translate:0 48px}
html[data-view=long] .dc-slide-host[data-lo=zoom].pre{opacity:0;scale:.94}
html[data-view=long] .dc-slide-host[data-lo=fade],html[data-view=long] .dc-slide-host[data-lo=rise],html[data-view=long] .dc-slide-host[data-lo=zoom]{transition:opacity .7s ease,translate .7s ease,scale .7s ease}
@keyframes dp-fade{from{opacity:0}to{opacity:1}}
@keyframes dp-rise{from{opacity:0;translate:0 48px}to{opacity:1;translate:0 0}}
@keyframes dp-zoom{from{opacity:0;scale:.94}to{opacity:1;scale:1}}
@supports (animation-timeline:view()){
html[data-view=long] .dc-slide-host[data-lo=fade].pre,html[data-view=long] .dc-slide-host[data-lo=rise].pre,html[data-view=long] .dc-slide-host[data-lo=zoom].pre{opacity:1;translate:none;scale:none}
html[data-view=long] .dc-slide-host[data-lo=fade],html[data-view=long] .dc-slide-host[data-lo=rise],html[data-view=long] .dc-slide-host[data-lo=zoom]{transition:none;animation-timing-function:linear;animation-fill-mode:both;animation-timeline:view()}
html[data-view=long] .dc-slide-host[data-lo=fade]{animation-name:dp-fade;animation-range:entry 0% entry 55%}
html[data-view=long] .dc-slide-host[data-lo=rise]{animation-name:dp-rise;animation-range:entry 0% entry 55%}
html[data-view=long] .dc-slide-host[data-lo=zoom]{animation-name:dp-zoom;animation-range:entry 0% entry 60%}
}
html[data-view=long][data-ls=cinematic] [data-depth]{translate:0 calc(var(--py,0)*(1 - var(--d,1))*.35)}
.dp-hint{position:fixed;left:12px;right:12px;bottom:52px;display:none;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(0,0,0,.72);color:#fff;font:13px/1.4 system-ui,sans-serif;z-index:9;backdrop-filter:blur(8px)}
html[data-view=long] .dp-hint.show{display:flex}
.dp-hint button{flex:none;border:0;border-radius:12px;padding:6px 10px;background:rgba(255,255,255,.18);color:#fff;font:12px/1 system-ui,sans-serif;cursor:pointer}
.dp-tag{position:fixed;left:12px;top:12px;max-width:70vw;padding:6px 12px;border-radius:14px;background:rgba(0,0,0,.5);color:#fff;font:600 13px/1.2 system-ui,sans-serif;letter-spacing:.02em;z-index:9;display:none;opacity:0;transition:opacity .3s;pointer-events:none;backdrop-filter:blur(8px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html[data-view=long] .dp-tag.show{display:block;opacity:1}
@media (prefers-reduced-motion:reduce){html[data-view=long]{scroll-snap-type:none}html[data-view=long] .dc-slide-host{animation:none!important;transition:none!important;opacity:1!important;translate:none!important;scale:none!important}html[data-view=long] [data-depth]{translate:none!important}}`;
}

/** The player's script for a deck of `W`×`H`. Runs on `.deck>.dc-slide-host` pages. */
export function deckPlayerScript(W: number, H: number, opts: PlayerOptions): string {
  const labels = JSON.stringify(opts.labels).replace(/</g, '\\u003c');
  return `(function(){
${fn('playKeyAction', playKeyAction)}${fn('swipeAction', swipeAction)}${fn('pageStep', pageStep)}${fn('wantsLandscapeHint', wantsLandscapeHint)}${fn('fragmentGroups', fragmentGroups)}${fn('fragmentIndex', fragmentIndex)}
var W=${W},H=${H},NOTES=${opts.notes ? 'true' : 'false'},L=${labels},LONG_BELOW=${LONG_BELOW},STYLE=${JSON.stringify(opts.style ?? 'clean')},VIS=[];
var root=document.documentElement,slides=[].slice.call(document.querySelectorAll('.deck>.dc-slide-host'));
var reduce=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
var i=0,step=0,vio=null,back=[],view='page',before='page',autoOn=false,autoTimer=0,lastSwipe=0,touch=null,hideTimer=0,seen=[];
function $(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
// ---- click steps
function steps(s){var items=[].map.call(s.querySelectorAll('section .fragment'),function(el){return{el:el,index:fragmentIndex(el.getAttribute('data-fragment-index'))}});return fragmentGroups(items)}
function mark(n){var g=steps(slides[i]);step=Math.max(0,Math.min(g.length,n));g.forEach(function(grp,j){grp.forEach(function(el){el.classList.toggle('visible',j<step);el.classList.toggle('current-fragment',j===step-1)})})}
function reveal(s,all){var g=steps(s);if(all||reduce){g.forEach(function(grp){grp.forEach(function(el){el.classList.add('visible')})});return 0}g.forEach(function(grp,j){setTimeout(function(){grp.forEach(function(el){el.classList.add('visible')})},350*(j+1))});return g.length}
// ---- sizes
function fit(){var k=Math.min(innerWidth/W,innerHeight/H),kw=Math.min(innerWidth,W)/W;root.style.setProperty('--k',k);root.style.setProperty('--kw',kw);root.style.setProperty('--kg',Math.min(.2,(innerWidth-60)/W))}
// ---- which pages are on screen: a moving embed plays only on those (page: the open one; long: those in the window; overview: none)
function setVis(j,on){VIS[j]=on;slides[j].toggleAttribute('data-vis',on)}
function stopVis(){if(vio){vio.disconnect();vio=null}}
function pageVis(all){stopVis();slides.forEach(function(s,j){setVis(j,!all&&j===i)})}
function trackVis(){stopVis();if(!('IntersectionObserver' in window)){slides.forEach(function(s,j){setVis(j,true)});return}
  vio=new IntersectionObserver(function(es){es.forEach(function(e){setVis(slides.indexOf(e.target),e.isIntersecting)});drift()},{threshold:0});slides.forEach(function(s){vio.observe(s)})}
// ---- depth: an element with data-depth drifts against the scroll (0 hangs back, 1 moves with the page), cinematic only
var deep=[];slides.forEach(function(s,j){[].forEach.call(s.querySelectorAll('[data-depth]'),function(el){var d=parseFloat(el.getAttribute('data-depth'));el.style.setProperty('--d',isNaN(d)?1:Math.max(0,Math.min(1,d)));deep[j]=true})});
function drift(){if(STYLE!=='cinematic'||view!=='long')return;var kw=Math.min(innerWidth,W)/W,vc=innerHeight/2;slides.forEach(function(s,j){if(!deep[j]||!VIS[j])return;var r=s.getBoundingClientRect();s.style.setProperty('--py',Math.round((vc-(r.top+r.height/2))/kw)+'px')})}
// ---- how each page enters the long view
var LO_DEFAULT={clean:'none',story:'rise',cinematic:'zoom'}[STYLE]||'none';
slides.forEach(function(s){var sec=s.querySelector('section'),v=sec&&sec.getAttribute('data-long');s.setAttribute('data-lo',/^(none|fade|rise|zoom)$/.test(v||'')?v:LO_DEFAULT)});
root.setAttribute('data-ls',STYLE);
// ---- the three views
function setView(v){
  if(v==='grid'&&view!=='grid')before=view;
  view=v;root.setAttribute('data-view',v);
  slides.forEach(function(s,j){s.style.display=v==='page'&&j!==i?'none':'';s.classList.toggle('on',j===i)});
  if(v==='long')trackVis();else pageVis(v==='grid');
  if(v==='page'){mark(0);if(!reduce)slides[i].classList.remove('pre')}
  if(v==='long'){observe();requestAnimationFrame(function(){slides[i].scrollIntoView({block:'start',behavior:'instant'})})}
  if(v==='grid'){slides.forEach(function(s){s.classList.remove('pre');reveal(s,true)});requestAnimationFrame(function(){slides[i].scrollIntoView({block:'center'})})}
  buttons();place();hintCheck()
}
function place(){var h=view==='long'?'#long'+(i?'-'+(i+1):''):'#'+(i+1);try{history.replaceState(null,'',h)}catch(e){}count()}
function show(n,all){i=Math.max(0,Math.min(slides.length-1,n));if(view==='page'){slides.forEach(function(s,j){s.style.display=j===i?'':'none'});mark(all?1e9:0);pageVis(false)}else{slides[i].scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'})}slides.forEach(function(s,j){s.classList.toggle('on',j===i)});place();notes()}
function builds(j){return steps(slides[j]).length}
function move(dir){var r=pageStep({index:i,step:step},dir,slides.length,builds);if(!r||r==='end')return false;if(r.index!==i)show(r.index);mark(r.step);return true}
function next(){if(view==='page')move(1);else show(i+1)}
function prev(){if(view==='page')move(-1);else if(i>0)show(i-1)}
// ---- long view: a page plays when it comes into view
var io=null;
function observe(){
  if(io||!('IntersectionObserver' in window)||reduce){slides.forEach(function(s){s.classList.remove('pre');reveal(s,true)});return}
  slides.forEach(function(s,j){if(!seen[j])s.classList.add('pre')});
  io=new IntersectionObserver(function(es){es.forEach(function(e){var j=slides.indexOf(e.target);
    if(e.isIntersecting&&!seen[j]){seen[j]=true;e.target.classList.remove('pre');reveal(e.target,false)}})},{threshold:.35});
  slides.forEach(function(s){io.observe(s)})
}
function onScroll(){if(view!=='long')return;var y=scrollY,hh=innerHeight,m=document.documentElement.scrollHeight-hh;
  bar.style.width=(m>0?Math.min(100,y/m*100):100)+'%';
  var best=0,d=1e9;slides.forEach(function(s,j){var t=Math.abs(s.getBoundingClientRect().top);if(t<d){d=t;best=j}});
  if(best!==i){i=best;place();notes()}drift()}
// ---- autoplay: scroll on (or turn the page) by itself, stopping at the end or at any touch of the person
function dwell(){return view==='long'?1800+steps(slides[i]).length*350:1800}
function autoStop(){autoOn=false;clearTimeout(autoTimer);buttons()}
function autoTick(){if(!autoOn)return;if(i>=slides.length-1&&(view==='long'||step>=steps(slides[i]).length)){autoStop();return}
  if(view==='page')move(1);else show(i+1);autoTimer=setTimeout(autoTick,dwell()+(view==='long'?700:0))}
function autoStart(){if(view==='grid')setView(before);autoOn=true;buttons();autoTimer=setTimeout(autoTick,dwell())}
// ---- speaker notes (only when the file carries them)
var notesBox=NOTES?$('div','dp-notes'):null;
function notes(){if(!notesBox)return;var a=slides[i].querySelector('aside');notesBox.textContent=a?a.textContent.trim():''}
// ---- controls
var bar=$('div','dp-bar'),tag=$('div','dp-tag'),cnt=$('div','dp-count'),ui=$('div','dp-ui');
function btn(txt,label,fn){var b=$('button',null,txt);b.type='button';b.setAttribute('aria-label',label);b.title=label;b.addEventListener('click',function(e){e.stopPropagation();fn()});ui.appendChild(b);return b}
var bView=btn('\\u21c5',L.view,function(){setView(view==='long'?'page':'long')});
var bGrid=btn('\\u25a6',L.overview,function(){setView(view==='grid'?before:'grid')});
var bAuto=btn('\\u25b6',L.auto,function(){autoOn?autoStop():autoStart()});
if(notesBox)btn('N',L.notes,function(){notesBox.classList.toggle('show')});
btn('\\u25a1',L.fullscreen,function(){document.fullscreenElement?document.exitFullscreen():root.requestFullscreen&&root.requestFullscreen()});
function buttons(){bView.setAttribute('aria-pressed',view==='long');var vt=view==='long'?L.page:L.long;bView.title=vt;bView.setAttribute('aria-label',vt);bGrid.setAttribute('aria-pressed',view==='grid');bAuto.setAttribute('aria-pressed',autoOn);root.toggleAttribute('data-auto',autoOn);bAuto.textContent=autoOn?'\\u275a\\u275a':'\\u25b6'}
function count(){cnt.textContent=(i+1)+' / '+slides.length;var sec=slides[i].getAttribute('data-sec')||'';tag.textContent=sec;tag.classList.toggle('show',!!sec&&STYLE!=='clean');poke()}
function poke(){cnt.classList.add('show');ui.classList.add('show');clearTimeout(hideTimer);hideTimer=setTimeout(function(){cnt.classList.remove('show');ui.classList.remove('show')},2500)}
// ---- a landscape deck on a phone: say once that the text is small (the person can close it; the choice is kept)
var hint=$('div','dp-hint'),hintText=$('span',null,L.landscape),hintX=$('button',null,L.dismiss);hintX.type='button';
hint.appendChild(hintText);hint.appendChild(hintX);
function hintGone(){try{return localStorage.getItem('dp.landscape-hint')==='off'}catch(e){return false}}
function hintCheck(){hint.classList.toggle('show',view==='long'&&wantsLandscapeHint(W,H,innerWidth)&&!hintGone())}
hintX.addEventListener('click',function(e){e.stopPropagation();try{localStorage.setItem('dp.landscape-hint','off')}catch(x){}hintCheck()});
document.body.appendChild(hint);
document.body.appendChild(bar);document.body.appendChild(tag);document.body.appendChild(cnt);document.body.appendChild(ui);if(notesBox)document.body.appendChild(notesBox);
// ---- links: a hotspot target written as a slide id (or slides/<id>.html, or /<id>) finds its slide
function idOf(raw){return (raw||'').trim().split('#')[0].replace(/^\\.?\\//,'').replace(/^slides\\//,'').replace(/\\.html$/,'')}
function indexOfSlide(raw){var id=idOf(raw);for(var j=0;j<slides.length;j++)if(slides[j].getAttribute('data-slide')===id)return j;return -1}
function go(raw){
  var id=raw.trim();
  if(!id||id.charAt(0)==='#')return false;
  if(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(id)){
    try{var u=new URL(id);if(/^(https?|mailto):$/.test(u.protocol)){window.open(id,'_blank','noopener');return true}}catch(e){}
    return true;
  }
  var j=indexOfSlide(id);
  if(j>=0&&j!==i){back.push(i);show(j);return true}
  return true;
}
function target(e){return e.target.closest&&e.target.closest('[data-goto],a[href]')}
[].forEach.call(document.querySelectorAll('[data-goto],a[href]'),function(el){if(!el.hasAttribute('tabindex'))el.setAttribute('tabindex','0');el.style.cursor='pointer'});
// ---- input
addEventListener('resize',function(){fit();hintCheck()});addEventListener('scroll',onScroll,{passive:true});
['wheel','touchstart','mousedown'].forEach(function(n){addEventListener(n,function(){if(autoOn)autoStop()},{passive:true})});
addEventListener('mousemove',poke);
addEventListener('keydown',function(e){
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  if(autoOn&&e.key!=='a'&&e.key!=='A')autoStop();
  if(e.key==='Enter'||e.key===' '){var a=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('[data-goto],a[href]');if(a){var r=a.getAttribute('data-goto')||a.getAttribute('href')||'';if(go(r)){e.preventDefault();return}}}
  var k=e.key.toLowerCase();
  if(e.key==='Escape'){if(view==='grid')setView(before);return}
  if(k==='v'){setView(view==='long'?'page':'long');return}
  if(k==='o'){setView(view==='grid'?before:'grid');return}
  if(k==='a'){autoOn?autoStop():autoStart();return}
  if(k==='f'){document.fullscreenElement?document.exitFullscreen():root.requestFullscreen&&root.requestFullscreen();return}
  if(k==='n'&&notesBox){notesBox.classList.toggle('show');return}
  if(e.key==='Backspace'){e.preventDefault();if(back.length)show(back.pop());else prev();return}
  var act=playKeyAction(e.key);
  if(!act)return;
  e.preventDefault();
  if(view==='grid'){if(act==='next')show(i+1);else if(act==='prev')show(i-1);return}
  if(act==='next')next();else if(act==='prev')prev();else if(act==='first')show(0);else show(slides.length-1)
});
addEventListener('click',function(e){
  if(e.target.closest&&e.target.closest('.dp-ui'))return;
  if(view==='grid'){var h=e.target.closest&&e.target.closest('.dc-slide-host');var j=h?slides.indexOf(h):-1;if(j>=0){i=j;setView(before)}return}
  var a=target(e);if(a){var r=a.getAttribute('data-goto')||a.getAttribute('href')||'';if(go(r)){e.preventDefault();return}}
  if(view!=='page'||Date.now()-lastSwipe<400)return;
  if(e.clientX<innerWidth/4)prev();else next()
});
addEventListener('touchstart',function(e){var p=e.touches[0];touch={x:p.clientX,y:p.clientY,at:Date.now()};poke()},{passive:true});
addEventListener('touchend',function(e){var s=touch;touch=null;if(!s||view!=='page')return;var p=e.changedTouches[0],a=swipeAction(p.clientX-s.x,p.clientY-s.y,Date.now()-s.at);if(a){lastSwipe=Date.now();if(a>0)next();else prev()}},{passive:true});
// ---- start: the address says the page and the view; a narrow window starts long
var h=location.hash.slice(1),m=/^long(?:-(\\d+))?$/.exec(h);
i=Math.max(0,Math.min(slides.length-1,((m?parseInt(m[1],10):parseInt(h,10))||1)-1));
fit();setView(m||(!h&&innerWidth<LONG_BELOW)?'long':'page');notes();
})();`;
}
