'use strict';

/* 陸上記録ノート - Service Worker
   すべての資産(HTML/CSS/JS/ライブラリ/アイコン)をローカルにキャッシュし、
   一度読み込めば以後はオフラインでも動作するようにする。
   データそのものは IndexedDB に保存されるため、このSWはあくまで
   「アプリ本体(見た目・機能)」を配信するためのキャッシュ層。

   ★ 更新時の注意 ★
   index.html / style.css / app.js / manifest.json / icons など、
   キャッシュ対象のファイルを変更したら、そのたびに CACHE_VERSION を
   必ず更新すること。変更しないと、古いキャッシュ名のまま新しいSWが
   インストールされず、ユーザーのブラウザに古い内容が残り続ける
   ("キャッシュが更新されない"問題の主因)。 */

const CACHE_VERSION = 'v2';
const CACHE_NAME = `track-record-cache-${CACHE_VERSION}`;

const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './libs/dexie.min.js',
  './libs/chart.umd.min.js',
  './libs/tailwind.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// アプリ本体(頻繁に更新されうるファイル)は network-first、
// ライブラリ/アイコン(バージョン固定・滅多に変わらない)は cache-first にする。
const APP_SHELL_PATHS = new Set([
  './', '', 'index.html', 'style.css', 'app.js', 'manifest.json',
]);

function isAppShellRequest(url) {
  const path = url.pathname.replace(/^.*\//, '');
  return APP_SHELL_PATHS.has(path) || url.pathname.endsWith('/');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE))
    // ここでは self.skipWaiting() を呼ばない。
    // 新しいSWは一旦「待機中」状態になり、ユーザーがアプリ側の
    // 更新通知をタップして明示的に許可したときだけ有効化される
    // (= 使用中に突然コードが切り替わって画面が壊れるのを防ぐ)。
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  // Google認証/Drive APIなど他オリジンへのリクエストは一切キャッシュ・介入しない
  // (アクセストークンやAPIレスポンスをキャッシュに残さないため、常にそのままネットワークへ通す)。
  if (url.origin !== self.location.origin) return;

  if (isAppShellRequest(url)) {
    // network-first: オンラインなら常に最新のアプリ本体を取得し、キャッシュも更新する。
    // オフライン時のみキャッシュ(なければ index.html)にフォールバックする。
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // cache-first: ライブラリやアイコンなど、ほぼ変化しない静的資産用。
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => undefined);
    })
  );
});
