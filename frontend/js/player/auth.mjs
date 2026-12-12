import { button, escape, field, formError, password } from './ui.mjs';

export const demoId = 'borrowed-time';
export const demoProfilePath = '/profile?demo=borrowed-time#my-library';

export function authLinks(demo, attribution) {
  const suffix = demo ? '?demo=' + demoId : '';
  const link = path => attribution?.withCampaign(path + suffix) ?? path + suffix;
  return { login: link('/account-login'), register: link('/register'), forgot: link('/forgot-password') };
}

export function accountNav(account, links) {
  if (!account) return `<a class="button small" href="${escape(links.login)}">Войти</a>`;
  const icon = `<svg class="account-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/>
    <path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>`;
  return button(icon + escape(account.username), 'account', '', true);
}

function formContent(kind, demo, links, localMode) {
  const back = `<a href="${escape(links.login)}">Вернуться ко входу</a>`;
  switch (kind) {
    case 'register':
      return {
        title: demo ? 'Играть в «Время взаймы» бесплатно' : 'Создать аккаунт',
        note: demo ? 'После регистрации демо «Время взаймы» появится в вашей библиотеке бесплатно.'
          : 'Библиотека дел и история прохождений в одном месте.',
        fields: field('Как к вам обращаться', 'username', 'text', '', 'required minlength="2" maxlength="40" autocomplete="nickname"') +
          field('Email', 'email', 'email', '', 'required maxlength="254" autocomplete="email"') +
          password('Пароль', 'password') + password('Повторите пароль', 'confirm_password') +
          `<label class="check"><input type="checkbox" name="accept_terms" required>
            <span>Принимаю <a href="/player-terms.html" target="_blank" rel="noopener">условия использования</a>
            и <a href="/player-privacy.html" target="_blank" rel="noopener">политику конфиденциальности</a>.</span>
          </label>`,
        submit: 'Зарегистрироваться',
        links: `<a href="${escape(links.login)}">Уже есть аккаунт? Войти</a>`,
      };
    case 'login':
      return {
        title: 'С возвращением',
        note: demo ? 'Войдите, чтобы открыть бесплатное дело «Время взаймы».' : 'Войдите в свой кабинет, чтобы продолжить расследование.',
        fields: field('Email', 'email', 'email', '', 'required autocomplete="email"') + password('Пароль', 'password', 'current-password'),
        submit: 'Войти',
        links: `<a href="${escape(links.register)}">Создать аккаунт</a><a href="${escape(links.forgot)}">Забыли пароль?</a>`,
      };
    case 'reset':
      return {
        title: 'Новый пароль', note: 'Ссылка одноразовая. После смены пароля нужно войти снова.',
        fields: password('Новый пароль', 'password') + password('Повторите пароль', 'confirm_password'),
        submit: 'Сохранить пароль', links: back,
      };
    case 'forgot':
      return {
        title: 'Восстановить доступ',
        note: localMode ? 'Укажите email, с которым вы зарегистрировались.'
          : 'Отправка писем пока не подключена. Восстановление доступа через email временно недоступно.',
        fields: field('Email аккаунта', 'email', 'email', '', 'required autocomplete="email"'),
        submit: 'Получить ссылку', links: back, unavailable: !localMode,
      };
  }
}

export function authPage(kind, demo, links, localMode) {
  const form = formContent(kind, demo, links, localMode);
  return `<div class="auth-layout">
    <aside class="auth-art">
      <span class="eyebrow">Личный архив детектива</span>
      <h2>Ваши дела.<br>Ваши версии.</h2>
      <p>Выбирайте расследование, собирайте команду и возвращайтесь к игре в любой момент.</p>
    </aside>
    <div class="auth-form">
      <span class="eyebrow">${kind === 'register' ? 'Начало расследования' : 'Детектум'}</span>
      <h1>${form.title}</h1>
      <p class="muted">${form.note}</p>
      ${form.unavailable ? '' : `<form data-form="${kind}" method="post">
        ${formError}${form.fields}<button class="button" type="submit">${form.submit}</button>
      </form>`}
      <div class="auth-links">${form.links}</div>
    </div>
  </div>`;
}

export function accountForm(account, stats) {
  return `<p class="muted">${stats ? `Завершено игр: ${stats.played} · Рейтинг: ${stats.rating}` : 'Ваш личный архив'}</p>
    <form data-form="account" method="post">${formError}
      ${field('Имя', 'username', 'text', account.username, 'required minlength="2" maxlength="40" autocomplete="nickname"')}
      ${field('Email', 'email', 'email', account.email, 'required autocomplete="email"')}
      ${password('Текущий пароль', 'current_password', 'current-password', false)}
      <p class="muted">Нужен при смене email или пароля.</p>
      ${password('Новый пароль (необязательно)', 'new_password', 'new-password', false)}
      ${password('Повторите новый пароль', 'confirm_password', 'new-password', false)}
      <button type="submit" class="button">Сохранить изменения</button>
    </form><hr>${button('Выйти из аккаунта', 'logout', '', true)}`;
}
