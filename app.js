'use strict';

/* ==========================================================
   陸上記録ノート - アプリ本体
   IndexedDB(Dexie.js) にすべてのデータを保存する
   完全ローカル完結型アプリ
   ========================================================== */

/* ---------- マスタデータ ---------- */
const EVENTS = [
  { value: '100m', label: '100m' },
  { value: '200m', label: '200m' },
  { value: '4x100mR', label: '4×100mR' },
];

const RACE_TYPES = [
  { value: 'practice', label: '練習' },
  { value: 'prelim', label: '予選' },
  { value: 'final', label: '決勝' },
  { value: 'timerace', label: 'タイムレース' },
];

const WEATHERS = [
  { value: 'sunny', label: '晴れ', icon: '☀️' },
  { value: 'cloudy', label: '曇り', icon: '☁️' },
  { value: 'rainy', label: '雨', icon: '🌧️' },
  { value: 'snowy', label: '雪', icon: '❄️' },
];

const CONDITIONS = [
  { value: 1, label: '1', caption: '絶好調' },
  { value: 2, label: '2', caption: '普通' },
  { value: 3, label: '3', caption: '不調' },
];

const WIND_SIGNS = [
  { value: '+', label: '追い風 +' },
  { value: '-', label: '向かい風 −' },
];

const SEX_OPTIONS = [
  { value: 'male', label: '男性' },
  { value: 'female', label: '女性' },
  { value: 'unspecified', label: '回答しない' },
];

/* グラフのX軸を実日数間隔にするための基準日(値そのものに意味はなく、日数換算の起点) */
const CHART_X_EPOCH = '2000-01-01';

/* ---------- Dexie(IndexedDB) ---------- */
const db = new Dexie('TrackRecordDB');
db.version(1).stores({
  shoes: '++id, name',
  records: '++id, date, event, raceType, shoeId',
});
db.version(2).stores({
  competitions: '++id, date, name',
});
db.version(3).stores({
  goals: 'event',
});
db.version(4).stores({
  settings: 'key',
});
db.version(5).stores({
  profile: 'key',
});
db.version(6).stores({
  rivals: '++id, name',
  rivalRecords: '++id, rivalId, event, date',
});

/* ---------- 端末内設定(settings)テーブル ---------- */
/* Googleクライアント設定など「このブラウザ固有」の情報を保存する。
   記録データそのものではないため、JSONエクスポート/インポートの対象には含めない。 */
async function getSetting(key, defaultValue = null) {
  const row = await db.settings.get(key);
  return row ? row.value : defaultValue;
}

async function setSetting(key, value) {
  await db.settings.put({ key, value });
}

/* ---------- 選手プロフィール(profile)テーブル ---------- */
/* 生年月日・性別は「このブラウザ固有」ではなく選手本人のデータなので、settingsとは
   分け、JSONエクスポート/インポートの対象に含める(ただし年代別参考データの表示にのみ
   使い、予測の計算そのものには使わない)。 */
async function getProfile(key, defaultValue = null) {
  const row = await db.profile.get(key);
  return row ? row.value : defaultValue;
}

async function setProfile(key, value) {
  await db.profile.put({ key, value });
}

/* ---------- 画面の配色(ライト/ダーク) ---------- */
/* この端末・ブラウザだけの表示設定なので、記録データとは別にlocalStorageで管理する
   (index.html冒頭のインラインスクリプトが読み込み直後に同じキーを見て初期適用している)。 */
const THEME_STORAGE_KEY = 'trackapp-theme';
const THEME_OPTIONS = [
  { value: 'auto', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
];

function getThemeMode() {
  return localStorage.getItem(THEME_STORAGE_KEY) || 'auto';
}

function isDarkModeActive() {
  return document.documentElement.classList.contains('dark');
}

function applyThemeMode(mode) {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'dark' || (mode === 'auto' && systemDark);
  document.documentElement.classList.toggle('dark', isDark);
}

function setThemeMode(mode) {
  localStorage.setItem(THEME_STORAGE_KEY, mode);
  applyThemeMode(mode);
  if (!document.getElementById('tab-chart').classList.contains('hidden')) renderChart();
}

function setupThemeToggle() {
  const container = document.getElementById('theme-toggle');
  container.innerHTML = THEME_OPTIONS.map((o) => `<button type="button" class="seg-btn" data-value="${o.value}">${o.label}</button>`).join('');
  const current = getThemeMode();
  container.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.value === current);
    btn.addEventListener('click', () => {
      container.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      setThemeMode(btn.dataset.value);
    });
  });
}

