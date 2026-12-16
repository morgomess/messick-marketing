// Only fixed event names and editorial IDs are used. No form fields, query strings or contact details.
(() => {
  function record(event, sample) {
    if (typeof window.clarity !== 'function') return;
    try {
      window.clarity('event', event);
      if (sample && /^[a-z0-9-]{1,96}$/.test(sample)) {
        window.clarity('event', event + '_' + sample);
      }
    } catch { /* Navigation and forms must work without analytics. */ }
  }

  document.addEventListener('click', e => {
    const link = e.target.closest('a[href]');
    if (!link || e.defaultPrevented) return;
    if (link.hostname === 'calendly.com') {
      record('booking_click');
    } else if (link.pathname.startsWith('/websites/')) {
      record('demo_open', link.dataset.sample);
    } else if (link.dataset.sample) {
      record('sample_open', link.dataset.sample);
    }
  });
  const started = new WeakSet();
  document.addEventListener('playing', e => {
    const video = e.target;
    if (video.matches('video[data-sample]') && !started.has(video)) {
      started.add(video);
      record('sample_play', video.dataset.sample);
    }
  }, true);
  document.addEventListener('inquiry:success', () => record('inquiry_success'));

  const menu = document.getElementById('navLinks');
  const button = document.getElementById('hamburger');
  if (!menu || !button || button.hasAttribute('aria-expanded')) return;
  const sync = () => button.setAttribute('aria-expanded', String(menu.classList.contains('open')));
  button.setAttribute('aria-controls', menu.id);
  sync();
  new MutationObserver(sync).observe(menu, {attributes: true, attributeFilter: ['class']});
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.classList.contains('open')) {
      menu.classList.remove('open');
      button.focus();
    }
  });
  menu.addEventListener('click', e => {
    if (e.target.closest('a')) menu.classList.remove('open');
  });
})();
