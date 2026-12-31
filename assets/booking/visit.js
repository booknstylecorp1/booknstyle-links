/* "Your booking" on the web (web plan, phase 5, decision 15):
 * app.booknstyle.com/visit/?b=<booking id>, the page the emails open for a
 * client who booked on the web. Off /book/ on purpose, so an installed app
 * never takes the link over.
 *
 * The link only opens the page. Every action needs the client signed in by
 * email code, and no link ever carries anything that can move money
 * (section 10). The actions are the server's own: cancel by policy (the
 * server cancel function, server change 7), the one free reschedule (the
 * app's reschedule-booking step), a new card (the web payment function),
 * Report a problem (the app's create-support-ticket step), the answer to a
 * time the pro suggested (reschedule-booking again), and the review after the
 * visit (web-booking-review). Each of the last two shows only when the
 * server's answer about the booking has it. Messages with the pro stay in the
 * app (the owner, Dec 30 2026).
 *
 * Text from the database is only ever set as text. No page spinners.
 */
(function () {
  'use strict';
  var C = window.BNSCore;
  var S = window.BNSBook && window.BNSBook.shared;
  if (!C || !S || window.BNSOfferPage) return; // a pro's booking for a client is offer.js's
  var el = S.el, clear = S.clear, API = S.API, words = S.words, codeOf = S.codeOf;

  var root = document.getElementById('visit');
  var loading = document.getElementById('visit-loading');
  var params = new URLSearchParams(location.search);
  // ?b=<booking>, whole or as the 22 characters our texts use; ?booking= in emails.
  var id = uuidOf(params.get('b') || params.get('booking') || '');
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // The app's own reading of a short code (app/+native-intent.tsx decodeBookingCode).
  function uuidOf(code) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return code;
    var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var bits = '';
    for (var i = 0; i < code.length; i++) bits += ('00000' + abc.indexOf(code.charAt(i)).toString(2)).slice(-6);
    if (/1/.test(bits.slice(128))) return '';
    var hex = '';
    for (var k = 0; k < 128; k += 4) hex += parseInt(bits.slice(k, k + 4), 2).toString(16);
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  // The words for "Report a problem" (lib/support.ts BOOKING_PROBLEM_CATEGORIES, the client's list).
  var PROBLEMS = [
    ['no_show', "Pro didn't show"],
    ['service_problem', 'Problem with the service'],
    ['payment_problem', 'Payment or charge'],
    ['safety', 'Safety concern'],
    ['other', 'Something else']
  ];

  function done() { if (loading) loading.hidden = true; }
  function message(title, text) {
    done();
    clear(root);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: 'Your booking' }), el('h1', { text: title })]));
    root.appendChild(el('p', { class: 'sub center', text: text }));
  }
  // The bot check's key: the server's (web-booking-read 'context', the same
  // answer the booking page reads), else this page's settings.
  var siteKey = null;
  var ctxRead = null;
  function context() { if (!ctxRead) ctxRead = API.context({}).then(function (r) { if (!r.ok) ctxRead = null; else S.setTerms(r.data); return r; }); return ctxRead; }
  function turnstileKey() {
    if (siteKey !== null) return Promise.resolve(siteKey);
    return context().then(function (res) {
      var k = res.ok && res.data && typeof res.data.turnstile_site_key === 'string' ? res.data.turnstile_site_key : '';
      siteKey = k || (window.BNSConfig && window.BNSConfig.turnstileSiteKey) || '';
      return siteKey;
    });
  }

  if (!UUID.test(id)) { message("We couldn't find that booking", 'Open the link in your confirmation email again, or find it in the app.'); return; }

  function signIn(why) {
    outs += 1;
    done();
    clear(root);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: 'Your booking' }), el('h1', {}, ['Sign in to ', el('em', { text: 'continue.' })])]));
    var box = el('div', { class: 'bk-box' });
    if (typeof why === 'string') root.appendChild(el('p', { class: 'bk-notice bk-gap', role: 'status', text: why }));
    root.appendChild(box);
    turnstileKey();
    return S.signInCard({
      container: box,
      heading: 'Your email',
      siteKey: turnstileKey,
      onSignedIn: function (info) { if (info.newAccount) { S.newClientCard(box, load); return; } load(); }
    });
  }
  // An action answered that the sign-in ended: the email code again, then this booking.
  function ended(res) { if (codeOf(res) !== 'signed_out' || S.session()) return false; signIn(words('signed_out')); return true; }
  // "Not you?" or "Use another email": this browser forgets the sign-in, and what was typed here.
  function forget() { typed = null; next = ''; said = taken = ''; signIn(); }
  function switchAccount() { S.signOut().then(forget); }
  // An answer still on its way for whoever just left (a booking being read, a tap
  // on Accept, Cancel and so on) never touches the next person's sign-in or booking.
  var outs = 0;

  // What an email's button opens here, once: /visit/?b=...#time.
  var PARTS = /^#(card|time|review|report)$/;
  var next = ''; // the same, for a part to go back to after a sign-in or a reload of the booking
  var said = ''; // a line for the top of the page, the next time it is drawn
  var taken = ''; // the suggestion just refused because its time is gone, for the next drawing
  // A review not posted yet, kept while the page is open: a sign-in that ends
  // never loses it, and nobody else who signs in here sees it.
  var typed = null;
  function mine() {
    var s = S.session();
    var who = s ? String(s.user_id || s.email || '') : '';
    if (!typed || (who && typed.who && typed.who !== who)) typed = { who: who, stars: 0, words: '' };
    if (who) typed.who = who;
    return typed;
  }
  function isTime(iso) { return typeof iso === 'string' && !isNaN(Date.parse(iso)); }
  // The booking read again, a line said over it, and the part to go to.
  function reload(line, part) { said = line || ''; next = part || ''; load(); }

  var booking = null;
  // The hold on the new card just saved was refused: { before (the booking said
  // so already, about the card it had), fresh (not on the screen yet) }.
  var unsecured = null;
  function load() {
    if (!S.session()) { signIn(); return; }
    var turn = outs;
    API.booking(id).then(function (res) {
      if (turn !== outs) return;
      if (res.status === 401) { signIn(); return; }
      if (!res.ok || !res.data) {
        if (codeOf(res) === 'open_in_app') {
          message('Open this booking in the app', S.wordsFor(res));
          root.appendChild(el('div', { class: 'vs-actions' }, [S.appLine()]));
          return;
        }
        if (res.status === 404 || res.status === 403) {
          message("We couldn't find that booking", 'It may belong to another email. Sign in with the email you booked with.');
          root.appendChild(el('div', { class: 'center' }, [el('button', { type: 'button', class: 'btn btn--ghost', text: 'Use another email', on: { click: switchAccount } })]));
          return;
        }
        message('Something went wrong', S.wordsFor(res));
        root.appendChild(el('div', { class: 'center' }, [el('button', { type: 'button', class: 'btn btn--ghost', text: 'Try again', on: { click: load } })]));
        return;
      }
      booking = res.data;
      // The note of a new card outlives a reload, and ends once the price is secured or the visit is off.
      var note = S.newCardNoteOf(booking.id);
      if (/^(authorized|paid)$/.test(String(booking.payment_status)) || !/^(pending|confirmed)$/.test(String(booking.status))) {
        unsecured = null;
        if (note) S.keepNewCardNote(booking.id, null);
      } else if (!unsecured && note) unsecured = { before: note.before === true, fresh: false };
      var at = next || (PARTS.test(location.hash) ? location.hash : '');
      next = '';
      if (at === '#time' && booking.suggested_time === null && !said) said = 'This was already answered or is no longer open. Your booking is as shown here.';
      draw();
      // "Update card" on another page (#card), or an email's button: that part, once.
      if (PARTS.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
      if (at) open(at);
    });
  }
  function open(at) {
    var panel = document.getElementById('vs-panel');
    var card = document.getElementById(at === '#time' ? 'vs-time' : 'vs-review');
    if (at === '#card') { if (booking.status === 'confirmed' && booking.can_update_card) updateCard(panel); }
    else if (at === '#report') report(panel);
    else if (card) S.reveal(card, card.firstChild);
  }
  // A second email's button, in the tab that already shows this booking.
  window.addEventListener('hashchange', function () { if (booking && S.session() && PARTS.test(location.hash)) load(); });

  function draw() {
    done();
    var b = booking;
    clear(root);
    var cancelled = /cancel/.test(String(b.status));
    var ahead = new Date(b.end_at || b.start_at).getTime() > Date.now();
    var live = b.status === 'confirmed' && ahead;
    var over = b.status === 'completed' || b.status === 'no_show';
    var shown = cancelled ? 'Cancelled' : b.status === 'completed' ? 'Completed' : b.status === 'no_show' ? 'Missed' : b.status === 'pending' ? 'Waiting for payment' : 'Booked';
    var head = el('div', { class: 'center' }, [
      el('p', { class: 'eyebrow', text: 'Your booking' }),
      el('h1', live ? {} : { text: b.service_name || 'Your appointment' }, live ? ["You're ", el('em', { text: 'booked.' })] : []),
      live ? null : el('p', { class: 'vs-status' + (cancelled ? ' is-off' : ''), text: shown })
    ]);
    root.appendChild(head);
    root.appendChild(el('div', { class: 'center' }, [S.whoLine('Signed in as', forget)]));
    var line = said ? el('div', { class: 'bk-notice vs-said', role: 'status', text: said }) : null;
    said = '';
    if (line) root.appendChild(line);
    var panel = el('div', { id: 'vs-panel' });
    if (b.suggested_time && isTime(b.suggested_time.start_at)) {
      // Its time is gone: asking for another is a message in the app, and only "Keep my time" is left to tap.
      var gone = !!line && !!taken && taken === b.suggested_time.request_id;
      var app = gone ? S.appLine('Download the app') : null;
      if (app) root.appendChild(el('div', { class: 'vs-goneapp' }, [app]));
      root.appendChild(timeCard(b.suggested_time, gone));
    }
    taken = '';
    // The hold on the card failed before the visit: said first, with the way to fix it.
    var declined = b.payment_status === 'hold_failed';
    // One line only. After a new card, a booking that said "declined" before may
    // still mean the card it had, so then the words about the new card show.
    var another = live && b.can_update_card ? el('button', { type: 'button', class: 'bk-link', text: C.CARD_DECLINED.button, on: { click: function () { updateCard(panel); } } }) : null;
    var newCard = another && unsecured && !(declined && !unsecured.before) ? S.newCardNote(another) : null;
    var cardNote = newCard || (declined && live ? el('div', { class: 'bk-notice' + (another ? ' bk-cardnote' : ''), role: 'status' }, [el('strong', { text: C.CARD_DECLINED.title + '. ' }), C.CARD_DECLINED.body + ' ', another]) : null);
    if (cardNote) root.appendChild(cardNote);
    if (b.review) root.appendChild(reviewCard(b.review));
    var box = S.bookingBox(b);
    if (live) box.appendChild(S.calendarLink(b));
    root.appendChild(box);
    var pol = S.agreedPolicy(b);
    if (pol) root.appendChild(pol);

    var actions = el('div', { class: 'vs-actions' });
    if (!cancelled && !over) {
      if (b.can_reschedule) actions.appendChild(el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: b.free_reschedule_left ? 'Reschedule, first one free' : 'Reschedule', on: { click: function () { reschedule(panel); } } }));
      else moveNote(b).forEach(function (n) { actions.appendChild(n); });
      if (b.can_update_card) actions.appendChild(el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: declined ? C.CARD_DECLINED.button : 'Update card', on: { click: function () { updateCard(panel); } } }));
      // Cancel only with the server's own words for what the client keeps
      // and loses (cancel.lines, money included); otherwise the app or support.
      var lines = b.cancel && Array.isArray(b.cancel.lines) ? b.cancel.lines.filter(function (l) { return typeof l === 'string' && l.trim(); }) : [];
      if (b.can_cancel === true && lines.length) actions.appendChild(el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Cancel booking', on: { click: function () { cancel(panel, lines); } } }));
      else actions.appendChild(el('p', { class: 'bk-help', text: 'To cancel, open this booking in the BookNStyle app or email support@booknstyle.com.' }));
    }
    actions.appendChild(el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Report a problem', on: { click: function () { report(panel); } } }));
    root.appendChild(actions);
    root.appendChild(panel);
    if (live && b.arrival_note) root.appendChild(el('p', { class: 'bk-note', text: b.arrival_note }));
    if (live && (b.intake_forms || []).length) {
      var forms = el('div');
      root.appendChild(forms);
      // The client's state goes with their answers, as in the app.
      API.me({}).then(function (r) { S.intakeForms(forms, b, r.ok && r.data ? r.data.state : null); S.appOnlyForms(forms, b); });
    }
    // The "Download the app" card, below everything this page does (the owner's
    // Dec 5 2026 items 2 and 3): the booking is already in the app under
    // this email, and what only the app does.
    var who = S.session();
    root.appendChild(S.appCard({ where: 'visit', email: (who && who.email) || '', pro: b.pro_name || b.shop_name || '' }));
    // The panel the card was typed in is far below it.
    if (cardNote && unsecured && unsecured.fresh) { unsecured.fresh = false; S.reveal(cardNote, cardNote); }
    if (line) S.reveal(line, line);
  }

  // Why it can't move here. Messages with the pro are in the app, so words that
  // send the client there come with the way to it. A server that still says
  // "contact your pro" (before Dec 30 2026) gets the same words from the page;
  // no pro's cutoff is over 7 days (036), so further ahead it is never "too close".
  function moveNote(b) {
    var note = b.reschedule_note || 'To move this booking, open it in the BookNStyle app.';
    if (note === 'Please contact your pro to make changes.') {
      note = (new Date(b.start_at).getTime() - Date.now() > 7 * 86400000 ? "This booking can't be moved online. Message " : "It's too close to your visit to move it online. Message ") + (b.pro_name || 'your pro') + ' in the app.';
    }
    var app = /[Mm]essage .+ in the app\.$/.test(note) ? S.appLine('Download the app') : null;
    return [el('p', { class: 'bk-help', text: note })].concat(app ? [app] : []);
  }

  // ---- The time the pro suggested: one tap to take it or to keep theirs ---
  function timeCard(t, gone) {
    var b = booking;
    var was = S.bookingWhen(b);
    var wanted = S.bookingWhen({ start_at: t.start_at, time_zone: b.time_zone });
    var zone = C.zoneNote(b.time_zone);
    var yes = el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Accept the new time' });
    var no = el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Keep my time' });
    var reason = typeof t.reason === 'string' ? t.reason.trim() : '';
    function answer(btn, accept) {
      yes.disabled = no.disabled = true;
      btn.textContent = 'Saving';
      var turn = outs;
      API.answerTime(t.request_id, accept).then(function (res) {
        if (turn !== outs) return;
        if (ended(res)) return;
        var d = res.data || {};
        // Taken or kept only on the server's own yes; its sentence when it says no; else nobody knows.
        if (res.ok && d.ok === true) reload(accept ? 'Your new time is saved: ' + (isTime(d.new_start_at) ? S.bookingWhen({ start_at: d.new_start_at, time_zone: b.time_zone }) : wanted) + '.' : 'Your appointment stays at ' + was + '.');
        else {
          if (accept && /^(slot_taken|outside_hours)$/.test(String(d.code))) taken = t.request_id;
          reload(S.sentenceOf(res) || "We couldn't confirm that. This is your booking as it stands now.");
        }
      });
    }
    yes.addEventListener('click', function () { answer(yes, true); });
    no.addEventListener('click', function () { answer(no, false); });
    return el('div', { id: 'vs-time', class: 'bk-box vs-time' }, [
      el('h2', { class: 'bk-h3', text: 'Your pro suggested a new time' }),
      el('p', { class: 'vs-was', text: 'Now: ' + was }),
      el('p', { class: 'vs-new' }, [el('span', { text: 'New time: ' }), wanted]),
      zone ? el('p', { class: 'bk-help', text: zone }) : null,
      reason ? el('p', { class: 'vs-reason', text: '\u201c' + reason + '\u201d' }) : null,
      gone ? null : el('p', { class: 'bk-help', text: "No extra charge. Your booking fee carries over. This doesn't use your free reschedule." }),
      gone ? null : yes, no
    ]);
  }

  // ---- The review after the visit: the app's stars, words and rules -------
  var STAR = 'M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z';
  var STARS = ['Disappointing', 'Not great', 'OK', 'Good', 'Excellent']; // app/review/[appointmentId].tsx RATING_LABELS
  function star() {
    var ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg');
    var p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', STAR);
    s.appendChild(p);
    return s;
  }
  function reviewCard(r) {
    var box = el('div', { id: 'vs-review', class: 'bk-box vs-review' });
    if (r.state === 'done') {
      var n = Math.max(1, Math.min(5, Math.round(Number(r.rating)) || 1));
      var row = el('p', { class: 'vs-stars', role: 'img', 'aria-label': n + ' out of 5 stars' });
      for (var i = 1; i <= 5; i++) row.appendChild(el('span', { class: 'vs-star' + (i <= n ? ' is-on' : '') }, [star()]));
      box.appendChild(el('h2', { class: 'bk-h', text: 'Thanks for your review.' }));
      box.appendChild(row);
      if (r.comments) box.appendChild(el('p', { class: 'vs-words', text: r.comments }));
      return box;
    }
    if (r.state === 'held') {
      box.appendChild(el('h2', { class: 'bk-h', text: 'Not quite yet' }));
      box.appendChild(el('p', { class: 'bk-lead', text: r.note || words('review_held') }));
      return box;
    }
    var pick = el('div', { class: 'vs-stars', role: 'radiogroup', 'aria-label': 'Your rating' });
    var says = el('p', { class: 'vs-says', text: 'Tap a star' });
    var text = el('textarea', { id: 'vs-review-text', class: 'bk-input', rows: '4', maxlength: '1000', placeholder: 'What did you love? Any details for future clients?', value: mine().words });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var post = el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Post review' });
    var rest = el('div', { hidden: true }, [
      el('label', { class: 'bk-label', for: 'vs-review-text', text: 'Tell us more' }), text, err, post,
      el('p', { class: 'bk-help center', text: 'Your first name and last initial show with your review.' })
    ]);
    var stars = STARS.map(function (label, i) {
      var input = el('input', { type: 'radio', name: 'vs-star', class: 'vs-sr', value: String(i + 1), 'aria-label': (i + 1) + (i ? ' stars, ' : ' star, ') + label, checked: mine().stars === i + 1 });
      input.addEventListener('change', function () { mine().stars = i + 1; show(); });
      return pick.appendChild(el('label', { class: 'vs-star' }, [input, star()]));
    });
    function show() {
      var n = mine().stars;
      stars.forEach(function (s, i) { s.classList.toggle('is-on', i < n); });
      says.textContent = n ? STARS[n - 1] : 'Tap a star';
      rest.hidden = !n;
    }
    text.addEventListener('input', function () { mine().words = text.value; });
    post.addEventListener('click', function () {
      if (!mine().stars) { err.textContent = words('rating_needed'); err.hidden = false; return; }
      err.hidden = true;
      post.disabled = true;
      post.textContent = 'Posting';
      var turn = outs;
      API.review(booking.id, mine().stars, text.value.trim()).then(function (res) {
        if (turn !== outs) return;
        if (ended(res)) { next = '#review'; return; }
        if (res.ok || codeOf(res) === 'already_reviewed') { mine().stars = 0; mine().words = ''; reload('', '#review'); return; }
        post.disabled = false;
        post.textContent = 'Post review';
        err.textContent = S.wordsFor(res);
        err.hidden = false;
      });
    });
    box.appendChild(el('h2', { class: 'bk-h', text: 'How was your visit?' }));
    box.appendChild(pick);
    box.appendChild(says);
    box.appendChild(rest);
    show();
    return box;
  }

  // ---- Cancel by policy: the server's words, then the server's cancel ---
  function cancel(panel, lines) {
    clear(panel);
    var box = el('div', { class: 'bk-box' }, [el('h2', { class: 'bk-h', text: 'Cancel this booking?' })]);
    lines.forEach(function (line) { box.appendChild(el('p', { class: 'bk-lead', text: line })); });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var yes = el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Cancel booking' });
    var no = el('button', { type: 'button', class: 'bk-link', text: 'Keep my booking', on: { click: function () { clear(panel); } } });
    box.appendChild(err);
    box.appendChild(yes);
    box.appendChild(el('div', { class: 'bk-links' }, [no]));
    panel.appendChild(box);
    S.reveal(box, box.firstChild);
    yes.addEventListener('click', function () {
      yes.disabled = true;
      yes.textContent = 'Cancelling';
      var turn = outs;
      API.cancel(booking.id).then(function (res) {
        if (turn !== outs) return;
        if (ended(res)) return;
        if (!res.ok) { yes.disabled = false; yes.textContent = 'Cancel booking'; err.textContent = S.wordsFor(res); err.hidden = false; return; }
        load();
      });
    });
  }

  // ---- The one free reschedule ---------------------------------------
  function reschedule(panel) {
    clear(panel);
    var b = booking;
    var box = el('div', { class: 'bk-box' }, [el('h2', { class: 'bk-h', text: 'Choose a new time' })]);
    if (b.reschedule_line) box.appendChild(el('p', { class: 'bk-lead', text: b.reschedule_line }));
    var times = el('div', { class: 'bk-times' });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    box.appendChild(times);
    box.appendChild(err);
    panel.appendChild(box);
    S.reveal(box, box.firstChild);
    var zone = b.time_zone || 'America/New_York';
    var duration = Number(b.duration_minutes) || 60;
    var shop = null;
    var week = null;
    var dayIndex = 0;
    var days = [];
    // First view only: a day with no times left (late today) moves on to the
    // next day that has some, as the booking page does. A tapped day stays.
    var autoDay = true;
    var ready = b.shop_handle
      ? C.db.rpc('get_shop_page', { p_handle: b.shop_handle }).then(function (r) {
        if (r.error || !r.data) throw new Error('shop');
        shop = r.data;
        (shop.team || []).forEach(function (p) { (p.offerings || []).forEach(function (o) { if (p.pro_id === b.stylist_id && o.service_id === b.service_id) b.shop_service_id = o.shop_service_id; }); });
      })
      : C.loadBookableWeek(b.stylist_id).then(function (w) { week = w; });
    ready.then(function () {
      if (shop) days = C.shopDays(shop, 30).map(function (d) { return { civil: d.day, date: C.pickerDateOf(d.day), open: d.open }; });
      else {
        var t = C.civilDateIn(new Date(), zone);
        for (var i = 0; i < 30; i++) { var d = new Date(t.year, t.month - 1, t.day + i); days.push({ civil: C.civilDateOf(d), date: d, open: C.isDayOpen(week, d) }); }
      }
      for (var k = 0; k < days.length; k++) if (days[k].open) { dayIndex = k; break; }
      drawDays();
    }, function () { err.textContent = words('network'); err.hidden = false; });

    function drawDays() {
      clear(times);
      chosen = null;
      yes.hidden = true;
      var strip = el('div', { class: 'bk-days' });
      days.forEach(function (d, i) {
        strip.appendChild(el('button', { type: 'button', class: 'bk-day' + (i === dayIndex ? ' is-on' : ''), disabled: !d.open, 'aria-pressed': i === dayIndex ? 'true' : 'false',
          on: { click: function () { autoDay = false; dayIndex = i; drawDays(); } } }, [
          el('span', { class: 'bk-dow', text: d.date.toLocaleDateString('en-US', { weekday: 'short' }) }),
          el('span', { class: 'bk-dnum', text: String(d.date.getDate()) }),
          el('span', { class: 'bk-mon', text: d.date.toLocaleDateString('en-US', { month: 'short' }) })
        ]));
      });
      times.appendChild(strip);
      var grid = el('div', { class: 'bk-slots' });
      times.appendChild(grid);
      var day = days[dayIndex];
      if (!day || !day.open) { grid.appendChild(el('p', { class: 'bk-help', text: 'Closed this day. Please pick another day.' })); return; }
      slotsFor(day).then(function (list) {
        clear(grid);
        if (!list.length && autoDay) {
          for (var n = dayIndex + 1; n < days.length; n++) if (days[n].open) { dayIndex = n; drawDays(); return; }
        }
        autoDay = false;
        if (!list.length) { grid.appendChild(el('p', { class: 'bk-help', text: 'No open times this day. Please pick another day.' })); return; }
        C.groupByPartOfDay(list, function (t) { return t.min; }).forEach(function (part) {
          grid.appendChild(el('p', { class: 'bk-part', text: part.label }));
          var g = el('div', { class: 'bk-grid' });
          grid.appendChild(g);
          part.items.forEach(function (t) { g.appendChild(el('button', { type: 'button', class: 'bk-time', text: t.label, on: { click: function (e) { move(t, e.currentTarget); } } })); });
        });
      }, function () { clear(grid); grid.appendChild(el('p', { class: 'bk-err', text: words('times_failed') })); });
    }
    function minutesOf(slot) { var p = String(slot).split(':'); return Number(p[0]) * 60 + Number(p[1]); }
    function slotsFor(day) {
      if (shop) {
        var range = C.shopDayRange(shop, day.civil);
        return C.db.rpc('get_shop_busy_times', { p_shop_id: shop.shop.id, p_from: range.from.toISOString(), p_to: range.to.toISOString() }).then(function (r) {
          if (r.error) throw r.error;
          // This booking doesn't clash with itself.
          var busy = (r.data || []).filter(function (x) { return !(x.start_at === b.start_at && x.stylist_id === b.stylist_id); });
          return C.openTimes({ page: shop, shopServiceId: b.shop_service_id, day: day.civil, busy: busy, proId: b.stylist_id })
            .map(function (o) { return { start: o.start, min: minutesOf(o.slot), label: C.formatSlotLabel(o.slot) }; });
        });
      }
      return C.loadBusyRanges(b.stylist_id, day.date, { timeZone: zone, ignore: { start_at: b.start_at, end_at: b.end_at } }).then(function (busy) {
        return C.openSlotsForDay({ day: day.date, week: week, durationMin: duration, busy: busy, timeZone: zone })
          .map(function (s) { return { start: C.slotStart(day.date, s, zone), min: minutesOf(s), label: C.formatSlotLabel(s) }; });
      });
    }
    // A tap picks the time; "Move my booking" moves it.
    var chosen = null;
    var yes = el('button', { type: 'button', class: 'btn btn--gold btn--block', hidden: true });
    box.insertBefore(yes, err);
    yes.addEventListener('click', function () { if (chosen) send(chosen); });
    function move(t, btn) {
      err.hidden = true;
      chosen = t;
      var all = times.querySelectorAll('.bk-time');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('is-on', all[i] === btn);
      yes.textContent = 'Move it to ' + C.formatInZone(t.start, { weekday: 'short', month: 'short', day: 'numeric' }, zone) + ', ' + t.label;
      yes.hidden = false;
      yes.focus();
    }
    function send(t) {
      var btn = yes;
      err.hidden = true;
      btn.disabled = true;
      var turn = outs;
      API.reschedule(b.id, t.start.toISOString()).then(function (res) {
        if (turn !== outs) return;
        btn.disabled = false;
        var d = res.data || {};
        if (ended(res)) return;
        if (!res.ok || d.error || d.ok === false) {
          // By code where there is one (slot_taken, outside_hours); else the server's own sentence for the client.
          var code = typeof d.code === 'string' && S.ERROR_WORDS[d.code] ? d.code : res.status === 0 ? 'network' : res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'generic' : 'reschedule_refused';
          err.textContent = code === 'reschedule_refused' ? S.sentenceOf(res) || words(code) : words(code);
          err.hidden = false;
          if (code === 'slot_taken' || code === 'outside_hours') drawDays();
          return;
        }
        load();
      });
    }
  }

  // ---- A new card for this booking (typed cards only) -----------------
  function updateCard(panel) {
    clear(panel);
    var box = el('div', { class: 'bk-box' }, [el('h2', { class: 'bk-h', text: 'Update card' }), el('p', { class: 'bk-lead', text: 'Your new card is saved for this booking. Nothing is charged now.' })]);
    var field = el('div', { class: 'bk-card-field' }, [el('div', { class: 'ph bk-ph-field', 'aria-hidden': 'true' })]);
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var save = el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Save card', disabled: true });
    box.appendChild(field);
    box.appendChild(err);
    box.appendChild(save);
    panel.appendChild(box);
    S.reveal(box, box.firstChild);
    var ctx = { stripe_publishable_key: booking.stripe_publishable_key };
    var card = null;
    S.cardField(field, ctx, { mode: 'setup' }).then(function (c) { card = c; var ph = field.querySelector('.ph'); if (ph) ph.parentNode.removeChild(ph); save.disabled = false; }, function () {
      clear(field); err.textContent = "We couldn't load the card form. Check your connection and reload the page."; err.hidden = false;
    });
    save.addEventListener('click', function () {
      if (!card || !card.complete()) { err.textContent = words('card_incomplete'); err.hidden = false; return; }
      err.hidden = true;
      save.disabled = true;
      save.textContent = 'Saving';
      var turn = outs;
      card.token().then(function (r) {
        if (r && r.error) throw { code: 'card_incomplete' };
        // The bot check, as for every card typed on the web.
        return turnstileKey().then(function (k) { return S.turnstileToken(k, 'pay'); }).then(function (t) {
          // "Not you?" before the card was sent: it never goes out with the next person's sign-in.
          if (turn !== outs) throw { left: true };
          S.rememberPaying({ id: booking.id, kind: 'update_card', before: booking.payment_status === 'hold_failed', path: location.pathname + location.search, pk: booking.stripe_publishable_key });
          return API.updateCard({ appointment_id: booking.id, confirmation_token: r.confirmationToken.id, turnstile_token: t });
        });
      }).then(function (first) {
        // Never the bank's check over the next person: a card that still needs it is not saved.
        if (turn !== outs) { S.rememberPaying(null); return; }
        // After the bank's check, the card's own step (never the booking's
        // 'resume', which would say "confirmed" for the booking itself).
        return S.finishPayment(ctx, booking.id, first, { resume: API.updateCardResume }).then(function (out) {
          S.rememberPaying(null);
          if (turn !== outs) return;
          if (out.status === 'error' && ended(out.res)) return;
          // Only 'saved' means the new card is the one on this booking.
          if (out.status !== 'saved') throw { text: S.cardWords(out, first) };
          card.destroy();
          // A visit under 48 hours away: the hold on the new card now, with the bank's check if it asks.
          var before = booking.payment_status === 'hold_failed';
          return S.holdOnNewCard(ctx, booking.id, out, before).then(function (refused) {
            if (turn !== outs) return;
            unsecured = refused ? { before: before, fresh: true } : null;
            load();
          });
        });
      }).catch(function (e) {
        save.disabled = false;
        save.textContent = 'Save card';
        err.textContent = (e && e.text) || words((e && e.code) || 'generic');
        err.hidden = false;
      });
    });
  }

  // ---- Report a problem ---------------------------------------------
  function report(panel) {
    clear(panel);
    var box = el('form', { class: 'bk-box', novalidate: true }, [el('h2', { class: 'bk-h', text: 'Report a problem' })]);
    var choice = el('select', { id: 'vs-cat', class: 'bk-input' });
    PROBLEMS.forEach(function (p) { choice.appendChild(el('option', { value: p[0], text: p[1] })); });
    var text = el('textarea', { id: 'vs-msg', class: 'bk-input', rows: '4', maxlength: '1000' });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var send = el('button', { type: 'submit', class: 'btn btn--gold btn--block', text: 'Send' });
    box.appendChild(el('label', { class: 'bk-label', for: 'vs-cat', text: 'What happened?' }));
    box.appendChild(choice);
    box.appendChild(el('label', { class: 'bk-label', for: 'vs-msg', text: 'Tell us more' }));
    box.appendChild(text);
    box.appendChild(err);
    box.appendChild(send);
    panel.appendChild(box);
    S.reveal(box, box.firstChild);
    box.addEventListener('submit', function (e) {
      e.preventDefault();
      if (text.value.trim().length < 3) { err.textContent = 'Please tell us a little more.'; err.hidden = false; return; }
      err.hidden = true;
      send.disabled = true;
      send.textContent = 'Sending';
      var body = { category: choice.value, message: text.value.trim(), appointment_id: booking.id };
      if (choice.value === 'no_show') body.pause_charge = true;
      var turn = outs;
      API.report(body).then(function (res) {
        if (turn !== outs) return;
        if (ended(res)) return;
        // The app's step answers a refusal with its own sentence, not a code.
        if (!res.ok || !res.data || !res.data.ticket_number) { send.disabled = false; send.textContent = 'Send'; err.textContent = S.sentenceOf(res) || words(res.status === 0 ? 'network' : res.status === 429 ? 'rate_limited' : 'generic'); err.hidden = false; return; }
        clear(box);
        // The app's words when the report paused the card charge (lib/support.ts ticketConfirmation).
        var paused = res.data.payment_paused === true;
        box.appendChild(el('h2', { class: 'bk-h', text: paused ? 'Card charge paused' : 'Thank you' }));
        box.appendChild(el('p', { class: 'bk-ok', role: 'status', text: paused
          ? "We've paused the card charge for this appointment while support checks with you and your pro. Ticket " + res.data.ticket_number + '.'
          : 'We got your report (number ' + res.data.ticket_number + '). Our support team will email you.' }));
      });
    });
  }

  load();
})();