/* ---------- 共通ユーティリティ ---------- */
function labelOf(list, value) {
  const item = list.find((i) => String(i.value) === String(value));
  return item ? item.label : value;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* href に差し込む前に http(s) スキームのURLだけを許可する(javascript: 等のスキームによる
   XSSを防ぐため)。 */
function isSafeHttpUrl(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch (err) {
    return false;
  }
}

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysBetween(dateStrA, dateStrB) {
  const a = new Date(`${dateStrA}T00:00:00`);
  const b = new Date(`${dateStrB}T00:00:00`);
  return Math.round((b - a) / 86400000);
}

function addDaysToDateStr(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

function formatDateDisplay(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  const weekday = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} (${weekday})`;
}

function formatDateShort(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

/* type="text" + inputmode="decimal" 運用のため、数字と小数点以外の入力をその場で除去する。
   Android実機のIME(Gboard等)は inputmode="decimal" でも "-" キーを持たないことが多く、
   type="number" の言語依存レイアウトも不安定なため、独自サニタイズで代替する。 */
function attachDecimalSanitizer(el) {
  el.addEventListener('input', () => {
    let v = el.value.replace(/[^0-9.]/g, '');
    const firstDot = v.indexOf('.');
    if (firstDot !== -1) {
      v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, '');
    }
    if (v !== el.value) el.value = v;
  });
}

/* 順位など整数のみを受け付ける入力欄用のサニタイザー。 */
function attachIntegerSanitizer(el) {
  el.addEventListener('input', () => {
    const v = el.value.replace(/[^0-9]/g, '');
    if (v !== el.value) el.value = v;
  });
}

let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------- タブ切り替え ---------- */
const tabButtons = document.querySelectorAll('.nav-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

function showTab(tabId) {
  tabPanels.forEach((p) => p.classList.toggle('hidden', p.id !== tabId));
  tabButtons.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  if (tabId === 'tab-input') renderNextCompetitionBanner();
  if (tabId === 'tab-list') renderRecordsList();
  if (tabId === 'tab-chart') setupChartTab();
  if (tabId === 'tab-manage') { renderShoesList(); renderCompetitionsList(); renderRivalsList(); }
  if (tabId === 'tab-backup') { renderBackupSummary(); refreshDriveUI(); }
}

tabButtons.forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

/* ---------- 管理タブ: サブタブ切り替え(シューズ/大会予定) ---------- */
function initManageSubtabs() {
  const subtabButtons = document.querySelectorAll('.subtab-btn');
  subtabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      subtabButtons.forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      document.querySelectorAll('.subtab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== btn.dataset.subtab));
    });
  });
}

/* ---------- セグメント選択ボタン(種目/レース種類/天候/コンディション/風向) ---------- */
const formState = {
  event: null, raceType: null, weather: null, condition: null, windSign: null,
};

function buildSegmented(container, items, stateKey, extraClass = '') {
  container.innerHTML = items.map((it) => `
    <button type="button" class="seg-btn ${extraClass}" data-value="${it.value}">
      ${it.icon ? `<span class="seg-icon">${it.icon}</span>` : ''}
      <span>${it.label}</span>
      ${it.caption ? `<span class="seg-caption">${it.caption}</span>` : ''}
    </button>
  `).join('');
  container.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      formState[stateKey] = btn.dataset.value;
    });
  });
}

function setSegmentedValue(container, value) {
  container.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('selected', b.dataset.value === String(value)));
}

function initSegmentedGroups() {
  buildSegmented(document.getElementById('input-event'), EVENTS, 'event');
  buildSegmented(document.getElementById('input-racetype'), RACE_TYPES, 'raceType');
  buildSegmented(document.getElementById('input-weather'), WEATHERS, 'weather');
  buildSegmented(document.getElementById('input-condition'), CONDITIONS, 'condition');
  buildSegmented(document.getElementById('input-wind-sign'), WIND_SIGNS, 'windSign', 'seg-btn-sm');

  setSegmentedValue(document.getElementById('input-event'), '100m');
  setSegmentedValue(document.getElementById('input-racetype'), 'practice');
  setSegmentedValue(document.getElementById('input-weather'), 'sunny');
  setSegmentedValue(document.getElementById('input-condition'), '2');
  setSegmentedValue(document.getElementById('input-wind-sign'), '+');
  formState.event = '100m';
  formState.raceType = 'practice';
  formState.weather = 'sunny';
  formState.condition = '2';
  formState.windSign = '+';

  attachDecimalSanitizer(document.getElementById('input-time'));
  attachDecimalSanitizer(document.getElementById('input-wind-magnitude'));
  attachIntegerSanitizer(document.getElementById('input-rank'));
}

/* ---------- シューズ管理 ---------- */
async function addShoe(rawName) {
  const name = rawName.trim();
  if (!name) return;
  const existing = await db.shoes.where('name').equalsIgnoreCase(name).first();
  if (existing) {
    showToast('同じ名前のシューズが既に登録されています');
    return;
  }
  await db.shoes.add({ name });
  showToast('シューズを追加しました');
  await refreshShoeDependents();
}

async function deleteShoe(id) {
  const shoe = await db.shoes.get(id);
  if (!shoe) return;
  const ok = confirm(`「${shoe.name}」を削除しますか？\n※このシューズが記録されている過去のデータは削除されません。`);
  if (!ok) return;
  await db.shoes.delete(id);
  showToast('シューズを削除しました');
  await refreshShoeDependents();
}

async function refreshShoeDependents() {
  await populateShoeSelect();
  await renderShoesList();
}

async function populateShoeSelect() {
  const select = document.getElementById('input-shoe');
  const currentVal = select.value;
  const shoes = await db.shoes.orderBy('name').toArray();
  select.innerHTML = '<option value="">未選択</option>'
    + shoes.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  if (shoes.some((s) => String(s.id) === currentVal)) select.value = currentVal;
}

async function renderShoesList() {
  const listEl = document.getElementById('shoes-list');
  const emptyEl = document.getElementById('shoes-empty');
  const shoes = await db.shoes.orderBy('name').toArray();
  emptyEl.classList.toggle('hidden', shoes.length > 0);
  listEl.innerHTML = shoes.map((s) => `
    <div class="shoe-card">
      <span class="font-semibold">👟 ${escapeHtml(s.name)}</span>
      <button class="delete-shoe-btn rounded-lg px-3 py-1.5 text-sm font-bold text-red-500 active:bg-red-50 dark:active:bg-red-950" data-id="${s.id}">削除</button>
    </div>
  `).join('');
  listEl.querySelectorAll('.delete-shoe-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteShoe(Number(btn.dataset.id)));
  });
}

/* ---------- 大会予定管理 ---------- */
async function addCompetition(date, rawName, rawMemo) {
  const name = rawName.trim();
  if (!date || !name) return;
  await db.competitions.add({ date, name, memo: rawMemo.trim() });
  showToast('大会予定を追加しました');
  await refreshCompetitionDependents();
}

async function deleteCompetition(id) {
  const comp = await db.competitions.get(id);
  if (!comp) return;
  const ok = confirm(`「${comp.name}」(${formatDateDisplay(comp.date)})を削除しますか？`);
  if (!ok) return;
  await db.competitions.delete(id);
  showToast('大会予定を削除しました');
  await refreshCompetitionDependents();
}

async function refreshCompetitionDependents() {
  await populateMeetDatalist();
  await renderCompetitionsList();
  await renderNextCompetitionBanner();
}

/* 次に控えている大会までの残り日数を「入力」タブ上部に表示する。 */
async function renderNextCompetitionBanner() {
  const bannerEl = document.getElementById('next-competition-banner');
  const textEl = document.getElementById('next-competition-text');
  if (!bannerEl) return;

  const today = toISODate(new Date());
  const upcoming = await db.competitions.where('date').aboveOrEqual(today).sortBy('date');
  if (!upcoming.length) {
    bannerEl.classList.add('hidden');
    return;
  }

  const next = upcoming[0];
  const daysLeft = daysBetween(today, next.date);
  let countdownText;
  if (daysLeft === 0) countdownText = '本番は今日です！🔥';
  else if (daysLeft === 1) countdownText = '本番は明日です！';
  else countdownText = `本番まであと${daysLeft}日`;

  textEl.textContent = `${next.name}（${formatDateShort(next.date)}）: ${countdownText}`;
  bannerEl.classList.remove('hidden');
}

async function populateMeetDatalist() {
  const datalist = document.getElementById('meet-datalist');
  const competitions = await db.competitions.orderBy('date').toArray();
  const seenNames = new Set();
  const options = [];
  competitions.forEach((c) => {
    if (seenNames.has(c.name)) return;
    seenNames.add(c.name);
    options.push(c);
  });
  datalist.innerHTML = options.map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join('');
}

async function renderCompetitionsList() {
  const listEl = document.getElementById('competitions-list');
  const emptyEl = document.getElementById('competitions-empty');
  const competitions = await db.competitions.toArray();
  emptyEl.classList.toggle('hidden', competitions.length > 0);

  const today = toISODate(new Date());
  const upcoming = competitions.filter((c) => c.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const past = competitions.filter((c) => c.date < today).sort((a, b) => (a.date > b.date ? -1 : 1));

  const section = (title, list) => {
    if (!list.length) return '';
    return `<p class="mb-1 mt-3 text-xs font-bold text-slate-400 first:mt-0">${title}</p>${list.map((c) => renderCompetitionCard(c)).join('')}`;
  };

  listEl.innerHTML = section('予定', upcoming) + section('過去', past);
  listEl.querySelectorAll('.delete-competition-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteCompetition(Number(btn.dataset.id)));
  });
}

function renderCompetitionCard(c) {
  return `
    <div class="shoe-card items-start">
      <div>
        <div class="text-xs font-bold text-slate-400">${formatDateDisplay(c.date)}</div>
        <div class="font-semibold">🏆 ${escapeHtml(c.name)}</div>
        ${c.memo ? `<div class="text-xs text-slate-500 dark:text-slate-400">${escapeHtml(c.memo)}</div>` : ''}
      </div>
      <button class="delete-competition-btn shrink-0 rounded-lg px-3 py-1.5 text-sm font-bold text-red-500 active:bg-red-50 dark:active:bg-red-950" data-id="${c.id}">削除</button>
    </div>
  `;
}

document.getElementById('competition-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const date = document.getElementById('input-competition-date').value;
  const name = document.getElementById('input-competition-name').value;
  const memo = document.getElementById('input-competition-memo').value;
  if (!date || !name.trim()) { showToast('日付と大会名を入力してください'); return; }
  await addCompetition(date, name, memo);
  document.getElementById('input-competition-name').value = '';
  document.getElementById('input-competition-memo').value = '';
});

/* ---------- ライバル管理 ---------- */
const RIVAL_COLORS = ['#ec4899', '#f97316', '#8b5cf6']; // ピンク・オレンジ・紫(自分のインディゴ・ベスト更新の金・目標の赤・予測の青緑と重ならない配色)
const MAX_RIVALS = 3;
let activeRivalIds = new Set();

function rivalColorFor(index) {
  return RIVAL_COLORS[index % RIVAL_COLORS.length];
}

async function addRival(rawName) {
  const name = rawName.trim();
  if (!name) return;
  const count = await db.rivals.count();
  if (count >= MAX_RIVALS) {
    showToast(`ライバルは最大${MAX_RIVALS}人までです`);
    return;
  }
  await db.rivals.add({ name });
  showToast('ライバルを追加しました');
  await renderRivalsList();
}

async function deleteRival(id) {
  const rival = await db.rivals.get(id);
  if (!rival) return;
  const ok = confirm(`「${rival.name}」を削除しますか？\n記録済みのデータもすべて削除されます。`);
  if (!ok) return;
  await db.rivals.delete(id);
  await db.rivalRecords.where('rivalId').equals(id).delete();
  activeRivalIds.delete(id);
  showToast('ライバルを削除しました');
  await renderRivalsList();
  renderChart();
}

async function addRivalRecord(rivalId, eventValue, date, time) {
  await db.rivalRecords.add({
    rivalId, event: eventValue, date, time,
  });
  showToast('ライバルの記録を追加しました');
  await renderRivalsList();
  renderChart();
}

async function deleteRivalRecord(id) {
  const ok = confirm('この記録を削除しますか？');
  if (!ok) return;
  await db.rivalRecords.delete(id);
  await renderRivalsList();
  renderChart();
}

async function renderRivalsList() {
  const listEl = document.getElementById('rivals-list');
  const emptyEl = document.getElementById('rivals-empty');
  const addForm = document.getElementById('rival-form');
  if (!listEl) return;

  const rivals = await db.rivals.orderBy('id').toArray();
  emptyEl.classList.toggle('hidden', rivals.length > 0);
  addForm.classList.toggle('hidden', rivals.length >= MAX_RIVALS);

  const cardsHtml = await Promise.all(rivals.map(async (rival, index) => {
    const records = await db.rivalRecords.where('rivalId').equals(rival.id).sortBy('date');
    const recordsHtml = records.map((r) => `
      <div class="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-700/50">
        <span>${formatDateShort(r.date)} ・ ${labelOf(EVENTS, r.event)} ・ <span class="font-bold tabular-nums">${Number(r.time).toFixed(2)}秒</span></span>
        <button class="delete-rival-record-btn font-bold text-red-400 active:text-red-600" data-id="${r.id}">削除</button>
      </div>
    `).join('');

    return `
      <div class="rival-card rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div class="mb-3 flex items-center justify-between">
          <span class="font-bold" style="color:${rivalColorFor(index)}">🏃 ${escapeHtml(rival.name)}</span>
          <button class="delete-rival-btn text-xs font-bold text-red-400 active:text-red-600" data-id="${rival.id}">ライバルを削除</button>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <select class="rival-record-event rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-800" data-rival-id="${rival.id}">
            ${EVENTS.map((ev) => `<option value="${ev.value}">${ev.label}</option>`).join('')}
          </select>
          <input type="date" class="rival-record-date rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-800" data-rival-id="${rival.id}" value="${toISODate(new Date())}">
          <input type="text" inputmode="decimal" pattern="[0-9]*[.]?[0-9]*" placeholder="タイム" class="rival-record-time rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm tabular-nums dark:border-slate-600 dark:bg-slate-800" data-rival-id="${rival.id}">
        </div>
        <button type="button" class="add-rival-record-btn mt-2 w-full rounded-lg bg-slate-100 py-2 text-xs font-bold text-slate-600 active:bg-slate-200 dark:bg-slate-700 dark:text-slate-300" data-rival-id="${rival.id}">＋ 記録を追加</button>
        ${records.length ? `<div class="mt-3 space-y-1">${recordsHtml}</div>` : '<p class="mt-3 text-xs text-slate-400">まだ記録がありません。</p>'}
      </div>
    `;
  }));

  listEl.innerHTML = cardsHtml.join('');

  listEl.querySelectorAll('.delete-rival-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteRival(Number(btn.dataset.id)));
  });
  listEl.querySelectorAll('.delete-rival-record-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteRivalRecord(Number(btn.dataset.id)));
  });
  listEl.querySelectorAll('.rival-record-time').forEach((input) => attachDecimalSanitizer(input));
  listEl.querySelectorAll('.add-rival-record-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rivalId = Number(btn.dataset.rivalId);
      const eventSelect = listEl.querySelector(`.rival-record-event[data-rival-id="${rivalId}"]`);
      const dateInput = listEl.querySelector(`.rival-record-date[data-rival-id="${rivalId}"]`);
      const timeInput = listEl.querySelector(`.rival-record-time[data-rival-id="${rivalId}"]`);
      const eventValue = eventSelect.value;
      const date = dateInput.value;
      const time = parseFloat(timeInput.value);
      if (!date) { showToast('日付を入力してください'); return; }
      if (Number.isNaN(time) || time <= 0) { showToast('タイムを正しく入力してください'); return; }
      await addRivalRecord(rivalId, eventValue, date, time);
    });
  });

  await renderRivalToggles();
}

document.getElementById('rival-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('input-rival-name');
  await addRival(input.value);
  input.value = '';
});

async function renderRivalToggles() {
  const sectionEl = document.getElementById('rival-compare-section');
  const container = document.getElementById('rival-toggles');
  if (!sectionEl || !container) return;

  const rivals = await db.rivals.orderBy('id').toArray();
  if (!rivals.length) {
    sectionEl.classList.add('hidden');
    container.innerHTML = '';
    return;
  }
  sectionEl.classList.remove('hidden');
  container.innerHTML = rivals.map((rival, index) => {
    const color = rivalColorFor(index);
    const selected = activeRivalIds.has(rival.id);
    const style = selected
      ? `background:${color};border-color:${color};color:#fff;`
      : `border-color:${color};color:${color};`;
    return `<button type="button" class="rival-toggle-btn rounded-full border-2 px-3 py-1.5 text-xs font-bold transition" data-id="${rival.id}" style="${style}">🏃 ${escapeHtml(rival.name)}</button>`;
  }).join('');

  container.querySelectorAll('.rival-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      if (activeRivalIds.has(id)) activeRivalIds.delete(id); else activeRivalIds.add(id);
      renderRivalToggles();
      renderChart();
    });
  });
}

