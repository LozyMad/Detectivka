// The shell remains usable if an interrupted connection prevents a module from loading.
import('./player/application.mjs?v=cabinet20261225-witness-dossier-short1')
  .then(({ startPlayer }) => startPlayer(window))
  .catch(() => {
    document.body.classList.remove('player-booting');
    document.documentElement?.classList.remove('app-first-paint');
    const root = document.getElementById('content');
    root.innerHTML = `<section class="empty" role="alert">
      <h1>Не удалось загрузить страницу</h1>
      <p>Проверьте подключение к интернету и попробуйте ещё раз.</p>
      <button type="button" class="button" id="reload-player">Обновить страницу</button>
    </section>`;
    document.getElementById('reload-player').addEventListener('click', () => location.reload());
  });
