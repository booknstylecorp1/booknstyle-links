/* The share kit page (/sign/): door sign, chair cards and three story
 * images, each with the pro's own QR code. Owner approved Dec 8 2026.
 *
 * - The link comes from the app (link.js reads and checks it). Nothing here
 *   builds a booking link.
 * - The door sign and chair card are HTML at print size (96 px to the inch),
 *   scaled down to preview, and copied into #print-area to print.
 * - The stories are drawn on a 1080 x 1920 canvas: what you see is the PNG
 *   you save.
 * - Display type is Ibarra Real Nova (sign.css), with its italic in
 *   champagne gold for the accent words (owner, Dec 8 2026).
 */
(function () {
  'use strict';

  var L = window.BNSSignLink;
  var page = L && window.BNSQR ? L.readPage(location.search) : null;
  if (!page) {
    document.getElementById('no-link').hidden = false;
    return;
  }

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    link: page.link,
    short: page.short,
    at: '@' + page.handle,
    name: page.name,
    suite: '',
    door: 'light',
    chair: 'light',
    what: '',
    openings: [],
  };

  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  };
  var displayName = function () { return state.name || L.nameFromHandle(state.at.slice(1)); };

  /* ------------------------------------------------------------------------
     The QR code: level H (the B mark covers its middle), square data
     modules, rounded finder eyes with a champagne center.
     ------------------------------------------------------------------------ */
  var qr = window.BNSQR.create([{ data: state.link, mode: 'byte' }], { errorCorrectionLevel: 'H' }).modules;
  var N = qr.size;
  var HOLE0 = Math.floor(N / 2) - 4, HOLE1 = Math.floor(N / 2) + 4; // a 9 x 9 clear center
  var inFinder = function (r, c) { return (r < 7 && c < 7) || (r < 7 && c >= N - 7) || (r >= N - 7 && c < 7); };
  var inHole = function (r, c) { return r >= HOLE0 && r <= HOLE1 && c >= HOLE0 && c <= HOLE1; };
  var dataModules = [];
  for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (qr.get(r, c) && !inFinder(r, c) && !inHole(r, c)) dataModules.push([r, c]);

  function qrSvg() {
    var rects = dataModules.map(function (m) { return '<rect x="' + m[1] + '" y="' + m[0] + '" width="1.02" height="1.02"/>'; }).join('');
    var eye = function (x, y) {
      return '<rect x="' + (x + 0.5) + '" y="' + (y + 0.5) + '" width="6" height="6" rx="1.7" fill="none" stroke="#16182B" stroke-width="1"/>' +
        '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" rx="0.9" fill="#A87A52"/>';
    };
    var hs = HOLE1 - HOLE0 + 1;
    var mark = '<rect x="' + (HOLE0 + 0.6) + '" y="' + (HOLE0 + 0.6) + '" width="' + (hs - 1.2) + '" height="' + (hs - 1.2) + '" rx="1.6" fill="#FAFAF7" stroke="#C8956A" stroke-width="0.18"/>' +
      '<image href="/img/mark.png" x="' + (HOLE0 + 1.7) + '" y="' + (HOLE0 + 1.85) + '" width="' + (hs - 3.4) + '" height="' + ((hs - 3.4) * 459 / 504) + '"/>';
    return '<svg viewBox="0 0 ' + N + ' ' + N + '" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="QR code">' +
      '<g fill="#16182B">' + rects + '</g><g shape-rendering="geometricPrecision">' + eye(0, 0) + eye(N - 7, 0) + eye(0, N - 7) + mark + '</g></svg>';
  }

  var SPARK = function (fill) {
    return '<svg viewBox="0 0 40 40"><path d="M20 0 C21.2 12 28 18.8 40 20 C28 21.2 21.2 28 20 40 C18.8 28 12 21.2 0 20 C12 18.8 18.8 12 20 0Z" fill="' + fill + '"/></svg>';
  };

  // The logo in its glass pill. Source art is 2:0.4333 with a little air.
  function pill(theme, left, top, h) {
    var logoH = h * 17 / 30, w = logoH * (2668 / 578), padX = h * 13 / 30;
    var img = theme === 'light' ? '/img/logo-on-light.png' : '/img/logo-on-navy.png';
    return '<div class="pill" style="left:' + left + 'px;top:' + top + 'px;height:' + h + 'px;width:' + (w + padX * 2) + 'px">' +
      '<img src="' + img + '" alt="BookNStyle" style="height:' + logoH + 'px;width:' + w + 'px;margin-top:' + (h * 0.04) + 'px"></div>';
  }

  /* ------------------------------------------------------------------------
     Door sign, US Letter (816 x 1056)
     ------------------------------------------------------------------------ */
  function doorSign(theme) {
    var light = theme === 'light';
    var W = 816;
    var suite = state.suite
      ? '<div class="suite" style="right:56px;top:52px;height:64px;padding:0 24px"><span class="eyebrow" style="font-size:12px">Suite</span><span class="serif" style="font-size:34px;line-height:1;margin-top:-2px">' + esc(state.suite) + '</span></div>'
      : '<div class="suite" style="right:56px;top:52px;height:64px;padding:0 22px"><span class="eyebrow" style="font-size:12px">Suite</span><span class="line" style="width:110px;height:30px"></span></div>';
    return '<div class="sheet sheet--door sheet--' + theme + '">' +
      '<div class="frame" style="inset:26px;border-radius:30px"></div>' +
      pill(light ? 'light' : 'navy', 56, 62, 46) + suite +
      '<div class="center" style="top:168px">' +
        '<div class="eyebrow" style="font-size:13px">Book your next visit</div>' +
        '<div class="serif" style="font-size:86px;line-height:1.02;margin-top:22px;letter-spacing:-.005em"><span class="fit" data-fit="680" data-max="86">' + esc(displayName()) + '</span></div>' +
        '<div class="muted" style="font-size:20px;font-weight:500;letter-spacing:.04em;margin-top:14px">' + esc(state.at) + '</div>' +
        '<div class="rule" style="width:160px;margin:26px auto 0"></div>' +
      '</div>' +
      '<div class="qr-card" style="left:' + (W - 372) / 2 + 'px;top:420px;width:372px;height:372px;padding:36px">' + qrSvg() + '</div>' +
      '<div class="spark" style="left:' + (W / 2 + 196) + 'px;top:404px;width:30px;height:30px">' + SPARK(light ? '#C8956A' : '#DFB990') + '</div>' +
      '<div class="spark" style="left:' + (W / 2 + 232) + 'px;top:446px;width:15px;height:15px;opacity:.8">' + SPARK(light ? '#DFB990' : '#C8956A') + '</div>' +
      '<div class="center" style="top:826px">' +
        '<div class="serif" style="font-size:54px;line-height:1"><span class="it ' + (light ? 'gold-ink' : 'gold') + '">Scan to book</span></div>' +
        '<div class="muted" style="font-size:17px;margin-top:16px;line-height:1.5">Point your phone\'s camera at the code.<br>See services and open times, and book in a few taps.</div>' +
      '</div>' +
      '<div class="center foot" style="bottom:50px;font-size:12.5px;letter-spacing:.08em"><span class="fit" data-fit="720" data-max="12.5">' +
        esc(state.short) + '<span style="margin:0 12px;color:var(--champ)">&#9670;</span>Book, pay and rebook in the BookNStyle app</span></div>' +
    '</div>';
  }

  /* ------------------------------------------------------------------------
     Chair card, 4 x 6 in (384 x 576)
     ------------------------------------------------------------------------ */
  function chairCard(theme) {
    var light = theme === 'light';
    var W = 384;
    return '<div class="sheet sheet--chair sheet--' + theme + '">' +
      '<div class="frame" style="inset:14px;border-radius:20px"></div>' +
      pill(light ? 'light' : 'navy', 30, 32, 30) +
      (state.suite ? '<div class="abs eyebrow" style="right:32px;top:43px;font-size:8.5px">Suite <span class="serif" style="font-size:15px;letter-spacing:0;margin-left:4px">' + esc(state.suite) + '</span></div>' : '') +
      '<div class="center" style="top:94px">' +
        '<div class="eyebrow" style="font-size:9px">Love your look?</div>' +
        '<div class="serif" style="font-size:30px;line-height:1.05;margin-top:10px"><span class="fit it ' + (light ? 'gold-ink' : 'gold') + '" data-fit="320" data-max="30">Rebook before you go</span></div>' +
      '</div>' +
      '<div class="qr-card" style="left:' + (W - 214) / 2 + 'px;top:212px;width:214px;height:214px;padding:20px;border-radius:16px">' + qrSvg() + '</div>' +
      '<div class="center" style="top:450px">' +
        '<div class="serif" style="font-size:30px;line-height:1"><span class="fit" data-fit="320" data-max="30">' + esc(displayName()) + '</span></div>' +
        '<div class="muted" style="font-size:12px;font-weight:500;margin-top:8px;letter-spacing:.04em">Scan to book &nbsp;<span style="color:var(--champ)">&#9670;</span>&nbsp; ' + esc(state.at) + '</div>' +
      '</div>' +
      '<div class="center muted" style="bottom:30px;font-size:8.5px;letter-spacing:.12em;opacity:.85"><span class="fit" data-fit="330" data-max="8.5">' + esc(state.short.toUpperCase()) + '</span></div>' +
    '</div>';
  }

  function chairPage(theme) {
    var cuts = '';
    [24, 408, 792].forEach(function (x) {
      cuts += '<div class="cut cut--v" style="left:' + x + 'px;top:30px"></div><div class="cut cut--v" style="left:' + x + 'px;top:' + (72 + 576 + 12) + 'px"></div>';
    });
    [72, 648].forEach(function (y) {
      cuts += '<div class="cut cut--h" style="left:0;top:' + y + 'px"></div><div class="cut cut--h" style="left:798px;top:' + y + 'px"></div>';
    });
    return '<div class="chair-page">' + cuts + '<div class="pair">' + chairCard(theme) + chairCard(theme) + '</div></div>';
  }

  // Shrink one-line text until it fits its width (long names, long links).
  function fitText(rootEl) {
    rootEl.querySelectorAll('.fit').forEach(function (el) {
      var max = parseFloat(el.getAttribute('data-max')), limit = parseFloat(el.getAttribute('data-fit'));
      var size = max;
      el.style.fontSize = size + 'px';
      while (el.scrollWidth > limit && size > max * 0.4) {
        size -= max * 0.02;
        el.style.fontSize = size + 'px';
      }
    });
  }

  function placePreview(box, html) {
    var w = +box.getAttribute('data-w'), h = +box.getAttribute('data-h');
    box.innerHTML = html;
    var sheet = box.firstElementChild;
    var scale = box.clientWidth / w;
    box.style.height = (h * scale) + 'px';
    sheet.style.transform = 'scale(' + scale + ')';
    fitText(sheet);
  }

  function renderSigns() {
    placePreview($('door-preview'), doorSign(state.door));
    placePreview($('chair-preview'), chairCard(state.chair));
  }

  /* ------------------------------------------------------------------------
     Printing: the chosen sheet goes into #print-area, then the print sheet.
     ------------------------------------------------------------------------ */
  function print(which) {
    var area = $('print-area');
    area.innerHTML = which === 'door' ? doorSign(state.door) : chairPage(state.chair);
    // Measure at full size off screen, then print.
    area.style.cssText = 'display:block;position:absolute;left:-10000px;top:0';
    fitText(area);
    area.style.cssText = '';
    var go = function () { window.print(); };
    var imgs = Array.prototype.slice.call(area.querySelectorAll('img'));
    Promise.all(imgs.map(function (img) {
      return img.complete ? null : new Promise(function (res) { img.onload = img.onerror = res; });
    })).then(function () { setTimeout(go, 60); });
    // Some in-app browsers ignore print(), and no browser says so reliably:
    // the note under each Print button always says where else to find Print.
  }

  /* ------------------------------------------------------------------------
     Stories (1080 x 1920 canvas)
     Safe area: top 250 (profile bar), bottom 340 (reply bar), right 120
     (TikTok buttons). The link sticker goes under "Tap the link to book".
     ------------------------------------------------------------------------ */
  var IMG = {};
  function loadImage(key, src) {
    return new Promise(function (res) {
      var i = new Image();
      i.onload = function () { IMG[key] = i; res(); };
      i.onerror = function () { res(); };
      i.src = src;
    });
  }

  var SERIF = '"Ibarra Real Nova", "Iowan Old Style", Georgia, serif';
  var SANS = '"Inter", -apple-system, system-ui, sans-serif';
  var NAVY = '#16182B', CREAM = '#F5F4EE', CHAMP = '#C8956A', CHAMP_L = '#DFB990', CHAMP_D = '#A87A52';

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // An elliptical radial glow, like CSS radial-gradient(rx ry at cx cy, ...).
  function glow(ctx, cx, cy, rx, ry, color, alpha, stop) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, 'rgba(' + color + ',' + alpha + ')');
    g.addColorStop(stop || 0.7, 'rgba(' + color + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
  }

  function background(ctx, light) {
    var W = 1080, H = 1920, g;
    if (light) {
      g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#FBFAF6'); g.addColorStop(1, '#F2ECE1');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      glow(ctx, W * 0.9, H * 0.05, W * 0.7, H * 0.4, '223,185,144', 0.38);
      glow(ctx, 0, H * 0.95, W * 0.7, H * 0.35, '200,149,106', 0.22);
    } else {
      ctx.save();
      ctx.translate(W / 2, H * 0.45);
      ctx.scale(1, (H * 0.7) / (W * 1.2));
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 1.2);
      g.addColorStop(0, '#1D2038'); g.addColorStop(0.8, '#0A0B11'); g.addColorStop(1, '#0A0B11');
      ctx.fillStyle = g; ctx.fillRect(-W * 2, -W * 2, W * 4, W * 4);
      ctx.restore();
      glow(ctx, W * 0.85, 0, W * 0.8, H * 0.4, '200,149,106', 0.32, 0.65);
      glow(ctx, 0, H, W * 0.7, H * 0.35, '223,185,144', 0.16);
    }
  }

  function frame(ctx, light) {
    ctx.save();
    ctx.globalAlpha = light ? 1 : 0.7;
    ctx.strokeStyle = 'rgba(200,149,106,.45)';
    ctx.lineWidth = 1.5;
    rr(ctx, 60.75, 200.75, 958.5, 1418.5, 44);
    ctx.stroke();
    ctx.restore();
  }

  function storyPill(ctx, light, x, y, h) {
    var logoH = h * 17 / 30, w = logoH * (2668 / 578), padX = h * 13 / 30, pw = w + padX * 2;
    ctx.save();
    rr(ctx, x, y, pw, h, h / 2);
    ctx.fillStyle = light ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.06)';
    ctx.fill();
    ctx.fillStyle = light ? 'rgba(200,149,106,.10)' : 'rgba(200,149,106,.12)';
    ctx.fill();
    ctx.clip();
    var sheen = ctx.createLinearGradient(0, y, 0, y + h * 0.55);
    sheen.addColorStop(0, light ? 'rgba(255,255,255,.27)' : 'rgba(255,255,255,.08)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen; ctx.fillRect(x, y, pw, h);
    ctx.restore();
    ctx.save();
    rr(ctx, x + 0.75, y + 0.75, pw - 1.5, h - 1.5, h / 2);
    ctx.strokeStyle = light ? 'rgba(200,149,106,.42)' : 'rgba(200,149,106,.45)';
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    var img = IMG[light ? 'logoLight' : 'logoNavy'];
    if (img) ctx.drawImage(img, x + padX, y + (h - logoH) / 2 + h * 0.04, w, logoH);
  }

  function storyQr(ctx, light, x, y, size, pad, radius) {
    ctx.save();
    if (light) {
      ctx.shadowColor = 'rgba(22,24,43,.12)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 28;
    } else {
      ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 70; ctx.shadowOffsetY = 30;
    }
    rr(ctx, x, y, size, size, radius);
    ctx.fillStyle = light ? '#FFFFFF' : '#F5F4EE';
    ctx.fill();
    ctx.restore();
    if (!light) {
      ctx.save();
      rr(ctx, x - 7, y - 7, size + 14, size + 14, radius + 7);
      ctx.strokeStyle = 'rgba(200,149,106,.10)'; ctx.lineWidth = 14; ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    rr(ctx, x, y, size, size, radius);
    ctx.strokeStyle = light ? 'rgba(200,149,106,.45)' : 'rgba(223,185,144,.6)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();

    var inner = size - pad * 2, u = inner / N, ox = x + pad, oy = y + pad;
    ctx.fillStyle = NAVY;
    dataModules.forEach(function (m) {
      // Whole pixels so neighbours meet with no hairline gaps.
      var x0 = Math.round(ox + m[1] * u), y0 = Math.round(oy + m[0] * u);
      ctx.fillRect(x0, y0, Math.round(ox + (m[1] + 1) * u) - x0, Math.round(oy + (m[0] + 1) * u) - y0);
    });
    [[0, 0], [N - 7, 0], [0, N - 7]].forEach(function (p) {
      ctx.save();
      rr(ctx, ox + (p[0] + 0.5) * u, oy + (p[1] + 0.5) * u, 6 * u, 6 * u, 1.7 * u);
      ctx.strokeStyle = NAVY; ctx.lineWidth = u; ctx.stroke();
      rr(ctx, ox + (p[0] + 2) * u, oy + (p[1] + 2) * u, 3 * u, 3 * u, 0.9 * u);
      ctx.fillStyle = CHAMP_D; ctx.fill();
      ctx.restore();
    });
    var hs = HOLE1 - HOLE0 + 1;
    ctx.save();
    rr(ctx, ox + (HOLE0 + 0.6) * u, oy + (HOLE0 + 0.6) * u, (hs - 1.2) * u, (hs - 1.2) * u, 1.6 * u);
    ctx.fillStyle = '#FAFAF7'; ctx.fill();
    ctx.strokeStyle = CHAMP; ctx.lineWidth = Math.max(1, 0.18 * u); ctx.stroke();
    ctx.restore();
    if (IMG.mark) ctx.drawImage(IMG.mark, ox + (HOLE0 + 1.7) * u, oy + (HOLE0 + 1.85) * u, (hs - 3.4) * u, (hs - 3.4) * u * 459 / 504);
  }

  function goldFill(ctx, x0, x1, light) {
    var g = ctx.createLinearGradient(x0, 0, x1, 0);
    if (light) {
      g.addColorStop(0, '#9A6A43'); g.addColorStop(0.5, '#B5825A'); g.addColorStop(1, '#8A5F3C');
    } else {
      g.addColorStop(0, '#F0D3AE'); g.addColorStop(0.35, '#DFB990'); g.addColorStop(0.7, '#C8956A'); g.addColorStop(1, '#E7C59D');
    }
    return g;
  }

  // One line of text; shrinks to fit maxW. align: 'center' (at x) or 'left'.
  function text(ctx, str, o) {
    var size = o.size;
    var font = function (s) { return (o.italic ? 'italic ' : '') + (o.weight || 400) + ' ' + s + 'px ' + (o.serif ? SERIF : SANS); };
    var track = function (s) { if ('letterSpacing' in ctx) ctx.letterSpacing = (o.track || 0) * s + 'px'; };
    ctx.font = font(size); track(size);
    if (o.maxW) while (ctx.measureText(str).width > o.maxW && size > o.size * 0.4) { size -= 2; ctx.font = font(size); track(size); }
    var w = ctx.measureText(str).width;
    var left = o.align === 'left' ? o.x : o.align === 'right' ? o.x - w : o.x - w / 2;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = o.gold ? goldFill(ctx, left, left + w, o.gold === 'ink') : o.color;
    ctx.fillText(str, left, o.y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    return w;
  }

  function rule(ctx, cx, y, w, fromLeft) {
    var g = ctx.createLinearGradient(cx - (fromLeft ? 0 : w / 2), 0, cx + (fromLeft ? w : w / 2), 0);
    if (fromLeft) { g.addColorStop(0, CHAMP); g.addColorStop(1, 'rgba(200,149,106,0)'); }
    else { g.addColorStop(0, 'rgba(200,149,106,0)'); g.addColorStop(0.5, CHAMP); g.addColorStop(1, 'rgba(200,149,106,0)'); }
    ctx.fillStyle = g;
    ctx.fillRect(fromLeft ? cx : cx - w / 2, y, w, 1.5);
  }

  function spark(ctx, x, y, s, fill, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha || 1;
    ctx.translate(x, y); ctx.scale(s / 40, s / 40);
    ctx.beginPath();
    ctx.moveTo(20, 0);
    ctx.bezierCurveTo(21.2, 12, 28, 18.8, 40, 20);
    ctx.bezierCurveTo(28, 21.2, 21.2, 28, 20, 40);
    ctx.bezierCurveTo(18.8, 28, 12, 21.2, 0, 20);
    ctx.bezierCurveTo(12, 18.8, 18.8, 12, 20, 0);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.restore();
  }

  function slotHint(ctx, top, light) {
    text(ctx, 'TAP THE LINK TO BOOK', { x: 540, y: top + 22, size: 22, weight: 600, track: 0.26, color: light ? CHAMP_D : CHAMP_L });
    ctx.save();
    ctx.strokeStyle = CHAMP; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(526, top + 46); ctx.lineTo(540, top + 59); ctx.lineTo(554, top + 46); ctx.stroke();
    ctx.restore();
  }

  function initials(name) {
    var w = name.split(/\s+/).filter(Boolean);
    var s = (w[0] ? Array.from(w[0])[0] : '') + (w.length > 1 ? Array.from(w[w.length - 1])[0] : '');
    return s.toUpperCase() || 'B';
  }

  function monogram(ctx, cx, top, size, light) {
    var r = size / 2, cy = top + r;
    var g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, '#EACBA5'); g.addColorStop(0.6, '#C8956A'); g.addColorStop(1, '#B5825A');
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r - 6, 0, Math.PI * 2); ctx.fillStyle = light ? '#fff' : '#0F111B'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r - 10, 0, Math.PI * 2); ctx.fillStyle = light ? '#FBF7F0' : '#1D2038'; ctx.fill();
    text(ctx, initials(displayName()), { x: cx, y: cy + size * 0.13, size: Math.round(size * 0.36), serif: true, italic: true, gold: light ? 'ink' : 'gold', maxW: size - 40 });
  }

  function story1(ctx) { // Book with me on BookNStyle (navy)
    background(ctx, false); frame(ctx, false);
    storyPill(ctx, false, 100, 262, 76);
    monogram(ctx, 540, 388, 164, false);
    text(ctx, 'Book with me', { x: 540, y: 388 + 164 + 38 + 100, size: 124, serif: true, color: CREAM, maxW: 820 });
    text(ctx, 'on BookNStyle', { x: 540, y: 388 + 164 + 38 + 124 + 74, size: 80, serif: true, italic: true, gold: 'gold', maxW: 820 });
    rule(ctx, 540, 842, 240);
    text(ctx, displayName(), { x: 540, y: 922, size: 56, serif: true, color: CREAM, maxW: 820 });
    text(ctx, state.at, { x: 540, y: 978, size: 32, weight: 500, track: 0.04, color: 'rgba(245,244,238,.74)', maxW: 820 });
    storyQr(ctx, false, (1080 - 210) / 2, 1086, 210, 19, 24);
    slotHint(ctx, 1330, false);
  }

  function story2(ctx) { // New openings (light)
    background(ctx, true); frame(ctx, true);
    storyPill(ctx, true, 100, 262, 76);
    text(ctx, 'THIS WEEK', { x: 540, y: 420 + 28, size: 28, weight: 600, track: 0.26, color: CHAMP_D });
    text(ctx, 'New', { x: 540, y: 600, size: 146, serif: true, color: NAVY });
    text(ctx, 'openings', { x: 540, y: 746, size: 146, serif: true, italic: true, gold: 'ink' });
    var rows = state.openings.filter(function (o) { return o.time.trim(); }).slice(0, 4);
    var top = 800 + (4 - rows.length) * 52;
    rows.forEach(function (o, i) {
      var y = top + i * 104, x = 150, w = 780, h = 88;
      ctx.save();
      ctx.shadowColor = 'rgba(22,24,43,.06)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
      rr(ctx, x, y, w, h, 30); ctx.fillStyle = 'rgba(255,255,255,.62)'; ctx.fill();
      ctx.restore();
      ctx.save(); rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 30); ctx.strokeStyle = 'rgba(200,149,106,.42)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.restore();
      var parts = o.day.trim().split(/\s+/);
      var dw = text(ctx, parts[0] || '', { x: x + 44, y: y + 60, size: 44, serif: true, color: NAVY, align: 'left', maxW: 200 });
      text(ctx, parts.slice(1).join(' '), { x: x + 44 + dw + 18, y: y + 58, size: 30, color: '#4A4C5E', align: 'left', maxW: 230 });
      text(ctx, o.time.trim(), { x: x + w - 44, y: y + 58, size: 36, weight: 600, color: CHAMP_D, align: 'right', maxW: 260 });
    });
    // With no time typed the image has no rows, and Save stays off until one is
    // (sign.js updateSave2), so no instruction is ever drawn into a saved image.
    storyQr(ctx, true, 150, 1220, 150, 14, 20);
    text(ctx, displayName(), { x: 334, y: 1290, size: 54, serif: true, color: NAVY, align: 'left', maxW: 590 });
    text(ctx, state.at, { x: 334, y: 1338, size: 28, weight: 500, track: 0.03, color: '#4A4C5E', align: 'left', maxW: 590 });
    slotHint(ctx, 1404, true);
  }

  function story3(ctx) { // Now booking (navy, big type)
    background(ctx, false); frame(ctx, false);
    storyPill(ctx, false, 100, 262, 76);
    spark(ctx, 770, 452, 64, CHAMP_L);
    spark(ctx, 846, 540, 30, CHAMP, 0.8);
    var month = new Date().toLocaleString('en-US', { month: 'long' }).toUpperCase();
    text(ctx, month, { x: 130, y: 468, size: 28, weight: 600, track: 0.26, color: CHAMP_L, align: 'left' });
    text(ctx, 'Now', { x: 124, y: 684, size: 210, serif: true, color: CREAM, align: 'left' });
    text(ctx, 'booking', { x: 124, y: 890, size: 210, serif: true, italic: true, gold: 'gold', align: 'left', maxW: 820 });
    rule(ctx, 130, 952, 300, true);
    text(ctx, displayName(), { x: 130, y: 1052, size: 62, serif: true, color: CREAM, align: 'left', maxW: 800 });
    if (state.what.trim()) text(ctx, state.what.trim(), { x: 130, y: 1112, size: 32, color: 'rgba(245,244,238,.74)', align: 'left', maxW: 800 });
    storyQr(ctx, false, 130, 1170, 180, 16, 22);
    text(ctx, state.at, { x: 344, y: 1252, size: 30, weight: 500, track: 0.03, color: CREAM, align: 'left', maxW: 560 });
    text(ctx, 'Scan, or tap the link below', { x: 344, y: 1300, size: 26, color: 'rgba(245,244,238,.74)', align: 'left', maxW: 560 });
    slotHint(ctx, 1396, false);
  }

  var STORIES = { 1: story1, 2: story2, 3: story3 };
  var NAMES = { 1: 'book-with-me', 2: 'new-openings', 3: 'now-booking' };

  function renderStories() {
    Object.keys(STORIES).forEach(function (k) {
      var canvas = document.querySelector('.story[data-story="' + k + '"] canvas');
      var ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, 1080, 1920);
      STORIES[k](ctx);
    });
    updateSave2();
  }

  function updateSave2() {
    var any = state.openings.some(function (o) { return o.time.trim(); });
    document.querySelector('[data-save="2"]').disabled = !any;
    $('save-2-note').hidden = any;
  }

  // The PNG, made in the same tap (toDataURL is synchronous), so the share
  // sheet still counts as opened by the tap.
  function canvasBlob(canvas) {
    try {
      var b64 = canvas.toDataURL('image/png').split(',')[1];
      var bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: 'image/png' });
    } catch (e) {
      return null;
    }
  }

  function fileName(k) {
    return 'booknstyle-' + state.at.slice(1) + '-story-' + NAMES[k] + '.png';
  }

  function say(msg) { $('save-status').textContent = msg; }

  function save(k) {
    var canvas = document.querySelector('.story[data-story="' + k + '"] canvas');
    // Typing still waiting to be drawn: draw it now.
    if (pending) { clearTimeout(pending); pending = 0; renderSigns(); renderStories(); }
    var go = function (blob) {
      if (!blob) { say("Couldn't make the image. Please try again."); return; }
      var file = typeof File === 'function' ? new File([blob], fileName(k), { type: 'image/png' }) : null;
      // Phones: the share sheet, where Save Image puts it in Photos.
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).then(function () { say('Ready. Post it to your story and add your link sticker.'); }).catch(function (e) {
          if (e && e.name === 'AbortError') return;
          download(blob, k);
        });
        return;
      }
      download(blob, k);
    };
    go(canvasBlob(canvas));
  }

  function download(blob, k) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = fileName(k);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    say('Saved to your downloads.');
  }

  /* ------------------------------------------------------------------------
     The form
     ------------------------------------------------------------------------ */
  function upcomingDays() {
    var out = [], d = new Date();
    for (var i = 1; i <= 4; i++) {
      var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
      out.push(x.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    }
    return out;
  }

  function buildOpenings() {
    var box = $('openings');
    state.openings = upcomingDays().map(function (day) { return { day: day, time: '' }; });
    state.openings.forEach(function (o, i) {
      var row = document.createElement('div');
      row.className = 'open-row';
      var day = document.createElement('input');
      day.type = 'text'; day.maxLength = 14; day.value = o.day; day.setAttribute('aria-label', 'Day ' + (i + 1));
      var time = document.createElement('input');
      time.type = 'text'; time.maxLength = 10; time.placeholder = i % 2 ? '2:30 PM' : '10:00 AM'; time.setAttribute('aria-label', 'Time ' + (i + 1));
      day.addEventListener('input', function () { o.day = L.cleanName(day.value); schedule(); });
      time.addEventListener('input', function () { o.time = L.cleanName(time.value); schedule(); });
      row.appendChild(day); row.appendChild(time);
      box.appendChild(row);
    });
  }

  var pending = 0;
  function schedule() {
    clearTimeout(pending);
    pending = setTimeout(function () { pending = 0; renderSigns(); renderStories(); }, 120);
  }

  function setTheme(which, theme) {
    state[which] = theme;
    document.querySelectorAll('.seg[data-for="' + which + '"] button').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.getAttribute('data-theme') === theme));
    });
    renderSigns();
  }

  function init() {
    $('kit').hidden = false;
    $('link-text').textContent = state.short;
    var nameInput = $('f-name');
    nameInput.value = state.name;
    nameInput.addEventListener('input', function () { state.name = L.cleanName(nameInput.value); schedule(); });
    var suiteInput = $('f-suite');
    suiteInput.addEventListener('input', function () { state.suite = Array.from(L.cleanName(suiteInput.value)).slice(0, 6).join(''); schedule(); });
    var whatInput = $('f-what');
    whatInput.addEventListener('input', function () { state.what = L.cleanName(whatInput.value); schedule(); });
    buildOpenings();

    document.querySelectorAll('.seg').forEach(function (seg) {
      var which = seg.getAttribute('data-for');
      seg.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () { setTheme(which, b.getAttribute('data-theme')); });
      });
    });
    document.querySelectorAll('[data-print]').forEach(function (b) {
      b.addEventListener('click', function () { print(b.getAttribute('data-print')); });
    });
    document.querySelectorAll('[data-save]').forEach(function (b) {
      b.addEventListener('click', function () { save(b.getAttribute('data-save')); });
    });

    setTheme('door', 'light');
    setTheme('chair', 'light');

    // Opened at a part (#signs or #stories): the kit was hidden when the
    // browser looked for it, so go there now.
    var part = location.hash === '#signs' || location.hash === '#stories' ? $(location.hash.slice(1)) : null;
    if (part) requestAnimationFrame(function () { part.scrollIntoView({ block: 'start' }); });

    var fonts = document.fonts ? Promise.all([
      document.fonts.load('400 100px "Ibarra Real Nova"', 'Book'),
      document.fonts.load('italic 400 100px "Ibarra Real Nova"', 'Book'),
      document.fonts.load('400 30px "Inter"', 'Book'),
      document.fonts.load('600 30px "Inter"', 'Book'),
    ]).catch(function () {}) : Promise.resolve();
    Promise.all([
      fonts,
      loadImage('logoLight', '/img/logo-on-light.png'),
      loadImage('logoNavy', '/img/logo-on-navy.png'),
      loadImage('mark', '/img/mark.png'),
    ]).then(function () { renderSigns(); renderStories(); });

    var lastW = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      renderSigns();
    });
  }

  init();
})();
