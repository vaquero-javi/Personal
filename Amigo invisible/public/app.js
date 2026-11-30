// Amigo Invisible — frontend sin dependencias.

const app = document.getElementById('app');
const STORE = 'amigo-invisible';

// ---------- Almacenamiento local (siempre protegido con try/catch) ----------

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(`${STORE}:${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(`${STORE}:${key}`, JSON.stringify(value));
  } catch {}
}

const sessions = {
  all: () => load('sessions', {}),
  get: (code) => sessions.all()[code] || null,
  set(code, data) {
    const all = sessions.all();
    all[code] = data;
    store('sessions', all);
  },
  remove(code) {
    const all = sessions.all();
    delete all[code];
    store('sessions', all);
  },
};

// ---------- Helpers ----------

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

function svg(path) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '2');
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = path;
  return el;
}
const ICON_X = '<path d="M18 6 6 18M6 6l12 12"/>';

const fullName = (p) => `${p.firstName} ${p.lastName}`;
const initials = (p) => (p.firstName[0] + (p.lastName[0] || '')).toUpperCase();

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}

async function request(method, url, body, token) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw Object.assign(new Error('Sin conexión con el servidor'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Algo ha fallado'), { status: res.status });
  return data;
}

function formatTime(ts) {
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('es-ES', today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ---------- Estado y rutas ----------

const state = {
  game: null,
  code: null,
  token: null,
  tab: 'giftee',
  drafts: { giftee: '', santa: '' },
  mutual: true,
  startError: '',
  starting: false,
  fatal: '',
};

let stream = null;

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function route() {
  const [, view, code] = location.hash.replace(/^#/, '').split('/');
  if (view !== 'partida') closeGame();
  window.scrollTo(0, 0);

  if (view === 'crear') return renderForm('create');
  if (view === 'unirse') return renderForm('join', (code || '').toUpperCase());
  if (view === 'partida' && code) return openGame(code.toUpperCase());
  renderHome();
}

window.addEventListener('hashchange', route);

// ---------- Inicio ----------

function renderHome() {
  document.title = 'Amigo Invisible';
  const saved = Object.entries(sessions.all());

  app.replaceChildren(
    h('section', { class: 'home' },
      h('div', { class: 'home__inner', 'data-enter': true },
        h('img', { class: 'home__mark', src: '/icon.svg', alt: '' }),
        h('h1', null, 'Amigo ', h('em', null, 'Invisible')),
        h('p', { class: 'home__lead' }, 'Crea la partida, comparte el código y deja que el sorteo decida a quién regalas.'),
        h('div', { class: 'home__actions' },
          h('button', { class: 'btn btn--primary', onclick: () => go('#/crear') }, 'Crear un amigo invisible'),
          h('button', { class: 'btn btn--secondary', onclick: () => go('#/unirse') }, 'Unirse a un amigo invisible'),
        ),
        saved.length > 0 && h('div', { class: 'home__sessions' },
          h('h2', null, 'Tus partidas en este dispositivo'),
          h('div', { class: 'chips' },
            saved.map(([code, s]) =>
              h('button', { class: 'chip', onclick: () => go(`#/partida/${code}`) }, `${code} · ${s.name}`)
            ),
          ),
        ),
      ),
    ),
  );
}

// ---------- Formularios de crear / unirse ----------

