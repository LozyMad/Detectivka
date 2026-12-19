export async function showCaseFeedback(host, api, id, jump, inDialog = false, onSubmitted) {
  const request = '/games/' + encodeURIComponent(id) + '/feedback';
  host.hidden = false;
  host.innerHTML = '<p class="muted" role="status">Загружаем форму оценки…</p>';

  function unavailable() {
    if (inDialog) host.innerHTML = '<p class="muted" role="status">Для этого прохождения оценка недоступна.</p>';
    else host.hidden = true;
  }

  function thanks() {
    host.innerHTML = '<h2>Спасибо за оценку!</h2><p class="muted" role="status">Ваш отзыв отправлен и виден только администрации Детектума.</p>';
  }

  let state;
  try {
    state = await api(request);
  } catch (error) {
    if (!host.isConnected) return;
    if ([401, 404, 409].includes(error.status)) {
      unavailable();
      return;
    }
    host.innerHTML = '<p class="muted">Не удалось открыть форму оценки.</p><button class="button secondary small" type="button">Попробовать ещё раз</button>';
    host.querySelector('button').onclick = () => showCaseFeedback(host, api, id, jump, inDialog);
    return;
  }
  if (!host.isConnected) return;
  if (!state.eligible) {
    unavailable();
    return;
  }
  if (state.submitted) {
    thanks();
  } else {
    host.innerHTML = `<h2>Оцените расследование</h2>
      <p class="muted">Отзыв и ответы увидит только администрация Детектума.</p>
      <form class="case-feedback-form">
        <fieldset><legend>Ваша оценка</legend><div class="feedback-stars">
          ${[1, 2, 3, 4, 5].map(n => `<label class="feedback-star"><input type="radio" name="rating" value="${n}" required aria-label="${n} из 5"><span aria-hidden="true">★</span></label>`).join('')}
        </div></fieldset>
        <label>Как вы узнали о Детектуме?
          <input name="discovery" maxlength="250" required placeholder="Например, посоветовали друзья" />
        </label>
        <label>Комментарий <span class="muted">(необязательно)</span>
          <textarea name="comment" rows="3" maxlength="2000" placeholder="Что понравилось? Что можно улучшить?"></textarea>
        </label>
        <div class="actions"><button type="submit" class="button">Отправить отзыв</button></div>
        <p data-feedback-error class="error" role="alert" hidden></p>
      </form>`;
    const form = host.querySelector('form');
    const stars = [...form.querySelectorAll('.feedback-star')];
    const highlight = score => stars.forEach((star, i) => star.classList.toggle('filled', i < score));
    form.addEventListener('change', () => highlight(Number(form.elements.rating.value)));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      event.stopPropagation();
      const button = form.querySelector('button');
      if (button.disabled) return;
      const errorBox = form.querySelector('[data-feedback-error]');
      errorBox.hidden = true;
      button.disabled = true;
      try {
        await api(request, {
          rating: Number(form.elements.rating.value),
          discovery_source: form.elements.discovery.value,
          comment: form.elements.comment.value,
        });
        if (host.isConnected) thanks();
        onSubmitted?.();
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }
  if (jump) host.scrollIntoView({ block: 'start' });
}
