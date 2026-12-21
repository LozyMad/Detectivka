import { button, escape, field, formError, password } from './ui.mjs';

export const consentVersion = 'player-legal-2026-12-19-v1';
export const demoId = 'window-case';
export const demoProfilePath = '/profile?demo=window-case';

export function authLinks(demo, attribution) {
  const suffix = demo ? '?demo=' + demoId : '';
  const link = (path) => attribution?.withCampaign(path + suffix) ?? path + suffix;
  return { login: link('/account-login'), register: link('/register'), forgot: link('/forgot-password') };
}

export function accountNav(account, links) {
  if (!account) return `<a class="button small" href="${escape(links.login)}">Войти</a>`;
  return `<a class="button secondary small profile-link" href="/account" aria-label="Профиль пользователя ${escape(account.username)}"><svg class="account-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>${escape(account.username)}</a>`;
}

function formContent(kind, demo, links, localMode) {
  const back = `<a href="${escape(links.login)}">Вернуться ко входу</a>`;
  switch (kind) {
    case 'register':
      return {
        title: 'Создать аккаунт',
        note: demo
          ? 'После регистрации демо «Свидетель» появится в вашей библиотеке бесплатно.'
          : 'Библиотека дел и история прохождений в одном месте.',
        fields:
          field(
            'Как к вам обращаться',
            'username',
            'text',
            '',
            'required minlength="2" maxlength="40" autocomplete="nickname"',
          ) +
          field('Email', 'email', 'email', '', 'required maxlength="254" autocomplete="email"') +
          field(
            'Номер телефона',
            'phone',
            'tel',
            '',
            'required minlength="8" maxlength="40" autocomplete="tel" placeholder="+7 (___) ___-__-__"',
          ) +
          password('Пароль', 'password') +
          password('Повторите пароль', 'confirm_password') +
          `<input type="hidden" name="consent_version" value="${consentVersion}"><div class="registration-consents">
          <label class="check"><input type="checkbox" name="accept_terms" required>
            <span>Принимаю <a href="/player-terms.html" target="_blank" rel="noopener">пользовательское соглашение</a>.</span>
          </label><label class="check"><input type="checkbox" name="accept_personal" required>
            <span>Даю <a href="/player-consent.html" target="_blank" rel="noopener">согласие на обработку персональных данных</a>. <a href="/player-privacy.html" target="_blank" rel="noopener">Политика конфиденциальности</a>.</span>
          </label><label class="check"><input type="checkbox" name="accept_marketing">
            <span>Согласен получать <a href="/player-marketing-consent.html" target="_blank" rel="noopener">новости, персональные предложения и рекламные сообщения Детектума</a>.</span>
          </label></div>`,
        submit: demo ? 'Зарегистрироваться бесплатно' : 'Зарегистрироваться',
        links: `<a href="${escape(links.login)}">Уже есть аккаунт? Войти</a>`,
      };
    case 'login':
      return {
        title: 'С возвращением',
        note: demo
          ? 'Войдите, чтобы открыть бесплатное дело «Свидетель».'
          : 'Войдите в свой кабинет, чтобы продолжить расследование.',
        fields:
          field('Email', 'email', 'email', '', 'required autocomplete="email"') +
          password('Пароль', 'password', 'current-password'),
        submit: 'Войти',
        links: `<a href="${escape(links.register)}">Создать аккаунт</a><a href="${escape(links.forgot)}">Забыли пароль?</a>`,
      };
    case 'reset':
      return {
        title: 'Новый пароль',
        note: 'Ссылка одноразовая. После смены пароля нужно войти снова.',
        fields: password('Новый пароль', 'password') + password('Повторите пароль', 'confirm_password'),
        submit: 'Сохранить пароль',
        links: back,
      };
    case 'forgot':
      return {
        title: 'Восстановить доступ',
        note: localMode
          ? 'Укажите email, с которым вы зарегистрировались.'
          : 'Отправка писем пока не подключена. Восстановление доступа через email временно недоступно.',
        fields: field('Email аккаунта', 'email', 'email', '', 'required autocomplete="email"'),
        submit: 'Получить ссылку',
        links:
          back +
          '<a href="https://t.me/detektum" target="_blank" rel="noopener">Помощь со входом в Telegram</a>',
        unavailable: !localMode,
      };
  }
}

