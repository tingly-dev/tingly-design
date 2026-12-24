/**
 * A scrolled motion scene (`data-scroll`) as one HTML file anyone can open (`.design/scroll-long-page.md` §5.4):
 * the page is as tall as the scroll takes, the scene is mounted by the motion runtime in a fixed frame scaled to
 * the window's width, and each scroll event seeks it to the matching time, so the page, the sampler, the video
 * and the editor draw the same frame. Chapters (`data-beats`) are a dot navigation and `#chapter` anchors, a bar
 * shows the progress, the format that fits the window's width is the one drawn (a narrow format is a phone's
 * layout). Pure: strings in, one string out; the runtime and the scenes come from the caller.
 */

export interface ScrollFormat {
  size: [number, number];
  /** How far the layout travels, design px. */
  span: number;
  /** Scroll px per second, for turning where an element is into the scene time the reader reaches it. */
  pps?: number;
  chapters: { name: string; at: number }[];
  /** Elements that play once when reached (`data-play="once"`): their index in the scene and the scene time they start at. */
  play?: { index: number; delay: number }[];
}

export interface ScrollPlayerInput {
  title: string;
  /** The piece's `motion.json` without its note (and without faces: `faceCss` carries them). */
  motion: unknown;
  scenes: Record<string, string>;
  files: Record<string, string>;
  boardRuntime?: unknown;
  /** The motion runtime (an IIFE, with `</script` already escaped). */
  runtime: string;
  formats: Record<string, ScrollFormat>;
  /** `@font-face` rules and links for the piece's faces, fonts inlined where they could be. */
  faceHtml: string;
  labels: { chapters: string; progress: string; noscript: string };
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

const CSS = `html,body{margin:0;background:#111}body{font:14px system-ui}#stage{position:fixed;left:0;top:0;right:0;bottom:0;overflow:hidden}#root{position:absolute;left:0;top:0;transform-origin:0 0}#bar{position:fixed;left:0;top:0;height:3px;width:100%;background:#2f6fed;transform-origin:0 0;transform:scaleX(0);z-index:9}#nav{position:fixed;right:16px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:12px;z-index:9;mix-blend-mode:difference}#nav a{position:relative;display:block;width:8px;height:8px;color:#fff;text-decoration:none;font-size:12px}#nav a span{position:absolute;right:16px;top:-3px;white-space:nowrap;opacity:0;transition:opacity .2s}#nav a:hover span,#nav a:focus-visible span,#nav a.on span{opacity:.9}#nav i{display:block;width:8px;height:8px;border-radius:50%;background:#fff;opacity:.45;transition:.2s}#nav a.on i{opacity:1;transform:scale(1.4)}@media (max-width:600px){#nav{display:none}}noscript{position:fixed;left:0;right:0;top:0;padding:16px;background:#fff;color:#111;z-index:10}`;

export function scrollPlayerPage(i: ScrollPlayerInput): string {
  const boot = `const motion=${json(i.motion)},scenes=${json(i.scenes)},files=${json(i.files)},boardRuntime=${json(i.boardRuntime ?? null)}||undefined,formats=${json(i.formats)};
const root=document.getElementById('root'),stageBox=document.getElementById('stage'),space=document.getElementById('space'),bar=document.getElementById('bar'),nav=document.getElementById('nav');
let stage,format,s=1,maxY=1,chapters=[],loading=0,plays=[],ticking=false;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
function pick(){const w=innerWidth;let best=null,gap=Infinity;for(const [n,f] of Object.entries(formats)){const g=Math.abs(Math.log(f.size[0]/w));if(g<gap){gap=g;best=n}}return best}
function fit(){if(!stage)return;const f=formats[format];s=innerWidth/f.size[0];root.style.width=f.size[0]+'px';root.style.height=f.size[1]+'px';root.style.transform='scale('+s+')';maxY=Math.max(1,f.span*s);space.style.height=(innerHeight+maxY)+'px';stageBox.style.background=getComputedStyle(root).backgroundColor}
const timeAt=()=>clamp(scrollY/maxY,0,1)*stage.duration;
const PLAY_MS=4000;
function frame(){if(!stage)return;const t=timeAt(),now=performance.now();let live=false;for(const p of plays){if(p.at==null&&scrollY/s+formats[format].size[1]*0.85>=p.top)p.at=now;if(p.at!=null&&now-p.at<PLAY_MS)live=true}
const own=new Map(plays.filter(p=>p.at!=null).map(p=>[p.el,Math.min(p.delay,p.reach)+(now-p.at)]));stage.seek(t,own.size&&!reduced()?{at:el=>own.get(el)}:undefined);if(live&&!ticking){ticking=true;requestAnimationFrame(()=>{ticking=false;frame()})}bar.style.transform='scaleX('+clamp(scrollY/maxY,0,1)+')';let cur=0;chapters.forEach((c,i)=>{if(scrollY>=c.y-innerHeight*0.4)cur=i});chapters.forEach((c,i)=>c.a.classList.toggle('on',i===cur))}
function go(y){scrollTo({top:y,behavior:reduced()?'auto':'smooth'})}
function buildNav(){nav.innerHTML='';const f=formats[format];chapters=f.chapters.map(c=>{const a=document.createElement('a');a.href='#'+c.name;a.innerHTML='<i></i><span></span>';a.lastChild.textContent=c.name;const o={name:c.name,at:c.at,a,y:0};a.onclick=e=>{e.preventDefault();history.replaceState(null,'','#'+c.name);go(o.y)};nav.appendChild(a);return o});place()}
function place(){chapters.forEach(c=>{c.y=clamp(c.at/stage.duration,0,1)*maxY})}
async function load(){const mine=++loading;format=pick();stage&&stage.destroy();stage=null;const next=await dcMotion.mount({motion,scenes,files,boardRuntime,format,root});if(mine!==loading){next.destroy();return}stage=next;const els=stage.parts[0]?stage.parts[0].els:[];plays=(formats[format].play||[]).map(p=>{const el=els[p.index],top=el?parseFloat(el.style.top)||0:0;return{el,delay:p.delay,top,reach:Math.max(0,(top-formats[format].size[1]*0.85)/(formats[format].pps||200)*1000),at:null}}).filter(p=>p.el);fit();buildNav();frame();const h=decodeURIComponent(location.hash.slice(1)),c=chapters.find(c=>c.name===h);if(c)scrollTo(0,c.y)}
let queued=false;addEventListener('scroll',()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;frame()})},{passive:true});
addEventListener('hashchange',()=>{const c=chapters.find(c=>c.name===decodeURIComponent(location.hash.slice(1)));if(c)go(c.y)});
addEventListener('resize',()=>{if(pick()!==format)load();else if(stage){fit();place();frame()}});
load();`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(i.title)}</title><style>${CSS}</style>${i.faceHtml}</head><body><div id="bar" role="progressbar" aria-label="${esc(i.labels.progress)}"></div><nav id="nav" aria-label="${esc(i.labels.chapters)}"></nav><div id="stage"><div id="root"></div></div><div id="space"></div><noscript>${esc(i.labels.noscript)}</noscript><script>${i.runtime}</script><script>${boot.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
