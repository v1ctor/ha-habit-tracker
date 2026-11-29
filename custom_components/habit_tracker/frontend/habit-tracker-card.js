// Habit Tracker card.
// One card per habit: compact, week or month view, Done / Undo, and a year view
// where past days can be corrected. All data comes from the Habit Tracker
// integration over its WebSocket API; the card needs no entities.
const HT_COLORS = {
  green: '#2da44e',
  blue: '#1f6feb',
  purple: '#8250df',
  orange: '#e3702d',
  pink: '#d63384',
  teal: '#1b9e8f',
};
const HT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const htEsc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const htKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const htToday = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
const htAddDays = (d, n) => {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
};
const htParse = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const htHex = (c) => {
  if (Array.isArray(c) && c.length === 3) {
    return `#${c.map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))).toString(16).padStart(2, '0')).join('')}`;
  }
  if (HT_COLORS[c]) return HT_COLORS[c];
  return /^#[0-9a-f]{6}$/i.test(c || '') ? c : HT_COLORS.green;
};
const htRgb = (c) => {
  const h = htHex(c);
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const htInk = (c) => {
  const [r, g, b] = htRgb(c);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#111' : '#fff';
};
const htFill = (color, n, goal) => {
  if (n <= 0) return '';
  const level = Math.min(4, Math.max(1, Math.ceil((n / goal) * 4)));
  const [r, g, b] = htRgb(color);
  return `rgba(${r},${g},${b},${[0, 0.3, 0.5, 0.75, 1][level]})`;
};
// How a week (Monday to Sunday) did against the target.
// Weekly target: total presses against the goal. Daily target: days that met the goal, out of 7.
const htWeek = (habit, monday, goal, period) => {
  let total = 0;
  let met = 0;
  for (let i = 0; i < 7; i++) {
    const n = (habit.days && habit.days[htKey(htAddDays(monday, i))]) || 0;
    total += n;
    if (n >= goal) met += 1;
  }
  const ratio = period === 'week' ? Math.min(1, total / goal) : met / 7;
  return { total, ratio, complete: ratio >= 1 };
};
const htWeekFill = (color, ratio) => {
  if (ratio <= 0) return '';
  const [r, g, b] = htRgb(color);
  return `rgba(${r},${g},${b},${ratio >= 1 ? 1 : (0.15 + 0.35 * ratio).toFixed(2)})`;
};
const htErr = (e) => (e && (e.message || (e.body && e.body.message))) || String(e);
const htNorm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

// One shared subscription for every card on the page.
const htStore = { snap: null, error: null, retryAt: 0, conn: null, cards: new Set() };
const htNotify = () => {
  for (const card of htStore.cards) card._onData();
};
const htConnect = (hass) => {
  if (!hass || !hass.connection || htStore.conn === hass.connection) return;
  if (htStore.error && Date.now() < htStore.retryAt) return;
  const conn = hass.connection;
  htStore.conn = conn;
  conn
    .subscribeMessage(
      (snap) => {
        htStore.snap = snap;
        htStore.error = null;
        htNotify();
      },
      { type: 'habit_tracker/subscribe' },
    )
    .catch((e) => {
      htStore.error = htErr(e);
      htStore.retryAt = Date.now() + 15000;
      if (htStore.conn === conn) htStore.conn = null;
      htNotify();
    });
};
const htFind = (cfg) => {
  const habits = (htStore.snap && htStore.snap.habits) || [];
  if (cfg.habit) return habits.find((h) => h.id === cfg.habit);
  const want = htNorm(cfg.name);
  return want ? habits.find((h) => htNorm(h.name) === want) : undefined;
};
const htEnsuring = {};
const htEnsure = (hass, name) => {
  const key = htNorm(name);
  if (!htEnsuring[key]) {
    htEnsuring[key] = hass.callWS({ type: 'habit_tracker/ensure', name: String(name).trim() }).catch((e) => {
      delete htEnsuring[key];
      throw e;
    });
  }
  return htEnsuring[key];
};
const htInEditor = (el) => {
  let n = el;
  for (let i = 0; n && i < 80; i++) {
    const tag = n.tagName || '';
    if (tag === 'HUI-DIALOG-EDIT-CARD' || tag === 'HUI-CARD-PREVIEW' || tag === 'HUI-DIALOG-CREATE-CARD') return true;
    n = n.parentNode || n.host;
  }
  return false;
};

class HabitTrackerCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement('habit-tracker-card-editor');
  }

  static getStubConfig() {
    return { view: 'week' };
  }

  setConfig(config) {
    this._config = { view: 'week', goal: 1, color: 'green', ...(config || {}) };
    clearTimeout(this._createTimer);
    this._createTimer = null;
    this._createState = '';
    this._error = null;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
      this.shadowRoot.addEventListener('click', (ev) => this._onClick(ev));
      this.shadowRoot.addEventListener('pointerdown', (ev) => this._onDown(ev));
      this.shadowRoot.addEventListener('pointerup', () => this._onUp());
      this.shadowRoot.addEventListener('pointermove', (ev) => this._onMove(ev));
      this.shadowRoot.addEventListener('pointercancel', () => this._cancelPress());
      this.shadowRoot.addEventListener('contextmenu', (ev) => {
        if (this._config.view === 'compact') ev.preventDefault();
      });
    }
    this._maybeCreate();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    htConnect(hass);
    const day = htKey(htToday());
    if (day !== this._day) {
      this._day = day;
      this._render();
    }
  }

  connectedCallback() {
    htStore.cards.add(this);
    this._maybeCreate();
    this._render();
  }

  disconnectedCallback() {
    htStore.cards.delete(this);
    clearTimeout(this._createTimer);
    this._createTimer = null;
    this._closeDialog();
  }

  getCardSize() {
    const v = this._config && this._config.view;
    return v === 'month' ? 5 : v === 'compact' ? 1 : 3;
  }

  getGridOptions() {
    return this._config && this._config.view === 'compact'
      ? { columns: 6, min_columns: 3 }
      : { columns: 6, min_columns: 4 };
  }

  _onData() {
    this._maybeCreate();
    this._render();
    if (this._dialog) this._renderDialog();
  }

  get _color() {
    return htHex(this._config.color);
  }

  get _goal() {
    return Math.max(1, Number(this._config.goal) || 1);
  }

  get _period() {
    return this._config.period === 'week' ? 'week' : 'day';
  }

  // Target used to colour a single day. With a weekly target any press fills the day.
  get _dayGoal() {
    return this._period === 'week' ? 1 : this._goal;
  }

  get _limit() {
    const l = Math.floor(Number(this._config.limit));
    return l >= 1 ? l : null;
  }

  _habit() {
    return htFind(this._config);
  }

  _title(habit) {
    return this._config.name || (habit && habit.name) || 'Habit';
  }

  _count(habit, key) {
    return (habit && habit.days && habit.days[key]) || 0;
  }

  // A card saved with just a name creates its habit once it is live on the dashboard.
  _maybeCreate() {
    const cfg = this._config;
    if (!cfg || cfg.habit || !cfg.name || !htStore.snap || this._habit()) return;
    if (this._createTimer || this._createState) return;
    this._createTimer = setTimeout(() => {
      this._createTimer = null;
      const c = this._config;
      const h = this._hass;
      if (!c || c.habit || !c.name || !h || !this.isConnected || !htStore.snap || this._habit()) return;
      if (this.preview || htInEditor(this)) return;
      if (!h.user || !h.user.is_admin) {
        this._createState = 'noadmin';
        this._render();
        return;
      }
      this._createState = 'creating';
      this._render();
      htEnsure(h, c.name)
        .then(() => {
          this._createState = '';
        })
        .catch((e) => {
          this._createState = `error:${htErr(e)}`;
          this._render();
        });
    }, 1500);
  }

  _call(msg) {
    if (!this._hass) return;
    this._hass.callWS(msg).then(
      () => {
        if (this._error) {
          this._error = null;
          this._render();
        }
      },
      (e) => {
        this._error = htErr(e);
        this._render();
        if (this._dialog) this._renderDialog();
      },
    );
  }

  _haptic(kind) {
    this.dispatchEvent(new CustomEvent('haptic', { detail: kind, bubbles: true, composed: true }));
  }

  _done() {
    const habit = this._habit();
    if (!habit) return;
    const key = htKey(htToday());
    const limit = this._limit;
    if (limit && this._count(habit, key) >= limit) {
      this._haptic('failure');
      return;
    }
    const msg = { type: 'habit_tracker/done', habit_id: habit.id, date: key };
    if (limit) msg.limit = limit;
    this._call(msg);
    this._haptic('light');
  }

  _undo() {
    const habit = this._habit();
    if (!habit) return;
    const key = htKey(htToday());
    if (this._count(habit, key) <= 0) {
      this._haptic('failure');
      return;
    }
    this._call({ type: 'habit_tracker/undo', habit_id: habit.id, date: key });
    this._haptic('medium');
  }

  _cancelPress() {
    clearTimeout(this._holdTimer);
    this._holdTimer = null;
    this._press = null;
  }

  _onDown(ev) {
    if (this._config.view !== 'compact' || !ev.target.closest || !ev.target.closest('ha-card.compact')) return;
    if (ev.button !== undefined && ev.button > 0) return;
    this._press = { x: ev.clientX, y: ev.clientY, held: false };
    clearTimeout(this._holdTimer);
    this._holdTimer = setTimeout(() => {
      if (!this._press) return;
      this._press.held = true;
      this._undo();
    }, 500);
  }

  _onMove(ev) {
    const p = this._press;
    if (p && !p.held && (Math.abs(ev.clientX - p.x) > 10 || Math.abs(ev.clientY - p.y) > 10)) this._cancelPress();
  }

  _onUp() {
    const press = this._press;
    clearTimeout(this._holdTimer);
    this._holdTimer = null;
    this._press = null;
    if (!press || press.held) return;
    if (this._tapTimer) {
      clearTimeout(this._tapTimer);
      this._tapTimer = null;
      this._openDialog();
      return;
    }
    this._tapTimer = setTimeout(() => {
      this._tapTimer = null;
      this._done();
    }, 250);
  }

  _onClick(ev) {
    const btn = ev.target.closest && ev.target.closest('button');
    if (!btn && this._config.view === 'compact') return;
    if (btn) {
      ev.stopPropagation();
      if (btn.disabled) return;
      if (btn.dataset.act === 'done') this._done();
      else if (btn.dataset.act === 'undo') this._undo();
      return;
    }
    if (ev.target.closest && ev.target.closest('ha-card.ready')) this._openDialog();
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const cfg = this._config;
    const css = `
      <style>
        ha-card { padding: 14px 16px 16px; }
        ha-card.ready { cursor: pointer; }
        .head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 12px; }
        .title { font-size: 1.1em; font-weight: 500; color: var(--primary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sub { color: var(--secondary-text-color); font-size: 0.85em; white-space: nowrap; }
        .msg { color: var(--secondary-text-color); font-size: 0.9em; line-height: 1.4; }
        .today { color: var(--secondary-text-color); font-size: 0.85em; margin: -6px 0 12px; }
        .err { color: var(--error-color); font-size: 0.85em; margin-top: 8px; }
        .grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 5px; max-width: 320px; margin: 0 auto; }
        .grid.month { gap: 4px; max-width: 290px; grid-template-columns: repeat(7, 1fr) 0.7fr; }
        .wk { align-self: center; height: 62%; border-radius: 999px; background: var(--divider-color, rgba(127,127,127,0.2)); display: flex; align-items: center; justify-content: center; font-size: 0.7em; font-weight: 600; color: var(--primary-text-color); }
        .dow { text-align: center; font-size: 0.7em; color: var(--secondary-text-color); }
        .cell { aspect-ratio: 1; border-radius: 22%; background: var(--divider-color, rgba(127,127,127,0.2)); display: flex; align-items: center; justify-content: center; font-size: 0.8em; font-weight: 500; color: var(--primary-text-color); box-sizing: border-box; }
        .cell.today-cell { outline: 2px solid var(--primary-text-color); outline-offset: -2px; }
        .cell.future { background: none; }
        .cell.on { color: #fff; }
        .actions { display: flex; gap: 8px; margin-top: 14px; }
        button { font: inherit; border: none; border-radius: 12px; padding: 10px 14px; cursor: pointer; min-height: 44px; white-space: nowrap; }
        button.done { flex: 1; font-weight: 500; }
        button.undo { background: var(--divider-color, rgba(127,127,127,0.2)); color: var(--primary-text-color); }
        button:disabled { opacity: 0.4; cursor: default; }
        button:active:not(:disabled) { transform: scale(0.97); }
        ha-card.compact { display: flex; align-items: center; gap: 10px; padding: 8px 10px; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
        .box { width: 32px; height: 32px; flex: none; border-radius: 9px; background: var(--divider-color, rgba(127,127,127,0.2)); display: flex; align-items: center; justify-content: center; font-weight: 600; color: var(--primary-text-color); transition: background 0.2s, transform 0.1s; }
        ha-card.compact:active .box { transform: scale(0.93); }
        .info { min-width: 0; }
        .compact .title { font-size: 1em; }
      </style>`;
    const plain = (title, text) => {
      this.shadowRoot.innerHTML = `${css}<ha-card>${
        title ? `<div class="head"><div class="title">${htEsc(title)}</div></div>` : ''
      }<div class="msg">${htEsc(text)}</div></ha-card>`;
    };
    if (!cfg.habit && !cfg.name) return plain('', 'Edit this card and give the habit a name.');
    if (htStore.error) return plain(this._title(), `Habit Tracker is not available: ${htStore.error}`);
    if (!htStore.snap) return plain(this._title(), 'Loading…');
    const habit = this._habit();
    if (!habit) {
      const st = this._createState || '';
      const text = cfg.habit
        ? 'This habit no longer exists. Edit the card to give it a new name.'
        : st === 'noadmin'
          ? 'This habit will be set up the first time an admin opens this dashboard.'
          : st.startsWith('error:')
            ? `Could not create the habit: ${st.slice(6)}`
            : 'Setting up… the habit is created once you finish editing the dashboard.';
      return plain(this._title(), text);
    }

    const today = htToday();
    const todayKey = htKey(today);
    const color = this._color;
    const goal = this._goal;
    const t = this._count(habit, todayKey);
    const title = this._title(habit);
    const err = this._error ? `<div class="err">${htEsc(this._error)}</div>` : '';

    const weekly = this._period === 'week';
    const dayGoal = this._dayGoal;
    const monday = htAddDays(today, -((today.getDay() + 6) % 7));
    const thisWeek = htWeek(habit, monday, goal, this._period);

    if (cfg.view === 'compact') {
      const shown = weekly ? thisWeek.total : t;
      const fill = htFill(color, shown, goal);
      const ink = shown >= goal ? `;color:${htInk(color)}` : '';
      this.shadowRoot.innerHTML = `${css}
        <ha-card class="ready compact" title="Tap: done. Double tap: year view. Hold: undo.">
          <div class="box"${fill ? ` style="background:${fill}${ink}"` : ''}>${shown}</div>
          <div class="info"><div class="title">${htEsc(title)}</div></div>
        </ha-card>`;
      return;
    }

    const month = cfg.view === 'month';
    let start;
    let span;
    if (month) {
      start = htAddDays(monday, -28);
      span = 35;
    } else {
      start = weekly ? monday : htAddDays(today, -6);
      span = 7;
    }
    let cells = '';
    let total = 0;
    for (let i = 0; i < 7; i++) {
      const d = htAddDays(start, i);
      cells += `<div class="dow">${HT_DAYS[(d.getDay() + 6) % 7][0]}</div>`;
    }
    if (month) cells += '<div class="dow"></div>';
    const weekCell = (i) => {
      if (!month || i % 7 !== 6) return '';
      const wk = htWeek(habit, htAddDays(start, i - 6), goal, this._period);
      const wkFill = htWeekFill(color, wk.ratio);
      const tip = `Week total: ${wk.total}${weekly ? ` of ${goal}` : ''}`;
      return `<div class="wk" title="${tip}"${
        wkFill ? ` style="background:${wkFill}${wk.complete ? `;color:${htInk(color)}` : ''}"` : ''
      }>${wk.complete ? '✓' : ''}</div>`;
    };
    for (let i = 0; i < span; i++) {
      const d = htAddDays(start, i);
      if (d > today) {
        cells += `<div class="cell future"></div>${weekCell(i)}`;
        continue;
      }
      const key = htKey(d);
      const n = this._count(habit, key);
      total += n;
      const fill = htFill(color, n, dayGoal);
      const cls = `cell${n > 0 ? ' on' : ''}${key === todayKey ? ' today-cell' : ''}`;
      const label = n > 1 || (!month && n > 0) ? n : '';
      const tip = `${HT_DAYS[(d.getDay() + 6) % 7]} ${d.getDate()} ${HT_MONTHS[d.getMonth()]}: ${n}`;
      cells += `<div class="${cls}" title="${tip}"${fill ? ` style="background:${fill}"` : ''}>${label}</div>${weekCell(i)}`;
    }
    const limit = this._limit;
    const sub = weekly && !month ? `${thisWeek.total} of ${goal} this week` : `${total}× in ${month ? '5 weeks' : '7 days'}`;
    const line = weekly
      ? `This week: ${thisWeek.total} of ${goal} · today ${t}`
      : `Today: ${t}${limit ? ` of ${limit}` : ''}`;
    const full = limit && t >= limit;
    this.shadowRoot.innerHTML = `${css}
      <ha-card class="ready">
        <div class="head"><div class="title">${htEsc(title)}</div><div class="sub">${sub}</div></div>
        <div class="today">${line}</div>
        <div class="grid${month ? ' month' : ''}">${cells}</div>
        <div class="actions">
          <button class="done" data-act="done" style="background:${htEsc(color)};color:${htInk(color)}"${
            full ? ' disabled' : ''
          }>✓ Done</button>
          <button class="undo" data-act="undo" aria-label="Undo"${t > 0 ? '' : ' disabled'}>↶ Undo</button>
        </div>
        ${err}
      </ha-card>`;
  }

  _openDialog() {
    if (this._dialog || !this._habit()) return;
    this._openedAt = Date.now();
    this._sel = htKey(htToday());
    this._delArmed = false;
    const host = document.createElement('div');
    host.attachShadow({ mode: 'open' });
    host.shadowRoot.addEventListener('click', (ev) => this._onDialogClick(ev));
    this._onKey = (ev) => {
      if (ev.key === 'Escape') this._closeDialog();
    };
    document.addEventListener('keydown', this._onKey);
    document.body.appendChild(host);
    this._dialog = host;
    this._renderDialog(true);
  }

  _closeDialog() {
    if (!this._dialog) return;
    document.removeEventListener('keydown', this._onKey);
    this._dialog.remove();
    this._dialog = null;
  }

  _onDialogClick(ev) {
    // The tap that opened the dialog also produces a click; ignore it.
    if (Date.now() - (this._openedAt || 0) < 600) return;
    const target = ev.target;
    if (!target || !target.closest) return;
    const habit = this._habit();
    const cell = target.closest('rect[data-date]');
    if (cell) {
      this._sel = cell.getAttribute('data-date');
      this._delArmed = false;
      this._renderDialog();
      return;
    }
    const step = target.closest('[data-step]');
    if (step && habit && this._sel) {
      const next = Math.max(0, this._count(habit, this._sel) + Number(step.getAttribute('data-step')));
      this._call({ type: 'habit_tracker/set', habit_id: habit.id, date: this._sel, count: next });
      return;
    }
    if (target.closest('[data-del]') && habit) {
      if (!this._delArmed) {
        this._delArmed = true;
        this._renderDialog();
        return;
      }
      this._call({ type: 'habit_tracker/delete', habit_id: habit.id });
      this._closeDialog();
      return;
    }
    if (target.closest('[data-close]') || (target.classList && target.classList.contains('backdrop'))) {
      this._closeDialog();
    }
  }

  _renderDialog(scrollToEnd) {
    const root = this._dialog && this._dialog.shadowRoot;
    if (!root) return;
    const habit = this._habit();
    if (!habit) {
      this._closeDialog();
      return;
    }
    const prev = root.querySelector('.scroll');
    const keep = prev ? prev.scrollLeft : null;
    const today = htToday();
    const todayKey = htKey(today);
    const color = this._color;
    const goal = this._goal;
    const dayGoal = this._dayGoal;
    const weekly = this._period === 'week';
    const monday = htAddDays(today, -((today.getDay() + 6) % 7));
    const start = htAddDays(monday, -52 * 7);
    const C = 13;
    const STEP = 16;
    const LEFT = 18;
    const TOP = 16;
    let rects = '';
    let labels = '';
    let total = 0;
    let active = 0;
    let best = 0;
    let run = 0;
    let lastLabelCol = -9;
    for (let i = 0; i < 53 * 7; i++) {
      const d = htAddDays(start, i);
      if (d > today) break;
      const key = htKey(d);
      const col = Math.floor(i / 7);
      const row = i % 7;
      const n = this._count(habit, key);
      if (n > 0) {
        total += n;
        active += 1;
        run += 1;
        if (run > best) best = run;
      } else if (key !== todayKey) {
        run = 0;
      }
      if (d.getDate() <= 7 && row === 0 && col - lastLabelCol > 2) {
        labels += `<text x="${LEFT + col * STEP}" y="10" class="lbl">${HT_MONTHS[d.getMonth()]}</text>`;
        lastLabelCol = col;
      }
      const fill = htFill(color, n, dayGoal);
      const sel = key === this._sel;
      const ring = sel
        ? ' stroke="currentColor" stroke-width="2"'
        : key === todayKey
          ? ' stroke="currentColor" stroke-width="1"'
          : '';
      rects += `<rect data-date="${key}" x="${LEFT + col * STEP}" y="${TOP + row * STEP}" width="${C}" height="${C}" rx="3" ${
        fill ? `fill="${fill}"` : 'class="empty"'
      }${ring}><title>${HT_DAYS[row]} ${d.getDate()} ${HT_MONTHS[d.getMonth()]} ${d.getFullYear()}: ${n}</title></rect>`;
    }
    for (const r of [0, 2, 4, 6]) {
      labels += `<text x="0" y="${TOP + r * STEP + 10}" class="lbl">${HT_DAYS[r][0]}</text>`;
    }
    // Extra row under the days: one mark per week, solid when the week met the target.
    const WY = TOP + 7 * STEP + 6;
    let weeksDone = 0;
    let weekRun = 0;
    let weekBest = 0;
    for (let col = 0; col < 53; col++) {
      const m = htAddDays(start, col * 7);
      if (m > today) break;
      const wk = htWeek(habit, m, goal, this._period);
      if (wk.complete) {
        weeksDone += 1;
        weekRun += 1;
        if (weekRun > weekBest) weekBest = weekRun;
      } else if (htKey(m) !== htKey(monday)) {
        weekRun = 0;
      }
      const wkFill = htWeekFill(color, wk.ratio);
      rects += `<rect x="${LEFT + col * STEP}" y="${WY}" width="${C}" height="${C}" rx="6.5" ${
        wkFill ? `fill="${wkFill}"` : 'class="empty"'
      }><title>Week of ${m.getDate()} ${HT_MONTHS[m.getMonth()]}: ${wk.total}${weekly ? ` of ${goal}` : ''}${
        wk.complete ? ' (complete)' : ''
      }</title></rect>`;
    }
    labels += `<text x="0" y="${WY + 10}" class="lbl">wk</text>`;
    const w = LEFT + 53 * STEP;
    const h = WY + STEP;
    const stat = (v, l) => `<div class="stat"><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const selDate = htParse(this._sel || todayKey);
    const selCount = this._count(habit, this._sel || todayKey);
    const selLabel = `${HT_DAYS[(selDate.getDay() + 6) % 7]} ${selDate.getDate()} ${HT_MONTHS[selDate.getMonth()]} ${selDate.getFullYear()}`;
    const admin = this._hass && this._hass.user && this._hass.user.is_admin;
    const err = this._error ? `<div class="err">${htEsc(this._error)}</div>` : '';
    root.innerHTML = `
      <style>
        .backdrop { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; padding: 16px; font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, sans-serif)); }
        .panel { background: var(--card-background-color, #fff); color: var(--primary-text-color, #111); border-radius: 20px; padding: 20px; width: 100%; max-width: 920px; max-height: 100%; overflow-y: auto; box-sizing: border-box; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
        .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
        .title { font-size: 1.25em; font-weight: 500; }
        button { font: inherit; border: none; background: var(--divider-color, rgba(127,127,127,0.2)); color: inherit; border-radius: 12px; padding: 8px 14px; cursor: pointer; min-height: 40px; }
        .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px; }
        .stat { background: var(--divider-color, rgba(127,127,127,0.12)); border-radius: 12px; padding: 10px 8px; text-align: center; }
        .v { font-size: 1.3em; font-weight: 600; }
        .l { font-size: 0.72em; color: var(--secondary-text-color, #666); margin-top: 2px; }
        .scroll { overflow-x: auto; padding-bottom: 6px; }
        svg { display: block; width: 100%; min-width: ${w}px; height: auto; color: var(--primary-text-color, #111); }
        rect { cursor: pointer; }
        .lbl { font-size: 9px; fill: var(--secondary-text-color, #666); }
        .empty { fill: var(--secondary-text-color, #888); fill-opacity: 0.15; }
        .edit { display: flex; align-items: center; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
        .edit .day { flex: 1; min-width: 150px; }
        .edit .n { font-size: 1.2em; font-weight: 600; min-width: 2ch; text-align: center; }
        .edit button { min-width: 44px; font-size: 1.1em; }
        .foot { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-top: 14px; }
        .hint { font-size: 0.75em; color: var(--secondary-text-color, #666); }
        .del { font-size: 0.8em; min-height: 32px; padding: 6px 10px; }
        .del.armed { background: var(--error-color, #c62828); color: #fff; }
        .err { color: var(--error-color, #c62828); font-size: 0.85em; margin-top: 8px; }
      </style>
      <div class="backdrop">
        <div class="panel" role="dialog" aria-label="${htEsc(this._title(habit))} year view">
          <div class="top"><div class="title">${htEsc(this._title(habit))} · last 12 months</div><button data-close>Close</button></div>
          <div class="stats">${stat(total, 'times')}${
            weekly
              ? `${stat(weeksDone, 'complete weeks')}${stat(weekRun, 'week streak')}${stat(weekBest, 'best week streak')}`
              : `${stat(active, 'active days')}${stat(run, 'current streak')}${stat(best, 'best streak')}`
          }</div>
          <div class="scroll"><svg viewBox="0 0 ${w} ${h}" role="img">${labels}${rects}</svg></div>
          <div class="edit">
            <div class="day">${selLabel}</div>
            <button data-step="-1" aria-label="One fewer"${selCount > 0 ? '' : ' disabled'}>−</button>
            <div class="n">${selCount}</div>
            <button data-step="1" aria-label="One more">+</button>
          </div>
          ${err}
          <div class="foot">
            <div class="hint">Tap a day to correct it. The bottom row shows weeks: solid means the week met the target.</div>
            ${admin ? `<button class="del${this._delArmed ? ' armed' : ''}" data-del>${this._delArmed ? 'Tap again to delete this habit and its history' : 'Delete habit'}</button>` : ''}
          </div>
        </div>
      </div>`;
    const sc = root.querySelector('.scroll');
    if (sc) sc.scrollLeft = scrollToEnd || keep === null ? sc.scrollWidth : keep;
  }
}

class HabitTrackerCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...(config || {}) };
    if (this._initialName === undefined) this._initialName = this._config.name || '';
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    htConnect(hass);
    if (this._form) this._form.hass = hass;
  }

  connectedCallback() {
    if (this._built) return;
    this._built = true;
    this.attachShadow({ mode: 'open' });
    this.shadowRoot.innerHTML = `
      <style>
        p { margin: 16px 0 0; font-size: 0.85em; color: var(--secondary-text-color); line-height: 1.4; }
      </style>
      <div id="form"></div>
      <p>Type a habit name and save. The habit is created once you finish editing the dashboard. Two cards with the same name share one habit. Changing the name later only renames the card.</p>`;
    this._buildForm();
  }

  async _buildForm() {
    try {
      if (!customElements.get('ha-form') && window.loadCardHelpers) {
        const helpers = await window.loadCardHelpers();
        const card = await helpers.createCardElement({ type: 'entity', entity: 'sun.sun' });
        if (card && card.constructor.getConfigElement) await card.constructor.getConfigElement();
      }
    } catch (e) {
      // ha-form is usually defined by the time it is used
    }
    const form = document.createElement('ha-form');
    form.schema = [
      { name: 'name', selector: { text: {} } },
      {
        name: 'view',
        selector: {
          select: {
            mode: 'dropdown',
            options: [
              { value: 'compact', label: 'Compact (today only)' },
              { value: 'week', label: 'Week' },
              { value: 'month', label: 'Month' },
            ],
          },
        },
      },
      { name: 'goal', selector: { number: { min: 1, max: 50, mode: 'box' } } },
      {
        name: 'period',
        selector: {
          select: {
            mode: 'dropdown',
            options: [
              { value: 'day', label: 'per day' },
              { value: 'week', label: 'per week' },
            ],
          },
        },
      },
      { name: 'limit', selector: { number: { min: 1, max: 50, mode: 'box' } } },
      { name: 'color', selector: { color_rgb: {} } },
    ];
    const labels = {
      name: 'Habit name',
      view: 'View',
      goal: 'Target (times)',
      period: 'Target period',
      limit: 'Most times per day (optional)',
      color: 'Colour',
    };
    form.computeLabel = (s) => labels[s.name] || s.name;
    form.addEventListener('value-changed', (ev) => {
      ev.stopPropagation();
      const v = ev.detail.value || {};
      const next = { ...this._config };
      for (const k of ['name', 'view', 'goal', 'period', 'limit', 'color']) {
        if (v[k] === undefined || v[k] === '' || v[k] === null) delete next[k];
        else next[k] = v[k];
      }
      // Renaming a card that was linked by name must keep pointing at the same habit.
      if (!next.habit && this._initialName && this._config.name === this._initialName && next.name !== this._initialName) {
        const linked = htFind({ name: this._initialName });
        if (linked) next.habit = linked.id;
      }
      if (Array.isArray(next.color)) next.color = htHex(next.color);
      this._config = next;
      this._update();
      this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: next }, bubbles: true, composed: true }));
    });
    this.shadowRoot.getElementById('form').appendChild(form);
    this._form = form;
    if (this._hass) form.hass = this._hass;
    this._update();
  }

  _update() {
    if (!this._form || !this._config) return;
    const c = this._config;
    this._form.data = {
      name: c.name,
      view: c.view || 'week',
      goal: c.goal || 1,
      period: c.period === 'week' ? 'week' : 'day',
      limit: c.limit,
      color: htRgb(c.color),
    };
  }
}

if (!customElements.get('habit-tracker-card')) {
  customElements.define('habit-tracker-card', HabitTrackerCard);
  customElements.define('habit-tracker-card-editor', HabitTrackerCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'habit-tracker-card',
    name: 'Habit Tracker',
    description: 'Track a habit: tap when done, see the week, month or year.',
    preview: false,
  });
}