function renderForm(mode, presetCode = '') {
  const creating = mode === 'create';
  document.title = `${creating ? 'Crear' : 'Unirse a'} un amigo invisible`;

  const errors = h('p', { class: 'field-error', id: 'form-error', role: 'alert' });
  const field = (id, label, attrs = {}) => {
    const err = h('p', { class: 'field-error', id: `${id}-error` });
    return [
      h('div', { class: 'field' },
        h('label', { for: id }, label),
        h('input', { class: 'input', id, name: id, required: true, 'aria-describedby': `${id}-error`, ...attrs }),
      ),
      err,
    ];
  };

  const form = h('form', { novalidate: true, onsubmit: submit },
    !creating && field('code', 'Código de la partida', {
      class: 'input input--code', maxlength: 6, autocomplete: 'off', autocapitalize: 'characters',
      spellcheck: 'false', value: presetCode, placeholder: 'ABC123',
    }),
    field('firstName', 'Nombre', { maxlength: 40, autocomplete: 'given-name' }),
    field('lastName', 'Apellido', { maxlength: 40, autocomplete: 'family-name' }),
    errors,
    h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, creating ? 'Crear la partida' : 'Entrar en la partida'),
  );

  app.replaceChildren(
    h('div', { class: 'page' },
      topbar(),
      h('div', { 'data-enter': true },
        h('h1', { class: 'form-title' }, creating ? 'Crea tu amigo invisible' : 'Únete a un amigo invisible'),
        h('p', { class: 'form-lead' }, creating
          ? 'Serás quien organiza: invitas al grupo, pones las restricciones y lanzas el sorteo.'
          : 'Pide el código a quien organiza. Tu nombre lo verá el resto del grupo.'),
        h('div', { class: 'card' }, form),
      ),
    ),
  );

  const first = form.querySelector(presetCode ? '#firstName' : 'input');
  first?.focus();

  async function submit(e) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    let ok = true;
    for (const input of form.querySelectorAll('input')) {
      const err = form.querySelector(`#${input.id}-error`);
      const value = input.value.trim();
      let msg = '';
      if (!value) msg = input.id === 'code' ? 'Escribe el código' : `Escribe tu ${input.id === 'firstName' ? 'nombre' : 'apellido'}`;
      else if (input.id === 'code' && value.length !== 6) msg = 'El código tiene 6 caracteres';
      err.textContent = msg;
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (msg && ok) { input.focus(); ok = false; }
    }
    if (!ok) return;

    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    errors.textContent = '';
    try {
      const names = { firstName: data.firstName, lastName: data.lastName };
      const code = creating ? null : data.code.trim().toUpperCase();
      const res = creating
        ? await request('POST', '/api/games', names)
        : await request('POST', `/api/games/${code}/join`, names);
      sessions.set(res.code, { token: res.token, name: `${names.firstName.trim()} ${names.lastName.trim()}` });
      go(`#/partida/${res.code}`);
    } catch (err) {
      errors.textContent = err.message;
      button.disabled = false;
    }
  }
}

function topbar(...right) {
  return h('header', { class: 'topbar' },
    h('a', { class: 'brand', href: '#/' }, h('img', { src: '/icon.svg', alt: '' }), 'Amigo Invisible'),
    ...right,
  );
}

// ---------- Partida ----------

function openGame(code) {
  const session = sessions.get(code);
  if (!session) return go(`#/unirse/${code}`);

  if (state.code !== code) {
    closeGame();
    Object.assign(state, {
      code, token: session.token, game: null, fatal: '', startError: '', tab: 'giftee',
      drafts: { giftee: '', santa: '' },
    });
    app.replaceChildren(h('div', { class: 'page' }, topbar(), h('div', { class: 'center-state' }, h('p', { class: 'muted' }, 'Cargando la partida…'))));
    stream = new EventSource(`/api/games/${code}/events?token=${encodeURIComponent(session.token)}`);
    stream.addEventListener('update', refresh);
    stream.addEventListener('open', refresh);
  }
  refresh();
}

function closeGame() {
  stream?.close();
  stream = null;
  state.code = null;
  state.game = null;
}

async function refresh() {
  const code = state.code;
  if (!code) return;
  try {
    const game = await request('GET', `/api/games/${code}`, null, state.token);
    if (state.code !== code) return;
    state.game = game;
    state.fatal = '';
  } catch (err) {
    if (state.code !== code) return;
    if (err.status === 403 || err.status === 404) {
      sessions.remove(code);
      stream?.close();
      state.fatal = err.message;
      state.game = null;
    } else if (!state.game) {
      state.fatal = err.message;
    } else {
      return; // fallo puntual de red: mantenemos lo que hay
    }
  }
  renderGame();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
});

