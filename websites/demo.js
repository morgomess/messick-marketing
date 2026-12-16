// Measure the entire sticky header, including the portfolio notice.
(() => {
  const header = document.querySelector('header');
  if (header) {
    const syncHeader = () => document.documentElement.style.setProperty('--mm-header', header.offsetHeight + 'px');
    syncHeader();
    if ('ResizeObserver' in window) new ResizeObserver(syncHeader).observe(header);
    else window.addEventListener('resize', syncHeader);

    const toggle = header.querySelector('button.hamburger');
    const menu = toggle && document.getElementById(toggle.getAttribute('aria-controls'));
    if (menu) {
      const syncMenu = () => toggle.setAttribute('aria-expanded', String(menu.classList.contains('open')));
      new MutationObserver(syncMenu).observe(menu, {attributes: true, attributeFilter: ['class']});
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.classList.contains('open')) {
          toggle.click();
          toggle.focus();
        }
      });
    }
  }

  // Fictional contact actions have no external destination, even without JS.
  if (!document.querySelector('[data-demo-action]')) return;
  const notice = 'This example shows a design for a fictional practice. Calls, messages and bookings are unavailable.';
  const panel = document.createElement('dialog');
  panel.className = 'mm-stop';
  panel.setAttribute('aria-labelledby', 'mm-preview-title');
  panel.setAttribute('aria-describedby', 'mm-preview-description');
  if (typeof panel.showModal === 'function') {
    panel.innerHTML = '<strong id="mm-preview-title">Design preview</strong><p id="mm-preview-description"></p><button type="button">Back to the demo</button>';
    panel.querySelector('p').textContent = notice;
    panel.querySelector('button').addEventListener('click', () => panel.close());
    document.body.appendChild(panel);
  }
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-demo-action]')) return;
    event.preventDefault();
    if (typeof panel.showModal === 'function') panel.showModal();
    else window.alert(notice);
  });
})();
