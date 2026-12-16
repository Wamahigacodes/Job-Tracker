'use strict';

/*
 * Job Tracker front end: plain JavaScript, no build step.
 *
 * Security note: user text is only ever inserted with textContent / Node.append(),
 * never innerHTML, so a company called "<img onerror=...>" is displayed, not executed.
 */

const STATUSES = ['wishlist', 'applied', 'interview', 'offer', 'rejected'];
const LABELS = {
  wishlist: 'Wishlist',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
};

const state = { apps: [], stats: null, filter: 'all', query: '', editingId: null };

const $ = (selector) => document.querySelector(selector);

// ---------- helpers ----------

/** Create an element safely: strings become text nodes, never HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child != null) node.append(child);
  return node;
}

function formatDate(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.details = data.details;
    throw error;
  }
  return data;
}

let toastTimer;
function toast(message, isError = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3500);
}

// ---------- data loading ----------

async function refresh() {
  const params = new URLSearchParams();
  if (state.filter !== 'all') params.set('status', state.filter);
  if (state.query) params.set('q', state.query);

  try {
    const [apps, stats] = await Promise.all([
      api(`/api/applications?${params}`),
      api('/api/stats'),
    ]);
    state.apps = apps;
    state.stats = stats;
    render();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- rendering ----------

function renderStats() {
  const s = state.stats;
  const rate = (value) => (value === null ? '–' : `${value}%`);
  const cards = [
    ['Total', s.total],
    ['Submitted', s.submitted],
    ['Interview rate', rate(s.interviewRate)],
    ['Offer rate', rate(s.offerRate)],
  ];
  $('#stats').replaceChildren(
    ...cards.map(([label, value]) =>
      el('div', { class: 'stat' }, el('span', { class: 'stat-value' }, String(value)), el('span', { class: 'stat-label' }, label)),
    ),
  );
}

function renderReminders() {
  const { overdue, upcoming } = state.stats;
  const box = $('#reminders');
  const line = (item, cls, prefix) =>
    el('li', { class: cls }, `${prefix} ${formatDate(item.followUpOn)}: ${item.company} (${item.role})`);

  const items = [
    ...overdue.map((i) => line(i, 'overdue', 'Overdue since')),
    ...upcoming.map((i) => line(i, 'soon', 'Follow up on')),
  ];
  box.hidden = items.length === 0;
  box.replaceChildren(el('h2', {}, 'Follow-ups'), el('ul', {}, items));
}

function renderTabs() {
  const counts = state.stats.byStatus;
  const tab = (key, label, count) =>
    el(
      'button',
      {
        type: 'button',
        class: `tab${state.filter === key ? ' active' : ''}`,
        'aria-pressed': String(state.filter === key),
        onclick: () => { state.filter = key; refresh(); },
      },
      `${label} `,
      el('span', { class: 'count' }, String(count)),
    );

  $('#statusTabs').replaceChildren(
    tab('all', 'All', state.stats.total),
    ...STATUSES.map((s) => tab(s, LABELS[s], counts[s])),
  );
}

function renderCard(app) {
  const overdueIds = new Set(state.stats.overdue.map((a) => a.id));

  const statusSelect = el(
    'select',
    {
      class: `status-select status-${app.status}`,
      'aria-label': `Status for ${app.company}`,
      onchange: (event) => changeStatus(app.id, event.target.value),
    },
    STATUSES.map((s) => el('option', { value: s, selected: s === app.status }, LABELS[s])),
  );

  const dates = [];
  if (app.appliedOn) dates.push(el('span', {}, `Applied ${formatDate(app.appliedOn)}`));
  if (app.followUpOn) {
    const late = overdueIds.has(app.id);
    dates.push(el('span', { class: late ? 'badge overdue' : 'badge' }, `${late ? 'Overdue: ' : 'Follow up '}${formatDate(app.followUpOn)}`));
  }

  return el(
    'li',
    { class: 'card' },
    el(
      'div',
      { class: 'card-head' },
      el('div', {}, el('h3', {}, app.company), el('p', { class: 'role' }, app.role)),
      statusSelect,
    ),
    dates.length ? el('div', { class: 'meta' }, dates) : null,
    app.notes ? el('p', { class: 'notes' }, app.notes) : null,
    el(
      'div',
      { class: 'card-actions' },
      app.url ? el('a', { href: app.url, target: '_blank', rel: 'noopener noreferrer' }, 'View posting') : null,
      el('button', { type: 'button', class: 'link-btn', onclick: () => openForm(app) }, 'Edit'),
      el('button', { type: 'button', class: 'link-btn danger', onclick: () => removeApp(app) }, 'Delete'),
    ),
  );
}

function render() {
  renderStats();
  renderReminders();
  renderTabs();
  $('#list').replaceChildren(...state.apps.map(renderCard));
  $('#empty').hidden = state.apps.length > 0;
}

// ---------- actions ----------

async function changeStatus(id, status) {
  try {
    await api(`/api/applications/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    toast(`Moved to ${LABELS[status]}`);
  } catch (err) {
    toast(err.message, true);
  }
  refresh(); // always re-sync: shows the server's applied date, or reverts on failure
}

async function removeApp(app) {
  if (!window.confirm(`Delete "${app.company} – ${app.role}"? This cannot be undone.`)) return;
  try {
    await api(`/api/applications/${app.id}`, { method: 'DELETE' });
    toast('Application deleted');
    refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- form dialog ----------

const dialog = $('#formDialog');
const form = $('#appForm');

function clearErrors() {
  form.querySelectorAll('.field-error').forEach((n) => { n.textContent = ''; });
  $('#formError').textContent = '';
}

function openForm(app = null) {
  state.editingId = app ? app.id : null;
  clearErrors();
  form.reset();
  $('#formTitle').textContent = app ? 'Edit application' : 'New application';

  for (const field of ['company', 'role', 'status', 'appliedOn', 'followUpOn', 'url', 'notes']) {
    form.elements[field].value = app ? app[field] ?? '' : field === 'status' ? 'wishlist' : '';
  }
  dialog.showModal();
  form.elements.company.focus();
}

async function submitForm(event) {
  event.preventDefault();
  clearErrors();

  const payload = Object.fromEntries(new FormData(form).entries());
  const editing = state.editingId;
  const saveBtn = $('#saveBtn');
  saveBtn.disabled = true;

  try {
    await api(editing ? `/api/applications/${editing}` : '/api/applications', {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    });
    dialog.close();
    toast(editing ? 'Application updated' : 'Application added');
    refresh();
  } catch (err) {
    if (err.details) {
      for (const [field, message] of Object.entries(err.details)) {
        const slot = form.querySelector(`[data-error-for="${field}"]`);
        if (slot) slot.textContent = message;
        else $('#formError').textContent = message;
      }
    } else {
      $('#formError').textContent = err.message;
    }
  } finally {
    saveBtn.disabled = false;
  }
}

// ---------- wiring ----------

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

form.elements.status.replaceChildren(
  ...STATUSES.map((s) => el('option', { value: s }, LABELS[s])),
);

$('#newBtn').addEventListener('click', () => openForm());
$('#cancelBtn').addEventListener('click', () => dialog.close());
form.addEventListener('submit', submitForm);
$('#search').addEventListener(
  'input',
  debounce((event) => { state.query = event.target.value.trim(); refresh(); }, 250),
);

refresh();