/* ---------- 記録入力 / 編集 ---------- */
let editingRecordId = null;

function getMedalEmoji(record) {
  if (record.rank == null) return null;
  if (record.raceType !== 'final' && record.raceType !== 'timerace') return null;
  if (record.rank === 1) return '🥇';
  if (record.rank === 2) return '🥈';
  if (record.rank === 3) return '🥉';
  return null;
}

function resetInputFormToDefaults() {
  document.getElementById('input-date').value = toISODate(new Date());
  document.getElementById('input-meet').value = '';
  document.getElementById('input-result-url').value = '';
  setSegmentedValue(document.getElementById('input-event'), '100m');
  setSegmentedValue(document.getElementById('input-racetype'), 'practice');
  setSegmentedValue(document.getElementById('input-weather'), 'sunny');
  setSegmentedValue(document.getElementById('input-condition'), '2');
  setSegmentedValue(document.getElementById('input-wind-sign'), '+');
  formState.event = '100m';
  formState.raceType = 'practice';
  formState.weather = 'sunny';
  formState.condition = '2';
  formState.windSign = '+';
  document.getElementById('input-time').value = '';
  document.getElementById('input-wind-magnitude').value = '';
  document.getElementById('input-rank').value = '';
  document.getElementById('input-shoe').value = '';
  document.getElementById('input-memo').value = '';
}

function setEditModeUI(isEditing) {
  document.getElementById('edit-mode-banner').classList.toggle('hidden', !isEditing);
  document.getElementById('btn-submit-record').textContent = isEditing ? '記録を更新する' : '記録を保存';
}

function exitEditMode() {
  editingRecordId = null;
  setEditModeUI(false);
  resetInputFormToDefaults();
}

async function startEditRecord(id) {
  const record = await db.records.get(id);
  if (!record) return;

  document.getElementById('input-date').value = record.date;
  document.getElementById('input-meet').value = record.meetName || '';
  document.getElementById('input-result-url').value = record.resultUrl || '';
  setSegmentedValue(document.getElementById('input-event'), record.event);
  setSegmentedValue(document.getElementById('input-racetype'), record.raceType);
  setSegmentedValue(document.getElementById('input-weather'), record.weather);
  setSegmentedValue(document.getElementById('input-condition'), String(record.condition));
  formState.event = record.event;
  formState.raceType = record.raceType;
  formState.weather = record.weather;
  formState.condition = String(record.condition);

  document.getElementById('input-time').value = Number(record.time).toFixed(2);
  if (record.wind !== null && record.wind !== undefined) {
    const sign = record.wind < 0 ? '-' : '+';
    setSegmentedValue(document.getElementById('input-wind-sign'), sign);
    formState.windSign = sign;
    document.getElementById('input-wind-magnitude').value = Math.abs(record.wind).toFixed(1);
  } else {
    setSegmentedValue(document.getElementById('input-wind-sign'), '+');
    formState.windSign = '+';
    document.getElementById('input-wind-magnitude').value = '';
  }
  document.getElementById('input-rank').value = record.rank != null ? String(record.rank) : '';
  document.getElementById('input-shoe').value = record.shoeId != null ? String(record.shoeId) : '';
  document.getElementById('input-memo').value = record.memo || '';

  editingRecordId = id;
  setEditModeUI(true);
  showTab('tab-input');
}

document.getElementById('btn-cancel-edit').addEventListener('click', () => {
  exitEditMode();
  showTab('tab-list');
});

document.getElementById('record-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const date = document.getElementById('input-date').value;
  const meetName = document.getElementById('input-meet').value.trim();
  const resultUrl = document.getElementById('input-result-url').value.trim();
  const time = parseFloat(document.getElementById('input-time').value);
  const windMagnitudeRaw = document.getElementById('input-wind-magnitude').value;
  const windMagnitude = windMagnitudeRaw === '' ? null : parseFloat(windMagnitudeRaw);
  const wind = windMagnitude === null ? null : (formState.windSign === '-' ? -windMagnitude : windMagnitude);
  const rankRaw = document.getElementById('input-rank').value;
  const rank = rankRaw === '' ? null : parseInt(rankRaw, 10);
  const shoeIdRaw = document.getElementById('input-shoe').value;
  const shoeId = shoeIdRaw === '' ? null : Number(shoeIdRaw);
  const memo = document.getElementById('input-memo').value.trim();

  if (!date) { showToast('日付を入力してください'); return; }
  if (!formState.event) { showToast('種目を選択してください'); return; }
  if (!formState.raceType) { showToast('レース種類を選択してください'); return; }
  if (!formState.weather) { showToast('天候を選択してください'); return; }
  if (Number.isNaN(time) || time <= 0) { showToast('タイムを正しく入力してください'); return; }
  if (windMagnitude !== null && Number.isNaN(windMagnitude)) { showToast('風速を正しく入力してください'); return; }
  if (rank !== null && (Number.isNaN(rank) || rank <= 0)) { showToast('順位を正しく入力してください'); return; }
  if (!formState.condition) { showToast('コンディションを選択してください'); return; }

  const recordFields = {
    date,
    meetName,
    resultUrl,
    event: formState.event,
    raceType: formState.raceType,
    weather: formState.weather,
    time,
    wind,
    rank,
    condition: Number(formState.condition),
    shoeId,
    memo,
  };

  if (editingRecordId !== null) {
    await db.records.update(editingRecordId, recordFields);
    showToast('記録を更新しました ✏️');
    exitEditMode();
    await updateRecordCountBadge();
    showTab('tab-list');
    return;
  }

  await db.records.add(recordFields);

  showToast('記録を保存しました ✅');
  document.getElementById('input-time').value = '';
  document.getElementById('input-wind-magnitude').value = '';
  document.getElementById('input-rank').value = '';
  document.getElementById('input-memo').value = '';
  await updateRecordCountBadge();
});

document.getElementById('input-meet').addEventListener('input', async (e) => {
  const name = e.target.value.trim();
  if (!name) return;
  const match = await db.competitions.where('name').equalsIgnoreCase(name).first();
  if (match) document.getElementById('input-date').value = match.date;
});

document.getElementById('shoe-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('input-shoe-name');
  await addShoe(input.value);
  input.value = '';
});

/* ---------- 記録一覧 ---------- */
async function renderRecordsList() {
  const listEl = document.getElementById('records-list');
  const emptyEl = document.getElementById('records-empty');
  const [records, shoes] = await Promise.all([db.records.toArray(), db.shoes.toArray()]);

  records.sort((a, b) => (a.date === b.date ? b.id - a.id : (a.date < b.date ? 1 : -1)));

  emptyEl.classList.toggle('hidden', records.length > 0);
  const shoeMap = new Map(shoes.map((s) => [s.id, s.name]));

  listEl.innerHTML = records.map((r) => renderRecordCard(r, shoeMap)).join('');
  listEl.querySelectorAll('.delete-record-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteRecord(Number(btn.dataset.id)));
  });
  listEl.querySelectorAll('.edit-record-btn').forEach((btn) => {
    btn.addEventListener('click', () => startEditRecord(Number(btn.dataset.id)));
  });
  await updateRecordCountBadge();
}

