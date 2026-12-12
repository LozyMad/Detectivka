(() => {
  'use strict';

  const menu = document.querySelector('.menu-toggle');
  const navigation = document.getElementById('navigation');
  const sticky = document.querySelector('.mobile-cta');
  const mobile = matchMedia('(max-width: 700px)');
  const visibleActions = new Set();

  function updateSticky() {
    sticky.hidden = !('IntersectionObserver' in window) || !mobile.matches || visibleActions.size > 0 ||
      menu.getAttribute('aria-expanded') === 'true' || !!document.querySelector('dialog[open]');
  }

  function setupNavigation() {
    function toggleMenu(open) {
      menu.setAttribute('aria-expanded', String(open));
      navigation.classList.toggle('is-open', open);
      updateSticky();
    }
    menu.addEventListener('click', () => toggleMenu(menu.getAttribute('aria-expanded') !== 'true'));
    navigation.addEventListener('click', event => {
      if (event.target.closest('a')) toggleMenu(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
        toggleMenu(false);
        menu.focus();
      }
    });
    document.querySelector('.header').classList.add('has-menu');
    menu.hidden = false;
  }

  function setupSticky() {
    if (!('IntersectionObserver' in window)) return;
    // Hide the fixed bar for the entire case section, even before its buttons scroll into view.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visibleActions.add(entry.target);
        else visibleActions.delete(entry.target);
      }
      updateSticky();
    });
    document.querySelectorAll('.hero, .cases, .press-excerpt, .gathering-formats [data-demo], .start-outro, .step-navigation, .final-cta, .footer')
      .forEach(element => observer.observe(element));
    mobile.addEventListener('change', updateSticky);
  }

  function setupDialogs() {
    if (!window.HTMLDialogElement?.prototype.showModal) return;
    const largePoster = matchMedia('(min-width: 721px)');
    function loadPoster(dialog) {
      const poster = dialog?.querySelector('[data-src]');
      if (!poster || !largePoster.matches) return;
      poster.src = poster.dataset.src;
      poster.removeAttribute('data-src');
    }
    largePoster.addEventListener('change', () => loadPoster(document.querySelector('dialog[open]')));

    for (const trigger of document.querySelectorAll('[aria-haspopup="dialog"]')) {
      const dialog = document.getElementById(trigger.getAttribute('aria-controls'));
      trigger.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (trigger.dataset.case) {
          loadPoster(dialog);
          window.demoAttribution?.track('landing_case_open', { product: trigger.dataset.case });
        } else {
          const image = document.getElementById('image-preview-content');
          image.alt = trigger.dataset.imageTitle;
          image.src = trigger.href;
          document.getElementById('image-preview-title').textContent = image.alt;
          window.demoAttribution?.track('landing_product_image_open', { image: 'newspaper' });
        }
        dialog.showModal();
        document.body.classList.add('dialog-open');
        updateSticky();
      });
      trigger.hidden = false;
      dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
      });
      dialog.addEventListener('close', () => {
        document.body.classList.remove('dialog-open');
        trigger.focus({ preventScroll: true });
        updateSticky();
      });
    }
  }

  function setupZoom() {
    const viewport = document.querySelector('.image-preview-viewport');
    const out = document.querySelector('[data-image-zoom-out]');
    const value = document.querySelector('[data-image-zoom-value]');
    const into = document.querySelector('[data-image-zoom-in]');
    const levels = [1, 1.5, 2, 3, 4];
    let index = 0;
    function zoom(next) {
      const previous = levels[index];
      index = Math.max(0, Math.min(levels.length - 1, next));
      const scale = levels[index];
      const left = viewport.scrollLeft * scale / previous;
      const top = viewport.scrollTop * scale / previous;
      viewport.style.setProperty('--image-zoom', scale * 100 + '%');
      value.value = scale * 100 + '%';
      out.disabled = index === 0;
      into.disabled = index === levels.length - 1;
      viewport.scrollTo(left, top);
    }
    function reset() {
      zoom(0);
      viewport.scrollTo(0, 0);
    }
    out.addEventListener('click', () => zoom(index - 1));
    into.addEventListener('click', () => zoom(index + 1));
    matchMedia('(max-width: 1180px)').addEventListener('change', reset);
    document.getElementById('image-preview').addEventListener('close', reset);
    reset();
  }

  function setupSteps() {
    const rail = document.getElementById('start-steps');
    const cards = Array.from(rail.children);
    const buttons = Array.from(document.querySelectorAll('.step-dots button'));
    const compact = matchMedia('(max-width: 767px)');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let active = 0;
    let scheduled = false;
    function mark(index) {
      buttons[active].removeAttribute('aria-current');
      buttons[index].setAttribute('aria-current', 'step');
      active = index;
    }
    function move(index) {
      const target = Math.max(0, Math.min(cards.length - 1, index));
      const card = cards[target].getBoundingClientRect();
      const left = rail.scrollLeft + card.left - rail.getBoundingClientRect().left - (rail.clientWidth - card.width) / 2;
      rail.scrollTo({ left, behavior: reduced.matches ? 'instant' : 'smooth' });
      mark(target);
    }
    buttons.forEach((button, index) => button.addEventListener('click', () => move(index)));
    rail.addEventListener('keydown', event => {
      if (event.target !== rail || !compact.matches) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        move(active + (event.key === 'ArrowRight' ? 1 : -1));
      }
    });
    rail.addEventListener('scroll', () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const center = rail.getBoundingClientRect().left + rail.clientWidth / 2;
        const distances = cards.map(card => {
          const rect = card.getBoundingClientRect();
          return Math.abs(rect.left + rect.width / 2 - center);
        });
        mark(distances.indexOf(Math.min(...distances)));
      });
    }, { passive: true });
    document.querySelector('.step-navigation').hidden = false;
  }

  setupNavigation();
  setupDialogs();
  setupZoom();
  setupSteps();
  setupSticky();

  document.querySelectorAll('[data-catalog]').forEach(link => link.addEventListener('click', () => {
    window.demoAttribution?.track('landing_catalog_click', { placement: link.dataset.catalog });
  }));
  document.querySelectorAll('.faq-list details').forEach((detail, index) => {
    detail.addEventListener('toggle', () => {
      if (detail.open) window.demoAttribution?.track('landing_faq_open', { question: index + 1 });
    });
  });
})();
