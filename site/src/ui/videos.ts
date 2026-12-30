/**
 * The promo videos (`.promo video`), rendered in CI from projects/tingly-design-motion:
 * each plays muted while it is on screen and pauses when it leaves. Under reduced
 * motion they wait for the person to press play. Only the video shown at this
 * width plays (CSS hides the wide one on narrow screens).
 */
export function mountVideos(): void {
  const videos = [...document.querySelectorAll<HTMLVideoElement>('.promo video')];
  if (!videos.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target as HTMLVideoElement;
      if (e.isIntersecting && v.offsetParent) void v.play().catch(() => {});
      else v.pause();
    }
  }, { threshold: 0.35 });
  videos.forEach((v) => io.observe(v));
}