function renderRecordCard(r, shoeMap) {
  const eventLabel = labelOf(EVENTS, r.event);
  const raceLabel = labelOf(RACE_TYPES, r.raceType);
  const w = WEATHERS.find((x) => x.value === r.weather);
  const shoeName = r.shoeId ? (shoeMap.get(r.shoeId) || '(削除済み)') : '—';
  const conditionColorMap = {
    1: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300',
    2: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
    3: 'bg-rose-100 text-rose-700 dark:bg-rose-900 dark:text-rose-300',
  };
  const conditionColor = conditionColorMap[r.condition] || 'bg-slate-100 text-slate-600';
  const conditionCaption = (CONDITIONS.find((c) => c.value === r.condition) || {}).caption || '';
  const windText = (r.wind !== null && r.wind !== undefined && r.wind !== '')
    ? `<span class="ml-2 text-xs font-semibold text-slate-400">風速 ${r.wind > 0 ? '+' : ''}${r.wind} m/s</span>`
    : '';

  const meetLine = r.meetName
    ? `<div class="mb-1 text-sm font-bold text-brand-700 dark:text-brand-300">🏆 ${escapeHtml(r.meetName)}</div>`
    : '';

  const safeResultUrl = isSafeHttpUrl(r.resultUrl) ? r.resultUrl : null;
  const resultLink = safeResultUrl
    ? `<a href="${escapeHtml(safeResultUrl)}" target="_blank" rel="noopener noreferrer" class="text-brand-600 underline dark:text-brand-300">🔗 記録サイトを見る</a>`
    : '';

  const medal = getMedalEmoji(r);
  const rankBadge = r.rank != null
    ? `<span class="badge bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200">${medal ? `${medal} ` : ''}${r.rank}位</span>`
    : '';

  return `
    <div class="record-card">
      <div class="mb-2 flex items-center justify-between">
        <span class="text-xs font-bold text-slate-400">${formatDateDisplay(r.date)}</span>
        <div class="flex items-center gap-3">
          <button class="edit-record-btn text-xs font-bold text-brand-500 active:text-brand-700" data-id="${r.id}">編集</button>
          <button class="delete-record-btn text-xs font-bold text-red-400 active:text-red-600" data-id="${r.id}">削除</button>
        </div>
      </div>
      ${meetLine}
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="badge bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200">${eventLabel}</span>
        <span class="badge bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300">${raceLabel}</span>
        <span class="badge ${conditionColor}">C${r.condition} ${conditionCaption}</span>
        ${rankBadge}
      </div>
      <div class="flex items-baseline gap-1">
        ${medal ? `<span class="text-xl">${medal}</span>` : ''}
        <span class="text-2xl font-extrabold tabular-nums">${Number(r.time).toFixed(2)}</span>
        <span class="text-sm font-semibold text-slate-400">秒</span>
        ${windText}
      </div>
      <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span>${w ? `${w.icon} ${w.label}` : ''}</span>
        <span>👟 ${escapeHtml(shoeName)}</span>
      </div>
      ${r.memo ? `<p class="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs text-slate-600 dark:bg-slate-700/50 dark:text-slate-300">${escapeHtml(r.memo)}</p>` : ''}
      ${resultLink ? `<p class="mt-2 text-xs">${resultLink}</p>` : ''}
    </div>
  `;
}

async function deleteRecord(id) {
  const ok = confirm('この記録を削除しますか？');
  if (!ok) return;
  await db.records.delete(id);
  showToast('記録を削除しました');
  await renderRecordsList();
}

async function updateRecordCountBadge() {
  const count = await db.records.count();
  document.getElementById('record-count-badge').textContent = `${count}件`;
}

/* ---------- グラフ(可視化) ---------- */
let chartInstance = null;
let rangeDomain = { minDateStr: null, maxDateStr: null, totalDays: 1 };
let selectedRange = { startDays: 0, endDays: 1 };
let currentGoalTime = null;
let currentBestTime = null;
let currentPbRecordIds = new Set();
let currentForecast = null;

async function setupChartTab() {
  await populateChartEventFilter();
  setupPresetButtons();
  await recomputeRangeDomain();
  await updateGoalAndBestForEvent(document.getElementById('chart-event-filter').value);
  await renderAgeReference();
  await renderRivalToggles();
  await renderChart();
}

async function populateChartEventFilter() {
  const select = document.getElementById('chart-event-filter');
  const currentVal = select.value;
  const records = await db.records.toArray();
  const presentEvents = EVENTS.filter((e) => records.some((r) => r.event === e.value));
  const eventsToShow = presentEvents.length ? presentEvents : EVENTS;
  select.innerHTML = eventsToShow.map((e) => `<option value="${e.value}">${e.label}</option>`).join('');
  if (eventsToShow.some((e) => e.value === currentVal)) select.value = currentVal;
  select.onchange = async () => {
    await updateGoalAndBestForEvent(select.value);
    await renderAgeReference();
    renderChart();
  };
}

/* ---------- 目標タイム / 自己ベスト更新履歴 ---------- */
async function updateGoalAndBestForEvent(eventValue) {
  if (!eventValue) {
    currentGoalTime = null;
    currentBestTime = null;
    currentPbRecordIds = new Set();
    currentForecast = null;
    return;
  }
  const [goal, allRecords] = await Promise.all([
    db.goals.get(eventValue),
    db.records.where('event').equals(eventValue).toArray(),
  ]);
  currentGoalTime = goal ? goal.targetTime : null;
  currentBestTime = allRecords.length ? Math.min(...allRecords.map((r) => r.time)) : null;

  // 時系列順に見ていき、その時点でのベストを更新した記録だけをPBとして記録する。
  const chronological = [...allRecords].sort((a, b) => (a.date === b.date ? a.id - b.id : (a.date < b.date ? -1 : 1)));
  const pbIds = new Set();
  let runningBest = Infinity;
  chronological.forEach((r) => {
    if (r.time < runningBest) {
      runningBest = r.time;
      pbIds.add(r.id);
    }
  });
  currentPbRecordIds = pbIds;
  currentForecast = computeLinearForecast(allRecords, currentGoalTime);

  document.getElementById('input-goal-time').value = currentGoalTime !== null ? currentGoalTime.toFixed(2) : '';
  renderGoalDiff();
}

function renderGoalDiff() {
  const el = document.getElementById('goal-diff');
  if (currentGoalTime === null) {
    el.textContent = '';
    el.className = 'text-xs font-semibold text-slate-400';
    return;
  }
  if (currentBestTime === null) {
    el.textContent = `目標 ${currentGoalTime.toFixed(2)}秒`;
    el.className = 'text-xs font-semibold text-slate-400';
    return;
  }
  const diff = currentBestTime - currentGoalTime;
  if (diff > 0) {
    el.textContent = `目標まであと ${diff.toFixed(2)}秒`;
    el.className = 'text-xs font-semibold text-brand-600 dark:text-brand-300';
  } else {
    el.textContent = '🎉 目標達成済み！';
    el.className = 'text-xs font-bold text-emerald-600 dark:text-emerald-400';
  }
  renderForecastText();
}

function renderForecastText() {
  const el = document.getElementById('goal-forecast');
  if (!el) return;
  const f = currentForecast;
  if (!f || f.reason === 'no_goal' || f.reason === 'already_achieved') {
    el.textContent = '';
    return;
  }
  const messages = {
    insufficient_data: '🔮 予測には記録がもう少し必要です（目安: 5件以上）',
    no_improving_trend: '🔮 直近の傾向がはっきりしないため、現時点では予測できません',
    too_far: '🔮 現在のペースでは、目標到達までかなり時間がかかりそうです',
  };
  if (!f.ok) {
    el.textContent = messages[f.reason] || '';
    return;
  }
  const dateText = formatDateShort(f.goalDateStr);
  el.textContent = `🔮 直近${f.recordsUsed}件の移動平均の傾きから、${dateText} 頃（約${f.daysFromToday}日後）に到達見込みです`;
}

/* ---------- 直近の移動平均の延長による目標到達予測 ----------
   これまでの自分自身の直近の記録推移だけから将来を線形に外挿する、シンプルな方式。
   年齢・性別などの属性は使わない(個人の実績データのみに基づく)。
   以前はロジスティック曲線(S字曲線)を全期間または複数期間の候補にフィットさせて
   いたが、数ヶ月〜数年程度の練習データだけでは発育曲線のような長期のS字カーブの
   パラメータを安定して特定できず、不自然な予測になりやすかった。そこで直近の記録
   だけを使い、(1)日々の体調・天候によるブレを移動平均で均し、(2)その移動平均の
   傾きを単純な最小二乗の直線でそのまま延長する方式に置き換えている。 */
const RECENT_RECORD_COUNT = 10; // 直近何件を「今のペース」の算出に使うか
const MOVING_AVERAGE_WINDOW = 3; // 移動平均の窓(中心寄せ、端は利用可能な範囲で平均)

function computeMovingAverageSeries(sortedRecords) {
  return sortedRecords.map((r, i, arr) => {
    const half = Math.floor(MOVING_AVERAGE_WINDOW / 2);
    const start = Math.max(0, i - half);
    const end = Math.min(arr.length, i + half + 1);
    const slice = arr.slice(start, end);
    const avg = slice.reduce((s, x) => s + x.time, 0) / slice.length;
    return { date: r.date, time: avg };
  });
}

function linearRegression(xs, ys) {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  const slope = den !== 0 ? num / den : 0;
  const intercept = meanY - slope * meanX;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const predicted = slope * xs[i] + intercept;
    ssRes += (ys[i] - predicted) ** 2;
    ssTot += (ys[i] - meanY) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  return {
    slope, intercept, r2,
  };
}

