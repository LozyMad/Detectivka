(() => {
  'use strict';
  const results = window.detektumResults;
  if (!results || typeof results.render !== 'function') return;
  const render = results.render;
  const links = '<div class="result-appeal-contact"><a class="button secondary" href="https://t.me/detektum" target="_blank" rel="noopener noreferrer">Telegram @detektum</a><a href="https://vk.ru/detektum" target="_blank" rel="noopener noreferrer">Детектум ВКонтакте</a></div>';
  results.render = function (...args) {
    // Replace the retired disabled control, leaving the renderer and all grades unchanged.
    return render.apply(this, args).replace(/<div class="result-appeal-contact">[\s\S]*?<\/div>(?=<\/section>)/, links);
  };
})();
