/* CK Logistic service worker.
 * The page: newest from the network when there is signal (so updates arrive as before),
 * the last saved copy when there is none or the signal is too weak to answer within 6 seconds.
 * Requests to Google (the data) are never touched: they go straight to the network.
 */
var CACHE = 'ck-shell-1';
var SHARE = 'ck-share';   // holds one file sent from the phone's share menu until the app has read it
var SHELL = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== SHARE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function isPage(req, url) {
  return req.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname);
}
function fromNetwork(url) {
  return fetch(url, { cache: 'no-store', credentials: 'omit' }).then(function (res) {
    if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put('./', copy); }); }
    return res;
  });
}
/* Android share menu (e.g. a DO in WhatsApp > Share > CK Logistic): the phone posts the file to ./?shared=1.
 * It is kept on this phone only, then the app opens and From DO reads it. */
function takeShared(req) {
  var back = function (how) { return Response.redirect(new URL('./?shared=' + how, self.registration.scope).href, 303); };
  return req.formData().then(function (fd) {
    var files = fd.getAll('doc').filter(function (f) { return f && typeof f !== 'string' && f.size; });
    if (!files.length) return back('none');
    var f = files[0];
    return caches.open(SHARE).then(function (c) {
      return c.put('./shared-file', new Response(f, { headers: {
        'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || ''),
        'X-Time': String(Date.now()), 'X-Count': String(files.length)
      } }));
    }).then(function () { return back('1'); });
  }).catch(function () { return back('none'); });
}
self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.searchParams.has('shared')) { e.respondWith(takeShared(req)); return; }
  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (isPage(req, url)) {
    // The app's own "is there a newer version?" check must see the real server.
    if (url.searchParams.has('u')) return;
    var net = fromNetwork(url.href);
    e.respondWith(new Promise(function (resolve) {
      var done = false;
      function useCache() {
        caches.match('./').then(function (m) { if (m && !done) { done = true; resolve(m); } });
      }
      var t = setTimeout(useCache, 6000);
      net.then(function (res) {
        clearTimeout(t);
        if (res.ok || done) { if (!done) { done = true; resolve(res); } return; }
        caches.match('./').then(function (m) { if (!done) { done = true; resolve(m || res); } });
      }, function () {
        clearTimeout(t);
        caches.match('./').then(function (m) { if (!done) { done = true; resolve(m || Response.error()); } });
      });
    }));
    return;
  }
  e.respondWith(caches.match(req).then(function (m) { return m || fetch(req); }));
});

/* ---- Notifications (sent through Firebase as data messages; shown here so they look the same on every phone) ---- */
self.addEventListener('push', function (e) {
  var j = {};
  try { j = e.data ? e.data.json() : {}; } catch (x) { j = { body: e.data ? e.data.text() : '' }; }
  var d = j.data || j, n = j.notification || {};
  var opts = { body: d.body || n.body || '', icon: 'icon-192.png', data: { url: d.url || './' } };
  if (d.tag) opts.tag = d.tag;
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || n.title || 'CK Logistic', opts),
    // An open app refreshes its bell and lists.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      list.forEach(function (c) { c.postMessage({ type: 'pushed' }); });
    })
  ]));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) { c.postMessage({ type: 'openJob', url: url }); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