function computeLinearForecast(allRecords, goalTime) {
  if (goalTime === null) return { ok: false, reason: 'no_goal' };
  if (allRecords.length < 5) return { ok: false, reason: 'insufficient_data' };

  const sorted = [...allRecords].sort((a, b) => (a.date === b.date ? a.id - b.id : (a.date < b.date ? -1 : 1)));
  const currentBest = Math.min(...sorted.map((r) => r.time));
  if (goalTime >= currentBest) return { ok: false, reason: 'already_achieved' };

  // 古いオフシーズンや停滞期を含む全履歴で平均してしまうと直近の勢いが薄まるため、
  // 直近の記録だけを使う。まず2年以上前の記録を除外してから件数ベースで絞り込むことで、
  // 大きな空白を挟んだ古い記録の塊が(件数が少ない選手の場合に)紛れ込むのを防ぐ。
  const lastDateStr = sorted[sorted.length - 1].date;
  const withinTwoYears = sorted.filter((r) => daysBetween(r.date, lastDateStr) <= 730);
  const recentPool = withinTwoYears.length >= 4 ? withinTwoYears : sorted;
  const recent = recentPool.slice(-Math.min(RECENT_RECORD_COUNT, recentPool.length));
  if (recent.length < 4) return { ok: false, reason: 'insufficient_data' };

  const smoothed = computeMovingAverageSeries(recent);
  const firstDateStr = smoothed[0].date;
  const xs = smoothed.map((r) => daysBetween(firstDateStr, r.date));
  const ys = smoothed.map((r) => r.time);

  const { slope, intercept, r2 } = linearRegression(xs, ys);
  if (slope >= 0) return { ok: false, reason: 'no_improving_trend' };
  if (r2 < 0.2) return { ok: false, reason: 'no_improving_trend' };

  const xGoal = (goalTime - intercept) / slope;
  const lastX = xs[xs.length - 1];
  if (xGoal - lastX > 730) return { ok: false, reason: 'too_far' };

  const goalDateStr = addDaysToDateStr(firstDateStr, Math.round(xGoal));
  const todayStr = toISODate(new Date());
  const daysFromToday = Math.max(0, daysBetween(todayStr, goalDateStr));

  return {
    ok: true,
    slope,
    intercept,
    firstDateStr,
    lastX,
    xGoal,
    goalDateStr,
    daysFromToday,
    r2,
    recordsUsed: recent.length,
  };
}

function sampleForecastLine(forecast) {
  const {
    slope, intercept, firstDateStr, xGoal,
  } = forecast;
  const endX = xGoal + 7;
  const toPoint = (x) => {
    const dateStr = addDaysToDateStr(firstDateStr, Math.round(x));
    return { x: daysBetween(CHART_X_EPOCH, dateStr), y: slope * x + intercept };
  };
  return [toPoint(0), toPoint(endX)];
}

document.getElementById('btn-save-goal').addEventListener('click', async () => {
  const eventValue = document.getElementById('chart-event-filter').value;
  if (!eventValue) return;
  const raw = document.getElementById('input-goal-time').value;
  if (raw === '') {
    await db.goals.delete(eventValue);
    showToast('目標タイムを削除しました');
  } else {
    const val = parseFloat(raw);
    if (Number.isNaN(val) || val <= 0) { showToast('目標タイムを正しく入力してください'); return; }
    await db.goals.put({ event: eventValue, targetTime: val });
    showToast('目標タイムを保存しました 🎯');
  }
  await updateGoalAndBestForEvent(eventValue);
  renderChart();
});

const CHART_PERIOD_PRESETS = [
  { label: '過去3ヶ月', days: 90 },
  { label: '過去6ヶ月', days: 180 },
  { label: '過去1年', days: 365 },
  { label: '過去3年', days: 1095 },
  { label: 'すべて', days: 'all' },
];
const CHART_DEFAULT_PRESET_DAYS = 180; // タブを開いた時のデフォルト表示期間(過去6ヶ月)

function setupPresetButtons() {
  const container = document.getElementById('chart-presets');
  if (container.dataset.built === '1') return;
  container.innerHTML = CHART_PERIOD_PRESETS.map((p) => `<button type="button" class="preset-btn" data-days="${p.days}">${p.label}</button>`).join('');
  container.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPreset(btn.dataset.days === 'all' ? 'all' : Number(btn.dataset.days));
      container.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
    });
  });
  container.dataset.built = '1';
}

async function recomputeRangeDomain() {
  const records = await db.records.toArray();
  const today = toISODate(new Date());
  let minDateStr = today;
  let maxDateStr = today;

  if (records.length) {
    const dates = records.map((r) => r.date).sort();
    minDateStr = dates[0];
    maxDateStr = dates[dates.length - 1] > today ? dates[dates.length - 1] : today;
  }

  const totalDays = Math.max(0, daysBetween(minDateStr, maxDateStr));
  rangeDomain = { minDateStr, maxDateStr, totalDays };

  const rangeMinEl = document.getElementById('range-min');
  const rangeMaxEl = document.getElementById('range-max');
  rangeMinEl.max = String(totalDays);
  rangeMaxEl.max = String(totalDays);

  // デフォルトは全期間ではなく「過去6ヶ月」相当にする(空白期間が目立つ問題を避けるため)。
  const defaultStartDays = Math.max(0, totalDays - CHART_DEFAULT_PRESET_DAYS);
  rangeMinEl.value = String(defaultStartDays);
  rangeMaxEl.value = String(totalDays);
  selectedRange = { startDays: defaultStartDays, endDays: totalDays };
  updateRangeLabelsAndFill();

  document.querySelectorAll('#chart-presets .preset-btn').forEach((b) => b.classList.remove('selected'));
  const defaultBtn = document.querySelector(`#chart-presets .preset-btn[data-days="${CHART_DEFAULT_PRESET_DAYS}"]`);
  if (defaultBtn) defaultBtn.classList.add('selected');
}

function applyPreset(days) {
  const totalDays = rangeDomain.totalDays;
  const startDays = days === 'all' ? 0 : Math.max(0, totalDays - days);
  document.getElementById('range-min').value = String(startDays);
  document.getElementById('range-max').value = String(totalDays);
  selectedRange = { startDays, endDays: totalDays };
  updateRangeLabelsAndFill();
  renderChart();
}

function updateRangeLabelsAndFill() {
  const rangeMinEl = document.getElementById('range-min');
  const rangeMaxEl = document.getElementById('range-max');
  const minVal = Number(rangeMinEl.value);
  const maxVal = Number(rangeMaxEl.value);
  selectedRange = { startDays: minVal, endDays: maxVal };

  const startDateStr = addDaysToDateStr(rangeDomain.minDateStr, minVal);
  const endDateStr = addDaysToDateStr(rangeDomain.minDateStr, maxVal);
  document.getElementById('range-label-start').textContent = formatDateShort(startDateStr);
  document.getElementById('range-label-end').textContent = formatDateShort(endDateStr);

  const total = rangeDomain.totalDays || 1;
  const left = (minVal / total) * 100;
  const right = (maxVal / total) * 100;
  const fillEl = document.getElementById('range-fill');
  fillEl.style.left = `${left}%`;
  fillEl.style.width = `${Math.max(0, right - left)}%`;
}

function clearPresetSelection() {
  document.querySelectorAll('#chart-presets .preset-btn').forEach((b) => b.classList.remove('selected'));
}

function initDualRangeListeners() {
  const rangeMinEl = document.getElementById('range-min');
  const rangeMaxEl = document.getElementById('range-max');

  rangeMinEl.addEventListener('input', () => {
    if (Number(rangeMinEl.value) > Number(rangeMaxEl.value)) rangeMinEl.value = rangeMaxEl.value;
    updateRangeLabelsAndFill();
    clearPresetSelection();
    renderChart();
  });
  rangeMaxEl.addEventListener('input', () => {
    if (Number(rangeMaxEl.value) < Number(rangeMinEl.value)) rangeMaxEl.value = rangeMinEl.value;
    updateRangeLabelsAndFill();
    clearPresetSelection();
    renderChart();
  });
}

