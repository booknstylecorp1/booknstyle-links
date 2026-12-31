/* The rest of a pro's page: what the app shows about them, on their link. Badges, headline, About, Portfolio,
   Where, Hours and Reviews, the line over the gold button, and the page read again when it comes back.
   Everything is read fresh at each visit with the page's own publishable key (public reads only), the same
   whether web booking is open for the pro or not. Loaded beside the page (index.html), which waits for it a
   moment and draws without it if it never comes. Every word from a pro or a client is set as text.
   Rules and words are the app's (app/stylist/[id].tsx and what it uses); tests:
   scripts/tests/web-booking-profile.playwright.cjs in the app repository. */
(function () {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;
  var WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var STAR = 'M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z';

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (e) { n.addEventListener(e, v[e]); });
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function icon(d) {
    var ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }
  function said(v) { return typeof v === 'string' ? v.trim() : ''; }
  function many(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  // ---- Which services the web leaves out --------------------------------
  // The same rule as the web card (get_pro_invite_card_web, web_page_service_refused in migration 220, with
  // medical_service_words in 211): the server's function isn't open to the page, so its lists are here, word
  // for word (the test compares them). The web card has the last word: a service it names (its name, price
  // and minutes together: two services can share a name) always shows.
  var REFUSED = [
    'botox', 'tox', 'botulinum', 'dysport', 'xeomin', 'jeuveau', 'daxxify', 'letybo', 'neurotoxin',
    'neuromodulator', 'wrinkle relaxer', 'lip flip', 'filler', 'juvederm', 'restylane', 'radiesse',
    'sculptra', 'belotero', 'revanesse', 'rha', 'voluma', 'volbella', 'vollure', 'volux', 'kysse',
    'skinvive', 'profhilo', 'pmma', 'hyaluron pen', 'hyaluronic pen', 'hyaluronidase', 'injection',
    'injectable', 'injector', 'kybella', 'deoxycholic', 'fat dissolving', 'fat dissolve', 'lipo dissolve',
    'lemon bottle', 'lipo shot', 'lipo injection', 'lipotropic', 'b12 shot', 'vitamin shot', 'skinny shot',
    'sclerotherapy', 'mesotherapy', 'thread lift', 'pdo thread', 'microneedling', 'micro needling', 'iv',
    'intravenous', 'vitamin drip', 'hydration drip', 'immunity drip', 'hangover drip', 'beauty drip',
    'glow drip', 'drip bar', 'myers cocktail', 'meyers cocktail', 'nad', 'prp', 'prf',
    'platelet rich plasma', 'platelet rich fibrin', 'vampire facial', 'vampire facelift',
    'vampire face lift', 'vampire lift', 'semaglutide', 'tirzepatide', 'liraglutide', 'glp 1', 'glp1',
    'ozempic', 'wegovy', 'mounjaro', 'zepbound', 'rybelsus', 'saxenda', 'phentermine', 'cavitation',
    'radiofrequency', 'radio frequency', 'rf tightening', 'rf skin tightening', 'cryolipolysis',
    'fat freezing', 'fat freeze', 'coolsculpting', 'coolsculpt', 'cool sculpting', 'laser lipo',
    'lipo laser', 'lipolaser', 'hifu', 'bbl', 'butt lift', 'booty lift', 'microneedle', 'micro needle',
    'morpheus', 'potenza', 'vivace', 'infini', 'agnes rf', 'secret rf', 'genius rf', 'nano needling',
    'nanoneedling', 'nano needle', 'microchanneling', 'micro channeling', 'derma rolling', 'dermarolling',
    'derma roller', 'dermaroller', 'derma pen', 'dermapen', 'collagen induction', 'skin needling',
    'cit facial', 'rf facial', 'rffacial', 'rf lifting', 'rfmicroneedling', 'rf needling', 'rfneedling',
    'fractional rf', 'rf body', 'body tightening', 'thermal lift', 'morpheus8', 'scarlet rf', 'sylfirm',
    'fractora', 'profound rf', 'virtue rf', 'exilis', 'thermage', 'bodytite', 'facetite', 'accutite',
    // 211's own, beyond the list above
    'rf microneedling', 'rf micro needling', 'radiofrequency microneedling', 'radio frequency microneedling',
    'microneedling rf', 'micro needling rf', 'fractional radiofrequency', 'fractional radio frequency',
    'radiofrequency body', 'radio frequency body', 'morpheus 8', 'exosome', 'pdrn', 'polynucleotide',
    'salmon dna', 'aquagold', 'bb glow', 'plasma pen', 'plasma fibroblast', 'fibroblast', 'pelleve',
    'tempsure', 'venus viva', 'venus legacy', 'emface', 'ellacor', 'thermiva', 'trusculpt', 'vanquish',
    'velashape', 'emsculpt', 'ultherapy', 'sofwave'
  ];
  var ALLOWED = [
    'hair botox', 'botox hair', 'lash botox', 'botox lash', 'brow botox', 'botox brow', 'no botox',
    'without botox', 'botox free', 'botox alternative', 'alternative to botox', 'natural botox',
    'botox in a bottle', 'hair filler', 'filler hair', 'filler braid', 'braid filler', 'lash filler',
    'brow filler', 'ridge filler', 'nail filler', 'gap filler', 'bond filler', 'protein filler',
    'keratin filler', 'no filler', 'without filler', 'filler free', 'filler alternative',
    'alternative to filler', 'no injection', 'without injection', 'injection free', 'non injectable',
    'alternative to injection', 'no needle mesotherapy', 'needle free mesotherapy',
    'needleless mesotherapy', 'type iv', 'types iv', 'level iv', 'tier iv', 'phase iv', 'part iv',
    'package iv', 'i iv', 'iv vi'
  ];
  var allowedRe = null;
  var refusedRe = null;
  function refusedWord(text) {
    if (typeof text !== 'string') return false;
    if (!refusedRe) {
      allowedRe = ALLOWED.map(function (w) { return new RegExp(' ' + w + '(?:e?s)?(?= )', 'g'); });
      refusedRe = new RegExp(' (?:' + REFUSED.join('|') + ')(?:e?s)? ');
    }
    var t = text.toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    t = t.replace(/['\u2019]/g, '').replace(/[&+]/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
    if (!t) return false;
    t = ' ' + t + ' ';
    allowedRe.forEach(function (re) { t = t.replace(re, ' '); });
    return refusedRe.test(t);
  }
  // The pro's active services as the page draws them, and how many stay in the app.
  function menu(rows, card) {
    var named = {};
    function key(s) { return [s.name, Number(s.price_cents) || 0, Number(s.duration_minutes) || 0].join('|'); }
    (card.services || []).forEach(function (s) { if (s) named[key(s)] = true; });
    var shown = rows.filter(function (s) { return s && s.id && (named[key(s)] || !(refusedWord(s.name) || refusedWord(s.description))); });
    return { rows: shown, left: rows.length - shown.length };
  }

  // ---- The reads ----------------------------------------------------------
  // All at once, right after the card. Each answers its rows, or null when it couldn't be read; `got` holds
  // the ones already in, so what is there is drawn with the first view and the rest comes in below it.
  function read(card, api) {
    var id = encodeURIComponent(card.id);
    function places() { return api.readKey('/rest/v1/public_locations?select=id,name,address,city,state,postal_code,time_zone,hide_address_until_booking,is_primary&profile_id=eq.' + id); }
    var asks = {
      facts: api.readKey('/rest/v1/profiles?select=id,headline,bio,rating,review_count,instagram_handle,tiktok_handle,founding_pro_at,created_at&limit=1&id=eq.' + id)
        .then(function (r) { return Array.isArray(r) ? r[0] || null : null; }),
      booked: api.rpc('get_pro_booking_count', { p_pro_id: card.id }),
      papers: api.rpc('pro_public_credentials', { p_pro_ids: [card.id] }),
      work: api.readKey('/rest/v1/portfolio_photos?select=id,photo_url,caption,sort_order&order=sort_order.asc,created_at.desc&profile_id=eq.' + id),
      places: places(),
      hours: api.readKey('/rest/v1/business_hours?select=weekday,is_closed,open_time,close_time&profile_id=eq.' + id),
      reviews: api.rpc('get_pro_reviews', { p_pro_id: card.id })
    };
    var got = {};
    Object.keys(asks).forEach(function (k) {
      asks[k] = asks[k].then(function (v) { got[k] = v === undefined ? null : v; return got[k]; });
    });
    return { asks: asks, got: got, places: places };
  }
  var lineLater = null; // { view, draw }: a page drawn with no service has no line over its button yet
  // The menu came after the first view: its title and the line about the rest.
  function lateMenu(view, menu) {
    var list = view.querySelector('#services');
    view.querySelector('#pf-services-h').hidden = list.hidden;
    leftLine(list, menu.left);
    // The first view had no service, and now there is one: the line over the button too.
    if (menu.rows.length && lineLater && lineLater.view === view) { lineLater.draw(menu.rows); lineLater = null; }
    rowMeasures.forEach(function (m) { m(); });
  }
  function leftLine(list, left) {
    if (left) list.parentNode.insertBefore(el('p', { class: 'pf-left', id: 'pf-left', text: list.hidden ? 'Their services are in the BookNStyle app.' : 'More services are in the BookNStyle app.' }), list.nextSibling);
  }
  function has(got, k) { return Object.prototype.hasOwnProperty.call(got, k); }

  // ---- The app's rules for the top of the page ----------------------------
  function ratingPill(f) {
    var n = Number(f.review_count) || 0;
    if (n < 1) return el('li', { class: 'pf-pill', text: 'New to BookNStyle' });
    var words = n === 1 ? '1 review' : many(n) + ' reviews';
    var avg = (Number(f.rating) || 0).toFixed(1);
    return el('li', { class: 'pf-pill' }, [icon(STAR), el('span', { 'aria-hidden': 'true', text: avg + ' \u00b7 ' + words }),
      el('span', { class: 'pf-sr', text: 'Rated ' + avg + ' out of 5, ' + words })]);
  }
  function quality(f) {
    var n = Number(f.review_count) || 0;
    var r = Number(f.rating) || 0;
    return n >= 50 && r >= 4.7 ? 'Top Pro' : n >= 10 && r >= 4.8 ? 'Loved by Clients' : '';
  }
  function bookedWords(v) {
    var n = Number(v) || 0;
    var step = 0;
    [25, 50, 100, 250, 500, 750, 1000, 2500, 5000, 10000].forEach(function (s) { if (n >= s) step = s; });
    return step ? 'Booked ' + many(step) + '+ times' : '';
  }
  // The states of the approved state licenses the card carries (lib/licensedSeal.ts).
  function sealWords(card) {
    var states = [];
    var any = false;
    (Array.isArray(card.licenses) ? card.licenses : []).forEach(function (l) {
      if (!l || l.credential_type !== 'state_license' || !String(l.credential_number || '').trim()) return;
      any = true;
      var s = String(l.state_code || l.state || '').trim().toUpperCase();
      if (s && states.indexOf(s) < 0) states.push(s);
    });
    if (!any) return '';
    if (!states.length) return 'Licensed';
    return 'Licensed, ' + (states.length > 1 ? states.slice(0, -1).join(', ') + ' and ' + states[states.length - 1] : states[0]);
  }
  // "Tattoo license on file, New York City": the server's own line for another trade (334).
  function paperLines(rows) {
    return (Array.isArray(rows) ? rows : []).map(function (r) {
      var b = r && r.category !== 'massage' ? said(r.badge).replace(/\s+/g, ' ') : '';
      return /on file/i.test(b) && !/verif|vetted|screened|guarantee|certified by booknstyle/i.test(b) ? b : '';
    }).filter(Boolean);
  }
  // lib/socialHandles: a plain name only, never an address a pro typed.
  var SOCIAL = {
    instagram: { label: 'Instagram', rule: /^[A-Za-z0-9._]{1,30}$/, site: /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, at: 'https://www.instagram.com/', end: '/' },
    tiktok: { label: 'TikTok', rule: /^[A-Za-z0-9._]{2,24}$/, site: /^(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\//i, at: 'https://www.tiktok.com/@', end: '' }
  };
  function socialLink(kind, value, name) {
    var s = SOCIAL[kind];
    var h = said(value).split(/[?#]/)[0].replace(s.site, '').replace(/\/+$/, '').replace(/^@/, '');
    if (!s.rule.test(h)) return null;
    return el('a', { class: 'pf-chip', href: s.at + encodeURIComponent(h) + s.end, target: '_blank', rel: 'noopener noreferrer', 'aria-label': name + ' on ' + s.label, text: s.label });
  }

  // Words cut to a few lines, with a quiet button only when some of them are cut.
  function clamped(box, words, button) {
    box.appendChild(words);
    var more = el('button', { type: 'button', class: button, hidden: true, 'aria-expanded': 'false', text: 'Read more' });
    box.appendChild(more);
    function measure() { if (!words.classList.contains('is-all')) more.hidden = words.scrollHeight <= words.clientHeight + 1; }
    return measure;
  }

  // ---- The page -----------------------------------------------------------
  // o: { view, card, name, data, menu, api, bookable (the gold button books right here), gold, note, priceText,
  //      openPictures(items, index, button), photoOf, initials, loadCore }
  function draw(o) {
    var view = o.view;
    var got = o.data.got;
    var asks = o.data.asks;
    var measures = [];
    function $(id) { return view.querySelector('#' + id); }
    function section(id, title, kids) {
      return el('section', { id: id, class: 'pf-sec', 'aria-labelledby': id + '-h' }, [el('div', { class: 'pf-head' }, [el('h2', { class: 'shop-h', id: id + '-h', text: title })])].concat(kids || []));
    }
    // A read that is in now draws with the page; a later one draws when it comes.
    function when(k, fn) { if (has(got, k)) fn(got[k], false); else asks[k].then(function (v) { if (view.isConnected) fn(v, true); }); }

    // ---- The order of the page: About and Portfolio, the services, then Where, Hours and Reviews
    var list = $('services');
    var cta = o.gold.parentNode;
    var slots = { top: el('div', {}), late: el('div', {}), where: el('div', {}), hours: el('div', {}), reviews: el('div', {}) };
    list.parentNode.insertBefore(slots.top, list);
    var listTitle = el('h2', { class: 'shop-h', id: 'pf-services-h', text: 'Services', hidden: list.hidden });
    list.parentNode.insertBefore(listTitle, list);
    list.setAttribute('aria-labelledby', 'pf-services-h');
    leftLine(list, o.menu.left);
    ['late', 'where', 'hours', 'reviews'].forEach(function (k) { cta.parentNode.insertBefore(slots[k], cta); });

    // ---- Under the photo: the badges in a row that already has its height
    var center = view.querySelector('.center');
    var badges = el('ul', { class: 'pf-badges', id: 'pf-badges', 'aria-label': 'About this pro' });
    center.insertBefore(badges, $('pro-name'));
    function marks(f, booked, papers) {
      var out = [];
      var b = bookedWords(booked);
      if (b) out.push(el('p', { class: 'sub pf-booked', text: b }));
      var seal = f ? sealWords(o.card) : '';
      if (seal) out.push(el('p', { class: 'pf-seal' }, [el('span', { text: seal })]));
      paperLines(papers).forEach(function (t) { out.push(el('p', { class: 'sub pf-paper', text: t })); });
      return out;
    }
    when('facts', function (f, late) {
      if (!f) { if (!late) badges.parentNode.removeChild(badges); return; }
      badges.appendChild(ratingPill(f));
      // Late: the row has room for one line, so the other two are said under the services.
      var rest = badges;
      if (late && (quality(f) || f.founding_pro_at)) { rest = el('ul', { class: 'pf-badges', 'aria-label': 'More about this pro' }); slots.late.insertBefore(rest, slots.late.firstChild); }
      if (quality(f)) rest.appendChild(el('li', { class: 'pf-pill', text: quality(f) }));
      if (f.founding_pro_at) rest.appendChild(el('li', { class: 'pf-pill is-gold', text: 'Founding Pro' }));
      // The headline, and the city only without one, as in the app.
      if (!said(f.headline)) return;
      var line = $('pro-location');
      var city = line.textContent;
      var tall = line.offsetHeight;
      line.textContent = said(f.headline);
      line.hidden = false;
      // Late, and it needs more room than the city has: the city stays, and it is said under the services.
      if (late && line.offsetHeight !== tall) {
        line.textContent = city;
        line.hidden = !city;
        slots.late.insertBefore(el('p', { class: 'sub pf-headline', text: said(f.headline) }), slots.late.firstChild);
      }
    });
    // What came too late for the first view is said under the services, so nothing above them moves.
    marks({}, has(got, 'booked') ? got.booked : 0, has(got, 'papers') ? got.papers : null).forEach(function (n) { center.insertBefore(n, $('pro-license')); });
    ['booked', 'papers'].forEach(function (k) {
      if (has(got, k)) return;
      var box = el('div', { class: 'pf-marks' });
      slots.late.appendChild(box);
      asks[k].then(function (v) { marks(null, k === 'booked' ? v : 0, k === 'papers' ? v : null).forEach(function (n) { box.appendChild(n); }); });
    });

    function about(f, late) {
      var bio = f ? said(f.bio) : '';
      var links = f ? [socialLink('instagram', f.instagram_handle, o.name), socialLink('tiktok', f.tiktok_handle, o.name)].filter(Boolean) : [];
      if (!bio && !links.length) return;
      var s = section('pf-about', 'About');
      if (bio) measures.push(clamped(s, el('p', { class: 'pf-bio', text: bio }), 'pf-more'));
      if (links.length) s.appendChild(el('div', { class: 'pf-social' }, links));
      if (f.created_at && !isNaN(new Date(f.created_at))) s.appendChild(el('p', { class: 'pf-since', text: 'On BookNStyle since ' + new Date(f.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) }));
      (late ? slots.late : slots.top).appendChild(s);
      measureSoon();
    }
    when('facts', about);

    when('work', function (rows, late) {
      var shots = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && o.photoOf(r.photo_url); });
      if (!shots.length) return;
      var row = el('ul', { class: 'pf-work' });
      var items = shots.map(function (r, i) {
        var words = 'Photo ' + (i + 1) + ' of ' + shots.length + ', ' + (said(r.caption) || 'work by ' + o.name);
        var img = el('img', { alt: '', width: '140', height: '180', loading: 'lazy', decoding: 'async', fetchpriority: 'low' });
        var b = el('button', { type: 'button', class: 'pf-shot', 'aria-haspopup': 'dialog', 'aria-label': words }, [img]);
        var li = el('li', {}, [b]);
        img.addEventListener('error', function () { li.hidden = true; if (!row.querySelector('li:not([hidden])')) s.hidden = true; });
        img.src = o.photoOf(r.photo_url);
        b.addEventListener('click', function () {
          var seen = items.filter(function (x) { return !x.li.hidden; });
          o.openPictures(seen.map(function (x) { return x.item; }), seen.map(function (x) { return x.li; }).indexOf(li), b);
        });
        row.appendChild(li);
        return { li: li, item: { name: said(r.caption) || 'Work by ' + o.name, photo: o.photoOf(r.photo_url), from: b } };
      });
      var s = section('pf-work', 'Portfolio', [row]);
      (late ? slots.late : slots.top).appendChild(s);
    });

    // ---- Where
    when('places', function (rows) {
      var places = (Array.isArray(rows) ? rows.slice() : []).sort(function (a, b) { return (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0); });
      if (!places.length) return;
      var s = section('pf-where', 'Where');
      places.forEach(function (p) {
        var street = placeLine(p);
        var city = [said(p.city), said(p.state)].filter(Boolean).join(', ');
        var box = el('div', { class: 'pf-place' });
        if (!street) {
          // Private: its name and city, as in the app, and nothing more, whatever else the answer holds.
          box.appendChild(el('p', { class: 'pf-place-name', text: said(p.name) || 'Studio' }));
          box.appendChild(el('p', { class: 'pf-quiet', text: city || 'Address shared after booking' }));
          if (city) box.appendChild(el('p', { class: 'pf-quiet', text: 'Exact address shared after you book' }));
        } else {
          var name = said(p.name) || 'Studio';
          box.appendChild(el('p', { class: 'pf-place-name', text: name }));
          box.appendChild(el('p', { class: 'pf-quiet', text: street }));
          var apple = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
          box.appendChild(el('a', { class: 'pf-link', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Get directions to ' + name,
            href: (apple ? 'https://maps.apple.com/?q=' : 'https://www.google.com/maps/search/?api=1&query=') + encodeURIComponent(street), text: 'Get directions' }));
        }
        s.appendChild(box);
      });
      slots.where.appendChild(s);
    });

    // ---- Hours, with Open now or Closed on the pro's clock
    when('hours', function (rows) {
      var week = WEEK.map(function (day, i) {
        var h = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && Number(r.weekday) === i; })[0];
        var from = h && h.is_closed !== true ? minutes(h.open_time) : -1;
        var to = h && h.is_closed !== true ? minutes(h.close_time) : -1;
        return { day: day, from: from, to: to, open: from >= 0 && to > from };
      });
      if (!week.some(function (d) { return d.open; })) return;
      var ul = el('ul', { class: 'hours' });
      week.forEach(function (d) { ul.appendChild(el('li', {}, [el('span', { text: d.day }), el('span', { text: d.open ? clock(d.from) + ' to ' + clock(d.to) : 'Closed' })])); });
      var s = section('pf-hours', 'Hours', [ul]);
      slots.hours.appendChild(s);
      asks.places.then(function (places) {
        var zone = zoneOf(places);
        if (!zone) return;
        var pill = el('span', { class: 'pf-open' });
        s.querySelector('.pf-head').appendChild(pill);
        (function now() {
          var t = clockIn(zone);
          if (!t) { if (pill.parentNode) pill.parentNode.removeChild(pill); return; }
          var d = week[t.day];
          var open = d.open && t.min >= d.from && t.min < d.to;
          pill.textContent = open ? 'Open now' : 'Closed';
          pill.classList.toggle('is-now', open);
          for (var i = 0; i < 7; i++) { ul.children[i].classList.toggle('is-today', i === t.day); if (i === t.day) ul.children[i].setAttribute('aria-current', 'date'); else ul.children[i].removeAttribute('aria-current'); }
          setTimeout(function () { if (view.isConnected) now(); }, 30000);
        })();
      });
    });

    // ---- Reviews: three, then all
    when('reviews', function (rows) {
      var all = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && Number(r.rating) > 0; });
      if (!all.length) return;
      var s = section('pf-reviews', 'Reviews (' + many(all.length) + ')');
      asks.facts.then(function (f) {
        if (!f || !(Number(f.review_count) > 0)) return;
        var avg = (Number(f.rating) || 0).toFixed(1);
        s.querySelector('.pf-head').appendChild(el('span', { class: 'pf-avg' }, [icon(STAR), el('span', { 'aria-hidden': 'true', text: avg }), el('span', { class: 'pf-sr', text: avg + ' out of 5 stars on average' })]));
      });
      var ul = el('ul', { class: 'pf-reviews' });
      s.appendChild(ul);
      function add(r) {
        var who = said(r.reviewer_name) || 'Client';
        var stars = Math.max(1, Math.min(5, Math.round(Number(r.rating))));
        var row = el('span', { class: 'pf-stars', role: 'img', 'aria-label': stars + ' out of 5 stars' });
        for (var i = 1; i <= 5; i++) { var st = icon(STAR); if (i > stars) st.setAttribute('class', 'is-off'); row.appendChild(st); }
        var face = o.initials(who);
        var pic = o.photoOf(r.reviewer_avatar);
        if (pic) {
          var img = el('img', { class: 'avatar', alt: '', width: '40', height: '40', loading: 'lazy', decoding: 'async' });
          var badge = face;
          img.addEventListener('error', function () { if (img.parentNode) img.parentNode.replaceChild(badge, img); });
          img.src = pic;
          face = img;
        }
        face.setAttribute('aria-hidden', 'true');
        var day = new Date(r.created_at);
        var li = el('li', { tabindex: '-1' }, [el('div', { class: 'pf-review-top' }, [face, el('div', {}, [el('p', { class: 'pf-who', text: who }), el('p', { class: 'pf-day' }, [row, isNaN(day) ? null : el('span', { text: day.toLocaleDateString('en-US') })])])])]);
        if (said(r.comments)) li.appendChild(el('p', { class: 'pf-said', text: said(r.comments) }));
        ul.appendChild(li);
        return li;
      }
      all.slice(0, 3).forEach(add);
      if (all.length > 3) {
        var more = el('button', { type: 'button', class: 'pf-link', text: 'See all ' + many(all.length) + ' reviews' });
        more.addEventListener('click', function () {
          var next = all.slice(3).map(add)[0];
          more.parentNode.removeChild(more);
          next.focus({ preventScroll: true });
        });
        s.appendChild(more);
      }
      slots.reviews.appendChild(s);
    });

    // ---- The gold button, always in reach
    bar();
    // No service here: no line, and no empty room for one.
    lineLater = null;
    if (o.bookable) { if (o.menu.rows.length) nextLine(o.menu.rows); else lineLater = { view: view, draw: nextLine }; }
    measureSoon();
    if (window.ResizeObserver) { var wide = 0; new ResizeObserver(function () { if (list.clientWidth !== wide) { wide = list.clientWidth; measureSoon(); } }).observe(view); }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureSoon);

    function measureSoon() { requestAnimationFrame(function () { measures.concat(rowMeasures).forEach(function (m) { m(); }); }); }

    // The button stays at the foot of the screen while the page is longer than it, as the app's bar does. It
    // steps back into the page while a service is open, on a very low window, and when large text would make
    // it cover much of the screen. It also waits in the page while it would lie over the pro's name (the top of
    // the page on a small phone), and comes as soon as the name is clear of it. What is under the button (the quiet note, "Open in the app") waits below
    // the edge until the page's end.
    function bar() {
      cta.classList.add('pf-bar');
      // A page that books here has no quiet note: words there now (nothing to book) stay on the screen.
      var quiet = o.bookable ? '' : o.note.textContent;
      var root = document.documentElement;
      function fit() {
        if (!view.isConnected) return;
        var gold = o.gold.getBoundingClientRect();
        var box = cta.getBoundingClientRect();
        if (cta.hidden || !box.height) { root.style.removeProperty('--pf-bar'); return; }
        var from = gold.bottom;
        if (o.note.textContent !== quiet) from = Math.max(from, o.note.getBoundingClientRect().bottom);
        var after = Math.max(0, Math.round(box.bottom - from - parseFloat(getComputedStyle(cta).paddingBottom)));
        var seen = box.height - after;
        var high = window.innerHeight;
        // 28: the fade over the bar (profile.css).
        var overName = $('pro-name').getBoundingClientRect().bottom > high - seen - 28;
        var loose = !!list.querySelector('li.is-open, li.bk-wait') || high < 480 || seen > high * .3 || overName;
        cta.classList.toggle('is-loose', loose);
        cta.style.setProperty('--pf-under', after + 'px');
        if (loose) root.style.removeProperty('--pf-bar'); else root.style.setProperty('--pf-bar', Math.round(seen) + 'px');
      }
      new MutationObserver(fit).observe(view, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'], characterData: true });
      ['resize', 'scroll'].forEach(function (k) {
        window.addEventListener(k, function again() { if (view.isConnected) fit(); else window.removeEventListener(k, again); }, { passive: true });
      });
      if (window.ResizeObserver) { var sizes = new ResizeObserver(fit); sizes.observe(cta); sizes.observe(view); }
      requestAnimationFrame(fit);
    }

    // The app's small line over the button: "Next: Today 3:30 PM", else "From $45". Its room is kept.
    function nextLine(rows) {
      var line = el('p', { class: 'pf-next', id: 'pf-next' });
      cta.insertBefore(line, o.gold);
      var prices = rows.map(function (s) { return Number(s.price_cents) || 0; }).filter(function (c) { return c > 0; });
      function from() { if (!line.firstChild && prices.length) line.textContent = 'From ' + o.priceText(Math.min.apply(null, prices)); }
      var spans = rows.map(function (s) { return Number(s.duration_minutes) || 0; }).filter(Boolean);
      var least = spans.length ? Math.min.apply(null, spans) : 0;
      var slow = setTimeout(from, 6000);
      if (!least) { clearTimeout(slow); from(); return; }
      // After the first view: the app's own times code, then one read of what is taken.
      setTimeout(function () {
        Promise.all([asks.hours, asks.places, o.loadCore()]).then(function (r) {
          var C = window.BNSCore;
          var zone = zoneOf(r[1]);
          if (!Array.isArray(r[0]) || !zone || !C) return null;
          var week = C.bookableWeekFrom(r[0].map(function (h) { return { weekday: h.weekday, is_closed: h.is_closed, open_time: h.open_time && h.open_time.slice(0, 5), close_time: h.close_time && h.close_time.slice(0, 5) }; }));
          var now = new Date();
          var first = C.pickerDateOf(C.civilDateIn(now, zone));
          var days = [];
          for (var i = 0; i < 8; i++) days.push(new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
          var end = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 8);
          return o.api.rpc('get_stylist_busy_times', { p_stylist_id: o.card.id, p_from: C.zonedTimeToDate(C.civilDateOf(first), 0, zone).toISOString(), p_to: new Date(C.zonedTimeToDate(C.civilDateOf(end), 0, zone).getTime() - 1).toISOString() }).then(function (busy) {
            if (!Array.isArray(busy)) return null;
            for (var d = 0; d < days.length; d++) {
              var slots = C.openSlotsForDay({ day: days[d], week: week, durationMin: least, busy: C.busyRangesForDay(busy, days[d], zone), timeZone: zone });
              if (slots.length) {
                var at = C.slotStart(days[d], slots[0], zone);
                return at.getTime() - now.getTime() < 7 * DAY_MS ? { at: at, away: d, day: days[d], label: C.formatSlotLabel(slots[0]), tag: C.zonesDiffer(zone, C.resolveZone(null), at) ? ' ' + shortZone(C.zoneLabel(zone)) : '' } : null;
              }
            }
            return null;
          });
        }).catch(function () { return null; }).then(function (n) {
          clearTimeout(slow);
          if (!view.isConnected) return;
          if (!n) { from(); return; }
          line.textContent = 'Next: ' + (n.away === 0 ? 'Today' : n.away === 1 ? 'Tomorrow' : WEEK[n.day.getDay()].slice(0, 3)) + ' ' + n.label + n.tag;
          line.classList.toggle('is-today', n.away === 0);
        });
      }, 700);
    }
  }
  var ZONES = { 'Eastern Time': 'ET', 'Central Time': 'CT', 'Mountain Time': 'MT', 'Arizona Time': 'MST', 'Pacific Time': 'PT', 'Alaska Time': 'AKT', 'Hawaii Time': 'HT', 'Hawaii-Aleutian Time': 'HT', 'Atlantic Time': 'AT' };
  function shortZone(label) { return ZONES[label] || label; }

  function minutes(t) { var m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; }
  function clock(min) { var h = Math.floor(min / 60); return (h % 12 || 12) + ':' + ('0' + (min % 60)).slice(-2) + (h % 24 >= 12 ? ' PM' : ' AM'); }
  function zoneOf(places) {
    var rows = Array.isArray(places) ? places : [];
    var main = rows.filter(function (p) { return p && p.is_primary; })[0] || rows[0];
    return main && said(main.time_zone) || '';
  }
  // Now, on the pro's clock: { day: 0 to 6, min }.
  function clockIn(zone) {
    try {
      var out = {};
      new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).forEach(function (p) { out[p.type] = p.value; });
      return { day: WEEK.indexOf(out.weekday), min: (Number(out.hour) % 24) * 60 + Number(out.minute) };
    } catch (e) { return null; }
  }
  // A public place's address in one line; '' for a private one.
  function placeLine(p) {
    if (!p || p.hide_address_until_booking === true || !said(p.address)) return '';
    return [p.address, p.city, p.state, p.postal_code].map(said).filter(Boolean).join(', ');
  }

  // A service's description under its row, two lines until it is opened. Its button never opens the times.
  var rowMeasures = [];
  function describe(li, text) {
    if (!said(text)) return;
    var box = el('div', { class: 'pf-desc' });
    var m = clamped(box, el('p', { text: said(text) }), 'pf-more');
    var fits = function () { if (li.isConnected) m(); };
    rowMeasures.push(fits);
    li.appendChild(box);
    requestAnimationFrame(fits); // a row booking.js adds later is measured too
  }
  // "Read more" comes before the row's own tap (the page's and booking.js's), so it never opens the times.
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.pf-more') : null;
    if (!b) return;
    e.stopPropagation();
    var words = b.previousSibling;
    var all = words.classList.toggle('is-all');
    b.textContent = all ? 'Show less' : 'Read more';
    b.setAttribute('aria-expanded', all ? 'true' : 'false');
  }, true);

  // ---- A page left open ---------------------------------------------------
  // Back from the browser's memory, or after 5 minutes away: everything is read again and drawn again, so the
  // link never shows an old price. Never while the client is in the middle of booking.
  var AWAY_MS = 5 * 60 * 1000;
  function busyNow(view) {
    if (!view || !view.isConnected || view.hidden) return true;
    if (view.querySelector('.bk-time.is-on, .bk-pros .bk-pro.is-on, #bk-done, .bk-box:not([hidden]), [aria-busy="true"]')) return true;
    var panel = view.querySelector('#bk-panel');
    if (panel && !panel.hidden) return true;
    if (document.querySelector('.pv')) return true;
    if (Array.prototype.some.call(view.querySelectorAll('input, textarea'), function (n) { return n.type === 'checkbox' ? n.checked : !!n.value; })) return true;
    try { if (sessionStorage.getItem('bns-web-paying')) return true; } catch (e) { /* no storage: nothing under way */ }
    return false;
  }
  // again(): reads, and answers a function that draws (or null: nothing changes). view(): the page now.
  function watch(view, again) {
    var left = null;
    var running = false;
    function go() {
      if (running || busyNow(view())) return;
      running = true;
      again().then(function (drawIt) {
        running = false;
        if (!drawIt || busyNow(view())) return;
        var y = window.scrollY;
        var card = document.getElementById('card');
        var was = document.activeElement && view().contains(document.activeElement) ? document.activeElement : null;
        var row = was && was.closest('li[data-service-id]');
        var mark = !was ? null : row ? 'li[data-service-id="' + row.getAttribute('data-service-id') + '"] .svc-name' : was.id ? '#' + was.id : null;
        card.setAttribute('aria-live', 'off');
        drawIt();
        window.scrollTo(0, y);
        var back = mark && view().querySelector(mark);
        if (back) back.focus({ preventScroll: true });
        setTimeout(function () { card.setAttribute('aria-live', 'polite'); }, 1500);
      }, function () { running = false; });
    }
    window.addEventListener('pageshow', function (e) { if (e.persisted) { left = null; go(); } });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { left = Date.now(); return; }
      if (left !== null && Date.now() - left >= AWAY_MS) go();
      left = null;
    });
  }

  window.BNSProfile = { read: read, menu: menu, draw: draw, lateMenu: lateMenu, describe: describe, watch: watch, placeLine: placeLine, refused: refusedWord, words: { refused: REFUSED, allowed: ALLOWED } };
})();