export function authPage(kind, demo, links, localMode) {
  const form = formContent(kind, demo, links, localMode);
  if (kind === 'register') {
    return `<div class="registration-layout">
      <div class="registration-promo" aria-hidden="true">
        <p class="registration-promo-kicker">Детективная игра онлайн</p>
        <h2>Город хранит <span>тайны.</span><br>Раскройте их.</h2>
        <figure class="registration-art"><img src="/assets/home/evidence-560.webp" srcset="/assets/home/evidence-560.webp 560w, /assets/home/evidence-850.webp 850w" sizes="(max-width: 760px) 1px, 42vw" alt="" width="1122" height="1402"></figure>
        <p class="registration-promo-caption">Расследуйте преступления вместе с друзьями.</p>
      </div>
      <div class="registration-form auth-form">
        <h1>${form.title}</h1>
        <p class="registration-intro">${form.note}</p>
        <form data-form="register" method="post">
          ${formError}${form.fields}<button class="button registration-submit" type="submit">${form.submit}</button>
        </form>
        <div class="auth-links">${form.links}</div>
      </div>
    </div>`;
  }
  return `<div class="auth-layout">
    <aside class="auth-art">

      <h2>Ваши дела.<br>Ваши версии.</h2>
      <p>Выбирайте расследование, собирайте команду и возвращайтесь к игре в любой момент.</p>
    </aside>
    <div class="auth-form">
      <span class="eyebrow">${kind === 'register' ? 'Начало расследования' : 'Детектум'}</span>
      <h1>${form.title}</h1>
      <p class="muted">${form.note}</p>
      ${
        form.unavailable
          ? ''
          : `<form data-form="${kind}" method="post">
        ${formError}${form.fields}<button class="button" type="submit">${form.submit}</button>
      </form>`
      }
      <div class="auth-links">${form.links}</div>
    </div>
  </div>`;
}

export function accountForm(account) {
  return `<form data-form="account" class="profile-edit-form" method="post">
      <section class="profile-form-section">
      <div class="profile-section-heading"><h2>Личные данные</h2></div>
      <div class="profile-field-grid">
        ${field('Как к вам обращаться', 'username', 'text', account.username, 'required minlength="2" maxlength="40" autocomplete="nickname"')}
        ${field('Город <small>по желанию</small>', 'city', 'text', account.city || '', 'maxlength="100" autocomplete="address-level2" placeholder="Например, Казань"')}
      </div>
      </section><section class="profile-form-section">
      <div class="profile-section-heading"><h2>Контакты</h2></div>
      <div class="profile-field-grid">
        ${field('Email', 'email', 'email', account.email, 'required maxlength="254" autocomplete="email"')}
        ${field('Телефон', 'phone', 'tel', account.phone || '', 'maxlength="40" autocomplete="tel" placeholder="+7 999 123-45-67"')}
      </div>
      <div class="profile-email-confirmation" data-email-confirmation hidden>
        <p data-email-change-hint>Для смены почты подтвердите действие текущим паролем.</p>
        ${field('Текущий пароль для смены почты', 'current_password', 'password', '', 'maxlength="72" autocomplete="current-password"')}
      </div>
      </section><section class="profile-form-section">
      <div class="profile-section-heading"><h2>Социальные профили</h2><span>По желанию</span></div>
      <div class="profile-field-grid">
        ${field('Telegram', 'telegram', 'text', account.telegram || '', 'maxlength="100" autocapitalize="none" spellcheck="false" placeholder="@username"')}
        ${field('ВКонтакте', 'vk', 'text', account.vk || '', 'maxlength="150" autocapitalize="none" spellcheck="false" placeholder="vk.com/username"')}
      </div>
            <p class="profile-section-note">Укажите имя пользователя или ссылку на ваш профиль.</p>
      ${account.personal_consent === false ? `<input type="hidden" name="consent_version" value="${consentVersion}"><label class="check"><input type="checkbox" name="accept_personal"><span>Даю <a href="/player-consent.html" target="_blank" rel="noopener">согласие на обработку дополнительных данных профиля</a>.</span></label>` : ''}
      </section><div class="profile-form-footer">${formError}
        <p class="profile-edit-status" data-profile-status role="status" aria-live="polite"></p>
        <button type="submit" class="button">Сохранить изменения</button>
      </div>
    </form>`;
}

export function accountPasswordForm(account) {
  return `<form data-form="account-security" class="profile-password-form" method="post">
    <input type="hidden" name="username" value="${escape(account.username)}">
    <input type="hidden" name="email" value="${escape(account.email)}">
    <p class="profile-section-note">Для смены пароля понадобится текущий. После смены остальные сеансы будут завершены.</p>
    ${password('Текущий пароль', 'current_password', 'current-password')}
    ${password('Новый пароль', 'new_password', 'new-password')}
    ${password('Повторите новый пароль', 'confirm_password', 'new-password')}
    ${formError}<button type="submit" class="button secondary">Сменить пароль</button>
  </form>`;
}

export function accountMarketingForm(account) {
  return `<form data-form="account-marketing" method="post">
    <input type="hidden" name="consent_version" value="${consentVersion}">
    <label class="check"><input type="checkbox" name="accept_marketing" ${account.marketing_consent ? 'checked' : ''}><span>Согласен получать <a href="/player-marketing-consent.html" target="_blank" rel="noopener">новости, персональные предложения и рекламные сообщения Детектума</a>.</span></label>
    <p class="profile-section-note">Вы можете отключить рекламные сообщения в любой момент. После изменения контактов подтвердите согласие заново.</p>
    ${formError}<button type="submit" class="button secondary">Сохранить</button>
  </form>`;
}
