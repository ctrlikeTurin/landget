/* Scroll reveal for marketing sections only (home extras, How it works, long text pages).
   Fade and rise once, never on lists that update (results, inbox). Skipped entirely for
   reduced-motion visitors, who simply see the content. */
(function () {
  'use strict';
  var main = document.getElementById('main');
  if (!main || !('IntersectionObserver' in window)) return;
  try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) { return; }
  var SEL = '.about > section, .about-steps li, #landing section, .page.prose > h2';
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  var queued = false;
  function scan() {
    queued = false;
    var els = main.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) {
      if (els[i].classList.contains('rv')) continue;
      els[i].classList.add('rv');
      io.observe(els[i]);
    }
  }
  new MutationObserver(function () { if (!queued) { queued = true; requestAnimationFrame(scan); } })
    .observe(main, { childList: true, subtree: true });
  scan();
})();