function renderGame() {
  // Conserva el foco, la selección y el scroll del chat entre renderizados.
  const active = document.activeElement;
  const focusId = active?.id || null;
  const selection = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  const oldList = document.getElementById('messages');
  const wasAtBottom = !oldList || oldList.scrollHeight - oldList.scrollTop - oldList.clientHeight < 40;
  const oldScroll = oldList?.scrollTop;

  if (state.fatal) {
    document.title = 'Amigo Invisible';
    app.replaceChildren(
      h('div', { class: 'page' }, topbar(),
        h('div', { class: 'center-state' },
          h('div', null,
            h('h1', { class: 'form-title' }, 'No se puede abrir la partida'),
            h('p', { class: 'muted', style: 'margin:12px 0 24px' }, state.fatal),
            h('button', { class: 'btn btn--primary', onclick: () => go('#/') }, 'Volver al inicio'),
          ),
        ),
      ),
    );
    return;
  }

  const g = state.game;
  if (!g) return;
  document.title = `Partida ${g.code} · Amigo Invisible`;
  app.replaceChildren(g.status === 'lobby' ? lobbyView(g) : startedView(g));

  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.focus({ preventScroll: true });
      if (selection && 'setSelectionRange' in el) {
        try { el.setSelectionRange(...selection); } catch {}
      }
    }
  }
  const list = document.getElementById('messages');
  if (list) list.scrollTop = wasAtBottom || oldScroll == null ? list.scrollHeight : oldScroll;
}

// ---------- Sala de espera ----------

function lobbyView(g) {
  const isHost = g.me.isHost;
  const others = (p) => g.players.filter((o) => o.id !== p.id);
  const inviteUrl = `${location.origin}/#/unirse/${g.code}`;

  const playersCard = h('section', { class: 'card', 'aria-labelledby': 'players-title' },
    h('div', { class: 'card__head' },
      h('h2', { id: 'players-title' }, 'Participantes'),
      h('span', { class: 'muted' }, `${g.players.length} ${g.players.length === 1 ? 'persona' : 'personas'}`),
    ),
    h('ul', { class: 'players' },
      g.players.map((p) =>
        h('li', { class: 'player' },
          h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(p)),
          h('span', { class: 'player__name' },
            fullName(p),
            p.isHost && h('span', { class: 'badge' }, 'Organiza'),
            p.id === g.me.id && h('span', { class: 'badge badge--you' }, 'Tú'),
          ),
          isHost && !p.isHost && h('button', {
            class: 'icon-btn', 'aria-label': `Quitar a ${fullName(p)}`,
            onclick: () => removePlayer(p),
          }, svg(ICON_X)),
        )
      ),
    ),
  );

  let rulesCard;
  if (isHost) {
    const ex = g.exclusions || {};
    rulesCard = h('section', { class: 'card', 'aria-labelledby': 'rules-title' },
      h('h2', { id: 'rules-title' }, 'Restricciones'),
      h('p', { class: 'muted small', style: 'margin-bottom:16px' },
        'Marca a quién no le puede tocar cada persona: parejas, hermanos o quien regaló el año pasado. Solo tú ves esta lista.'),
      g.players.length < 2
        ? h('p', { class: 'muted' }, 'Las restricciones aparecen cuando se una más gente.')
        : [
            h('label', { class: 'switch' },
              h('input', {
                type: 'checkbox', id: 'mutual', checked: state.mutual,
                onchange: (e) => { state.mutual = e.target.checked; },
              }),
              'Aplicar en los dos sentidos',
            ),
            h('div', { class: 'rules' },
              g.players.map((p) =>
                h('div', { class: 'rule' },
                  h('p', { class: 'rule__who' }, fullName(p), h('span', null, ' no puede regalar a:')),
                  h('div', { class: 'chips' },
                    others(p).map((o) => {
                      const on = (ex[p.id] || []).includes(o.id);
                      return h('button', {
                        class: 'chip', id: `chip-${p.id}-${o.id}`, 'aria-pressed': String(on),
                        onclick: () => toggleExclusion(p.id, o.id, !on),
                      }, o.firstName + ' ' + o.lastName[0] + '.');
                    }),
                  ),
                )
              ),
            ),
          ],
    );
  } else {
    rulesCard = h('section', { class: 'card' },
      h('h2', null, 'Restricciones'),
      h('p', { class: 'muted' }, g.exclusionCount
        ? `Quien organiza ha añadido ${g.exclusionCount} ${g.exclusionCount === 1 ? 'restricción' : 'restricciones'}.`
        : 'Quien organiza aún no ha añadido restricciones.'),
    );
  }

  const enough = g.players.length >= 3;
  const footer = isHost
    ? h('div', { class: 'start-bar' },
        state.startError && h('p', { class: 'notice', role: 'alert' }, state.startError),
        h('button', {
          class: 'btn btn--primary btn--block', id: 'start-btn', disabled: !enough || state.starting,
          onclick: startGame,
        }, state.starting ? 'Sorteando…' : 'Iniciar partida'),
        !enough && h('p', { class: 'muted small', style: 'text-align:center;margin-top:8px' },
          `Faltan ${3 - g.players.length} ${3 - g.players.length === 1 ? 'persona' : 'personas'} para poder sortear.`),
      )
    : h('section', { class: 'card' },
        h('div', { class: 'waiting' },
          h('span', { class: 'dot', 'aria-hidden': 'true' }),
          h('p', null, 'Esperando a que quien organiza inicie la partida. El sorteo aparecerá aquí solo.'),
        ),
      );

  return h('div', { class: 'page' },
    topbar(!isHost && h('button', { class: 'btn btn--ghost', onclick: leaveGame }, 'Salir')),
    h('div', { 'data-enter': true },
      h('section', { class: 'card' },
        h('p', { class: 'muted small', style: 'margin-bottom:6px' }, 'Código de la partida'),
        h('div', { class: 'code-box' },
          h('span', { class: 'code' }, g.code),
          h('div', { class: 'code-box__actions' },
            h('button', { class: 'btn btn--secondary btn--sm', onclick: () => copy(inviteUrl, 'Enlace copiado') }, 'Copiar enlace'),
            navigator.share && h('button', {
              class: 'btn btn--secondary btn--sm',
              onclick: () => navigator.share({ title: 'Amigo Invisible', text: `Únete a mi amigo invisible con el código ${g.code}`, url: inviteUrl }).catch(() => {}),
            }, 'Compartir'),
          ),
        ),
      ),
      playersCard,
      rulesCard,
      footer,
    ),
  );
}

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    prompt('Copia el enlace:', text);
  }
}