async function renderChart() {
  const eventFilter = document.getElementById('chart-event-filter').value;
  const startDateStr = addDaysToDateStr(rangeDomain.minDateStr, selectedRange.startDays);
  const endDateStr = addDaysToDateStr(rangeDomain.minDateStr, selectedRange.endDays);

  let allRecords = eventFilter ? await db.records.where('event').equals(eventFilter).toArray() : [];
  allRecords.sort((a, b) => (a.date < b.date ? -1 : (a.date > b.date ? 1 : a.id - b.id)));
  const records = allRecords.filter((r) => r.date >= startDateStr && r.date <= endDateStr);
  // 期間の開始日ちょうどにデータがあるとは限らないため、期間開始前の直近1件を「つなぎ」として
  // 先頭に加え、期間内最初の記録が現れるまでラインが途切れて見えないようにする
  // (このつなぎ点自体は軸範囲外なので描画はされず、線を伸ばす目的にのみ使う)。
  const beforeRangeRecords = allRecords.filter((r) => r.date < startDateStr);
  const leadInRecord = beforeRangeRecords.length ? beforeRangeRecords[beforeRangeRecords.length - 1] : null;
  const plotRecords = leadInRecord ? [leadInRecord, ...records] : records;

  const canvas = document.getElementById('record-chart');
  const emptyEl = document.getElementById('chart-empty');
  emptyEl.classList.toggle('hidden', records.length > 0);
  canvas.classList.toggle('hidden', records.length === 0);

  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }

  if (records.length > 0) {
    // 日付を基準日からの経過日数(数値)に変換し、線形スケールに載せることで
    // 記録間隔が実際の期間の長さどおりに(等間隔ではなく)表示されるようにする。
    const points = plotRecords.map((r) => ({ x: daysBetween(CHART_X_EPOCH, r.date), y: r.time }));
    const isDark = isDarkModeActive();
    const gridColor = isDark ? 'rgba(148,163,184,0.15)' : 'rgba(100,116,139,0.12)';
    const textColor = isDark ? '#cbd5e1' : '#475569';
    const dayToLabel = (value) => formatDateShort(addDaysToDateStr(CHART_X_EPOCH, Math.round(value)));

    const datasets = [{
      label: 'タイム',
      data: points,
      borderColor: '#4f46e5',
      backgroundColor: 'rgba(79,70,229,0.12)',
      // 自己ベスト更新時点の記録は金色の点で示す(件数が多くなってもマーカーで埋まらないよう、
      // メダル該当点も含めてサイズは変えずに色・アイコンだけで区別する)。
      pointBackgroundColor: plotRecords.map((r) => (currentPbRecordIds.has(r.id) ? '#f59e0b' : '#4f46e5')),
      pointRadius: 4,
      pointHoverRadius: 8,
      tension: 0.25,
      fill: true,
    }];

    // メダル(🥇🥈🥉)を該当する点の上に描画するプラグイン。
    // Chart.js本体に注釈プラグインを追加せず、標準のcanvas描画APIだけで完結させている。
    const recordBadgesPlugin = {
      id: 'recordBadgesPlugin',
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const ctx = chart.ctx;
        plotRecords.forEach((r, i) => {
          const point = meta.data[i];
          if (!point) return;
          const medal = getMedalEmoji(r);
          if (!medal) return;
          ctx.save();
          ctx.font = '18px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(medal, point.x, point.y - 10);
          ctx.restore();
        });
      },
    };
    const hasMedal = records.some((r) => getMedalEmoji(r));
    const hasPb = records.some((r) => currentPbRecordIds.has(r.id));

    // 横軸の終端は予測ラインの先端に合わせて固定される(下記)ため、表示期間の長さに
    // 関わらず予測が算出できていれば常に重ねて表示する。
    const showForecast = currentForecast && currentForecast.ok;

    // 横軸は常に「指定期間の開始」から「データ/予測ラインの先端」までにぴったり合わせる。
    // min/maxを明示しないと、Chart.jsの線形軸はキリのよい目盛りに合わせて範囲外側に
    // 余白を取ってしまい(データのない期間まで軸が伸びて見づらくなる)、この余白を防ぐため。
    const xAxisMin = daysBetween(CHART_X_EPOCH, startDateStr);
    let goalLineMaxX = Math.max(...points.map((p) => p.x));
    if (showForecast) {
      const forecastPoints = sampleForecastLine(currentForecast);
      goalLineMaxX = Math.max(goalLineMaxX, ...forecastPoints.map((p) => p.x));
      datasets.push({
        label: '予測(直近の傾向)',
        data: forecastPoints,
        borderColor: '#0d9488',
        borderDash: [3, 3],
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        fill: false,
      });
    }

    if (currentGoalTime !== null) {
      datasets.push({
        label: '目標タイム',
        data: [{ x: xAxisMin, y: currentGoalTime }, { x: goalLineMaxX, y: currentGoalTime }],
        borderColor: '#f43f5e',
        borderDash: [6, 4],
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        fill: false,
      });
    }

    // ライバル比較(ONになっている選手だけ、同じ種目・期間でグラフに重ねる)
    let hasActiveRival = false;
    if (activeRivalIds.size > 0) {
      const allRivals = await db.rivals.orderBy('id').toArray();
      for (let i = 0; i < allRivals.length; i++) {
        const rival = allRivals[i];
        if (!activeRivalIds.has(rival.id)) continue;
        let rivalRecords = eventFilter
          ? await db.rivalRecords.where('rivalId').equals(rival.id).and((r) => r.event === eventFilter).toArray()
          : [];
        rivalRecords = rivalRecords.filter((r) => r.date >= startDateStr && r.date <= endDateStr);
        rivalRecords.sort((a, b) => (a.date < b.date ? -1 : (a.date > b.date ? 1 : a.id - b.id)));
        if (!rivalRecords.length) continue;
        hasActiveRival = true;
        const rivalPoints = rivalRecords.map((r) => ({ x: daysBetween(CHART_X_EPOCH, r.date), y: r.time }));
        goalLineMaxX = Math.max(goalLineMaxX, ...rivalPoints.map((p) => p.x));
        const rivalColor = rivalColorFor(i);
        datasets.push({
          label: `🏃 ${rival.name}`,
          data: rivalPoints,
          borderColor: rivalColor,
          backgroundColor: 'transparent',
          pointBackgroundColor: rivalColor,
          pointRadius: 4,
          pointHoverRadius: 6,
          borderDash: [2, 2],
          tension: 0.25,
          fill: false,
        });
      }
    }

    chartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { datasets },
      plugins: [recordBadgesPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            ticks: { color: textColor },
            grid: { color: gridColor },
            title: { display: true, text: '秒', color: textColor },
          },
          x: {
            type: 'linear',
            bounds: 'data',
            min: xAxisMin,
            max: goalLineMaxX,
            ticks: {
              color: textColor,
              maxRotation: 45,
              minRotation: 0,
              maxTicksLimit: 6,
              callback: dayToLabel,
            },
            grid: { color: gridColor },
          },
        },
        plugins: {
          legend: {
            display: currentGoalTime !== null || hasActiveRival,
            labels: { color: textColor, boxWidth: 12, font: { size: 11 } },
          },
          tooltip: {
            callbacks: {
              title: (items) => dayToLabel(items[0].parsed.x),
              label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}秒`,
            },
          },
        },
      },
    });

    const captionEl = document.getElementById('chart-medal-caption');
    const captionParts = [];
    if (hasMedal) captionParts.push('🥇🥈🥉 = 決勝・タイムレースでの順位');
    if (hasPb) captionParts.push('🟡 = 自己ベスト更新');
    captionEl.textContent = captionParts.join(' / ');
    captionEl.classList.toggle('hidden', captionParts.length === 0);
  } else {
    document.getElementById('chart-medal-caption').classList.add('hidden');
  }

  renderChartStats(records);
}

function renderChartStats(records) {
  const container = document.getElementById('chart-stats');
  if (!records.length && currentBestTime === null) { container.innerHTML = ''; return; }
  const bestDisplay = currentBestTime !== null ? currentBestTime.toFixed(2) : '--';
  let avgDisplay = '--';
  let latestDisplay = '--';
  if (records.length) {
    const times = records.map((r) => r.time);
    avgDisplay = (times.reduce((a, b) => a + b, 0) / times.length).toFixed(2);
    latestDisplay = records[records.length - 1].time.toFixed(2);
  }
  container.innerHTML = `
    <div class="stat-chip"><div class="stat-value">${bestDisplay}</div><div class="stat-label">自己ベスト</div></div>
    <div class="stat-chip"><div class="stat-value">${avgDisplay}</div><div class="stat-label">平均</div></div>
    <div class="stat-chip"><div class="stat-value">${latestDisplay}</div><div class="stat-label">直近</div></div>
  `;
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (getThemeMode() !== 'auto') return; // 手動でライト/ダークを固定している場合は端末の変化を無視する
  applyThemeMode('auto');
  if (!document.getElementById('tab-chart').classList.contains('hidden')) renderChart();
});

/* ---------- プロフィール(生年月日・性別) と 年代別参考データ表示 ----------
   予測の計算そのものには使わず、あくまで「あなたの年代の一般的な伸び幅」と
   「直近の自分のペース」を見比べるための参考情報としてのみ利用する。
   出典: スペイン陸連データ(2004-2021年, 4,398選手・28,146記録)を分析した研究で
   報告された年代別の年間平均改善量の目安(14歳未満: 約0.3〜0.5秒/年、
   14〜17歳: 約0.1〜0.2秒/年)。個人差が非常に大きい参考値であり、確定的な
   ものではない。 */
function initProfileUI() {
  buildSegmented(document.getElementById('input-profile-sex'), SEX_OPTIONS, 'profileSex');
}

async function loadProfileUI() {
  const birthDate = await getProfile('birthDate', '');
  const sex = await getProfile('sex', '');
  document.getElementById('input-profile-birthdate').value = birthDate || '';
  if (sex) setSegmentedValue(document.getElementById('input-profile-sex'), sex);
}

document.getElementById('btn-save-profile').addEventListener('click', async () => {
  const birthDate = document.getElementById('input-profile-birthdate').value;
  const sex = formState.profileSex || null;
  await setProfile('birthDate', birthDate || null);
  await setProfile('sex', sex);
  showToast('プロフィールを保存しました');
  await renderAgeReference();
});

function calcAge(birthDateStr, onDateStr) {
  const b = new Date(`${birthDateStr}T00:00:00`);
  const d = new Date(`${onDateStr}T00:00:00`);
  let age = d.getFullYear() - b.getFullYear();
  const hasHadBirthdayThisYear = (d.getMonth() > b.getMonth())
    || (d.getMonth() === b.getMonth() && d.getDate() >= b.getDate());
  if (!hasHadBirthdayThisYear) age -= 1;
  return age;
}

function ageBracketReferenceText(age) {
  if (age < 14) return '年間約0.3〜0.5秒（最も伸びやすい時期）';
  if (age < 18) return '年間約0.1〜0.2秒（思春期の伸びが続く時期）';
  return '個人差が大きく、伸びは緩やかになっていく時期';
}

/* 直近の自分のペース(年換算)を、自己ベストの推移から実測ベースで求める。
   目標到達予測(computeLinearForecast)とは独立に、常に計算できる素朴な指標。 */
function computeRecentAnnualPace(allRecords) {
  if (allRecords.length < 2) return null;
  const sorted = [...allRecords].sort((a, b) => (a.date === b.date ? a.id - b.id : (a.date < b.date ? -1 : 1)));
  let runningBest = Infinity;
  const withBest = sorted.map((r) => {
    runningBest = Math.min(runningBest, r.time);
    return { date: r.date, best: runningBest };
  });
  const lastEntry = withBest[withBest.length - 1];
  const targetDateStr = addDaysToDateStr(lastEntry.date, -365);

  let refEntry = withBest[0];
  withBest.forEach((entry) => {
    if (entry.date <= targetDateStr) refEntry = entry;
  });

  const daysSpan = daysBetween(refEntry.date, lastEntry.date);
  if (daysSpan < 30) return null;

  const improvement = refEntry.best - lastEntry.best;
  const annualPace = improvement * (365 / daysSpan);
  return { annualPace, daysSpan };
}

async function renderAgeReference() {
  const el = document.getElementById('age-reference-text');
  if (!el) return;
  const eventValue = document.getElementById('chart-event-filter').value;
  const birthDate = await getProfile('birthDate', null);

  if (!birthDate || !eventValue) {
    el.classList.add('hidden');
    return;
  }

  const age = calcAge(birthDate, toISODate(new Date()));
  const allRecords = await db.records.where('event').equals(eventValue).toArray();
  const pace = computeRecentAnnualPace(allRecords);

  const bracketText = ageBracketReferenceText(age);
  let paceText = '';
  if (pace) {
    const monthsSpan = Math.round(pace.daysSpan / 30);
    const paceValue = pace.annualPace.toFixed(2);
    const paceDesc = pace.annualPace >= 0 ? `年換算で約${paceValue}秒の改善ペース` : `年換算で約${Math.abs(pace.annualPace).toFixed(2)}秒遅くなっているペース`;
    paceText = `直近${monthsSpan}ヶ月のあなたのペースは、${paceDesc}でした。`;
  }

  el.textContent = `📊 ${age}歳の一般的な年間改善量の目安: ${bracketText}。${paceText}（参考値。個人差が大きいためあくまで目安です）`;
  el.classList.remove('hidden');
}

/* ---------- バックアップ・復元 ---------- */
async function renderBackupSummary() {
  const [shoeCount, recordCount, competitionCount, rivalCount] = await Promise.all([
    db.shoes.count(), db.records.count(), db.competitions.count(), db.rivals.count(),
  ]);
  document.getElementById('backup-summary').textContent = `記録 ${recordCount}件 / シューズ ${shoeCount}件 / 大会予定 ${competitionCount}件 / ライバル ${rivalCount}人`;
}

async function buildBackupPayload() {
  const [shoes, records, competitions, goals, birthDate, sex, rivals, rivalRecords] = await Promise.all([
    db.shoes.toArray(), db.records.toArray(), db.competitions.toArray(), db.goals.toArray(),
    getProfile('birthDate', null), getProfile('sex', null),
    db.rivals.toArray(), db.rivalRecords.toArray(),
  ]);
  return {
    app: 'track-record-app',
    version: 3,
    exportedAt: new Date().toISOString(),
    shoes,
    records,
    competitions,
    goals,
    profile: { birthDate, sex },
    rivals,
    rivalRecords,
  };
}

async function exportData() {
  const payload = await buildBackupPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = toISODate(new Date()).replace(/-/g, '');
  a.href = url;
  a.download = `track-records_${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('エクスポートしました 📤');
}

async function importDataFromFile(file) {
  let payload;
  try {
    const text = await file.text();
    payload = JSON.parse(text);
  } catch (err) {
    showToast('JSONファイルの読み込みに失敗しました');
    return;
  }
  if (!payload || !Array.isArray(payload.shoes) || !Array.isArray(payload.records)) {
    showToast('不正なバックアップファイルです');
    return;
  }

  const existingShoes = await db.shoes.toArray();
  const nameToId = new Map(existingShoes.map((s) => [s.name, s.id]));
  const idMap = new Map();

  for (const shoe of payload.shoes) {
    if (!shoe || typeof shoe.name !== 'string' || !shoe.name.trim()) continue;
    const name = shoe.name.trim();
    if (nameToId.has(name)) {
      idMap.set(shoe.id, nameToId.get(name));
    } else {
      const newId = await db.shoes.add({ name });
      nameToId.set(name, newId);
      idMap.set(shoe.id, newId);
    }
  }

  const existingCompetitions = await db.competitions.toArray();
  const compSigOf = (c) => `${c.date}|${c.name}`;
  const existingCompSigs = new Set(existingCompetitions.map(compSigOf));
  let importedComps = 0;
  for (const c of payload.competitions || []) {
    if (!c || !c.date || !c.name) continue;
    const normalized = { date: c.date, name: c.name, memo: c.memo || '' };
    const sig = compSigOf(normalized);
    if (existingCompSigs.has(sig)) continue;
    await db.competitions.add(normalized);
    existingCompSigs.add(sig);
    importedComps++;
  }

  const existingRecords = await db.records.toArray();
  const sigOf = (r) => [r.date, r.event, r.raceType, r.time, r.wind, r.memo || ''].join('|');
  const existingSigs = new Set(existingRecords.map(sigOf));

  let imported = 0;
  let skipped = 0;
  for (const rec of payload.records) {
    if (!rec || !rec.date || !rec.event) { skipped++; continue; }
    const newShoeId = (rec.shoeId !== null && rec.shoeId !== undefined) ? (idMap.get(rec.shoeId) ?? null) : null;
    const normalized = {
      date: rec.date,
      meetName: rec.meetName || '',
      resultUrl: rec.resultUrl || '',
      event: rec.event,
      raceType: rec.raceType,
      weather: rec.weather,
      time: rec.time,
      wind: rec.wind ?? null,
      rank: rec.rank ?? null,
      condition: rec.condition,
      shoeId: newShoeId,
      memo: rec.memo || '',
    };
    const sig = sigOf(normalized);
    if (existingSigs.has(sig)) { skipped++; continue; }
    await db.records.add(normalized);
    existingSigs.add(sig);
    imported++;
  }

  let importedGoals = 0;
  for (const g of payload.goals || []) {
    if (!g || !g.event || typeof g.targetTime !== 'number') continue;
    const existingGoal = await db.goals.get(g.event);
    if (existingGoal) continue;
    await db.goals.put({ event: g.event, targetTime: g.targetTime });
    importedGoals++;
  }

  // プロフィール(生年月日・性別)は、端末にまだ何も設定されていない場合のみ取り込む
  // (既存の設定を上書きしない)。
  if (payload.profile) {
    const existingBirthDate = await getProfile('birthDate', null);
    if (!existingBirthDate && payload.profile.birthDate) await setProfile('birthDate', payload.profile.birthDate);
    const existingSex = await getProfile('sex', null);
    if (!existingSex && payload.profile.sex) await setProfile('sex', payload.profile.sex);
  }

  const existingRivals = await db.rivals.toArray();
  const rivalNameToId = new Map(existingRivals.map((r) => [r.name, r.id]));
  const rivalIdMap = new Map();
  let importedRivals = 0;
  for (const rival of payload.rivals || []) {
    if (!rival || typeof rival.name !== 'string' || !rival.name.trim()) continue;
    const name = rival.name.trim();
    if (rivalNameToId.has(name)) {
      rivalIdMap.set(rival.id, rivalNameToId.get(name));
    } else if (rivalNameToId.size < MAX_RIVALS) {
      const newId = await db.rivals.add({ name });
      rivalNameToId.set(name, newId);
      rivalIdMap.set(rival.id, newId);
      importedRivals++;
    }
    // 既に3人登録済みで名前も一致しない場合は取り込みをスキップする(上限3人を超えないため)
  }

  const existingRivalRecords = await db.rivalRecords.toArray();
  const rivalRecSigOf = (r) => `${r.rivalId}|${r.event}|${r.date}|${r.time}`;
  const existingRivalRecSigs = new Set(existingRivalRecords.map(rivalRecSigOf));
  let importedRivalRecords = 0;
  for (const rr of payload.rivalRecords || []) {
    if (!rr || !rr.event || !rr.date || typeof rr.time !== 'number') continue;
    const newRivalId = rivalIdMap.get(rr.rivalId);
    if (!newRivalId) continue;
    const normalized = {
      rivalId: newRivalId, event: rr.event, date: rr.date, time: rr.time,
    };
    const sig = rivalRecSigOf(normalized);
    if (existingRivalRecSigs.has(sig)) continue;
    await db.rivalRecords.add(normalized);
    existingRivalRecSigs.add(sig);
    importedRivalRecords++;
  }

  showToast(`${imported}件の記録・${importedComps}件の大会予定・${importedGoals}件の目標タイム・${importedRivals}人のライバル(記録${importedRivalRecords}件)を取り込みました（${skipped}件は重複等でスキップ）`);
  await refreshShoeDependents();
  await refreshCompetitionDependents();
  await renderRecordsList();
  await renderBackupSummary();
  await updateRecordCountBadge();
  await updateGoalAndBestForEvent(document.getElementById('chart-event-filter').value);
  await loadProfileUI();
  await renderAgeReference();
  await renderRivalsList();
}

async function clearAllData() {
  if (!confirm('本当にすべての記録・シューズ・大会予定・目標タイム・ライバルを削除しますか？\nこの操作は取り消せません。')) return;
  if (!confirm('最終確認: 本当によろしいですか？')) return;
  await db.records.clear();
  await db.shoes.clear();
  await db.competitions.clear();
  await db.goals.clear();
  await db.rivals.clear();
  await db.rivalRecords.clear();
  activeRivalIds = new Set();
  showToast('すべてのデータを削除しました');
  await refreshShoeDependents();
  await refreshCompetitionDependents();
  await renderRecordsList();
  await renderBackupSummary();
  await updateRecordCountBadge();
  await updateGoalAndBestForEvent(document.getElementById('chart-event-filter').value);
  await renderRivalsList();
}

document.getElementById('btn-export').addEventListener('click', exportData);
document.getElementById('btn-import').addEventListener('click', () => document.getElementById('input-import-file').click());
document.getElementById('input-import-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) importDataFromFile(file);
  e.target.value = '';
});
document.getElementById('btn-clear-all').addEventListener('click', clearAllData);

/* ---------- ストレージの永続化(Androidの自動クリーンアップ対策) ---------- */
/* ブラウザ/OSはストレージ逼迫時、通常のサイトデータを予告なく消去することがある。
   persist() が許可されると「永続化」対象になり、自動削除の対象から外れやすくなる。
   ホーム画面に追加して繰り返し使うことでも許可されやすくなる。
   ただし完全な保証ではないため、エクスポート/Driveバックアップと併用すること。 */
async function ensurePersistentStorage() {
  const statusEl = document.getElementById('storage-persist-status');
  if (!statusEl) return;
  if (!(navigator.storage && navigator.storage.persist)) {
    statusEl.textContent = 'このブラウザはストレージ永続化に対応していません。定期的なバックアップを推奨します。';
    return;
  }
  try {
    let persisted = await navigator.storage.persisted();
    if (!persisted) persisted = await navigator.storage.persist();
    statusEl.textContent = persisted
      ? '✅ 永続化ストレージが有効です。自動クリーンアップの対象から外れやすくなっています。'
      : '⚠️ 永続化が許可されませんでした。ホーム画面に追加して使うと有効になりやすくなります。念のため定期的なバックアップも推奨します。';
  } catch (err) {
    statusEl.textContent = 'ストレージ状態を確認できませんでした。';
  }
}

/* ---------- Google Drive 自動バックアップ ---------- */
/* このアプリは本来「完全ローカル完結型」だが、バックアップの保険としてのみ
   任意でGoogle Driveへの自動アップロードに対応する。Googleの認証スクリプトは
   この機能を実際に使うときだけ動的に読み込み、既定では一切外部通信しない。
   OAuthクライアントIDは利用者自身のGoogle Cloudプロジェクトで発行してもらう
   必要があるため(README参照)、このアプリ単体では動作しない。 */
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';
const GOOGLE_DRIVE_BACKUP_FILENAME = 'track-record-backup.json';
let googleTokenClient = null;
let googleAccessToken = null;
let gisScriptLoadingPromise = null;

function loadGoogleIdentityScript() {
  if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
  if (gisScriptLoadingPromise) return gisScriptLoadingPromise;
  gisScriptLoadingPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptLoadingPromise = null;
      reject(new Error('Googleのスクリプト読み込みに失敗しました'));
    };
    document.head.appendChild(script);
  });
  return gisScriptLoadingPromise;
}

