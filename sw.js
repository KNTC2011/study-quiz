'use strict';
// 勉強クイズ用のサービスワーカー。
// 目的: 電波がなくてもアプリを開けるようにする。
// ・アプリの画面（index.html）は「ネットワーク優先」。つながるときは常に最新を取り、
//   つながらない・遅いときだけ保存した版を使う（更新が古いまま残らないようにするため）。
// ・アイコンなどは保存した版を優先する。アイコンなどを差し替えたら、下の CACHE の番号を上げる。
// 問題や成績は IndexedDB に入っており、このファイルは触らない。
const CACHE_PREFIX = 'study-quiz-shell-';
const CACHE = CACHE_PREFIX + 'v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const NETWORK_TIMEOUT_MS = 4000;
const ROOT = new URL('./', self.location).pathname;   // 例: /study-quiz/

// アプリの画面そのものを指すアドレスか
function isAppUrl(url) {
  return url.pathname === ROOT || url.pathname === ROOT + 'index.html';
}

function isHtml(res) {
  return /text\/html/i.test(res.headers.get('content-type') || '');
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      // 同じドメインの他のアプリのキャッシュは消さない
      .then(keys => Promise.all(keys
        .filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE)
        .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ネットワーク優先。4秒たっても返らないときは保存した版を先に返し、
// 取得は続けて、成功したら保存を更新する。
// 保存するのは、アプリの画面（HTML）として取れたときだけ。
function networkFirst(event, request, cacheKey, canSave) {
  let settled = false;
  let respond;
  const result = new Promise(resolve => { respond = resolve; });
  const finish = res => { if (!settled) { settled = true; respond(res); } };
  const useCache = () => caches.match(cacheKey).then(hit => finish(hit || Response.error()));
  const timer = setTimeout(() => {
    caches.match(cacheKey).then(hit => { if (hit) finish(hit); });
  }, NETWORK_TIMEOUT_MS);

  const work = fetch(request, { cache: 'no-cache' }).then(res => {
    clearTimeout(timer);
    if (res && res.ok) {
      if (canSave(res)) {
        return caches.open(CACHE).then(cache => cache.put(cacheKey, res.clone())).catch(() => {})
          .then(() => finish(res));
      }
      finish(res);
    } else {
      return useCache();
    }
  }).catch(() => {
    clearTimeout(timer);
    return useCache();
  });
  event.waitUntil(work);
  return result;
}

function cacheFirst(request) {
  return caches.match(request).then(hit => hit || fetch(request).then(res => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
    }
    return res;
  }));
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // どのアドレスで開いても、つながらないときはアプリの画面を返す。
    // 保存するのは、アプリの画面そのものを取れたときだけ
    event.respondWith(networkFirst(event, request, './index.html', res => isAppUrl(new URL(res.url)) && isHtml(res)));
  } else if (isAppUrl(url)) {
    event.respondWith(networkFirst(event, request, './index.html', isHtml));
  } else {
    event.respondWith(cacheFirst(request));
  }
});
