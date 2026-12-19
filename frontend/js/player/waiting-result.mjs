export function waitingCabinet(result, { signedIn = false, test = false } = {}) {
  if (test || result.cancelled || result.announcement_only || result.scoring?.announcement_only ||
      (result.scoring?.fee ?? result.run?.score) != null) return '';
  return `<aside class="waiting-cabinet" aria-label="Пока проверяются ответы">
    <span class="eyebrow">Ответы отправлены</span>
    <h2>Пока проверяются ответы,<br>загляните в личный кабинет</h2>
    <p>${signedIn
      ? 'Оцените пройденное дело или выберите следующее расследование. Результат и разбор будут доступны в истории игр после проверки.'
      : 'Выберите следующее расследование и сохраняйте будущие прохождения в своём аккаунте. Результат этой игры можно дождаться на текущем экране.'}</p>
    <a class="button" href="/profile">В личный кабинет</a>
  </aside>`;
}

export function completedCabinet(result, { signedIn = false, test = false } = {}) {
  if (test || result.cancelled || result.announcement_only || result.scoring?.announcement_only ||
      (result.scoring?.fee ?? result.run?.score) == null) return '';
  return `<aside class="completed-cabinet" aria-label="После расследования"><div>
    <h2>Как вам расследование?</h2>
    <p>${signedIn ? 'Оцените дело и выберите следующую историю в личном кабинете.' : 'Загляните в личный кабинет и выберите следующее расследование.'}</p>
    </div><a class="button" href="/profile">В личный кабинет</a></aside>`;
}