function ensureGoogleTokenClient(clientId) {
  if (googleTokenClient) return;
  googleTokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: GOOGLE_DRIVE_SCOPE,
    callback: () => {},
  });
}

function requestGoogleToken({ interactive }) {
  return new Promise((resolve, reject) => {
    if (!googleTokenClient) { reject(new Error('token client not ready')); return; }
    googleTokenClient.callback = (resp) => {
      if (resp && resp.access_token) {
        googleAccessToken = resp.access_token;
        resolve(resp.access_token);
      } else {
        reject(new Error((resp && resp.error) || 'token error'));
      }
    };
    googleTokenClient.requestAccessToken(interactive ? {} : { prompt: '' });
  });
}

async function fetchGoogleEmail(token) {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.email || null;
  } catch (err) {
    return null;
  }
}

async function uploadBackupToDrive(token, content, existingFileId) {
  const metadata = { name: GOOGLE_DRIVE_BACKUP_FILENAME, mimeType: 'application/json' };
  const boundary = 'track_record_backup_boundary';
  const body = `--${boundary}\r\n`
    + `Content-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`
    + `--${boundary}\r\n`
    + `Content-Type: application/json\r\n\r\n${content}\r\n`
    + `--${boundary}--`;

  const isUpdate = !!existingFileId;
  const url = isUpdate
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });

  if (!res.ok) {
    if (res.status === 404 && isUpdate) return uploadBackupToDrive(token, content, null);
    throw new Error(`Drive upload failed: ${res.status}`);
  }
  const data = await res.json();
  return data.id;
}

