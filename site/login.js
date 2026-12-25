import { translate as uiText } from './i18n.js';
import { $, desktop, local, web, preference } from './ui.js';

export function setupLogin({state, requestJson, showAccount, renderLibrary}) {
  const dialog = $('auth-dialog'), error = $('auth-error'), token = $('local-key'), code = $('yandex-code');
  const localRequest = (path, body) => requestJson('/api/'+path, {method:'POST',
    headers:{'Content-Type':'application/json','X-Local-Connect':'1'},body:body && JSON.stringify(body)});
  let busy = false;
  $('remember-row').hidden = !desktop;
  $('login-note').textContent = web
    ? uiText('На сайте данные входа обрабатывает сервер Фонотеки. Сеанс действует до 30 дней в этом браузере и сети.')
    : uiText('Вход обрабатывается на устройстве. Доступ к коллекции зависит от разрешений Яндекса.');
  if (web) $('return-step').textContent = uiText('Яндекс вернёт тебя на сайт. Мы проверим доступ к коллекции.');
  if (local) {
    $('token-field').hidden = true;
    token.required = false;
    $('paste-step').textContent = uiText('Вернись сюда и нажми «Открыть поле ввода». Вставь токен в системное окно и нажми ОК.');
    $('connect-local').textContent = uiText('Открыть поле ввода');
  }
  function method(useToken) {
    if (busy) return;
    window.desktop?.cancel();
    $('direct-access').hidden = useToken;
    $('desktop-login').hidden = !useToken;
    $('by-id').setAttribute('aria-pressed', String(!useToken));
    $('use-existing').setAttribute('aria-pressed', String(useToken));
    $('code-form').hidden = true;
    $('token-return').hidden = true;
    $('yandex-start').textContent = uiText('Войти с Яндекс ID ↗');
    token.value = code.value = error.textContent = '';
    if (dialog.open) (useToken ? $('get-token') : $('yandex-start')).focus();
  }
  function open(useToken = false) {
    method(useToken === true || Boolean(state.identity));
    $('guest').textContent = state.account || state.identity ? uiText('Вернуться в Фонотеку') : uiText('Продолжить без входа');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $('headline').focus({preventScroll:true});
  }
  dialog.onclose = () => {
    preference.set('quvys.welcome.3','1');
    window.desktop?.cancel();
    token.value = code.value = '';
    $('save-key').checked = false;
  };
  dialog.oncancel = event => {if (busy) event.preventDefault();};
  $('guest').onclick = $('cancel-login').onclick = () => dialog.close();
  $('by-id').onclick = () => method(false);
  $('fallback').onclick = $('use-existing').onclick = () => method(true);
  $('help').onclick = () => open();

  async function run(action) {
    if (busy) return;
    busy = true;
    const lock = on => dialog.querySelectorAll('button,input').forEach(b => b.disabled = on);
    lock(true);
    error.textContent = uiText('Проверяем доступ…');
    try {
      const result = await action();
      error.textContent = '';
      if (result.ready) {
        $('code-form').hidden = false;
        $('yandex-start').textContent = uiText('Получить новый код ↗');
        code.disabled = false; code.focus();
      } else if (result.account) {
        showAccount(result); dialog.close();
      } else if (result.identity) {
        state.identity = result.identity;
        state.musicStatus = result.musicStatus;
        renderLibrary();
        error.textContent = uiText('Яндекс ID подключён, но доступа к Музыке нет. Проверь разрешения или выбери «По токену».');
      } else if (!result.cancelled) {
        if (result.restart) $('code-form').hidden = true;
        error.textContent = uiText(result.message) || uiText('Не удалось подключиться. Попробуй ещё раз.');
      }
    } catch (e) {
      error.textContent = e.status ? uiText(e.message) : uiText('Не удалось подключиться. Проверь сеть и повтори вход.');
    } finally {
      lock(false); busy = false;
      if (dialog.open && error.textContent) error.scrollIntoView({block:'nearest'});
    }
  }
  $('yandex-start').onclick = () => {
    code.value = '';
    if (web) {
      location.assign('/api/oauth/start'+(state.identity ? '?confirm=1' : ''));
      return;
    }
    void run(() => local ? localRequest('login/start') : window.desktop.begin());
  };
  $('code-form').onsubmit = e => {
    e.preventDefault();
    const value = code.value.trim(); code.value = '';
    void run(() => local ? localRequest('login/code',{code:value}) : window.desktop.finish(value,$('save-key').checked));
  };
  $('desktop-login').onsubmit = e => {
    e.preventDefault();
    if (local) return void run(() => localRequest('connect'));
    const value = token.value.trim().replace(/^OAuth +/i,''); token.value = '';
    if (!/^[A-Za-z0-9._~+/-]{25,2048}={0,2}$/.test(value)) {
      error.textContent = uiText('Нужно только значение OAuth-токена. Проверь, что не вставил адрес страницы или код.');
      token.focus(); return;
    }
    void run(() => desktop ? window.desktop.login(value,$('save-key').checked) : requestJson('/api/token',{
      method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({token:value})}));
  };
  return open;
}