async function toggleExclusion(santa, giftee, on) {
  const g = state.game;
  const next = structuredClone(g.exclusions || {});
  const set = (a, b) => {
    const list = new Set(next[a] || []);
    on ? list.add(b) : list.delete(b);
    next[a] = [...list];
  };
  set(santa, giftee);
  if (state.mutual) set(giftee, santa);
  g.exclusions = next; // optimista
  state.startError = '';
  renderGame();
  try {
    state.game = await request('PUT', `/api/games/${g.code}/exclusions`, { exclusions: next }, state.token);
    renderGame();
  } catch (err) {
    toast(err.message);
    refresh();
  }
}

async function removePlayer(p) {
  if (!confirm(`¿Quitar a ${fullName(p)} de la partida?`)) return;
  try {
    await request('DELETE', `/api/games/${state.code}/players/${p.id}`, null, state.token);
    refresh();
  } catch (err) {
    toast(err.message);
  }
}

async function leaveGame() {
  if (!confirm('¿Seguro que quieres salir de esta partida?')) return;
  try {
    await request('DELETE', `/api/games/${state.code}/players/me`, null, state.token);
  } catch {}
  sessions.remove(state.code);
  go('#/');
}

async function startGame() {
  state.starting = true;
  state.startError = '';
  renderGame();
  try {
    state.game = await request('POST', `/api/games/${state.code}/start`, null, state.token);
  } catch (err) {
    state.startError = err.message;
  }
  state.starting = false;
  renderGame();
}

// ---------- Partida iniciada: revelación y chat ----------

