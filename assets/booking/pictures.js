/* A service's picture or video, large over the page (Dec 30 2026). Loaded
 * after the first view, or by a tap on a picture; index.html (openPicture)
 * says which pictures. No library and nothing from outside: the pictures come
 * from the same place the page's own do.
 *
 * Closing always goes back to the very same place: the page under it is never
 * redrawn or scrolled, and focus returns to the picture that was tapped. Ways
 * to close: the X, a pull down, a tap beside the picture, Escape, and the
 * browser's Back (one entry in the history while it is open).
 */
(function () {
  'use strict';
  var MAX_ZOOM = 4;
  var TAP_ZOOM = 2.5;
  // How long a closed picture still catches taps: the click of the tap that closed it, and a second tap.
  var SHIELD_MS = 400;
  var open = null;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (e) { n.addEventListener(e, attrs.on[e]); });
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function icon(d) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
    return svg;
  }
  var X = 'M6 6l12 12M18 6L6 18';
  var PREV = 'M15 5l-7 7 7 7';
  var NEXT = 'M9 5l7 7-7 7';
  var PLAY = 'M8 5v14l11-7z';
  var PAUSE = 'M7 5h4v14H7zM13 5h4v14h-4z';
  function calm() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  // items: [{ name, photo } or { name, video, poster, width, height }], from: the picture tapped.
  function show(items, at, from) {
    if (open || !items.length) return;
    var i = at || 0;
    var many = items.length > 1;
    var z = { s: 1, x: 0, y: 0 };
    var media = null;  // the picture or video on screen
    var video = null;
    var wanted = false; // the client wants the video playing

    var title = el('p', { class: 'pv-name', id: 'pv-name' });
    var count = el('p', { class: 'pv-count' });
    var closeBtn = el('button', { type: 'button', class: 'pv-btn pv-x', 'aria-label': 'Close and go back to the services', on: { click: close } }, [icon(X)]);
    var stage = el('div', { class: 'pv-stage' });
    var playBtn = el('button', { type: 'button', class: 'pv-btn pv-play', hidden: '', on: { click: function () { wanted = video.paused; playOrPause(); } } });
    var prev = many ? el('button', { type: 'button', class: 'pv-btn pv-prev', 'aria-label': 'Previous picture', on: { click: function () { go(-1); } } }, [icon(PREV)]) : null;
    var next = many ? el('button', { type: 'button', class: 'pv-btn pv-next', 'aria-label': 'Next picture', on: { click: function () { go(1); } } }, [icon(NEXT)]) : null;
    var said = el('p', { class: 'pv-sr', role: 'status' });
    var box = el('div', { class: 'pv', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pv-name', tabindex: '-1' }, [
      el('div', { class: 'pv-shade' }), stage,
      el('div', { class: 'pv-top' }, [el('div', { class: 'pv-words' }, [title, count]), closeBtn]),
      prev, next, playBtn, said
    ]);

    // ---- The picture on screen
    function fit() {
      if (!media) return;
      var w = Number(media.pvW) || 1;
      var h = Number(media.pvH) || 1;
      var k = Math.min(stage.clientWidth / w, stage.clientHeight / h);
      media.style.width = Math.round(w * k) + 'px';
      media.style.height = Math.round(h * k) + 'px';
    }
    function draw(dx) {
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
      while (stage.firstChild) stage.removeChild(stage.firstChild);
      video = null;
      z = { s: 1, x: 0, y: 0 };
      var it = items[i];
      title.textContent = it.name;
      count.textContent = many ? (i + 1) + ' of ' + items.length : '';
      said.textContent = (it.video ? 'Video of ' : 'Picture of ') + it.name + (many ? ', ' + (i + 1) + ' of ' + items.length : '');
      playBtn.hidden = !it.video;
      box.classList.add('is-loading');
      var node;
      if (it.video) {
        node = video = document.createElement('video');
        video.muted = true;
        video.defaultMuted = true;
        video.loop = true;
        video.playsInline = true;
        ['muted', 'playsinline', 'webkit-playsinline', 'disablepictureinpicture', 'disableremoteplayback'].forEach(function (a) { video.setAttribute(a, ''); });
        video.setAttribute('preload', 'auto');
        video.setAttribute('aria-label', 'Short silent video of ' + it.name);
        video.pvW = it.width || 9;
        video.pvH = it.height || 16;
        video.poster = it.poster;
        video.src = it.video;
        video.addEventListener('play', playSign);
        video.addEventListener('pause', playSign);
        video.addEventListener('loadedmetadata', function () { if (node === media && node.videoWidth) { node.pvW = node.videoWidth; node.pvH = node.videoHeight; fit(); } });
        video.addEventListener('loadeddata', function () { if (node === media) box.classList.remove('is-loading'); });
        wanted = !calm();
      } else {
        node = document.createElement('img');
        node.alt = it.name;
        node.decoding = 'async';
        node.draggable = false;
        node.hidden = true;
        node.addEventListener('load', function () {
          if (node !== media) return;
          node.pvW = node.naturalWidth;
          node.pvH = node.naturalHeight;
          node.hidden = false;
          box.classList.remove('is-loading');
          fit();
        });
        node.src = it.photo;
      }
      node.className = 'pv-media' + (dx && !calm() ? (dx > 0 ? ' from-right' : ' from-left') : '');
      node.addEventListener('error', function () {
        if (node !== media) return;
        box.classList.remove('is-loading');
        node.hidden = true;
        playBtn.hidden = true;
        stage.appendChild(el('p', { class: 'pv-err', text: "We couldn't open this one. Check your connection and try again." }));
      });
      media = node;
      stage.appendChild(node);
      fit();
      if (video) { playSign(); playOrPause(); }
      // The next one is ready before the swipe.
      var after = items[(i + 1) % items.length];
      if (many && after.photo) { var pre = new Image(); pre.src = after.photo; }
    }
    function playSign() {
      if (!video) return;
      while (playBtn.firstChild) playBtn.removeChild(playBtn.firstChild);
      playBtn.appendChild(icon(video.paused ? PLAY : PAUSE));
      playBtn.setAttribute('aria-label', video.paused ? 'Play video' : 'Pause video');
    }
    function playOrPause() {
      var v = video;
      if (!v) return;
      if (wanted && !document.hidden) { var p = v.play(); if (p && p.catch) p.catch(function () { if (v === video) { wanted = false; box.classList.remove('is-loading'); playSign(); } }); }
      else { v.pause(); box.classList.remove('is-loading'); }
    }
    function go(by) {
      if (!many || closed) return;
      i = (i + by + items.length) % items.length;
      draw(by);
    }

    // ---- Zoom, drag, swipe and pull down
    function clamp() {
      var mx = Math.max(0, (media.offsetWidth * z.s - stage.clientWidth) / 2);
      var my = Math.max(0, (media.offsetHeight * z.s - stage.clientHeight) / 2);
      z.x = Math.max(-mx, Math.min(mx, z.x));
      z.y = Math.max(-my, Math.min(my, z.y));
    }
    function place(smooth) {
      if (!media) return;
      media.classList.toggle('is-smooth', !!smooth && !calm());
      media.style.transform = 'translate3d(' + z.x + 'px,' + z.y + 'px,0) scale(' + z.s + ')';
      box.classList.toggle('is-zoomed', z.s > 1.01);
    }
    // Keeps the point under the fingers (or the tap) where it is.
    function zoomTo(s, px, py, smooth) {
      s = Math.max(1, Math.min(MAX_ZOOM, s));
      var r = stage.getBoundingClientRect();
      var cx = px - r.left - r.width / 2;
      var cy = py - r.top - r.height / 2;
      z.x = cx - (cx - z.x) * (s / z.s);
      z.y = cy - (cy - z.y) * (s / z.s);
      z.s = s;
      if (s === 1) { z.x = 0; z.y = 0; }
      clamp();
      place(smooth);
    }
    var pts = {};
    var drag = null;
    var lastTap = null;
    var tapTimer = null;
    function points() { return Object.keys(pts).map(function (k) { return pts[k]; }); }
    function begin() {
      var p = points();
      if (p.length === 1) drag = { x: p[0].x, y: p[0].y, zx: z.x, zy: z.y, at: Date.now(), way: z.s > 1.01 ? 'pan' : null, moved: drag ? drag.moved : false };
      else if (p.length >= 2) drag = { way: 'pinch', moved: true, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, cx: (p[0].x + p[1].x) / 2, cy: (p[0].y + p[1].y) / 2, s: z.s };
      else drag = null;
    }
    stage.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { stage.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
      begin();
    });
    stage.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId] || !drag || !media) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var p = points();
      if (drag.way === 'pinch') {
        if (p.length < 2) return;
        var cx = (p[0].x + p[1].x) / 2;
        var cy = (p[0].y + p[1].y) / 2;
        z.x += cx - drag.cx;
        z.y += cy - drag.cy;
        drag.cx = cx;
        drag.cy = cy;
        zoomTo(drag.s * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / drag.d, cx, cy);
        return;
      }
      var dx = e.clientX - drag.x;
      var dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 8) return;
      drag.moved = true;
      if (!drag.way) drag.way = Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'pull';
      if (drag.way === 'pan') { z.x = drag.zx + dx; z.y = drag.zy + dy; clamp(); place(); return; }
      if (drag.way === 'swipe') { z.x = many ? dx : dx / 4; z.y = 0; place(); return; }
      z.x = 0;
      z.y = Math.max(0, dy);
      place();
      box.style.setProperty('--pv-shade', String(Math.max(.3, 1 - z.y / 500)));
    });
    function lift(e) {
      if (!pts[e.pointerId]) return;
      var d = drag;
      delete pts[e.pointerId];
      if (points().length) { begin(); return; }
      drag = null;
      if (!d) return;
      if (e.type === 'pointercancel') { settle(); return; }
      if (!d.moved) { tapped(e); return; }
      if (d.way === 'pinch') { if (z.s < 1.05) settle(); return; }
      if (d.way === 'pan') return;
      var quick = Date.now() - d.at < 260;
      if (d.way === 'swipe' && many && (Math.abs(z.x) > stage.clientWidth * .22 || (quick && Math.abs(z.x) > 32))) { go(z.x < 0 ? 1 : -1); return; }
      if (d.way === 'pull' && (z.y > 110 || (quick && z.y > 48))) { close(); return; }
      settle();
    }
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);
    function settle() { z = { s: 1, x: 0, y: 0 }; box.style.removeProperty('--pv-shade'); place(true); }
    function onMedia(x, y) {
      if (!media || media.hidden) return false;
      var r = media.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }
    function tapped(e) {
      var x = e.clientX;
      var y = e.clientY;
      if (lastTap && Date.now() - lastTap.at < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
        lastTap = null;
        clearTimeout(tapTimer);
        if (z.s > 1.01) settle(); else zoomTo(TAP_ZOOM, x, y, true);
        return;
      }
      if (!onMedia(x, y)) { close(); return; }
      lastTap = { x: x, y: y, at: Date.now() };
      // One tap on a video plays or pauses it.
      if (video) tapTimer = setTimeout(function () { if (video) { wanted = video.paused; playOrPause(); } }, 330);
    }
    // Closed, and still there for a moment (SHIELD_MS): a tap lands here and does nothing.
    ['pointerdown', 'pointerup', 'click', 'dblclick'].forEach(function (n) { box.addEventListener(n, function (e) { if (closed) { e.preventDefault(); e.stopPropagation(); } }, true); });
    // A computer: a trackpad pinch or the wheel zooms.
    stage.addEventListener('wheel', function (e) { e.preventDefault(); if (media && !media.hidden) zoomTo(z.s * Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0025)), e.clientX, e.clientY); }, { passive: false });
    // Safari's own pinch never zooms the page under it.
    ['gesturestart', 'gesturechange'].forEach(function (g) { box.addEventListener(g, function (e) { e.preventDefault(); }); });
    box.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
      if (e.key === '+' || e.key === '=' || e.key === '-') {
        e.preventDefault();
        var r = stage.getBoundingClientRect();
        if (media && !media.hidden) zoomTo(z.s * (e.key === '-' ? 1 / 1.5 : 1.5), r.left + r.width / 2, r.top + r.height / 2, true);
        return;
      }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(box.querySelectorAll('button'), function (b) { return !b.hidden && b.offsetParent !== null; });
      var here = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(here + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
    function onResize() { fit(); if (media) { clamp(); place(); } }
    function onHide() { if (video) playOrPause(); }

    // ---- Open and close
    var sx = window.pageXOffset;
    var sy = window.pageYOffset;
    var others = [];
    var root = document.documentElement;
    Array.prototype.forEach.call(document.body.children, function (n) {
      if (/^(SCRIPT|STYLE|LINK)$/.test(n.tagName) || n.inert) return;
      others.push(n);
      n.inert = true;
      if (!('inert' in HTMLElement.prototype)) n.setAttribute('aria-hidden', 'true');
    });
    document.body.appendChild(box);
    root.classList.add('pv-on');
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onHide);
    // The browser's Back closes it: one entry, taken out again however it closes.
    var pushed = false;
    try { history.pushState({ bnsPicture: 1 }, ''); pushed = true; } catch (x) { /* Back leaves the page, as before */ }
    window.addEventListener('popstate', onBack);
    var was = history.scrollRestoration;
    try { history.scrollRestoration = 'manual'; } catch (x) { /* fine */ }
    open = { close: close };
    draw();
    closeBtn.focus({ preventScroll: true });

    function onBack() { pushed = false; close(); }
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(tapTimer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onHide);
      if (video) { video.pause(); }
      others.forEach(function (n) { n.inert = false; if (!('inert' in HTMLElement.prototype)) n.removeAttribute('aria-hidden'); });
      root.classList.remove('pv-on');
      // Not inert: an inert layer lets the closing tap's own click through to the service behind it.
      box.classList.add('is-closing');
      box.setAttribute('aria-hidden', 'true');
      var gone = function () { if (box.parentNode) box.parentNode.removeChild(box); };
      setTimeout(gone, SHIELD_MS);
      var still = function () { if (window.pageXOffset !== sx || window.pageYOffset !== sy) window.scrollTo(sx, sy); };
      if (from && document.contains(from)) from.focus({ preventScroll: true });
      still();
      var end = function () {
        window.removeEventListener('popstate', end);
        still();
        try { history.scrollRestoration = was || 'auto'; } catch (x) { /* fine */ }
        open = null;
      };
      window.removeEventListener('popstate', onBack);
      if (!pushed) { end(); return; }
      window.addEventListener('popstate', end);
      history.back();
      setTimeout(function () { if (open) end(); }, 600);
    }
  }

  window.BNSPictures = { open: show };
})();
