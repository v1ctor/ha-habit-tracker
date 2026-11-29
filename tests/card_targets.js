// Run with: node tests/card_targets.js
// Checks daily and weekly targets and the completed-weeks marks.
const fs = require('fs');
const path = require('path');

class FakeRoot {
  constructor() { this.innerHTML = ''; }
  addEventListener() {}
  querySelector() { return null; }
}
class HTMLElement {
  attachShadow() { this.shadowRoot = new FakeRoot(); return this.shadowRoot; }
  dispatchEvent() {}
  remove() {}
}
const defs = {};
global.HTMLElement = HTMLElement;
global.customElements = { get: (n) => defs[n], define: (n, c) => { defs[n] = c; } };
global.window = {};
global.document = { createElement: () => new HTMLElement(), addEventListener() {}, removeEventListener() {}, body: { appendChild() {} } };
global.CustomEvent = class {};
const src = fs.readFileSync(path.join(__dirname, '..', 'custom_components', 'habit_tracker', 'frontend', 'habit-tracker-card.js'), 'utf8');
const { htStore, htKey, htToday, htAddDays, htWeek, htWeekFill } = eval(`${src}; ({ htStore, htKey, htToday, htAddDays, htWeek, htWeekFill })`);

const ok = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1); } };
const today = htToday();
const monday = htAddDays(today, -((today.getDay() + 6) % 7));
const lastMonday = htAddDays(monday, -7);
const k = (base, n) => htKey(htAddDays(base, n));

// Pure week maths on a fixed week.
const base = new Date(2026, 10, 16); // Monday 16 Nov 2026
const habit = { days: { [k(base, 0)]: 2, [k(base, 2)]: 1, [k(base, 5)]: 2 } };
let w = htWeek(habit, base, 3, 'week');
ok(w.total === 5 && w.complete && w.ratio === 1, 'weekly: 5 of 3 is complete');
w = htWeek(habit, base, 6, 'week');
ok(!w.complete && Math.abs(w.ratio - 5 / 6) < 1e-9, 'weekly: 5 of 6 is partial');
w = htWeek(habit, base, 2, 'day');
ok(!w.complete && Math.abs(w.ratio - 2 / 7) < 1e-9, 'daily: 2 of 7 days met');
const every = { days: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((i) => [k(base, i), 2])) };
ok(htWeek(every, base, 2, 'day').complete, 'daily: every day met is a complete week');
ok(!htWeek(every, base, 3, 'day').complete, 'daily: below target is not complete');
ok(htWeekFill('#2da44e', 0) === '' && htWeekFill('#2da44e', 1).endsWith(',1)') && /,0\.3[23]\)$/.test(htWeekFill('#2da44e', 0.5)), 'week fill');

// Rendering with a weekly target of 3.
const days = { [k(lastMonday, 0)]: 1, [k(lastMonday, 2)]: 1, [k(lastMonday, 4)]: 1, [k(monday, 0)]: 1 };
htStore.snap = { today: htKey(today), habits: [{ id: 'gym', name: 'Gym', days }] };
const hass = { user: { is_admin: true }, connection: { subscribeMessage: () => Promise.resolve(() => {}) }, callWS: () => Promise.resolve({}) };
const mount = (config) => {
  const card = new defs['habit-tracker-card']();
  card.isConnected = true;
  card.setConfig(config);
  card.connectedCallback();
  card.hass = hass;
  card._onData();
  return card;
};
const todayCount = days[htKey(today)] || 0;
let card = mount({ habit: 'gym', view: 'week', goal: 3, period: 'week' });
let html = card.shadowRoot.innerHTML;
ok(html.includes('1 of 3 this week') && html.includes(`This week: 1 of 3 · today ${todayCount}`), 'weekly week view text');
ok((html.match(/class="cell/g) || []).length === 7, 'calendar week has seven cells');

card = mount({ habit: 'gym', view: 'compact', goal: 3, period: 'week' });
ok(card.shadowRoot.innerHTML.includes('>1</div>'), 'compact shows the week total for a weekly target');

card = mount({ habit: 'gym', view: 'month', goal: 3, period: 'week' });
html = card.shadowRoot.innerHTML;
ok((html.match(/class="wk"/g) || []).length === 5, 'month view has five week marks');
ok((html.match(/✓<\/div>/g) || []).length === 1, 'exactly one complete week is ticked');
ok(html.includes('Week total: 3 of 3'), 'week mark tooltip');

card._dialog = { shadowRoot: new FakeRoot(), remove() {} };
card._sel = htKey(today);
card._renderDialog(true);
let dlg = card._dialog.shadowRoot.innerHTML;
ok(/<div class="v">1<\/div><div class="l">complete weeks/.test(dlg), 'complete weeks stat');
ok(/<div class="v">1<\/div><div class="l">week streak/.test(dlg), 'current week does not break the streak');
ok(dlg.includes('(complete)') && dlg.includes('>wk</text>'), 'week row drawn');

// Daily target: stats stay day based.
card = mount({ habit: 'gym', view: 'month', goal: 1 });
card._dialog = { shadowRoot: new FakeRoot(), remove() {} };
card._sel = htKey(today);
card._renderDialog(true);
dlg = card._dialog.shadowRoot.innerHTML;
ok(dlg.includes('active days') && !dlg.includes('complete weeks'), 'daily stats');
ok(card.shadowRoot.innerHTML.includes('Today: '), 'daily today line');
console.log('targets OK');