function startedView(g) {
  const revealedKey = `revealed:${g.code}`;
  const revealed = load(revealedKey, false);
  const seen = load(`seen:${g.code}`, { giftee: 0, santa: 0 });
  const theirs = (t) => g.threads[t].filter((m) => !m.mine).length;

  // Lo que estás viendo cuenta como leído.
  if (revealed && theirs(state.tab) !== seen[state.tab]) {
    seen[state.tab] = theirs(state.tab);
    store(`seen:${g.code}`, seen);
  }
  const unread = (t) => Math.max(0, theirs(t) - (seen[t] || 0));

  const reveal = h('section', { class: 'card reveal', 'aria-live': 'polite' },
    h('p', { class: 'reveal__label' }, `${g.me.firstName}, te ha tocado regalar a`),
    h('h1', { class: `reveal__name${revealed ? '' : ' is-hidden'}`, 'aria-hidden': revealed ? null : 'true' },
      g.giftee ? fullName(g.giftee) : '—'),
    !revealed && h('button', {
      class: 'btn btn--primary', onclick: () => { store(revealedKey, true); renderGame(); },
    }, 'Descubrir a mi amigo invisible'),
    revealed && h('p', { class: 'muted small', style: 'margin-top:12px' }, 'Nadie más lo sabe. Guarda el secreto.'),
  );

  if (!revealed) {
    return h('div', { class: 'page' }, topbar(), h('div', { 'data-enter': true }, reveal));
  }

  const giftee = g.giftee;
  const tabs = [
    { id: 'giftee', label: `Para ${giftee.firstName}`, hint: `Escribe a ${fullName(giftee)}. Verá tus mensajes como "Tu amigo invisible", sin saber que eres tú.` },
    { id: 'santa', label: 'Tu amigo invisible', hint: 'Aquí te escribe quien te ha tocado en el sorteo. No sabes quién es, y puedes contestarle.' },
  ];
  const current = tabs.find((t) => t.id === state.tab);
  const messages = g.threads[state.tab];

  const chat = h('section', { class: 'card', 'aria-labelledby': 'chat-title' },
    h('h2', { id: 'chat-title', style: 'margin-bottom:14px' }, 'Chat secreto'),
    h('div', { class: 'tabs', role: 'tablist' },
      tabs.map((t) =>
        h('button', {
          class: 'tab', role: 'tab', id: `tab-${t.id}`, 'aria-selected': String(t.id === state.tab),
          'aria-controls': 'chat-panel',
          onclick: () => { state.tab = t.id; renderGame(); },
        }, t.label, t.id !== state.tab && unread(t.id) > 0 && h('span', { class: 'unread', 'aria-label': `${unread(t.id)} sin leer` }, unread(t.id)))
      ),
    ),
    h('div', { id: 'chat-panel', role: 'tabpanel', 'aria-labelledby': `tab-${state.tab}` },
      h('p', { class: 'chat-hint' }, current.hint),
      h('div', { class: 'messages', id: 'messages', 'aria-live': 'polite' },
        messages.length === 0
          ? h('p', { class: 'messages__empty' }, state.tab === 'giftee'
              ? `Aún no has escrito a ${giftee.firstName}. Pregúntale qué le haría ilusión.`
              : 'Tu amigo invisible todavía no te ha escrito.')
          : messages.map((m) =>
              h('div', { class: `msg ${m.mine ? 'msg--mine' : 'msg--theirs'}` },
                !m.mine && h('p', { class: 'msg__who' }, state.tab === 'giftee' ? giftee.firstName : 'Tu amigo invisible'),
                m.text,
                h('time', { datetime: new Date(m.at).toISOString() }, formatTime(m.at)),
              )
            ),
      ),
      h('form', { class: 'composer', onsubmit: sendMessage },
        h('label', { for: 'composer-input', class: 'sr-only' }, 'Mensaje'),
        h('input', {
          class: 'input', id: 'composer-input', autocomplete: 'off', maxlength: 1000,
          placeholder: state.tab === 'giftee' ? `Escribe a ${giftee.firstName}…` : 'Responde a tu amigo invisible…',
          value: state.drafts[state.tab],
          oninput: (e) => { state.drafts[state.tab] = e.target.value; },
        }),
        h('button', { class: 'btn btn--primary', type: 'submit' }, 'Enviar'),
      ),
    ),
  );

  return h('div', { class: 'page' },
    topbar(h('span', { class: 'muted small' }, `Partida ${g.code}`)),
    reveal,
    chat,
  );
}

async function sendMessage(e) {
  e.preventDefault();
  const thread = state.tab;
  const text = state.drafts[thread].trim();
  if (!text) return;
  state.drafts[thread] = '';
  try {
    state.game = await request('POST', `/api/games/${state.code}/messages`, { thread, text }, state.token);
  } catch (err) {
    state.drafts[thread] = text;
    toast(err.message);
  }
  renderGame();
  const list = document.getElementById('messages');
  if (list) list.scrollTop = list.scrollHeight;
  document.getElementById('composer-input')?.focus();
}

route();
