// The site's bag (kept in the browser), the builders' "Add to cart", and the bag and order pages.
(function () {
  'use strict';
  var SITE = window.SITE || {};
  var KEY = 'melore.bag';
  var memory = [];
  var api = function (path, body) {
    return fetch('/site/api/v1' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok) { var e = new Error((j && j.error && j.error.message) || 'Something went wrong. Please try again.'); e.details = j && j.error && j.error.details; e.code = j && j.error && j.error.code; throw e; }
          return j;
        });
      });
  };

  // ── Bag ──
  function read() { try { var v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return memory; } }
  function write(items) { memory = items; try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) { /* private window */ } count(); }
  function add(item) { item.id = Math.random().toString(36).slice(2) + Date.now().toString(36); var items = read(); items.push(item); write(items); }
  function count() {
    var n = read().length;
    document.querySelectorAll('[data-bag-count]').forEach(function (el) { el.textContent = String(n); el.hidden = n === 0; });
  }
  var money = function (amount, currency) {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || SITE.currency || 'USD', maximumFractionDigits: Number(amount) % 1 ? 2 : 0 }).format(Number(amount)); }
    catch (e) { return '$' + Number(amount).toFixed(2); }
  };
  var toastTimer;
  function toast(text) {
    var t = document.querySelector('.toast'); if (!t) return;
    t.textContent = text; t.hidden = false; clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  // ── Header ──
  function header() {
    var page = document.body.dataset.page;
    document.querySelectorAll('[data-nav]').forEach(function (a) { if (a.dataset.nav === page) a.setAttribute('aria-current', 'page'); });
    var menu = document.querySelector('.menu'), nav = document.getElementById('nav');
    if (menu && nav) menu.addEventListener('click', function () {
      var open = menu.getAttribute('aria-expanded') !== 'true';
      menu.setAttribute('aria-expanded', String(open)); nav.classList.toggle('open', open);
    });
    if (SITE.merchantUrl) document.querySelectorAll('[data-nav="merchant"]').forEach(function (a) { a.target = '_blank'; a.rel = 'noopener'; });
    count();
  }

  // ── Photos of rings, drawn on the visitor's screen by the 3D engine (the shop's own photo studio) ──
  function photos() {
    document.querySelectorAll('[data-practice-note]').forEach(function (el) { el.hidden = SITE.payments !== 'practice'; });
    document.querySelectorAll('[data-demo-note]').forEach(function (el) { el.hidden = SITE.payments !== 'demo'; });
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img[data-studio]'));
    if (!imgs.length) return;
    var frame = document.createElement('iframe');
    frame.src = '/builder/viewer.html?studio';
    frame.title = 'Ring photo studio';
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-1100px;top:0;width:960px;height:960px;border:0;opacity:0;pointer-events:none';
    var seq = 0, waiting = null;
    function ask() {
      var img = imgs.shift();
      if (!img) return;
      var spec;
      try { spec = JSON.parse(img.dataset.studio); } catch (e) { return ask(); }
      waiting = { id: 'p' + (++seq), img: img };
      frame.contentWindow.postMessage({ type: 'studio:render', id: waiting.id, spec: spec, view: img.dataset.view || 'face', samples: 12 }, location.origin);
    }
    window.addEventListener('message', function (e) {
      var m = e.data;
      if (e.source !== frame.contentWindow || e.origin !== location.origin || !m || typeof m !== 'object') return;
      if (m.type === 'studio:ready') ask();
      else if ((m.type === 'studio:image' || m.type === 'studio:error') && waiting && m.id === waiting.id) {
        if (m.type === 'studio:image' && /^data:image\/jpeg;base64,/.test(m.url)) waiting.img.src = m.url;
        waiting = null;
        ask();
      }
    });
    document.body.append(frame);
  }

  // ── The shop builder: its rings come to the bag as signed quotes ──
  document.addEventListener('jc-site-cart', function (e) {
    var d = e.detail || {};
    add({ type: 'bundle', token: d.token, title: d.title, price: d.price, imageUrl: d.imageUrl || null, details: d.properties || {} });
  });

  // ── The 3D builders: priced by the server, then into the bag ──
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.origin !== location.origin || !d || typeof d !== 'object') return;
    if (d.type !== 'ring-builder:add-to-cart' && d.type !== 'band-builder:add-to-cart' && d.type !== 'eternity-builder:add-to-cart') return;
    var frame = Array.prototype.find.call(document.querySelectorAll('iframe.builder-frame'), function (f) { return f.contentWindow === e.source; });
    if (!frame) return;
    var designs = d.type === 'ring-builder:add-to-cart' ? [{ kind: 'ring', design: d.design }]
      : d.type === 'eternity-builder:add-to-cart' ? [{ kind: 'eternity', design: d.design }]
      : (Array.isArray(d.rings) ? d.rings : ['her', 'his']).filter(function (r) { return d[r] && d[r].design; }).map(function (r) { return { kind: 'band', design: d[r].design, who: r }; });
    var reply = function (ok, message) { e.source.postMessage({ type: 'builder:cart-result', ok: ok, message: message }, location.origin); };
    Promise.all(designs.map(function (x) { return api('/custom/quote', { kind: x.kind, design: x.design }).then(function (q) { return { x: x, q: q }; }); }))
      .then(function (quotes) {
        quotes.forEach(function (r) {
          var details = Object.assign({}, r.q.properties);
          if (r.x.who && quotes.length > 1) details.For = r.x.who === 'her' ? "Women's" : "Men's";
          add({ type: 'custom', kind: r.x.kind, design: r.x.design, title: r.q.title, price: r.q.price, details: details });
        });
        reply(true, quotes.length > 1 ? 'Both rings are in your bag' : 'Added to your bag');
        setTimeout(function () { location.href = '/cart'; }, 900);
      })
      .catch(function (err) { reply(false, err.message); });
  });

  // ── Bag page ──
  function details(obj) {
    var dl = document.createElement('dl');
    Object.keys(obj || {}).filter(function (k) { return k.charAt(0) !== '_'; }).slice(0, 7).forEach(function (k) {
      var dt = document.createElement('dt'); dt.textContent = k;
      var dd = document.createElement('dd'); dd.textContent = String(obj[k]);
      dl.append(dt, dd);
    });
    return dl;
  }
  // Photos only from this site, over https, or drawn by the shop (a JPEG it made).
  function photo(url) {
    if (typeof url !== 'string' || !url) return false;
    if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url)) return true;
    try { var u = new URL(url, location.href); return u.protocol === 'https:' || u.origin === location.origin; } catch (e) { return false; }
  }
  function lineEl(item, onRemove) {
    var li = document.createElement('li'); li.className = 'line';
    var art = document.createElement('div'); art.className = 'line-art';
    if (photo(item.imageUrl)) { var img = document.createElement('img'); img.src = item.imageUrl; img.alt = ''; art.append(img); }
    else { var s = document.createElement('span'); s.textContent = item.kind === 'band' || item.kind === 'eternity' ? 'II' : 'I'; art.append(s); }
    var body = document.createElement('div');
    var h = document.createElement('h3'); h.textContent = item.title;
    body.append(h, details(item.details));
    var side = document.createElement('div'); side.className = 'line-side';
    var p = document.createElement('span'); p.className = 'price'; p.textContent = money(item.price.amount, item.price.currency);
    side.append(p);
    if (onRemove) { var b = document.createElement('button'); b.type = 'button'; b.className = 'remove'; b.textContent = 'Remove'; b.addEventListener('click', onRemove); side.append(b); }
    li.append(art, body, side);
    return li;
  }
  function cartPage() {
    var list = document.querySelector('[data-lines]'); if (!list) return;
    var summary = document.querySelector('[data-summary]'), empty = document.querySelector('[data-empty]');
    var button = document.querySelector('[data-checkout]'), error = document.querySelector('[data-error]');
    var note = document.querySelector('[data-pay-note]');
    note.textContent = SITE.payments === 'stripe' ? 'You pay securely with Stripe on the next page.'
      : SITE.payments === 'practice' ? 'Practice store: the order is placed without payment.'
      : SITE.payments === 'demo' ? 'This is a demo shop: everything works up to here, and nothing is sold.'
      : 'This shop is not taking payments yet.';
    button.textContent = SITE.payments === 'practice' ? 'Place practice order' : SITE.payments === 'demo' ? 'Demo shop' : 'Checkout';
    button.disabled = SITE.payments === 'none' || SITE.payments === 'demo';
    function render(problem) {
      var items = read();
      list.replaceChildren.apply(list, items.map(function (item, i) {
        var li = lineEl(item, function () { var all = read(); all.splice(i, 1); write(all); render(); });
        if (problem && problem.index === i) { var p = document.createElement('p'); p.className = 'problem'; p.textContent = problem.message; li.append(p); }
        return li;
      }));
      var total = items.reduce(function (s, x) { return s + Number(x.price.amount); }, 0);
      document.querySelector('[data-subtotal]').textContent = money(total);
      document.querySelector('[data-total]').textContent = money(total);
      summary.hidden = items.length === 0; empty.hidden = items.length > 0; list.hidden = items.length === 0;
    }
    render();
    button.addEventListener('click', function () {
      var items = read(); if (!items.length) return;
      button.disabled = true; error.hidden = true;
      button.textContent = SITE.payments === 'practice' ? 'Placing your order…' : 'Taking you to payment…';
      api('/bag/checkout', { items: items.map(function (x) { return x.type === 'bundle' ? { type: 'bundle', token: x.token } : { type: 'custom', kind: x.kind, design: x.design }; }) })
        .then(function (res) {
          if (res.mode === 'practice') { write([]); location.href = res.orderUrl; }
          else location.href = res.checkoutUrl;
        })
        .catch(function (err) {
          var i = err.details && typeof err.details.item === 'number' ? err.details.item : -1;
          if (i >= 0) render({ index: i, message: err.message + ' Remove it to continue.' });
          error.textContent = err.message; error.hidden = false;
          button.disabled = false; button.textContent = SITE.payments === 'practice' ? 'Place practice order' : 'Checkout';
        });
    });
  }

  // ── Order page ──
  function orderPage() {
    var items = document.querySelector('[data-items]'); if (!items) return;
    var ref = decodeURIComponent(location.pathname.split('/').pop() || '');
    var paidReturn = new URLSearchParams(location.search).has('paid');
    if (paidReturn) write([]);
    document.querySelector('[data-ref]').textContent = 'Order ' + ref;
    var intro = document.querySelector('[data-intro]'), tries = 0;
    (function look() {
      api('/orders/' + encodeURIComponent(ref)).then(function (o) {
        if (o.status === 'pending') {
          intro.textContent = 'Confirming your payment…';
          if (tries++ < 20) setTimeout(look, 3000); else intro.textContent = 'Your payment is being confirmed. This page will show your order once it is.';
          return;
        }
        intro.textContent = o.items.length > 1 ? 'Your pieces are now with our workshop.' : 'Your piece is now with our workshop.';
        document.querySelector('[data-practice]').hidden = !o.practice;
        items.replaceChildren.apply(items, o.items.map(function (it) {
          var d = { 'Ring size': it.ringSize };
          if (it.engraving) d.Engraving = it.engraving;
          if (it.jobBagNumber) d['Job bag'] = it.jobBagNumber;
          return lineEl({ title: it.title, price: { amount: it.total, currency: o.currency }, details: d, kind: it.kind });
        }));
        var t = document.querySelector('[data-total]'); t.textContent = 'Total ' + money(o.total, o.currency); t.hidden = false;
      }).catch(function () {
        document.querySelector('[data-heading]').textContent = 'Order not found';
        intro.textContent = 'Please check the link, or contact us.';
      });
    })();
  }

  function start() { header(); photos(); cartPage(); orderPage(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.addEventListener('storage', count);
  window.meloreToast = toast;
})();