async function refreshDriveUI() {
  const clientId = await getSetting('googleClientId', '');
  const missingEl = document.getElementById('drive-config-missing');
  const signedOutEl = document.getElementById('drive-signed-out');
  const signedInEl = document.getElementById('drive-signed-in');

  if (!clientId) {
    missingEl.classList.remove('hidden');
    signedOutEl.classList.add('hidden');
    signedInEl.classList.add('hidden');
    return;
  }
  missingEl.classList.add('hidden');

  const email = await getSetting('driveAccountEmail', null);
  if (!email) {
    signedOutEl.classList.remove('hidden');
    signedInEl.classList.add('hidden');
    return;
  }
  signedOutEl.classList.add('hidden');
  signedInEl.classList.remove('hidden');
  document.getElementById('drive-account-email').textContent = email;
  document.getElementById('input-drive-auto-backup').checked = await getSetting('driveAutoBackupEnabled', true);
  const lastBackupAt = await getSetting('driveLastBackupAt', null);
  document.getElementById('drive-last-backup').textContent = lastBackupAt
    ? `${formatDateDisplay(lastBackupAt.slice(0, 10))} ${lastBackupAt.slice(11, 16)}`
    : 'まだありません';
}

async function performDriveBackup({ interactive }) {
  const clientId = await getSetting('googleClientId', '');
  const email = await getSetting('driveAccountEmail', null);
  if (!clientId || !email) return;

  try {
    await loadGoogleIdentityScript();
    ensureGoogleTokenClient(clientId);
    const token = await requestGoogleToken({ interactive });
    const payload = await buildBackupPayload();
    const existingFileId = await getSetting('driveBackupFileId', null);
    const fileId = await uploadBackupToDrive(token, JSON.stringify(payload, null, 2), existingFileId);
    await setSetting('driveBackupFileId', fileId);
    await setSetting('driveLastBackupAt', new Date().toISOString());
    if (interactive) showToast('Google Driveにバックアップしました ☁️');
    await refreshDriveUI();
  } catch (err) {
    if (interactive) showToast('Google Driveへのバックアップに失敗しました');
    /* サイレント(起動時)実行の失敗はユーザーの作業を妨げないよう黙って諦める */
  }
}

document.getElementById('btn-save-client-id').addEventListener('click', async () => {
  const input = document.getElementById('input-google-client-id');
  const val = input.value.trim();
  if (!val) { showToast('クライアントIDを入力してください'); return; }
  await setSetting('googleClientId', val);
  googleTokenClient = null;
  showToast('クライアントIDを保存しました');
  await refreshDriveUI();
});

document.getElementById('btn-drive-reset-client-id').addEventListener('click', async () => {
  if (!confirm('クライアントIDの設定を削除しますか？(連携も解除されます)')) return;
  await setSetting('googleClientId', '');
  await setSetting('driveAccountEmail', null);
  googleTokenClient = null;
  await refreshDriveUI();
});

document.getElementById('btn-drive-connect').addEventListener('click', async () => {
  const clientId = await getSetting('googleClientId', '');
  if (!clientId) { showToast('先にクライアントIDを設定してください'); return; }
  try {
    await loadGoogleIdentityScript();
    ensureGoogleTokenClient(clientId);
    const token = await requestGoogleToken({ interactive: true });
    const email = await fetchGoogleEmail(token);
    await setSetting('driveAccountEmail', email || '(取得できませんでした)');
    await setSetting('driveAutoBackupEnabled', true);
    showToast('Google Driveと連携しました');
    await refreshDriveUI();
    await performDriveBackup({ interactive: false });
  } catch (err) {
    showToast('Googleとの連携に失敗しました。オンライン状態か確認してください。');
  }
});

document.getElementById('input-drive-auto-backup').addEventListener('change', async (e) => {
  await setSetting('driveAutoBackupEnabled', e.target.checked);
});

document.getElementById('btn-drive-backup-now').addEventListener('click', () => performDriveBackup({ interactive: true }));

document.getElementById('btn-drive-disconnect').addEventListener('click', async () => {
  if (!confirm('Google Driveとの連携を解除しますか？(これまでのバックアップファイルはDrive上に残ります)')) return;
  if (googleAccessToken && window.google && google.accounts && google.accounts.oauth2) {
    google.accounts.oauth2.revoke(googleAccessToken, () => {});
  }
  googleAccessToken = null;
  await setSetting('driveAccountEmail', null);
  showToast('連携を解除しました');
  await refreshDriveUI();
});

/* ---------- Service Worker (オフライン対応 + 更新通知) ---------- */
let swUpdateAccepted = false;

function notifyServiceWorkerUpdate(registration) {
  const el = document.getElementById('toast');
  el.textContent = '新しいバージョンがあります。タップして更新';
  el.classList.add('show', 'cursor-pointer');
  clearTimeout(toastTimer);
  el.onclick = () => {
    if (!registration.waiting) return;
    swUpdateAccepted = true;
    el.onclick = null;
    el.classList.remove('cursor-pointer');
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  };
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        notifyServiceWorkerUpdate(registration);
      }
      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            notifyServiceWorkerUpdate(registration);
          }
        });
      });
    }).catch(() => {
      /* file:// で開いた場合など登録できない環境では無視する */
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swUpdateAccepted) window.location.reload();
    });
  });
}

/* ---------- 初期化 ---------- */
async function init() {
  document.getElementById('input-date').value = toISODate(new Date());
  document.getElementById('input-competition-date').value = toISODate(new Date());
  initSegmentedGroups();
  initDualRangeListeners();
  initManageSubtabs();
  initProfileUI();
  setupThemeToggle();
  attachDecimalSanitizer(document.getElementById('input-goal-time'));
  await populateShoeSelect();
  await populateMeetDatalist();
  await updateRecordCountBadge();
  await loadProfileUI();
  showTab('tab-input');

  ensurePersistentStorage();

  // 起動時の自動Driveバックアップ。未連携/未許可なら何もしない。
  // 画面の初期表示をブロックしないよう await せずバックグラウンドで実行する。
  (async () => {
    const email = await getSetting('driveAccountEmail', null);
    const autoBackupEnabled = await getSetting('driveAutoBackupEnabled', true);
    if (email && autoBackupEnabled) performDriveBackup({ interactive: false });
  })();
}

init().catch((err) => {
  console.error(err);
  alert('アプリの初期化に失敗しました。ブラウザがIndexedDBに対応しているか、プライベートブラウジングモードでないかご確認ください。');
});
