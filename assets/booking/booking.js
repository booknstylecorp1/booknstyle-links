/* BookNStyle: booking right on the link page (web plan, phase 3, Dec 4 2026).
 *
 * Loaded by the booking page (index.html / 404.html, and so every
 * /book/<handle> page) only when the web booking switch is on for that page
 * and either the page has been drawn and is idle, or the client taps a service or
 * the gold button, so the first view stays small inside Instagram and TikTok. Also loaded by the "Your booking" page
 * (/visit/), which uses the shared parts below (window.BNSBook).
 *
 * The rules this file keeps (scripts/booking-guard.mjs on the links site checks the
 * ones a machine can):
 *  - Text from the database (names, policies, services, forms) is only ever
 *    set as text (textContent), never as page code (no HTML strings).
 *  - Money is decided by the server. The page shows the amounts it expects
 *    and sends no amount: the web booking function makes the booking, and the
 *    web payment function takes Stripe's confirmation token and finishes each
 *    payment on our server. This file never calls the app's payment start or
 *    its after-sheet step.
 *  - Typed cards only: Stripe's card field with Apple Pay, Google Pay and
 *    Link off.
 *  - Errors are read by code (the server's reply code, the database hint, the
 *    HTTP status), never by message text.
 *  - Nothing here links to the billing pages.
 *  - No page spinners: buttons say what they are doing, and the times show a
 *    quiet placeholder while they load.
 *
 * The server contract (the web booking server track builds it; the local
 * mock in scripts/tests/web-booking-page.playwright.cjs answers it): see
 * API below and scripts/web-booking/CONTRACT.md in the app repository.
 */
(function () {
  'use strict';

  var C = window.BNSCore;
  if (!C) return;

  // ---------------------------------------------------------------------
  // Settings from the page
  // ---------------------------------------------------------------------
  var CFG = window.BNSConfig || {};
  var SUPABASE_URL = CFG.supabaseUrl;
  var KEY = CFG.supabaseKey;
  var FN = SUPABASE_URL + '/functions/v1/';
  var WEB_VERSION = 'web 2026-12-30';
  var SESSION_KEY = 'bns-web-session';
  var CHECKOUT_KEY = 'bns-web-checkout';
  // This tab's own sign-in (sessionStorage): a sign-in kept in the browser from
  // an earlier visit (a shared phone, a salon tablet) never uses a saved card.
  var FRESH_KEY = 'bns-web-fresh';
  // The booking whose payment is under way, for /pay-return/ (a bank's
  // full-page check comes back there) and for a reload.
  var PAYING_KEY = 'bns-web-paying';
  // New cards saved while the price isn't secured on them: { booking id: { before } }, for this tab.
  var NEWCARD_KEY = 'bns-web-newcard';
  var DAYS_SHOWN = 21;
  var MAX_DAYS = 62; // a shop's page; one read of what is taken is a day at a time, so a pro's goes on
  var MORE_DAYS = 31; // each "Later dates" after that, a month at a time with no end, as the app's calendar
  // A web deposit booking can need three checks in a row (the card setup, the
  // deposit on the seller's account, the fee); waiting on "processing" is
  // counted on its own.
  var BANK_CHECK_ROUNDS = 4;
  var HOLD_WAIT_MS = 25000; // a hold that never answers is "not known", not a page that waits for ever
  var PROCESSING_POLLS = 7;
  C.configureWebSupabase({ url: SUPABASE_URL, key: KEY });

  // ---------------------------------------------------------------------
  // Small helpers (text only, never HTML)
  // ---------------------------------------------------------------------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'text') n.textContent = String(v);
        else if (k === 'class') n.className = v;
        else if (k === 'on') { for (var ev in v) n.addEventListener(ev, v[ev]); }
        else if (k === 'hidden') n.hidden = !!v;
        else if (k === 'disabled') n.disabled = !!v;
        else if (k === 'checked') n.checked = !!v;
        else if (k === 'value') n.value = v;
        else n.setAttribute(k, v === true ? '' : String(v));
      }
    }
    (kids || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }
  function clear(n) { while (n && n.firstChild) n.removeChild(n.firstChild); return n; }
  // "10:00 AM" never breaks across two lines.
  function keepTime(t) { return String(t).replace(/(\d) ([AP]M)/g, '$1\u00a0$2'); }
  function money(cents) { return C.formatUsd(Math.max(0, Math.round(Number(cents) || 0))); }
  function store(kind) {
    try { return kind === 'local' ? window.localStorage : window.sessionStorage; } catch (e) { return null; }
  }
  function readJson(kind, key) {
    try { var s = store(kind); var v = s && s.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function writeJson(kind, key, value) {
    try { var s = store(kind); if (!s) return; if (value === null) s.removeItem(key); else s.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: this visit only */ }
  }
  function reduceMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function reveal(node, focusNode) {
    if (!node) return;
    try { node.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); } catch (e) { /* old browser */ }
    if (focusNode) { focusNode.setAttribute('tabindex', '-1'); try { focusNode.focus({ preventScroll: true }); } catch (e) { focusNode.focus(); } }
  }
  // The first thing to put right: on the screen, with the keyboard on it.
  function keepInView(node, only) {
    if (!node) return;
    if (!only) { try { node.focus({ preventScroll: true }); } catch (e) { node.focus(); } }
    try { node.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' }); } catch (e) { /* old browser */ }
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ---------------------------------------------------------------------
  // Words the web shows for each reply code (the web contract, section 5:
  // errors are mapped by code, never by message text).
  // ---------------------------------------------------------------------
  var ERROR_WORDS = {
    network: "We couldn't reach BookNStyle. Check your connection and try again.",
    rate_limited: 'Too many tries for now. Please wait a few minutes and try again.',
    too_many: 'Too many tries for now. Please wait a few minutes and try again.',
    signed_out: 'Please enter your email again to keep going.',
    code_invalid: "That code isn't right. Check the newest email from BookNStyle and try again.",
    code_wrong: "That code isn't right. Check the newest email from BookNStyle and try again.",
    code_expired: 'That code has expired. Tap Send a new code.',
    code_locked: 'Too many tries with that code. Tap Send a new code.',
    bot_check: "We couldn't confirm this browser. Please try again.",
    slot_taken: 'Sorry, that time was just taken. Please pick another time.',
    time_passed: 'That time has passed. Please pick another time.',
    policy_changed: 'The policies just changed. Please read them again and check the box.',
    policy_ack_invalid: 'The policies just changed. Please read them again and check the box.',
    shop_needs_update: 'This page needs a refresh. Please reload it and try again.',
    not_enabled: "Booking on the web isn't available for this page right now. Download the app to book.",
    web_booking_off: "Booking on the web isn't available for this page right now. Download the app to book.",
    not_bookable: 'This service is no longer available. Please pick another one.',
    booking_refused: "This time can't be booked. Please pick another time.",
    state_closed: "BookNStyle isn't taking bookings in this state yet.",
    category_hidden: "These bookings aren't offered on BookNStyle in this state yet.",
    booking_limit: "Your account can't make new bookings right now. Please contact support@booknstyle.com.",
    open_checkouts: 'You have another booking waiting for payment. Finish or cancel it first.',
    declined: 'Your card was declined. You have not been charged. Please try another card.',
    wallet_card: 'Please use a card typed in here. Cards from Apple Pay or Google Pay can\'t hold your booking yet.',
    not_a_card: 'Please use a credit or debit card.',
    banned_card: "This card can't be used on BookNStyle. You haven't been charged.",
    card_not_yours: 'Please choose one of your own cards.',
    shop_card_refused: "This shop couldn't accept that card. Please try another card.",
    needs_bank_check: 'Your bank needs to confirm this payment. Please try again.',
    bank_check_failed: "Your bank didn't confirm this payment. You haven't been charged. Please try again.",
    // A payment our server says never started, once its time is let go.
    not_started: "Your payment didn't start, so nothing was charged. Please book again.",
    // The sign-in ended while a payment was under way: asked again before anything can be booked.
    sign_in_to_settle: "We're checking your payment. Sign in again to see your booking.",
    terms_changed: 'Our Terms were just updated. Please reload this page and try again.',
    // A new card for a booking: nothing is paid there, so never a word about a payment.
    card_check_failed: "Your bank didn't confirm this card, so it wasn't saved. Please try again or use another card.",
    card_checking: "We're still saving your card. Reload this page in a moment to see which card this booking has.",
    bank_check_cancelled: "Payment cancelled, so this booking isn't confirmed. Any hold on your card for it is let go.",
    card_incomplete: 'Please finish your card details.',
    released: 'That time was released before your payment finished. Please book again.',
    closed: 'This booking is no longer open. Please book again.',
    expired_refunded: 'This booking is no longer open. Anything charged has been refunded. Please book again.',
    already_paid: "This booking is already paid. Your confirmation email has the details.",
    not_open: 'This booking is no longer waiting for payment. Check your email before you book again.',
    amount_changed: 'The amounts just changed. Please check them below and book again.',
    service_changed: 'This service just changed. Nothing was charged. Please check it and book again.',
    seller_not_ready: "This pro can't take card payments right now. Please try again later.",
    try_again: "We couldn't finish that just now. Please try again in a moment.",
    server_error: 'Something went wrong. Please try again.',
    not_web_booking: 'Please book again on this page.',
    forbidden: 'This booking belongs to another account. Sign in with the email you booked with.',
    not_found: "We couldn't find that booking.",
    open_in_app: 'Please open this booking in the BookNStyle app.',
    // Said over the times: the place picked before is no longer one of the pro's.
    place_changed: 'The place for this booking changed. Please pick a time again.',
    // The pro takes payment in person right now, and that one line was missing from the policies read first.
    in_person_words: 'You pay this pro with cash at the appointment. Please read the policies once more and check the box.',
    outside_hours: "That time is outside your pro's hours. Please pick another time.",
    reschedule_refused: "This booking can't move to that time. Please check the reschedule policy, or message your pro in the app.",
    // The page doesn't know how a payment ended (the connection dropped, say):
    // the server finishes it, so the time is never let go from here.
    checking: "We're still checking your payment. Please don't book again yet. If it went through, your confirmation email is on its way. If it didn't, the time is let go within 15 minutes and anything charged is refunded.",
    // Refusals newer than December (225, 230, 297, 351 to 369 and 375).
    times_failed: "We couldn't load the open times. Check your connection and try again.",
    details_needed: 'We need a few more details before you book.',
    pay_choice_changed: 'This pro just changed how they take payment. Nothing was charged. Please check the details below and book again.',
    book_in_app: 'This booking is paid with cash at the appointment right now, so it is made in the app. Nothing was charged.',
    tax_in_app: 'This booking includes New York City sales tax, so it is made in the app for now. Nothing was charged.',
    tax_changed: 'The sales tax for this booking just changed. Nothing was charged. Please check the new total and book again.',
    in_progress: 'Your payment is already going through. Please wait a moment.',
    pro_away: 'This pro is away then. Please pick another time.',
    medical_service: "This service can't be booked on BookNStyle.",
    skin_service_not_bookable: "This service can't be booked in this state right now. Please pick another one.",
    injectables_closed: "This service can't be booked right now. Please pick another one.",
    credential_pending: "This pro can't take bookings for this service yet. Please pick another one.",
    state_coming_soon: "BookNStyle isn't open in this state yet.",
    state_unknown: "This pro's page isn't ready for bookings yet. Please try again later.",
    own_business_paused: 'This pro takes bookings through their shop right now.',
    booking_consent_required: 'This service needs one more OK from you, and that step is in the app. Nothing was charged.',
    plan_inactive: "This pro isn't taking new bookings right now.",
    not_taking_bookings: "This pro isn't taking new bookings right now.",
    cards_off: "This pro can't take card payments right now, so this service can't be booked yet.",
    blocked: "You can't book this pro.",
    client_dispute_open: C.bookingBlockMessage('dispute_open'),
    client_restricted: C.bookingBlockMessage('restricted'),
    prices_need_update: 'The prices just changed. Please check them and book again.',
    intake_visit_started: C.INTAKE_LOCKED.started,
    policy_ack_required: 'Please check the box to agree to the policies, then book again.',
    offer_not_waiting: 'This booking is no longer waiting for you.',
    account_closed: 'This account is closed. Please email support@booknstyle.com.',
    account_limited: "This account can't book right now. Please email support@booknstyle.com.",
    finish_in_app: 'Please open the BookNStyle app once to finish your account, then book here.',
    deposit_in_app: 'This service takes a deposit, so it is booked in the app for now.',
    not_updatable: "This booking's card can't be changed right now.",
    mismatch: "This card doesn't match this booking. Please try again.",
    offer_not_yours: 'This booking was sent to someone else.',
    // A new client with no code (379), and where the page moves to the emailed code instead.
    bad_email: 'Please check your email address.',
    bad_phone: 'Please enter a US phone number with 10 digits.',
    needs_code: 'This email already has a BookNStyle account. Enter the 6-digit code we just emailed you to finish booking. Everything you typed is still here.',
    guest_off: 'Please confirm your email to finish booking. We just emailed you a 6-digit code. Everything you typed is still here.',
    account_refused: "We can't book with these details. If you have a BookNStyle account, confirm its email with a code below. For help, email support@booknstyle.com.",
    use_code: 'To go on, confirm the email of your account with a code below. Your time and details are still here.',
    code_first: 'Enter the code we emailed you first.',
    credit_found: 'Good news: your booking credit covers the booking fee. Please check the details below and book again.',
    id_photo_failed: "We couldn't add that photo. Please try another.",
    // The review after the visit, on /visit/ (web-booking-review). The app's own words.
    objectionable_content: 'Please remove offensive language and try again.',
    rating_needed: 'Tap a star from 1 to 5.',
    review_too_long: 'Please keep your review under 1,000 characters.',
    not_yet: 'You can leave a review after your visit.',
    review_held: 'You can rate this visit 3 days after your appointment.',
    already_reviewed: "You've already reviewed this visit. Thank you.",
    generic: 'Something went wrong. Please try again.'
  };
  // Refusals whose way on is the app: a "Download the app" link shows under them.
  var IN_THE_APP = { finish_in_app: 1, deposit_in_app: 1, service_in_app: 1, book_in_app: 1, tax_in_app: 1, booking_consent_required: 1, web_booking_off: 1, not_enabled: 1 };
  // The server's answers to 'pay' itself that are a plain no before anything
  // reached the card (web-booking-pay, web_service_problem 378). They count
  // only as the answer to that one request: the same code from a later
  // question ('resume') says nothing about the payment already sent. A
  // sign-in that ended is never here (outcomeOf).
  var NO_CHARGE = {
    bot_check: 1, too_many: 1, rate_limited: 1, bad_request: 1, time_passed: 1, not_web_booking: 1, state_closed: 1,
    amount_changed: 1, tax_changed: 1, tax_in_app: 1, seller_not_ready: 1, card_not_yours: 1, card_incomplete: 1, not_found: 1, not_started: 1,
    pro_not_open: 1, service_in_app: 1, bad_place: 1, not_bookable: 1, web_booking_off: 1, deposit_in_app: 1, pro_away: 1, cards_off: 1,
    state_unknown: 1, state_coming_soon: 1, category_hidden: 1, credential_pending: 1
  };
  function refused(res) { return !!res && res.status >= 400 && res.status < 500; }
  function words(code) { return ERROR_WORDS[code] || ERROR_WORDS.generic; }
  // A refusal this page has no words for yet: the server's own sentence, which
  // is written for clients (the same one the app shows), else the plain words.
  function wordsFor(res) {
    var code = codeOf(res);
    if (ERROR_WORDS[code] && code !== 'generic' && code !== 'booking_refused') return ERROR_WORDS[code];
    var m = res && res.data && res.data.message;
    return typeof m === 'string' && m.trim().length > 7 && m.length <= 300 ? m.trim() : words(code);
  }
  // The app's own steps (reschedule-booking, create-support-ticket) answer a
  // refusal with a sentence for the client in `error`: that sentence, or ''.
  function sentenceOf(res) {
    var d = (refused(res) && res.data) || {};
    var m = [d.message, d.error].filter(function (x) { return typeof x === 'string' && /\S\s+\S/.test(x) && x.trim().length > 7 && x.length <= 300; })[0];
    return m ? m.trim() : '';
  }
  // The reply's code: our functions' own code, the database's hint (P0001),
  // or the HTTP status.
  function codeOf(res) {
    if (!res) return 'network';
    var d = res.data || {};
    var c = typeof d.code === 'string' ? d.code : typeof d.error === 'string' && /^[a-z_]{2,40}$/.test(d.error) ? d.error
      : typeof d.error_code === 'string' ? d.error_code : typeof d.hint === 'string' ? d.hint : '';
    if (c) return c;
    if (res.status === 0) return 'network';
    if (res.status === 401) return 'signed_out';
    if (res.status === 429) return 'rate_limited';
    if (res.status === 409) return 'slot_taken';
    return 'generic';
  }

  // ---------------------------------------------------------------------
  // Session: the client's sign-in, kept in this browser (Privacy: web
  // sign-in storage). Refreshed with Supabase's refresh step when it is
  // about to end.
  // ---------------------------------------------------------------------
  var session = readJson('local', SESSION_KEY);
  function freshId(s) { return s ? String(s.user_id || s.email || '') : ''; }
  // True only for a sign-in made by code in this tab (this visit).
  function sessionIsFresh() { return !!(session && freshId(session) && readJson('session', FRESH_KEY) === freshId(session)); }
  var lastEmail = '';     // whose sign-in just ended, to fill in the email step
  var passwordOff = false; // this code turned off an old password nobody had proven (web-signin-code)
  function setSession(s) {
    if (session && session.email) lastEmail = session.email;
    if (!s) passwordOff = false;
    session = s && s.access_token ? {
      access_token: s.access_token,
      refresh_token: s.refresh_token || null,
      expires_at: Number(s.expires_at) || Math.floor(Date.now() / 1000) + (Number(s.expires_in) || 3600),
      email: s.email || (s.user && s.user.email) || null,
      user_id: s.user_id || (s.user && s.user.id) || null
    } : null;
    writeJson('local', SESSION_KEY, session);
    if (!session) writeJson('session', FRESH_KEY, null);
    C.configureWebSupabase({ token: session ? session.access_token : null });
  }
  // "Not you?": forget the sign-in here at once, so the caller asks for an
  // email again right away, and end it on the server too (its refresh token
  // stops working). Nobody waits for that answer: a late one never touches
  // what the next person types, or their own sign-in.
  function signOut() {
    var was = session;
    setSession(null);
    lastEmail = '';
    writeJson('session', NEWCARD_KEY, null);
    // One that ran out needs a new key before the server lets it end it.
    if (was) (was.expires_at - 60 > Date.now() / 1000 ? Promise.resolve(was) : was.refresh_token ? newKeys(was) : Promise.resolve(null)).then(function (s) {
      if (!s || !s.access_token) return null;
      return fetch(SUPABASE_URL + '/auth/v1/logout?scope=local', {
        method: 'POST', keepalive: true,
        headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token }
      });
    }).catch(function () {});
    return Promise.resolve();
  }
  // "Booking as rae@example.com  Not you?"
  function whoLine(lead, onOut) {
    var email = session && session.email;
    var out = el('button', { type: 'button', class: 'bk-link bk-notyou', text: 'Not you?' });
    out.addEventListener('click', function () {
      out.disabled = true;
      signOut().then(onOut);
    });
    var line = el('p', { class: 'bk-who' }, [el('span', {}, [lead + ' ', email ? el('strong', { text: email }) : 'this saved sign-in']), out]);
    if (!passwordOff) return line;
    var both = document.createDocumentFragment();
    both.appendChild(line);
    both.appendChild(el('p', { class: 'bk-note bk-password-off', text: 'To keep your account safe, we turned off its old password. To use a password in the app, tap Forgot password? there.' }));
    return both;
  }
  if (session) C.configureWebSupabase({ token: session.access_token });

  // One refresh at a time. Only the server's own no ends the sign-in: with no
  // answer (offline, a server fault) it stays, and the call itself says so.
  var refreshing = null; // { who: the sign-in, keys: its new ones, on their way }
  function newKeys(who) {
    if (refreshing && refreshing.who === who) return refreshing.keys;
    var mine = refreshing = { who: who };
    mine.keys = fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: who.refresh_token })
    }).then(function (r) {
      if (!r.ok) return r.status >= 500 || r.status === 429 ? 'wait' : null;
      return r.json();
    }).catch(function () { return 'wait'; }).then(function (s) {
      if (refreshing === mine) refreshing = null;
      return s;
    });
    return mine.keys;
  }
  function refreshIfNeeded() {
    if (!session) return Promise.resolve(null);
    if (session.expires_at - 60 > Date.now() / 1000) return Promise.resolve(session);
    if (!session.refresh_token) { setSession(null); return Promise.resolve(null); }
    var was = session;
    return newKeys(was).then(function (s) {
      // Already kept by another call, or "Not you?" ended that sign-in meanwhile: never brought back.
      if (s === 'wait' || session !== was) return session;
      if (s && s.access_token) { setSession({ access_token: s.access_token, refresh_token: s.refresh_token, expires_in: s.expires_in, expires_at: s.expires_at, user: s.user, email: session && session.email }); return session; }
      setSession(null);
      return null;
    });
  }

  // ---------------------------------------------------------------------
  // The server (one place, so the contract can't drift)
  // ---------------------------------------------------------------------
  // opts.auth: the client's sign-in is needed. opts.known: sent when there is
  // one, but anyone may ask, so an ended sign-in never stops the question.
  function call(name, body, opts) {
    opts = opts || {};
    var token = KEY;
    var go = function () {
      token = (opts.auth || opts.known) && session ? session.access_token : KEY;
      return fetch(FN + name, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      }).then(function (r) {
        return r.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
          return { ok: r.ok, status: r.status, data: data };
        });
      }).catch(function () { return { ok: false, status: 0, data: null }; }); // cut off on its way is no answer too
    };
    return (opts.auth || opts.known ? refreshIfNeeded() : Promise.resolve(null)).then(function () {
      if (opts.auth && !session) return { ok: false, status: 401, data: { code: 'signed_out' } };
      return go().then(function (res) {
        // The sign-in it was asked with ended. One made since, by the next person, stays.
        var same = session && session.access_token === token;
        if (res.status === 401 && same) setSession(null);
        if (res.status === 401 && opts.known && token !== KEY) return go();
        return res;
      });
    });
  }

  // The server's web functions; every name and shape: scripts/web-booking/CONTRACT.md.
  function rpc(name, args) {
    return refreshIfNeeded().then(function (s) {
      if (!s) return { ok: false, status: 401, data: { code: 'signed_out' } };
      return fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      }).then(function (r) {
        return r.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
          return { ok: r.ok, status: r.status, data: data };
        });
      }).catch(function () { return { ok: false, status: 0, data: null }; });
    });
  }
  var API = {
    handle: '', // the page's handle, for the counts
    // web-booking-read: the page's reads
    context: function (q) { q = q || {}; return call('web-booking-read', { action: 'context', handle: q.handle || null, shop_handle: q.shopHandle || null, pro_handle: q.proHandle || null }, { known: true }); },
    me: function (q) {
      if (q.offer) q = { handle: null, offer: q.offer };
      // Saved typed cards come from the web payment function (server change 4).
      return Promise.all([
        call('web-booking-read', { action: 'me', handle: q.handle || null, shop_handle: q.shopHandle || null, pro_handle: q.proHandle || null, offer: q.offer || null }, { auth: true }),
        call('web-booking-pay', { action: 'cards' }, { auth: true })
      ]).then(function (r) {
        var me = r[0];
        if (me.ok && me.data && r[1].ok && r[1].data && Array.isArray(r[1].data.cards)) me.data.saved_cards = r[1].data.cards;
        return me;
      });
    },
    booking: function (id) { return call('web-booking-read', { action: 'booking', appointment_id: id }, { auth: true }); },
    // web-booking-create: the server's words for a service, then the booking (server changes 2, 8, 9)
    // ask: { payment_choice, location_id, start_at }, so the words carry the way to pay and that visit's sales tax.
    // ask.privacy_words: the words that also name the Privacy Policy (389); a server that doesn't know them gives the ones before.
    // ask.clean_words (394): the calm screen's one short line; ask.guest_words: the one a new client ticked, with the 18 or older part.
    words: function (serviceId, ask) { return call('web-booking-create', Object.assign({ action: 'words', service_id: serviceId }, ask || {}), { auth: true }); },
    create: function (b) { return call('web-booking-create', Object.assign({ action: 'book' }, b), { auth: true }); },
    // A booking whose payment failed is let go at once, and only by the payment
    // function: it lets any held money go first, then the time (027), and it
    // answers 'confirmed' when the booking turned out to be paid. No answer:
    // the server lets the time go on its own.
    release: function (id) { return call('web-booking-pay', { action: 'abandon', appointment_id: id }, { auth: true }); },
    // Is web booking open for this link's pro? A plain yes or no, never whose
    // link it is (378 web_booking_link_open). Rejects when nobody answered.
    offerOpen: function (token) {
      return C.db.rpc('web_booking_link_open', { p_offer: token, p_booking: null }).then(function (r) { if (r.error) throw r.error; return r.data === true; });
    },
    // A booking the client's pro made for them (295): the app's own reads and
    // its own "Not for me"; the confirm goes through the web function.
    offer: function (token) { return rpc('get_pro_added_offer', { p_token: token }); },
    offerDecline: function (token) { return rpc('decline_pro_added_visit', { p_token: token }); },
    offerWords: function (token, choice, privacy, clean) { return call('web-booking-create', Object.assign({ action: 'offer_words', token: token, payment_choice: choice || null }, privacy ? { privacy_words: true } : {}, clean ? { clean_words: true } : {}), { auth: true }); },
    offerConfirm: function (b) { return call('web-booking-create', Object.assign({ action: 'offer_confirm' }, b), { auth: true }); },
    // web-booking-cancel: by policy; the server sends the pro's notice (server change 7)
    cancel: function (id) { return call('web-booking-cancel', { appointment_id: id }, { auth: true }); },
    // web-booking-pay: the web payment function (server changes 3, 4, 12)
    pay: function (b) { return call('web-booking-pay', Object.assign({ action: 'pay' }, b), { auth: true }); },
    confirm: function (id) { return call('web-booking-pay', { action: 'resume', appointment_id: id }, { auth: true }); },
    // The server's own amounts for a booking it just made (what the card field is set up for).
    summary: function (id) { return call('web-booking-pay', { action: 'summary', appointment_id: id }, { auth: true }); },
    // A new card for a booking: its own answer, and its own step after the
    // bank's check, which says 'saved' only when that card was saved.
    updateCard: function (b) { return call('web-booking-pay', Object.assign({ action: 'update_card' }, b), { auth: true }); },
    updateCardResume: function (id) { return call('web-booking-pay', { action: 'update_card_resume', appointment_id: id }, { auth: true }); },
    // The service-price hold right after a card booking, as the app does
    // (lib/payments.ts secureServiceHold); the server places it only inside 48
    // hours. bank_check: the client is here, so a bank's check can run now.
    secureHold: function (id) { return call('stripe-secure-holds', { appointment_id: id, bank_check: true }, { auth: true }); },
    // /pay-return/ without this tab's note of the booking: which booking a
    // payment or card setup belongs to (the client's own only).
    find: function (intentId) {
      var body = { action: 'find' };
      body[/^seti_/.test(intentId) ? 'setup_intent' : 'payment_intent'] = intentId;
      return call('web-booking-pay', body, { auth: true });
    },
    // web-signin-code: our own email codes (server change 11)
    sendCode: function (email, token) { return call('web-signin-code', { action: 'send', mode: 'web', email: email, turnstile_token: token || null }); },
    verifyCode: function (email, code) { return call('web-signin-code', { action: 'verify', mode: 'web', email: email, code: code }); },
    // A new client with no code (379): their details once, on Book.
    guest: function (b) { return call('web-signin-code', Object.assign({ action: 'guest' }, b)); },
    saveProfile: function (b) { return call('web-signin-code', Object.assign({ action: 'details' }, b), { auth: true }); },
    // The app's own server steps, unchanged: the one free reschedule and Report a problem.
    reschedule: function (id, startIso) { return call('reschedule-booking', { appointment_id: id, new_start_at: startIso }, { auth: true }); },
    report: function (b) { return call('create-support-ticket', b, { auth: true }); },
    // The client's answer to the time their pro suggested: the same app step.
    answerTime: function (requestId, accept) { return call('reschedule-booking', { request_id: requestId, accept: accept }, { auth: true }); },
    // The review after the visit.
    review: function (id, rating, comments) { return call('web-booking-review', { action: 'review', appointment_id: id, rating: rating, comments: comments || null }, { auth: true }); },
    // Cookieless visit counts (server change 10). Never waits, never retries.
    count: function (event, extra) {
      try {
        var body = JSON.stringify(Object.assign({ event: event, path: API.handle ? '/book/' + API.handle : '/' }, extra || {}));
        fetch(FN + 'web-visit', { method: 'POST', keepalive: true, headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: body }).catch(function () {});
      } catch (e) { /* counting never gets in the way */ }
    }
  };

  // ---------------------------------------------------------------------
  // Outside scripts, loaded only when needed: Stripe.js from Stripe, and
  // Cloudflare Turnstile (the bot check, almost always invisible).
  // ---------------------------------------------------------------------
  var loaded = {};
  function loadScript(src) {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { delete loaded[src]; reject(new Error('load')); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }
  var STRIPE_JS = 'https://js.stripe.com/v3/';
  var TURNSTILE_JS = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  function stripeReady() { return loadScript(STRIPE_JS).then(function () { return window.Stripe; }); }

  var stripes = {};
  function stripeFor(pk, account) {
    var key = (account || '') + '|' + pk;
    if (!stripes[key]) stripes[key] = account ? window.Stripe(pk, { stripeAccount: account }) : window.Stripe(pk);
    return stripes[key];
  }

  // One Turnstile widget per page, asked for a fresh token each time.
  var turnstileBox = null;
  var turnstileId = null;
  // `action` names the step (signin, book, pay); the server checks it, so a
  // token made for one step never opens another.
  function turnstileToken(siteKey, action) {
    if (!siteKey) return Promise.resolve(null);
    return loadScript(TURNSTILE_JS).then(function () {
      return new Promise(function (resolve) {
        var done = false;
        var finish = function (t) { if (!done) { done = true; resolve(t || null); } };
        if (!turnstileBox) {
          turnstileBox = el('div', { class: 'bk-turnstile', 'aria-hidden': 'false' });
          document.body.appendChild(turnstileBox);
        }
        var limit = setTimeout(function () { finish(null); }, 20000);
        try {
          if (turnstileId !== null) window.turnstile.remove(turnstileId);
          turnstileId = window.turnstile.render(turnstileBox, {
            sitekey: siteKey,
            action: action,
            appearance: 'interaction-only',
            callback: finish,
            'error-callback': function () { finish(null); },
            'expired-callback': function () { finish(null); },
            // It asks for a tap: the client gets as long as they need.
            'before-interactive-callback': function () { clearTimeout(limit); }
          });
        } catch (e) { finish(null); }
      });
    }, function () { return null; });
  }

  // ---------------------------------------------------------------------
  // Sign-in by email code (section 7). Used by booking and by /visit/.
  // opts: { container, siteKey (or a function answering it), onSignedIn(info), heading, onChange(email), saved }
  // On the booking card, in place of the new client form, also: why (the reason, at the top), sent (the server
  // already emailed the code), send (ask for one at once), verifyLabel, onOther (Use another email goes back to the form).
  // ---------------------------------------------------------------------
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // What a copied number, code or email can carry that nobody sees: direction marks, zero width signs, soft hyphens.
  function unseen(v) { return String(v || '').replace(/[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, ''); }
  function signInCard(opts) {
    var box = clear(opts.container);
    var saved = opts.saved || {};
    var h = el('h2', { class: 'bk-h', text: opts.heading || 'Your details' });
    var lead = el('p', { class: 'bk-lead', text: 'Enter your email and we\'ll send you a 6-digit code. No password needed.' });
    var emailIn = el('input', { id: 'bk-email', class: 'bk-input', type: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', required: true, value: saved.email || '' });
    var emailLabel = el('label', { class: 'bk-label', for: 'bk-email', text: 'Email' });
    var sendBtn = el('button', { type: 'button', class: 'btn btn--gold btn--block bk-send', text: 'Send my code' });
    var emailErr = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var emailStep = el('div', { class: 'bk-step' }, [emailLabel, emailIn, emailErr, sendBtn]);

    var codeIn = el('input', { id: 'bk-code', class: 'bk-input bk-code', type: 'text', name: 'one-time-code', autocomplete: 'one-time-code', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '6', 'aria-describedby': 'bk-code-help' });
    var codeLabel = el('label', { class: 'bk-label', for: 'bk-code', text: '6-digit code' });
    var codeHelp = el('p', { id: 'bk-code-help', class: 'bk-help' });
    var codeErr = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var verifyLabel = opts.verifyLabel || 'Continue';
    var verifyBtn = el('button', { type: 'button', class: 'btn btn--gold btn--block bk-verify', text: verifyLabel });
    var resendBtn = el('button', { type: 'button', class: 'bk-link', text: 'Send a new code', disabled: true });
    var otherBtn = el('button', { type: 'button', class: 'bk-link', text: 'Use another email' });
    var codeStep = el('div', { class: 'bk-step', hidden: true }, [codeHelp, codeLabel, codeIn, codeErr, verifyBtn, el('div', { class: 'bk-links' }, [resendBtn, otherBtn])]);

    box.appendChild(h);
    if (opts.why) box.appendChild(el('p', { class: 'bk-notice bk-why', role: 'alert', text: opts.why }));
    box.appendChild(lead);
    box.appendChild(emailStep);
    box.appendChild(codeStep);

    var email = saved.email || '';
    var resendTimer = null;
    function showErr(p, res) { p.textContent = wordsFor(res); p.hidden = false; }
    function startResendClock() {
      resendBtn.disabled = true;
      var left = 30;
      resendBtn.textContent = 'Send a new code in ' + left + 's';
      clearInterval(resendTimer);
      resendTimer = setInterval(function () {
        left -= 1;
        if (left <= 0) { clearInterval(resendTimer); resendBtn.disabled = false; resendBtn.textContent = 'Send a new code'; }
        else resendBtn.textContent = 'Send a new code in ' + left + 's';
      }, 1000);
    }
    function send() {
      emailErr.hidden = true;
      var value = unseen(emailIn.value).trim().toLowerCase();
      if (!EMAIL.test(value)) { emailErr.textContent = 'Please enter a valid email.'; emailErr.hidden = false; emailIn.focus(); return; }
      sendBtn.disabled = true;
      sendBtn.textContent = 'Sending';
      resendBtn.disabled = true;
      API.count('code_sent');
      // siteKey: the key, or a function that answers it (/visit/ reads it from the server).
      Promise.resolve(typeof opts.siteKey === 'function' ? opts.siteKey() : opts.siteKey).then(function (k) { return turnstileToken(k, 'signin'); }, function () { return null; }).then(function (t) { return API.sendCode(value, t); }).then(function (res) {
        sendBtn.disabled = false;
        sendBtn.textContent = 'Send my code';
        if (!res.ok) { resendBtn.disabled = codeStep.hidden; showErr(codeStep.hidden ? emailErr : codeErr, res); return; }
        email = value;
        if (opts.onChange) opts.onChange(email, 'code');
        codeSent();
      });
    }
    function codeSent() {
      // The same answer for every email (section 7): it never says whether an account exists.
      codeHelp.textContent = 'We sent a code to ' + email + '. It works for 10 minutes. Check your inbox, then come back here.';
      emailStep.hidden = true;
      lead.hidden = true;
      codeStep.hidden = false;
      codeIn.value = '';
      startResendClock();
      codeIn.focus({ preventScroll: true });
    }
    function verify() {
      codeErr.hidden = true;
      var code = codeIn.value.replace(/\D/g, '');
      if (code.length !== 6) { codeErr.textContent = 'Please enter the 6 digits from the email.'; codeErr.hidden = false; codeIn.focus(); return; }
      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Checking';
      API.verifyCode(email, code).then(function (res) {
        verifyBtn.disabled = false;
        verifyBtn.textContent = verifyLabel;
        if (!res.ok || !res.data || !res.data.session) { showErr(codeErr, res); codeIn.select(); return; }
        API.count('code_entered');
        var s = res.data.session;
        s.email = email;
        setSession(s);
        writeJson('session', FRESH_KEY, freshId(session));
        passwordOff = s.password_off === true;
        clearInterval(resendTimer);
        opts.onSignedIn({ email: email, newAccount: !!(res.data.new_account || s.needs_details) });
      });
    }
    sendBtn.addEventListener('click', send);
    emailIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    emailIn.addEventListener('input', function () { if (opts.onChange) opts.onChange(emailIn.value.trim(), 'email'); });
    verifyBtn.addEventListener('click', verify);
    // A pasted or offered code is used at once.
    codeIn.addEventListener('input', function () {
      var digits = codeIn.value.replace(/\D/g, '').slice(0, 6);
      if (digits !== codeIn.value) codeIn.value = digits;
      if (digits.length === 6) verify();
    });
    // Copied with a space or a sign nobody sees: the field takes 6 characters, so its last digit would be cut off.
    codeIn.addEventListener('paste', function (e) {
      var digits = String((e.clipboardData && e.clipboardData.getData('text')) || '').replace(/\D/g, '');
      if (digits.length !== 6) return;
      e.preventDefault();
      codeIn.value = digits;
      verify();
    });
    codeIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); verify(); } });
    resendBtn.addEventListener('click', send);
    otherBtn.addEventListener('click', function () {
      if (opts.onOther) { clearInterval(resendTimer); opts.onOther(); return; }
      codeStep.hidden = true;
      emailStep.hidden = false;
      lead.hidden = false;
      clearInterval(resendTimer);
      if (opts.onChange) opts.onChange(emailIn.value.trim(), 'email');
      emailIn.focus();
    });
    // Back after a reload while waiting for the code (Instagram's browser
    // may reload the page when the client switches to Mail).
    if (saved.stage === 'code' && saved.email) {
      email = saved.email;
      codeHelp.textContent = 'We sent a code to ' + email + '. It works for 10 minutes. Check your inbox, then come back here.';
      emailStep.hidden = true;
      lead.hidden = true;
      codeStep.hidden = false;
      resendBtn.disabled = false;
    } else if (opts.sent && email) codeSent();
    else if (opts.send && email) send();
    return { focus: function () { var n = codeStep.hidden ? emailIn : codeIn; n.focus({ preventScroll: true }); return n; } };
  }

  // A brand new account: first name, last name, state and the 18+ box,
  // shown only after a correct code (section 2, step 3).
  // The Terms date a booking and a new account record: the server's, else the app's as built in.
  var termsVersion = C.LEGAL_LAST_UPDATED;
  function setTerms(ctx) { if (ctx && typeof ctx.terms_version === 'string' && ctx.terms_version) termsVersion = ctx.terms_version; }
  var TERMS_URL = 'https://legal.booknstyle.com/terms/';
  var PRIVACY_URL = 'https://legal.booknstyle.com/privacy/';
  // A client signed in already reads the words that also name the Privacy Policy, in the box and above Book (389), as in
  // the app. A guest, and an account made on this page, keep theirs: they read and agreed to it on their own line or card.
  // `me`: the server's 'me'. Never with an older core.js still in the browser's store.
  var newHere = null; // the email whose account was made here
  function wantsPrivacy(me) { return !!(session && me && me.guest !== true && !(newHere && session.email === newHere) && typeof C.withPrivacyWords === 'function'); }
  function hasPrivacy(ack) { return !!ack && / Privacy Policy\.$/.test(ack.label_text); }
  // The calm booking screen (394, owner approved Jan 1 2027): one box with one short line, the rest behind "Policies".
  // Only with a server that says it knows those words, and never with an older core.js still in the browser's store.
  function calmFor(ctx) { return !!ctx && ctx.clean_words === true && typeof C.withCleanWords === 'function'; }
  // Which words these are: 'guest' and 'client' for the calm screen, 'privacy' or 'plain' for the screen of before.
  function wordsKind(ack) { return !ack ? null : (C.cleanKind && C.cleanKind(ack.label_version)) || (hasPrivacy(ack) ? 'privacy' : 'plain'); }
  // What a new account agrees to (the server records the Terms date with it).
  var NEW_CLIENT_TERMS = 'By continuing, you agree to the BookNStyle Terms, which include an arbitration agreement, and confirm you have read the Privacy Policy.';
  // Text with some of its words as links, the words unchanged.
  function linkWords(node, text, links) {
    clear(node);
    var rest = String(text);
    Object.keys(links).forEach(function (w) {
      var at = rest.lastIndexOf(w);
      if (at < 0) return;
      node.appendChild(document.createTextNode(rest.slice(0, at)));
      node.appendChild(el('a', { href: links[w], target: '_blank', rel: 'noopener', text: w }));
      rest = rest.slice(at + w.length);
    });
    node.appendChild(document.createTextNode(rest));
    return node;
  }
  // have: what the client typed already ({ first, last, state }), never asked again.
  function newClientCard(container, onDone, have) {
    have = have || {};
    var box = clear(container);
    var first = el('input', { id: 'bk-first', class: 'bk-input', autocomplete: 'given-name', maxlength: '50', required: true, value: have.first || '' });
    var last = el('input', { id: 'bk-last', class: 'bk-input', autocomplete: 'family-name', maxlength: '50', required: true, value: have.last || '' });
    var state = el('select', { id: 'bk-state', class: 'bk-input', autocomplete: 'address-level1', required: true }, [el('option', { value: '', text: 'Choose your state' })]);
    C.US_STATES.forEach(function (s) { state.appendChild(el('option', { value: s[0], text: s[1] })); });
    if (have.state) state.value = have.state;
    var age = el('input', { id: 'bk-age', type: 'checkbox', class: 'bk-check-input' });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var btn = el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Continue' });
    box.appendChild(el('h2', { class: 'bk-h', text: 'Welcome to BookNStyle' }));
    box.appendChild(el('p', { class: 'bk-note', text: C.NEW_ACCOUNT_NOTE }));
    box.appendChild(el('div', { class: 'bk-row2' }, [
      el('div', {}, [el('label', { class: 'bk-label', for: 'bk-first', text: 'First name' }), first]),
      el('div', {}, [el('label', { class: 'bk-label', for: 'bk-last', text: 'Last name' }), last])
    ]));
    box.appendChild(el('label', { class: 'bk-label', for: 'bk-state', text: 'State you live in' }));
    box.appendChild(state);
    box.appendChild(el('label', { class: 'bk-check', for: 'bk-age' }, [age, el('span', {}, [el('strong', { text: C.AGE_LABEL }), linkWords(el('span', { class: 'bk-help' }), C.AGE_HELPER, { 'Terms of Service': TERMS_URL })])]));
    box.appendChild(linkWords(el('p', { class: 'bk-consent-line bk-terms-line' }), NEW_CLIENT_TERMS, { 'BookNStyle Terms': TERMS_URL, 'Privacy Policy': PRIVACY_URL }));
    box.appendChild(err);
    box.appendChild(btn);
    btn.addEventListener('click', function () {
      err.hidden = true;
      if (!first.value.trim() || !last.value.trim()) { err.textContent = 'Please enter your first and last name.'; err.hidden = false; return; }
      var wrong = nameProblem(first.value, 'first') ? first : nameProblem(last.value, 'last') ? last : null;
      if (wrong) { err.textContent = nameProblem(wrong.value, wrong === first ? 'first' : 'last'); err.hidden = false; wrong.focus(); return; }
      if (!state.value) { err.textContent = 'Please choose your state.'; err.hidden = false; state.focus(); return; }
      if (!age.checked) { err.textContent = C.AGE_MISSING; err.hidden = false; age.focus(); return; }
      btn.disabled = true;
      btn.textContent = 'Saving';
      API.saveProfile({ first_name: first.value.trim(), last_name: last.value.trim(), state: state.value, adult: true, terms_version: termsVersion }).then(function (res) {
        btn.disabled = false;
        btn.textContent = 'Continue';
        // The sign-in ended here: onDone asks for the email again.
        if (!res.ok && !(codeOf(res) === 'signed_out' && !session)) { err.textContent = codeOf(res) === 'policy_ack_invalid' ? words('terms_changed') : wordsFor(res); err.hidden = false; return; }
        newHere = session && session.email;
        onDone();
      });
    });
    first.focus();
  }

  // ---------------------------------------------------------------------
  // A new client with no code (379, the owner's ask of Dec 30 2026): one short
  // form on the booking card. Sent once, on Book (API.guest).
  // ---------------------------------------------------------------------
  // The server's own rule (_shared/webGuest.ts usPhone): "(518) 555-0123", or null. Contacts and other pages
  // write a number with other dashes and with marks nobody sees: every dash is "-" here, and the marks go.
  function usPhone(v) {
    if (typeof v !== 'string') return null;
    v = unseen(v).replace(/[\u00A0\u202F\u2007]/g, ' ').replace(/[\u058A\u05BE\u1806\u2010-\u2015\u2043\u207B\u208B\u2212\u2E3A\u2E3B\u301C\u3030\u30FC\uFE31\uFE32\uFE58\uFE63\uFF0D]/g, '-');
    if (v.length > 40 || !/^[\d\s().+-]+$/.test(v)) return null;
    var d = v.replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d) || /^.11/.test(d)) return null;
    return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
  }
  // The server's own rule for a name (_shared/signinCode.ts cleanName): 1 to 50 characters, a letter in it, none of these signs.
  var NAME_SIGNS = /[<>{}\[\]\\/@:;]|https?/i;
  var LETTER = (function () { try { return new RegExp('\\p{L}', 'u'); } catch (e) { return /[A-Za-z\u00C0-\uFFFF]/; } })();
  function nameProblem(v, which) {
    v = String(v || '').replace(/\s+/g, ' ').trim();
    if (!v) return 'Please enter your ' + which + ' name.';
    return v.length <= 50 && LETTER.test(v) && !NAME_SIGNS.test(v) ? '' : 'Please enter your ' + which + ' name using letters.';
  }
  var GUEST_TERMS = NEW_CLIENT_TERMS.replace('By continuing,', 'By booking,');
  // o: { typed (kept by the caller: first, last, email, phone, state, age), onType(), onCode(), calm }
  // calm: 18 or older is part of the one box over Book, which keeps typed.age.
  function guestForm(o) {
    var typed = o.typed;
    var fields = {};
    function field(name, label, input, help) {
      var err = el('p', { id: input.id + '-err', class: 'bk-err bk-field-err', role: 'alert', hidden: true });
      var helpId = help ? input.id + '-help' : '';
      if (helpId) input.setAttribute('aria-describedby', helpId);
      var f = fields[name] = { input: input, err: err, helpId: helpId };
      var put = function () { typed[name] = input.type === 'checkbox' ? input.checked : name === 'email' ? unseen(input.value) : input.value; if (!err.hidden && !problem(name)) say(f, ''); o.onType(); };
      input.addEventListener('input', put);
      input.addEventListener('change', put);
      return el('div', { class: 'bk-field' }, [label ? el('label', { class: 'bk-label', for: input.id, text: label }) : null, input, help ? el('p', { id: helpId, class: 'bk-help', text: help }) : null, err]);
    }
    function say(f, text) {
      f.err.textContent = text;
      f.err.hidden = !text;
      if (text) f.input.setAttribute('aria-invalid', 'true'); else f.input.removeAttribute('aria-invalid');
      var by = [f.helpId, text ? f.err.id : ''].filter(Boolean).join(' ');
      if (by) f.input.setAttribute('aria-describedby', by); else f.input.removeAttribute('aria-describedby');
    }
    function problem(name) {
      var v = String(typed[name] || '').trim();
      if (name === 'first' || name === 'last') return nameProblem(v, name);
      if (name === 'email') return EMAIL.test(v) && v.length <= 254 ? '' : v ? words('bad_email') : 'Please enter your email.';
      if (name === 'phone') return usPhone(v) ? '' : v ? words('bad_phone') : 'Please enter your phone number.';
      if (name === 'state') return v ? '' : 'Please choose your state.';
      return typed.age === true ? '' : C.AGE_MISSING;
    }
    var first = el('input', { id: 'bk-first', class: 'bk-input', name: 'given-name', autocomplete: 'given-name', autocapitalize: 'words', enterkeyhint: 'next', maxlength: '50', required: true, value: typed.first || '' });
    var last = el('input', { id: 'bk-last', class: 'bk-input', name: 'family-name', autocomplete: 'family-name', autocapitalize: 'words', enterkeyhint: 'next', maxlength: '50', required: true, value: typed.last || '' });
    var email = el('input', { id: 'bk-email', class: 'bk-input', type: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next', maxlength: '254', required: true, value: typed.email || '' });
    var phone = el('input', { id: 'bk-phone', class: 'bk-input', type: 'tel', name: 'tel', autocomplete: 'tel', inputmode: 'tel', enterkeyhint: 'done', maxlength: '40', required: true, value: typed.phone || '' });
    phone.addEventListener('blur', function () { var nice = usPhone(phone.value); if (nice) { phone.value = nice; typed.phone = nice; } });
    var state = el('select', { id: 'bk-state', class: 'bk-input', name: 'state', autocomplete: 'address-level1', required: true }, [el('option', { value: '', text: 'Choose your state' })]);
    C.US_STATES.forEach(function (s) { state.appendChild(el('option', { value: s[0], text: s[1] })); });
    state.value = typed.state || '';
    var age = el('input', { id: 'bk-age', type: 'checkbox', class: 'bk-check-input', checked: typed.age === true });
    var code = el('button', { type: 'button', class: 'bk-link bk-have', text: 'Sign in with a code' });
    code.addEventListener('click', o.onCode);
    var form = el('form', { class: 'bk-guest', novalidate: true, 'aria-label': 'Your details' }, [
      el('h3', { class: 'bk-h3', text: 'Your details' }),
      el('div', { class: 'bk-row2' }, [field('first', 'First name', first), field('last', 'Last name', last)]),
      field('email', 'Email', email),
      field('phone', 'Phone', phone, o.calm ? '' : 'So your pro can reach you about this visit.'),
      field('state', 'State you live in', state)
    ]);
    var ageErr = o.calm ? null : field('age', '', age);
    if (ageErr) form.appendChild(el('label', { class: 'bk-check', for: 'bk-age' }, [age, el('span', {}, [el('strong', { text: C.AGE_LABEL }), linkWords(el('span', { class: 'bk-help' }), C.AGE_HELPER, { 'Terms of Service': TERMS_URL })])]));
    if (ageErr) form.appendChild(ageErr);
    form.appendChild(el('p', { class: 'bk-help bk-haveline' }, ['Have a BookNStyle account? ', code]));
    // The keyboard's Next and Done keys: on to the next field, never a half filled Book.
    var order = [first, last, email, phone];
    form.addEventListener('keydown', function (e) {
      var i = e.key === 'Enter' && !e.isComposing ? order.indexOf(e.target) : -1;
      if (i < 0) return;
      e.preventDefault();
      if (order[i + 1]) order[i + 1].focus(); else e.target.blur();
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    return {
      node: form,
      // Every missing or wrong field says so beside it. Answers the first one, or null.
      check: function () {
        var bad = null;
        ['first', 'last', 'email', 'phone', 'state', 'age'].forEach(function (name) {
          if (!fields[name]) return;
          var text = problem(name);
          say(fields[name], text);
          if (text && !bad) bad = fields[name].input;
        });
        return bad;
      },
      say: function (name, text) { say(fields[name], text); return fields[name].input; },
      values: function () {
        return { email: unseen(email.value).trim().toLowerCase(), phone: usPhone(phone.value), first_name: first.value.trim(), last_name: last.value.trim(), state: state.value, adult: o.calm ? typed.age === true : age.checked };
      }
    };
  }

  // ---------------------------------------------------------------------
  // The card field and saved cards
  // ---------------------------------------------------------------------
  var STRIPE_APPEARANCE = {
    theme: 'night',
    variables: {
      colorPrimary: '#DFB990', colorBackground: '#0f1120', colorText: '#F5F4EE', colorDanger: '#F2A7A0',
      fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', fontSizeBase: '16px',
      borderRadius: '14px', spacingUnit: '4px'
    },
    rules: { '.Input': { border: '1px solid rgba(245, 244, 238, .14)', boxShadow: 'none' }, '.Input:focus': { border: '1px solid #DFB990' } }
  };
  // Typed cards only (section 5, layer 1): never Apple Pay, Google Pay or Link.
  var CARD_ELEMENT_OPTIONS = { layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never' }, terms: { card: 'never' } };

  // plan: what the server will do with the card (web-booking-pay, checkoutPlan):
  //   { mode: 'payment', amount } for the booking fee now (the card saved with it),
  //   { mode: 'setup' } for a card saved only (a deposit booking, a credit that
  //   covers the fee, a new card for a booking).
  // The card field's mode matches it, so Stripe's confirmation token fits the
  // payment or setup our server confirms with it.
  function elementsOptions(plan) {
    var opts = { mode: plan.mode === 'payment' ? 'payment' : 'setup', currency: 'usd', paymentMethodTypes: ['card'], appearance: STRIPE_APPEARANCE, fonts: [] };
    if (opts.mode === 'payment') {
      opts.amount = Math.max(1, Math.round(Number(plan.amount) || 0));
      opts.setupFutureUsage = 'off_session';
      // The server's own value for this payment (web-booking-pay): Stripe asks that the two match. Never manual.
      opts.captureMethod = 'automatic';
    }
    return opts;
  }
  function cardField(container, ctx, plan) {
    return stripeReady().then(function (Stripe) {
      if (!Stripe || !ctx.stripe_publishable_key) throw new Error('stripe');
      var stripe = stripeFor(ctx.stripe_publishable_key, null);
      var elements = stripe.elements(elementsOptions(plan));
      var element = elements.create('payment', CARD_ELEMENT_OPTIONS);
      var complete = false;
      var out = {};
      element.on('change', function (e) { complete = !!(e && e.complete); if (complete && out.onComplete) out.onComplete(); });
      element.mount(container);
      return Object.assign(out, {
        stripe: stripe,
        elements: elements,
        element: element,
        plan: plan,
        complete: function () { return complete; },
        // Stripe marks its own unfinished fields.
        check: function () { try { var p = elements.submit(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* the words under the field say it */ } },
        token: function () {
          return elements.submit().then(function (r) {
            if (r && r.error) return { error: r.error };
            return stripe.createConfirmationToken({ elements: elements, params: { return_url: location.origin + '/pay-return/' } });
          });
        },
        destroy: function () { try { element.destroy(); } catch (e) { /* gone */ } }
      });
    });
  }

  // Kept for /pay-return/ and a reload: which booking is being paid, and how.
  function newCardNoteOf(id) { var all = readJson('session', NEWCARD_KEY); return (all && all[id]) || null; }
  function keepNewCardNote(id, note) {
    var all = readJson('session', NEWCARD_KEY) || {};
    if (note) all[id] = note; else delete all[id];
    writeJson('session', NEWCARD_KEY, Object.keys(all).length ? all : null);
  }
  function rememberPaying(info) { writeJson('session', PAYING_KEY, info ? Object.assign({ at: Date.now() }, info) : null); }

  // After a payment step: the bank's check (3-D Secure) as often as the
  // server asks (up to BANK_CHECK_ROUNDS), each followed by the server's own
  // step, and "processing" asked again (up to PROCESSING_POLLS). A deposit's
  // check runs on the seller's account. The answer is the server's, never a
  // guess from Stripe.js:
  //   { status: 'confirmed' | 'saved' | 'processing' | 'declined' | 'closed', code, hold, stopped }
  //     (hold: with 'saved' only; stopped: the check the client just closed or failed)
  //   { status: 'error', code, res, definite }  (definite: 'pay' itself was refused before any charge)
  //   { status: 'unknown' }                 (the page gave up asking; the server finishes it)
  // opts.resume: the server step after a check (default: the booking's 'resume').
  // opts.first: `first` is the answer to the request that starts the payment.
  function finishPayment(ctx, appointmentId, first, opts) {
    opts = opts || {};
    var resume = opts.resume || API.confirm;
    var res = first;
    var checks = 0;
    var polls = 0;
    var failedSecret = null; // the check that just failed or was closed
    function step() {
      var d = res && res.data;
      if (!res || !res.ok || !d) {
        var code = codeOf(res);
        return Promise.resolve({ status: 'error', code: code, res: res, definite: !!opts.first && res === first && refused(res) && !!NO_CHARGE[code] });
      }
      var bankCheck = d.status === 'needs_bank_check' || d.status === 'requires_action';
      if (bankCheck) {
        // Asked again right after the client stopped the check: not finished,
        // and not a plain no either (a deposit may be held), so the server's
        // own release job has the last word. Another secret is another check
        // (the card saved, then the price held on it): that one is still run.
        if (failedSecret && (!d.client_secret || d.client_secret === failedSecret)) return Promise.resolve({ status: 'unknown', code: 'bank_check_cancelled' });
        if (!d.client_secret || !ctx.stripe_publishable_key || checks >= BANK_CHECK_ROUNDS) return Promise.resolve({ status: 'unknown' });
        checks += 1;
        var after = function (r) {
          failedSecret = r && r.error ? d.client_secret : null;
          return resume(appointmentId).then(function (next) { res = next; return step(); });
        };
        // Stripe.js may not be on this page yet (/pay-return/).
        return stripeReady().then(function () {
          var s = stripeFor(ctx.stripe_publishable_key, d.stripe_account || null);
          return s.handleNextAction({ clientSecret: d.client_secret });
        }).then(after, function () { return after({ error: {} }); });
      }
      if (d.status === 'processing') {
        if (polls >= PROCESSING_POLLS) return Promise.resolve({ status: 'processing' });
        polls += 1;
        return wait(1500).then(function () { return resume(appointmentId); }).then(function (next) { res = next; return step(); });
      }
      return Promise.resolve({ status: d.status, code: d.code || null, hold: d.hold || null, stopped: failedSecret });
    }
    return step();
  }

  // A payment step's answer, turned into what the page does next:
  //   booked, settling (the money is still moving),
  //   fail (the server's own no: let the time go, say why. sure: that no alone
  //     says nothing was charged; without it only a release the server confirms does),
  //   gone (the server closed it), checking (nobody knows yet: hands off the
  //   time, offer to ask again), signin (the same, and the sign-in ended, or it
  //   is another account's: only the client who booked can ask).
  function outcomeOf(ctx, id, out, asked) {
    if (out.status === 'confirmed') return Promise.resolve({ kind: 'booked' });
    if (out.status === 'processing') return Promise.resolve({ kind: 'settling' });
    if (out.status === 'declined') return Promise.resolve({ kind: 'fail', code: out.code || 'declined', sure: true });
    if (out.status === 'closed') return Promise.resolve({ kind: 'gone', code: closedCode(out.code) });
    if (out.status === 'error' && (out.code === 'signed_out' || out.code === 'forbidden')) return Promise.resolve({ kind: 'signin', code: out.code });
    if (out.status === 'error' && out.definite) return Promise.resolve({ kind: 'fail', code: out.code, res: out.res, sure: true });
    // No answer, a server fault, or "already paid": where does it stand?
    if (out.status === 'error' && !asked) {
      return settleAgain(ctx, id).then(function (r) {
        // It never started: the first refusal is the reason, when it gave one.
        if (r.kind === 'fail' && r.code === 'not_started' && refused(out.res) && !/^(in_progress|already_paid|not_open)$/.test(out.code) && (ERROR_WORDS[out.code] || sentenceOf(out.res))) { r.code = out.code; r.res = out.res; }
        return r;
      });
    }
    if (out.status === 'error' && out.code === 'not_started' && refused(out.res)) return Promise.resolve({ kind: 'fail', code: 'not_started', sure: false });
    return Promise.resolve({ kind: 'checking', code: out.code });
  }
  function closedCode(code) { return code === 'expired_refunded' ? 'expired_refunded' : 'released'; }
  function settleAgain(ctx, id) {
    return API.confirm(id).then(function (r) { return finishPayment(ctx, id, r); }).then(function (o2) { return outcomeOf(ctx, id, o2, true); });
  }
  // Where a payment stands, with the time let go when the answer is no.
  function settleNow(ctx, id) {
    return settleAgain(ctx, id).then(function (r) { return r.kind === 'fail' ? letGo(id, r) : r; })
      .catch(function () { return { kind: 'checking' }; });
  }
  // A no: the time goes. The server may find the booking paid after all
  // (another tab, a bank that answered late): then its answer is the one that
  // counts. When it can't say the time was let go, a no that isn't sure on its
  // own is still being checked, never "nothing was charged".
  function letGo(id, r) {
    if (r.released) return Promise.resolve(r);
    var unsure = r.sure ? r : { kind: 'checking' };
    return API.release(id).then(function (res) {
      var d = (res && res.data) || {};
      if (res && res.ok) {
        if (d.status === 'released') { r.released = true; return r; }
        if (d.status === 'confirmed') return { kind: 'booked' };
        if (d.status === 'processing') return { kind: 'settling' };
        if (d.status === 'closed') return { kind: 'gone', code: closedCode(d.code) };
        return unsure;
      }
      var code = codeOf(res);
      if (code === 'in_progress') return { kind: 'checking' };
      if (code === 'signed_out' || code === 'forbidden') return { kind: 'signin', code: code };
      return unsure;
    }, function () { return unsure; });
  }
  // A new card for a booking that wasn't saved: why, never a word about a payment.
  // `first`: the answer to the request that sent the card.
  function cardWords(out, first) {
    if (out.code === 'bank_check_failed' || out.code === 'bank_check_cancelled') return words('card_check_failed');
    if (out.status === 'declined') return words(out.code || 'declined');
    // Refused, or never got further than that first request.
    if (out.status === 'error' && out.res === first) return wordsFor(out.res);
    return words('card_checking');
  }
  // The service price hold of a booking just made or given a new card, with the
  // bank's check while the client is still here (on the pro's account). Answers
  // 'refused', 'fine' (held, or nothing to hold now) or 'unknown' (no clear
  // answer). `stopped`: a check the client already closed, never opened again.
  function askHold(ctx, id, stopped) {
    var rounds = 0;
    function ask() {
      return Promise.race([API.secureHold(id), wait(HOLD_WAIT_MS)]).then(function (res) {
        var d = (res && res.ok && res.data) || {};
        if (d.client_secret && d.client_secret === stopped) return 'refused';
        if (!d.client_secret || !ctx.stripe_publishable_key || rounds >= 2) return d.status === 'hold_failed' ? 'refused' : d.ok === true ? 'fine' : 'unknown';
        rounds += 1;
        // A bank that leaves this page comes back to /pay-return/, which finds the booking.
        rememberPaying({ id: id, kind: 'booking', path: location.pathname, pk: ctx.stripe_publishable_key });
        return stripeReady().then(function () {
          return stripeFor(ctx.stripe_publishable_key, d.stripe_account || null).handleNextAction({ clientSecret: d.client_secret });
        }).then(function (r) {
          rememberPaying(null);
          if (!r || !r.error) return ask();
          return 'refused'; // stopped or refused: the server ends that hold
        });
      });
    }
    return ask().catch(function () { rememberPaying(null); return 'unknown'; });
  }
  // The same, as yes or no: was it refused, so the page can say what to do?
  function holdNow(ctx, id) { return askHold(ctx, id, null).then(function (how) { return how === 'refused'; }); }
  // Said on "You're booked" when that hold was refused.
  function holdRefusedNote(id) {
    return el('div', { class: 'bk-notice', role: 'status' }, [el('strong', { text: 'Your booking is made. ' }), "We couldn't secure the service price on your card. Please update your card to keep your booking. ",
      el('a', { class: 'bk-link', href: cardLink(id), text: C.CARD_DECLINED.button, on: { click: function (e) {
        // An offer just booked has this address already: only a new load shows the booking.
        if (location.pathname + location.search !== '/visit/?b=' + encodeURIComponent(id)) return;
        e.preventDefault();
        location.hash = 'card';
        location.reload();
      } } })]);
  }
  // The same for a new card just saved (`out`: finishPayment's answer): when the
  // server placed the hold on it already, there is nothing to ask.
  // A hold the server called failed stays failed until it says otherwise.
  // `before`: the booking said "declined" already, about the card it had.
  function holdOnNewCard(ctx, id, out, before) {
    return (out && out.hold === 'placed' ? Promise.resolve('fine') : askHold(ctx, id, out && out.stopped)).then(function (how) {
      var refused = how === 'refused' || (how === 'unknown' && !!out && out.hold === 'failed');
      keepNewCardNote(id, refused ? { before: before === true } : null);
      return refused;
    });
  }
  // Straight to the card form of /visit/ (visit.js reads #card).
  function cardLink(id) { return '/visit/?b=' + encodeURIComponent(id) + '#card'; }
  // Said when that hold was refused. `action`: the way to use another card.
  function newCardNote(action) {
    return el('div', { class: 'bk-notice bk-cardnote bk-newcard', role: 'status' }, ["Your new card is saved, but the service price isn't secured on it yet. We'll try again soon and email you if it doesn't work. You can also use another card. ", action]);
  }
  // The card, the bot check, the web payment function, the bank's checks.
  function payAndSettle(o) {
    var paying = false;
    return o.chooser.token().then(function (card) {
      // Nothing was sent to our server yet: a plain no.
      if (card.error) return { kind: 'fail', code: card.error.type === 'validation_error' ? 'card_incomplete' : 'declined', sure: true };
      return turnstileToken(o.ctx.turnstile_site_key, 'pay').then(function (t) {
        paying = true;
        return API.pay(Object.assign({ appointment_id: o.id, turnstile_token: t, tax_line: true, sales_tax_cents_shown: o.taxCents || 0 }, card));
      }).then(function (res) { return finishPayment(o.ctx, o.id, res, { first: true }); }).then(function (out) { return outcomeOf(o.ctx, o.id, out, false); });
    }).catch(function () { return paying ? { kind: 'checking' } : { kind: 'fail', code: 'network', sure: true }; });
  }
  // The server has this booking and may have its payment: in place of the
  // booking steps, so nothing can be booked or paid again until the server has
  // said how it ended. "Check again" asks; when the sign-in ended, the email
  // code first, then the same booking is asked about before anything else.
  // A bank's check the client closed or failed has two more ways on: another
  // card and another time. Both let this booking go first, through the server's
  // own step, and go on only when it answers that the booking was let go, so
  // there is never a second booking or charge beside this one.
  // o: { ctx, id, container, siteKey, r (what is known; none: ask now), onSettled(r),
  //      onLeave('card' | 'time') (the booking is let go: on to that step),
  //      ways: which of the two this page can really go on to, ['card', 'time'] }
  function unsettledCard(o) {
    var box = o.container;
    function ask() { return settleNow(o.ctx, o.id).then(got); }
    function got(r) { if (r.kind === 'checking' || r.kind === 'signin') draw(r); else o.onSettled(r); }
    function waiting() {
      clear(box);
      box.appendChild(el('h2', { class: 'bk-h', text: 'Your payment' }));
      box.appendChild(el('p', { class: 'bk-lead', role: 'status', text: 'Checking your payment' }));
      return ask();
    }
    function draw(r) {
      clear(box);
      if (r.kind === 'signin') {
        box.appendChild(el('p', { class: 'bk-notice bk-settle', role: 'alert', text: words(r.code === 'forbidden' ? 'forbidden' : 'sign_in_to_settle') }));
        var inner = el('div');
        box.appendChild(inner);
        signInCard({ container: inner, heading: 'Sign in again', siteKey: o.siteKey, saved: { email: r.code === 'forbidden' ? '' : lastEmail }, onSignedIn: waiting });
        return;
      }
      box.appendChild(el('h2', { class: 'bk-h', text: 'Your payment' }));
      box.appendChild(el('p', { class: 'bk-lead bk-settle', role: 'alert', text: words(r.code === 'bank_check_cancelled' ? 'bank_check_cancelled' : 'checking') }));
      // One tap at a time: while one is answered, none of them can be tapped.
      var buttons = [];
      var said = el('p', { class: 'bk-err', role: 'alert', hidden: true });
      function button(cls, text, busyText, run) {
        var b = el('button', { type: 'button', class: cls, text: text });
        function idle() {
          buttons.forEach(function (x) { x.disabled = false; });
          b.textContent = text;
          b.focus({ preventScroll: true });
        }
        b.addEventListener('click', function () {
          if (b.disabled) return;
          buttons.forEach(function (x) { x.disabled = true; });
          b.textContent = busyText;
          said.hidden = true;
          run(idle);
        });
        buttons.push(b);
        box.appendChild(b);
      }
      function leave(how) {
        return function (idle) {
          letGo(o.id, { kind: 'fail', code: r.code }).then(function (r2) {
            if (r2.kind === 'fail' && r2.released) { o.onLeave(how); return; }
            if (r2.kind !== 'checking') { got(r2); return; }
            // Not known: this booking stays the one asked about.
            idle();
            said.textContent = words('try_again');
            said.hidden = false;
          });
        };
      }
      if (r.code === 'bank_check_cancelled' && o.onLeave) {
        if (o.ways.indexOf('card') >= 0) button('btn btn--gold btn--block bk-othercard', 'Try another card', 'One moment', leave('card'));
        if (o.ways.indexOf('time') >= 0) button('btn btn--ghost btn--block bk-othertime', 'Pick another time', 'One moment', leave('time'));
        box.appendChild(said);
      }
      button('bk-link bk-again', 'Check again', 'Checking', function (idle) {
        settleNow(o.ctx, o.id).then(function (r2) {
          if (r2.kind !== 'checking' || r2.code !== r.code) { got(r2); return; }
          idle();
        });
      });
    }
    if (o.r) draw(o.r); else waiting();
  }

  // ---------------------------------------------------------------------
  // The card: typed cards saved in the app first, or a new card. A saved card
  // is offered only to a sign-in made by code in this visit: a sign-in this
  // browser kept from before (a shared phone, a salon tablet) confirms the
  // email again first.
  // o: { ctx, me, plan, onReverified, another (the client asked for another card: a new one is open) }
  // ---------------------------------------------------------------------
  function cardChooser(o) {
    var saved = (o.me && Array.isArray(o.me.saved_cards) ? o.me.saved_cards : []).filter(function (c) { return c && c.id && c.last4; });
    // A guest (379): the server gives these cards to the browser that made the booking and to nobody else,
    // and a code would end that browser's guest part, so they are offered as they are.
    var fresh = sessionIsFresh() || !!(o.me && o.me.guest === true);
    var cards = fresh ? saved : [];
    var choice = cards.length && !o.another ? cards[0].id : 'new';
    var field = null;
    var mounted = false;
    var gone = false;
    var node = el('div', {}, [el('h3', { class: 'bk-h3', text: 'Card' })]);
    if (!fresh && saved.length) {
      var confirmBox = el('div', { class: 'bk-reverify' }, [el('p', { class: 'bk-help', text: 'To use a card saved to your account, confirm your email with a new code first.' })]);
      confirmBox.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Use a saved card', on: { click: function () {
        signInCard({ container: confirmBox, heading: "Confirm it's you", siteKey: o.ctx.turnstile_site_key, saved: { email: session && session.email }, onSignedIn: o.onReverified });
      } } }));
      node.appendChild(confirmBox);
    }
    var fieldBox = el('div', { id: 'bk-card-field', class: 'bk-card-field', hidden: choice !== 'new' });
    var fieldPh = el('div', { class: 'ph bk-ph-field', 'aria-hidden': 'true' });
    fieldBox.appendChild(fieldPh);
    function mount() {
      if (mounted) return;
      mounted = true;
      cardField(fieldBox, o.ctx, o.plan).then(function (card) {
        if (fieldPh.parentNode) fieldPh.parentNode.removeChild(fieldPh);
        // Drawn again meanwhile (the amounts changed): this one is not used.
        if (gone) { card.destroy(); return; }
        field = card;
        card.onComplete = function () { cardErr.hidden = true; };
      }, function () {
        mounted = false;
        clear(fieldBox);
        fieldBox.appendChild(el('p', { class: 'bk-err', role: 'alert', text: "We couldn't load the card form. Check your connection." }));
        fieldBox.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Try again', on: { click: function () { clear(fieldBox).appendChild(fieldPh); mount(); } } }));
      });
    }
    if (cards.length) {
      var radios = el('div', { class: 'bk-cards', role: 'radiogroup', 'aria-label': 'Card' });
      var radio = function (value, label) {
        var id = 'bk-card-' + value.replace(/[^A-Za-z0-9_-]/g, '');
        var input = el('input', { type: 'radio', name: 'bk-card', id: id, value: value, checked: choice === value, class: 'bk-check-input' });
        input.addEventListener('change', function () { choice = value; cardErr.hidden = true; fieldBox.hidden = value !== 'new'; if (value === 'new') mount(); });
        radios.appendChild(el('label', { class: 'bk-radio', for: id }, [input, el('span', { text: label })]));
      };
      cards.forEach(function (c) { radio(c.id, cardName(c.brand, c.last4)); });
      radio('new', 'A new card');
      node.appendChild(radios);
    }
    node.appendChild(fieldBox);
    var cardErr = el('p', { class: 'bk-err bk-field-err', role: 'alert', hidden: true });
    node.appendChild(cardErr);
    if (choice === 'new') mount();
    return {
      node: node,
      // What this card was made for, so a card drawn again can keep it with what is typed in it.
      plan: JSON.stringify(o.plan),
      offers: cardOffers(o),
      typed: function () { return choice === 'new' && !!(field && field.complete()); },
      say: function (text) { cardErr.textContent = text || ''; cardErr.hidden = !text; if (text && choice === 'new' && field && !field.complete()) field.check(); },
      ready: function () { return choice !== 'new' || !!(field && field.complete()); },
      // { saved_card } or { confirmation_token } for the payment function, or { error }.
      token: function () {
        if (choice !== 'new') return Promise.resolve({ saved_card: choice });
        return field.token().then(function (r) {
          return r && r.confirmationToken ? { confirmation_token: r.confirmationToken.id } : { error: (r && r.error) || {} };
        });
      },
      destroy: function () { gone = true; if (field) { field.destroy(); field = null; } }
    };
  }
  // The saved cards a card field would offer, to tell whether one drawn before still fits.
  function cardOffers(o) {
    return JSON.stringify([sessionIsFresh() || !!(o.me && o.me.guest === true), ((o.me && Array.isArray(o.me.saved_cards) && o.me.saved_cards) || []).filter(function (c) { return c && c.id && c.last4; }).map(function (c) { return c.id; })]);
  }
  function cardName(brand, last4) { return (brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Card') + ' ending in ' + last4; }

  // ---------------------------------------------------------------------
  // The money, itemized, in the app's own order and words
  // (app/book/[stylistId].tsx Summary, lib/checkoutCopy.ts). Shown amounts
  // only: the server decides every amount and checks them before any charge.
  // o: { mode, priceCents, taxCents, taxLabel, depositNow, restHeld, fee,
  //      credit, feeNow, today, allIn, who, note, calm }
  // calm: `note` is the one short payment line; who collects the tax is in the policies.
  // ---------------------------------------------------------------------
  function moneyBox(o) {
    var box = el('div');
    var fee = C.formatUsd(o.fee);
    function table(cls) { var t = el('dl', { class: 'bk-money' + (cls || '') }); box.appendChild(t); return t; }
    function row(t, label, value, cls) { t.appendChild(el('dt', { class: cls || '' }, [label])); t.appendChild(el('dd', { class: cls || '', text: value })); }
    if (o.allIn) {
      row(table(), 'Total', money(o.priceCents + o.taxCents + o.feeNow), 'bk-grand');
      var feeNote = (o.calm ? C.cleanFeeNote : C.allInFeeNote)({ fee: fee, creditCoversFee: o.credit });
      if (feeNote) box.appendChild(el('p', { class: 'bk-help', text: feeNote }));
    }
    var t = table();
    row(t, o.mode === 'cash' ? 'Service price (cash to pro)' : 'Service price', money(o.priceCents));
    if (o.taxCents > 0) row(t, o.taxLabel, money(o.taxCents));
    if (o.depositNow > 0) {
      row(t, 'Deposit (card today)', money(o.depositNow));
      var rest = Math.max(0, o.priceCents - o.depositNow) + o.taxCents;
      if (rest > 0) row(t, o.restHeld ? 'Remaining (held on your card)' : 'Remaining (in person)', money(rest));
    }
    var info = el('p', { id: 'bk-fee-info', class: 'bk-help bk-fee-info', text: C.BOOKING_FEE_INFO.body, hidden: true });
    var i = el('button', { type: 'button', class: 'bk-i', 'aria-label': C.BOOKING_FEE_INFO.buttonLabel, 'aria-expanded': 'false', 'aria-controls': 'bk-fee-info', text: 'i' });
    i.addEventListener('click', function () { info.hidden = !info.hidden; i.setAttribute('aria-expanded', info.hidden ? 'false' : 'true'); });
    row(t, el('span', { class: 'bk-fee-label' }, [o.credit ? 'Booking ' : 'Booking fee (card ', el('span', { class: 'bk-keep' }, [o.credit ? 'fee' : 'today)', i])]), o.credit ? 'Covered by credit' : money(o.fee));
    row(t, 'Charged today', money(o.today), 'bk-total');
    box.appendChild(info);
    if (o.note) box.appendChild(el('p', { class: 'bk-help' + (o.calm ? ' bk-payline' : ''), text: o.note }));
    if (o.taxCents > 0 && !o.calm) box.appendChild(el('p', { class: 'bk-help', text: C.taxCollectedByLine(o.who) }));
    return box;
  }
  // How the client pays a pro who takes card and cash (225).
  function payChoice(name, chosen, onPick) {
    var g = el('div', { class: 'bk-cards', role: 'radiogroup', 'aria-label': 'How you pay ' + name }, [el('h3', { class: 'bk-h3', text: 'How you pay ' + name })]);
    [['card', 'Card'], ['in_person', C.CHECKOUT_PAY_COPY.cash]].forEach(function (c) {
      var i = el('input', { type: 'radio', name: 'bk-pay', id: 'bk-pay-' + c[0], checked: c[0] === chosen, class: 'bk-check-input' });
      i.addEventListener('change', function () { onPick(c[0]); });
      g.appendChild(el('label', { class: 'bk-radio', for: 'bk-pay-' + c[0] }, [i, el('span', { text: c[1] })]));
    });
    return g;
  }
  // The policy as the server says it, its lines, then the booking fee's own
  // line (display only, as in the app). draw(ack) changes the words in place.
  function policyBox(title, ack, fee, credit) {
    var text = el('p', { class: 'bk-policy-text' });
    var lines = el('div', { class: 'bk-lines' });
    var node = el('div', { class: 'bk-policy' }, [el('h3', { class: 'bk-h3', text: title }), text, lines]);
    function draw(a) {
      text.textContent = typeof a.policy_text_shown === 'string' ? a.policy_text_shown : '';
      clear(lines);
      C.withBookingFeeRow(Array.isArray(a.lines) ? a.lines : [], C.bookingFeePolicyRow({ fee: C.formatUsd(fee), creditCoversFee: credit }))
        .forEach(function (l) { lines.appendChild(el('p', { class: 'bk-line' }, [el('strong', { text: l.label + '. ' }), l.text])); });
    }
    draw(ack);
    return { node: node, draw: draw };
  }
  // The calm screen's policies. In view (`view`), over the box (owner, Jan 1 2027): what the pro or shop wrote, whole,
  // and the late cancel row. Behind the one "Policies" row (`node`), closed at first: the other lines in their order,
  // then the payment in full, who collects the tax, the long line (button_line) and what is only for some. A pro who
  // wrote nothing has the default words first in that row. Every word is in the page all the time, each of them once.
  // o: { fee, credit, payment, late, salesTax, idPhoto, guest, open }. draw(ack) changes the words in place.
  function policyFold(ack, o) {
    var head = el('h3', { id: 'bk-policy', class: 'bk-h3', text: C.CLEAN.cancellation });
    var seen = el('div', { class: 'bk-lines' });
    var view = el('div', { class: 'bk-policy bk-polview' }, [head, seen]);
    var lines = el('div', { class: 'bk-lines' });
    var row = el('summary', { id: 'bk-policies', text: C.CLEAN.policies });
    var node = el('details', { class: 'bk-polfold', open: !!o.open }, [row, el('div', { class: 'bk-policy' }, [lines])]);
    function line(label, words) { return el('p', { class: 'bk-line' }, [label ? el('strong', { text: label + '. ' }) : null, words]); }
    function add(label, words) { if (words) lines.appendChild(line(label, words)); }
    function draw(a) {
      var was = lines.textContent;
      clear(seen);
      clear(lines);
      if (a.policy_text_shown && typeof a.policy_text_shown === 'string') (a.policy_text ? seen : lines).appendChild(el('p', { class: 'bk-policy-text', text: a.policy_text_shown }));
      C.withBookingFeeRow(Array.isArray(a.lines) ? a.lines : [], C.bookingFeePolicyRow({ fee: C.formatUsd(o.fee), creditCoversFee: o.credit }))
        .forEach(function (l) { if (l.key === 'late_fee') seen.appendChild(line(l.label, l.text)); else add(l.label, l.text); });
      view.hidden = !seen.firstChild;
      add('', o.late);
      add(C.CLEAN.payment, o.payment);
      add(C.CLEAN.salesTax, o.salesTax);
      add(C.ID_PHOTO_ROW_TITLE, o.idPhoto);
      add(C.CLEAN.agreement, a.button_line);
      // A wallet's own lines go here, last: they speak of "the policies above".
      if (o.guest) lines.appendChild(linkWords(el('p', { class: 'bk-line' }), C.CLEAN.arbitration, { 'BookNStyle Terms': TERMS_URL }));
      // Words behind the row that changed while the card is open are not left unseen.
      if (was && was !== lines.textContent) node.open = true;
    }
    draw(ack);
    return { view: view, node: node, draw: draw,
      show: function () { node.open = true; if (view.hidden) { reveal(node); row.focus({ preventScroll: true }); } else reveal(head, head); } };
  }
  // The short line: the pro's policies come into view and open the row under them, the two documents open beside the page. No link ticks the box.
  function calmLabel(node, text, showPolicies) {
    var at = C.cleanPolicyPlace(text);
    if (!at) return labelWithTerms(node, text);
    clear(node);
    node.appendChild(document.createTextNode(text.slice(0, at[0])));
    node.appendChild(el('a', { href: '#bk-policy', text: text.slice(at[0], at[1]), on: { click: function (e) { e.preventDefault(); showPolicies(); } } }));
    var rest = linkWords(el('span'), text.slice(at[1]), { 'BookNStyle Terms': TERMS_URL, 'Privacy Policy': PRIVACY_URL });
    while (rest.firstChild) node.appendChild(rest.firstChild);
    return node;
  }
  // The checkbox label with "BookNStyle Terms", and "Privacy Policy" where the words end with it, as links, the words unchanged.
  function labelWithTerms(node, text) { return linkWords(node, text, hasPrivacy({ label_text: text }) ? { 'BookNStyle Terms': TERMS_URL, 'Privacy Policy': PRIVACY_URL } : { 'BookNStyle Terms': TERMS_URL }); }
  // "Download the app", as the banner says it, quietly, under words that say this one is booked there. On a computer
  // it goes to the store buttons on this same page. `text`: other words for the same link.
  function appLine(text) {
    var link = storeLink('service');
    var stores = link ? null : document.getElementById('stores');
    if (!link && !stores) return null;
    var a = el('a', { class: 'bk-link bk-applink', href: link || '#stores', rel: 'noopener', text: text || 'Download the app' });
    if (stores) a.addEventListener('click', function (e) {
      e.preventDefault();
      stores.hidden = false;
      keepInView(stores, true);
      var first = stores.querySelector('a');
      if (first) first.focus({ preventScroll: true });
    });
    return a;
  }

  // ---------------------------------------------------------------------
  // A booking's own facts, on "You're booked" and on "Your booking"
  // (/visit/): web-booking-read 'booking'. The place is whatever the server
  // returned (it applies the app's address privacy rule), never more.
  // ---------------------------------------------------------------------
  function bookingWhen(b) {
    var z = b.time_zone || 'America/New_York';
    return keepTime(C.formatInZone(new Date(b.start_at), { weekday: 'long', month: 'long', day: 'numeric' }, z) + ' at ' + C.formatInZone(new Date(b.start_at), { hour: 'numeric', minute: '2-digit' }, z));
  }
  function bookingBox(b) {
    var box = el('div', { class: 'bk-box' });
    var dl = el('dl', { class: 'bk-sum' });
    function row(label, value, sub) { if (!value) return; dl.appendChild(el('dt', { text: label })); dl.appendChild(el('dd', {}, [value, sub ? el('span', { class: 'bk-help', text: sub }) : null])); }
    row(b.shop_name ? 'With' : 'Pro', b.shop_name ? (b.pro_name ? b.pro_name + ' at ' + b.shop_name : b.shop_name) : b.pro_name);
    row('Service', b.service_name);
    row('When', bookingWhen(b), C.zoneNote(b.time_zone));
    row('Where', b.address, b.address_hidden && b.status === 'pending' ? 'The full address shows once you book.' : null);
    box.appendChild(dl);
    var tax = Number(b.sales_tax_cents) || 0;
    if (typeof b.price_cents === 'number') {
      var mt = el('dl', { class: 'bk-money' });
      var mrow = function (label, value, cls) { mt.appendChild(el('dt', { class: cls || '', text: label })); mt.appendChild(el('dd', { class: cls || '', text: value })); };
      mrow('Service price', money(b.price_cents));
      if (tax > 0) mrow('Sales tax', money(tax));
      if (b.deposit_cents > 0) mrow('Deposit paid', money(b.deposit_cents));
      if (typeof b.fee_cents === 'number') mrow('Booking fee', b.credit_used ? 'Covered by credit' : money(b.fee_cents));
      box.appendChild(mt);
      // How the price is paid, in the server's words for this booking now.
      // Cash at the appointment, as the choice and the app say it (lib/checkoutCopy.ts confirmedPaymentNote).
      if (b.pay_line) box.appendChild(el('p', { class: 'bk-help', text: b.payment_mode === 'cash' ? String(b.pay_line).replace(/^You pay (\$[\d,.]+) in person at your appointment\.$/, 'You pay $1 in cash at your appointment.') : b.pay_line }));
      if (b.card_last4) box.appendChild(el('p', { class: 'bk-help', text: cardName(b.card_brand, b.card_last4) }));
      // What was charged or refunded since, in the server's words.
      (Array.isArray(b.money_lines) ? b.money_lines : []).forEach(function (l) { if (typeof l === 'string' && l.trim()) box.appendChild(el('p', { class: 'bk-help bk-moneyline', text: l })); });
    }
    return box;
  }
  function calendarLink(b) {
    var start = new Date(b.start_at);
    var end = new Date(b.end_at || start.getTime() + 3600000);
    function ics(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
    function esc(s) { return String(s || '').replace(/[\\;,]/g, function (c) { return '\\' + c; }).replace(/\r?\n/g, '\\n'); }
    var text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BookNStyle//Web booking//EN', 'BEGIN:VEVENT',
      'UID:' + b.id + '@booknstyle.com', 'DTSTAMP:' + ics(new Date()), 'DTSTART:' + ics(start), 'DTEND:' + ics(end),
      'SUMMARY:' + esc((b.service_name || 'Appointment') + ' with ' + (b.pro_name || b.shop_name || 'your pro')), 'LOCATION:' + esc(b.address || b.area || ''),
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    var a = el('a', { class: 'btn btn--ghost btn--block bk-cal', download: 'booknstyle-booking.ics', text: 'Add to calendar' });
    // Instagram's and TikTok's browsers can't save a file: Google's calendar page there.
    if (/Instagram|FBAN|FBAV|TikTok|musical_ly|Bytedance|Snapchat/i.test(navigator.userAgent || '')) {
      a.removeAttribute('download');
      a.href = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent((b.service_name || 'Appointment') + ' with ' + (b.pro_name || b.shop_name || 'your pro')) +
        '&dates=' + ics(start) + '/' + ics(end) + '&location=' + encodeURIComponent(b.address || b.area || '');
      a.rel = 'noopener';
      return a;
    }
    try { a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' })); } catch (e) { a.hidden = true; }
    return a;
  }

  // ---------------------------------------------------------------------
  // The "Download the app" card (decision 21, and the owner's Dec 5 2026 "pull
  // into the app" items 2 and 3): the logo in its glass pill, the card's
  // words, the email to sign in with, and what only the app does. Used on
  // "You're booked" and on "Your booking" (/visit/); always below the
  // booking's own details and actions, never in front of them.
  // ---------------------------------------------------------------------
  // Where "Download the app" goes. The link page knows the pro (BNSStore.appLink,
  // section 4.2). Elsewhere (/visit/): /get/ on a phone (the App Store or
  // Google Play for that phone) and /book/app on a computer (it points to
  // both stores). Never the same page's own link, which no app opens.
  function storeLink(where) {
    if (window.BNSStore && window.BNSStore.appLink) return window.BNSStore.appLink(where) || '';
    var ua = navigator.userAgent || '';
    var phone = /android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    return phone ? '/get/' : '/book/app';
  }
  function appCard(opts) {
    var w = C.BOOKED_APP_CARD;
    var link = storeLink(opts.where || 'booked');
    var pill = el('div', { class: 'bk-pill' }, [el('img', { src: '/img/mark.png', alt: '' }), el('span', { text: 'BookNStyle' })]);
    var kids = [
      el('div', { class: 'bk-pill-wrap', 'aria-hidden': 'true' }, [pill]),
      el('h2', { class: 'bk-app-h' }, [w.headlineBefore + (opts.pro || w.anyPro) + ' ', el('em', { text: w.headlineItalic })]),
      el('p', { class: 'bk-help', text: w.line })
    ];
    // "This email", shown: the one the booking is under (item 2).
    if (opts.email) kids.push(el('p', { class: 'bk-app-email', text: opts.email }));
    var list = el('ul', { class: 'bk-perks', 'aria-labelledby': 'bk-perks-h' });
    C.appBenefits(new Date()).forEach(function (t) { list.appendChild(el('li', { text: t })); });
    kids.push(el('p', { class: 'bk-perks-h', id: 'bk-perks-h', text: C.APP_BENEFITS_TITLE }));
    kids.push(list);
    // On a computer the link page's store badges sit right under this card
    // (no link here): no second button that only scrolls to them.
    if (link) kids.push(el('a', { class: 'btn btn--gold btn--block', href: link, rel: 'noopener', text: w.button }));
    return el('aside', { class: 'bk-app', 'aria-label': 'Download the app' }, kids);
  }

  // Intake forms on the "You're booked" screen (decision 16), with the
  // health-data OK first, the same as the app (085).
  function intakeForms(view, b, state) {
    // A form to sign is the app's (appOnlyForms).
    var here = (b.intake_forms || []).filter(function (x) { return !x.sign_in_app; });
    if (!here.length) return;
    var wrap = el('section', { class: 'bk-box bk-intake', 'aria-label': 'Pre-appointment forms' }, [
      el('h2', { class: 'bk-h', text: 'Pre-appointment forms' }),
      el('p', { class: 'bk-help', text: (b.pro_name || 'Your pro') + ' asks you to answer a few questions before your visit.' })
    ]);
    view.appendChild(wrap);
    var ids = here.map(function (x) { return x.id; });
    C.db.from('intake_forms').select('id, title, instructions, questions').in('id', ids).then(function (r) {
      if (r.error || !r.data) { wrap.appendChild(el('p', { class: 'bk-help', text: 'You can fill these in later on this page or in the app.' })); return; }
      r.data.forEach(function (form) {
        var done = here.filter(function (x) { return x.id === form.id && x.submitted; }).length > 0;
        // Once the visit is over (or cancelled) a form never answered goes.
        if (!done && C.intakeState(b, false) === 'over') return;
        wrap.appendChild(intakeForm(form, b, done, state));
      });
    });
  }
  // The app's line names a screen the web does not have (lib/stateRulesCore.ts CONSENT_TAKE_BACK_LINE).
  var TAKE_BACK_WEB = 'You can take back this OK anytime in the BookNStyle app, under Privacy & security, or by writing to support@booknstyle.com.';
  function intakeForm(form, b, done, state) {
    var box = el('form', { class: 'bk-form', novalidate: true });
    box.appendChild(el('h3', { class: 'bk-h3', text: form.title }));
    if (form.instructions) box.appendChild(el('p', { class: 'bk-help', text: form.instructions }));
    if (done) { box.appendChild(el('p', { class: 'bk-ok', text: 'Answers sent. Thank you.' })); return box; }
    var answers = {};
    (form.questions || []).forEach(function (q, i) {
      var id = 'q-' + form.id.slice(0, 8) + '-' + i;
      var label = el('label', { class: 'bk-label', for: id, text: q.text + (q.required ? '' : ' (optional)') });
      if (q.type === 'yes_no') {
        var g = el('div', { class: 'bk-cards', role: 'radiogroup', 'aria-label': q.text }, [el('p', { class: 'bk-label', text: q.text })]);
        ['Yes', 'No'].forEach(function (v) {
          var r = el('input', { type: 'radio', name: id, id: id + v, class: 'bk-check-input' });
          r.addEventListener('change', function () { answers[q.id] = v === 'Yes'; });
          g.appendChild(el('label', { class: 'bk-radio', for: id + v }, [r, el('span', { text: v })]));
        });
        box.appendChild(g);
      } else if (q.type === 'multi_choice') {
        var g2 = el('div', { class: 'bk-cards', role: 'group', 'aria-label': q.text }, [el('p', { class: 'bk-label', text: q.text })]);
        C.choiceOptions(q).forEach(function (o, k) {
          var c = el('input', { type: 'checkbox', id: id + '-' + k, class: 'bk-check-input' });
          c.addEventListener('change', function () {
            var cur = Array.isArray(answers[q.id]) ? answers[q.id] : [];
            answers[q.id] = c.checked ? cur.concat([o]) : cur.filter(function (x) { return x !== o; });
          });
          g2.appendChild(el('label', { class: 'bk-radio', for: id + '-' + k }, [c, el('span', { text: o })]));
        });
        box.appendChild(g2);
      } else {
        var input = el(q.type === 'long_text' ? 'textarea' : 'input', { id: id, class: 'bk-input', rows: q.type === 'long_text' ? '3' : null, maxlength: '2000' });
        input.addEventListener('input', function () { answers[q.id] = input.value; });
        box.appendChild(label);
        box.appendChild(input);
      }
    });
    var proName = b.pro_name || 'this pro';
    var ok = el('input', { type: 'checkbox', id: 'hc-' + form.id.slice(0, 8), class: 'bk-check-input' });
    box.appendChild(el('h4', { class: 'bk-h4', text: C.HEALTH_CONSENT_TITLE }));
    box.appendChild(el('label', { class: 'bk-check', for: 'hc-' + form.id.slice(0, 8) }, [ok, el('span', { text: C.healthConsentText(proName) })]));
    box.appendChild(el('p', { class: 'bk-help', text: TAKE_BACK_WEB }));
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var send = el('button', { type: 'submit', class: 'btn btn--gold btn--block', text: 'Send answers' });
    box.appendChild(err);
    box.appendChild(send);
    box.addEventListener('submit', function (e) {
      e.preventDefault();
      err.hidden = true;
      var problem = C.validateAnswers(form.questions || [], answers);
      if (problem) { err.textContent = problem; err.hidden = false; return; }
      if (!ok.checked) { err.textContent = 'Please check the box to agree before you send your answers.'; err.hidden = false; return; }
      send.disabled = true;
      send.textContent = 'Sending';
      var uid = session && session.user_id;
      var body = [{ user_id: uid, kind: 'health_data', granted: true, consent_version: C.PRIVACY_CONSENT_VERSION, state_code: state || null, recipient_id: b.stylist_id, wording: C.healthConsentText(proName).slice(0, 1000) }];
      restInsert('privacy_consents', body).then(function (r1) {
        if (!r1.ok) throw new Error('consent');
        return restInsert('intake_form_responses', [{ form_id: form.id, customer_id: uid, appointment_id: b.id, answers: answers, client_state: state || null }]);
      }).then(function (r2) {
        if (!r2.ok) throw r2;
        clear(box);
        box.appendChild(el('h3', { class: 'bk-h3', text: form.title }));
        box.appendChild(el('p', { class: 'bk-ok', role: 'status', text: 'Answers sent. Thank you. Your pro will read them before your appointment.' }));
      }).catch(function (e) {
        send.disabled = false;
        send.textContent = 'Send answers';
        err.textContent = e && e.data ? wordsFor(e) : words('generic');
        err.hidden = false;
      });
    });
    return box;
  }
  function restInsert(table, rows) {
    return refreshIfNeeded().then(function (s) {
      if (!s) return { ok: false };
      return fetch(SUPABASE_URL + '/rest/v1/' + table, {
        method: 'POST',
        headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(rows)
      }).then(function (r) { 
        return r.ok ? { ok: true } : r.json().catch(function () { return null; }).then(function (d) { return { ok: false, status: r.status, data: d }; });
      }, function () { return { ok: false }; });
    });
  }

  // "You're booked", and "Your booking" shares it: the facts, the calendar,
  // the policy agreed to, the way back to this booking, the pro's forms, and
  // the app below everything.
  function agreedPolicy(b) {
    var text = b.policy_text || '';
    var lines = Array.isArray(b.policy_lines) ? b.policy_lines : [];
    if (!text && !lines.length) return null;
    var body = el('div', { class: 'bk-lines' }, [text ? el('p', { class: 'bk-policy-text', text: text }) : null]);
    lines.forEach(function (l) { if (l && l.text) body.appendChild(el('p', { class: 'bk-line' }, [l.label ? el('strong', { text: l.label + '. ' }) : null, l.text])); });
    return el('details', { class: 'bk-box bk-agreed' }, [el('summary', { text: b.shop_name ? 'Shop policy' : 'Policies you agreed to' }), body]);
  }
  function confirmation(view, b, id, state) {
    var mail = (session && session.email) || 'your email';
    if (b) {
      var box = bookingBox(b);
      view.appendChild(box);
      box.appendChild(calendarLink(b));
      box.appendChild(el('p', { class: 'bk-help center', text: 'A confirmation is on its way to ' + mail + '.' }));
      var pol = agreedPolicy(b);
      if (pol) view.appendChild(pol);
    } else view.appendChild(el('div', { class: 'bk-box' }, [el('p', { class: 'bk-lead', text: 'Your booking is saved. Your confirmation email to ' + mail + ' has every detail.' })]));
    view.appendChild(el('a', { class: 'btn btn--ghost btn--block bk-seeit', href: '/visit/?b=' + encodeURIComponent(id), text: 'View or change this booking' }));
    if (b) intakeForms(view, b, state);
    if (b) appOnlyForms(view, b);
    if (b && b.arrival_note) view.appendChild(el('p', { class: 'bk-note', text: b.arrival_note }));
    view.appendChild(appCard({ where: 'booked', email: (session && session.email) || '', pro: b ? b.pro_name || b.shop_name || '' : '' }));
  }
  // Forms to sign stay in the app (the signature pad): said, never lost.
  function appOnlyForms(view, b) {
    if (!(b.intake_forms || []).some(function (x) { return x.sign_in_app && !x.submitted; })) return;
    var link = appLine();
    view.appendChild(el('div', { class: 'bk-box' }, [el('h2', { class: 'bk-h', text: 'A form to sign' }), el('p', { class: 'bk-help', text: (b.pro_name || 'Your pro') + ' has a form for you to sign before your visit. You can sign it in the app.' }), link]));
  }

  // ---------------------------------------------------------------------
  // Shared with /visit/
  // ---------------------------------------------------------------------
  var shared = {
    el: el, clear: clear, money: money, words: words, codeOf: codeOf, API: API, reveal: reveal, appCard: appCard,
    signInCard: signInCard, newClientCard: newClientCard, cardField: cardField, finishPayment: finishPayment,
    session: function () { return session; }, setSession: setSession, refresh: refreshIfNeeded,
    signOut: signOut, whoLine: whoLine, settleNow: settleNow, cardWords: cardWords, unsettledCard: unsettledCard, letGo: letGo, holdNow: holdNow, holdRefusedNote: holdRefusedNote, holdOnNewCard: holdOnNewCard, cardLink: cardLink, newCardNoteOf: newCardNoteOf, keepNewCardNote: keepNewCardNote, newCardNote: newCardNote, sessionIsFresh: sessionIsFresh, rememberPaying: rememberPaying, keepInView: keepInView,
    PAYING_KEY: PAYING_KEY, CHECKOUT_KEY: CHECKOUT_KEY, ERROR_WORDS: ERROR_WORDS,
    readJson: readJson, writeJson: writeJson, turnstileToken: turnstileToken, wordsFor: wordsFor, setTerms: setTerms, terms: function () { return termsVersion; },
    cardChooser: cardChooser, payChoice: payChoice, moneyBox: moneyBox, policyBox: policyBox, labelWithTerms: labelWithTerms, wantsPrivacy: wantsPrivacy, calmFor: calmFor, wordsKind: wordsKind, policyFold: policyFold, calmLabel: calmLabel, payAndSettle: payAndSettle, sentenceOf: sentenceOf, refused: refused,
    bookingBox: bookingBox, bookingWhen: bookingWhen, calendarLink: calendarLink, agreedPolicy: agreedPolicy, confirmation: confirmation,
    keepTime: keepTime, intakeForms: intakeForms, appOnlyForms: appOnlyForms, appLine: appLine, IN_THE_APP: IN_THE_APP
  };

  // =====================================================================
  // Booking on the link page
  // =====================================================================
  var begun = false;
  function start(page) {
    // This file may have been here a while, loaded quietly: the sign-in as another tab left it.
    if (!begun) { begun = true; session = readJson('local', SESSION_KEY); C.configureWebSupabase({ token: session ? session.access_token : null }); }
    API.handle = page.shopHandle || page.handle || '';
    var B = {
      page: page,           // what the page read: { kind, handle, card, display, shopPage, proHandle, linkedPro }
      ctx: null,            // the web booking function's context answer
      me: null,             // the signed-in client
      svc: null,            // the chosen service
      days: [],
      dayIndex: 0,
      daysShown: DAYS_SHOWN,
      slot: null,           // { start: Date, label, pro?: AvailablePro }
      ack: null,
      serverWords: {},      // the server's words, by service id (web-booking-create 'words')
      checkout: {},         // the server's amounts, by service id, after it summed differently
      idPath: null,         // the ID photo, when the pro asks for one
      ui: null,             // the review card's Book button, its error line and the box
      card: null,           // the Stripe card field
      unsettled: false,     // a payment whose end nobody knows yet: nothing else can be booked here
      toTimes: false,       // the client asked for another time: the times come into view once they are drawn
      placeGone: false,     // the place picked before is no longer one of the pro's: said over the times
      ownMode: undefined,   // the pro's own setting (card or cash), read only when they can be paid in person only right now
      kind: 'plain',       // which words this card shows (wordsKind)
      noClean: false,      // the server doesn't know the calm screen's words after all: the screen of before, from then on
      payKey: '',          // what the calm screen says about the payment, part of what the box is ticked for
      noPrivacy: false,    // the server doesn't know those words: the ones before, from then on
      wordsWhy: 'policy_changed', // why the box has to be checked again after the server's words came
      another: false,       // the client asked for another card: the card step opens on a new one
      block: null,          // { text, app }: why this client can't book now
      place: null,          // the pro's place this booking is at
      taxSetup: null,       // the pro's NYC sales tax (pro_sales_tax_setup), null for none
      taxTold: {},          // the server's own tax for a choice, when it said another amount
      choice: 'card',       // how the client pays a pro who takes card and cash (225)
      timesNotice: null,    // why the client is back at the times
      timer: null,
      seed: C.newVisitSeed(),
      order: null,
      saved: readJson('session', CHECKOUT_KEY + ':' + location.pathname) || {},
      places: [],
      typed: {},            // a new client's form as typed (this tab only; the 18 or older box never outlives the page)
      agreed: null,         // the words the client ticked the box for, so a card drawn again with the same words keeps the tick
      idBlob: null          // an ID photo picked before there is a sign-in to send it with
    };
    B.typed = Object.assign({}, B.saved.typed || {});
    // What to put back after a reload: the day, time and pro, once.
    B.restore = B.saved.svc ? { svc: B.saved.svc, day: B.saved.day, slot: B.saved.slot, pro: B.saved.pro } : null;
    var isShop = page.kind === 'shop';
    var shopPage = page.shopPage || null;
    var teamPro = isShop ? (page.linkedPro || null) : null;
    var host = isShop ? document.getElementById('shop') : document.getElementById('pro');
    var list = isShop ? document.getElementById('shop-menu') : document.getElementById('services');
    var gold = isShop ? document.getElementById('shop-book') : document.getElementById('pro-book');

    // A tap on a service's picture opens the picture (pictures.js), never the times.
    function onPicture(e) { return !!(e.target && e.target.closest && e.target.closest('button.svc-pic')); }
    // The panel the steps after a time live in, right after the services.
    var panel = el('section', { id: 'bk-panel', class: 'bk-panel', hidden: true, 'aria-label': 'Book' });
    var detailsBox = el('div', { id: 'bk-details', class: 'bk-box', hidden: true });
    var reviewBox = el('div', { id: 'bk-review', class: 'bk-box', hidden: true });
    panel.appendChild(detailsBox);
    panel.appendChild(reviewBox);
    var anchor = isShop ? document.getElementById('shop-menu') : document.getElementById('services');
    anchor.parentNode.insertBefore(panel, anchor.nextSibling);
    // While a payment is unsettled, a tap on a service or a time leads to it.
    function toUnsettled(e) {
      if (!B.unsettled || onPicture(e) || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      e.stopPropagation();
      reveal(panel);
    }
    [list, gold].forEach(function (n) { if (n) { n.addEventListener('click', toUnsettled, true); n.addEventListener('keydown', toUnsettled, true); } });
    // From the tap on Book until its answer, what is being booked can't be
    // changed: another time or service then would be booked with no new tap.
    // A refusal on the card is an answer: everything can be changed again.
    function sending() { var b = B.ui && B.ui.bookBtn; return !!(b && b.isConnected && b.disabled && b.getAttribute('data-sent') === '1' && B.ui.bookErr.hidden && !reviewBox.hidden); }
    function whileSending(e) {
      if (!sending() || onPicture(e) || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') || e.target.closest('a[href]')) return;
      if (!e.target.closest('button, label, input, select, [role="button"], .bk-svc')) return;
      e.preventDefault();
      e.stopPropagation();
    }
    [list, gold, panel].forEach(function (n) { if (n) { n.addEventListener('click', whileSending, true); n.addEventListener('keydown', whileSending, true); } });

    // What is still being put back (B.restore) stays saved, so a second quick reload loses nothing.
    function remember() {
      var back = B.restore || {};
      var keep = {
        svc: B.svc ? B.svc.key : null,
        place: B.place ? B.place.id : null,
        choice: B.choice,
        day: B.days[B.dayIndex] ? B.days[B.dayIndex].key : back.day || null,
        slot: B.slot ? B.slot.start.toISOString() : back.slot || null,
        pro: B.slot ? (B.slot.pro ? B.slot.pro.proId : null) : back.pro || null,
        email: B.saved.email || null,
        stage: B.saved.stage || null,
        why: B.saved.why || null,
        note: B.saved.note || null,
        typed: { first: B.typed.first || '', last: B.typed.last || '', email: B.typed.email || '', phone: B.typed.phone || '', state: B.typed.state || '' }
      };
      B.saved = keep;
      writeJson('session', CHECKOUT_KEY + ':' + location.pathname, keep);
    }

    // ---- Services the server would refuse never show ----------------------
    // The app's rules (BNSCore webSkin.ts, with the app's own
    // lib/skinServiceRulesCore.ts and lib/medicalServiceWords.ts): with the
    // microneedling and RF facial rule not live (skin_service_rules can't be
    // read, or is empty), 205's flat medical list; live, 211's lists plus each
    // microneedling or RF facial service a booking would refuse today (on a
    // pro page one no place takes or this page's place refuses, on a shop page
    // a team offering no place takes and a menu item no one can then take;
    // every one of them while the server's answer is missing). Read before
    // the services are wired, so a hidden one can never be tapped, kept or
    // put back after a reload. The page itself is already drawn: nothing waits
    // on this but the tap that started booking.
    B.hidden = {};     // service keys left out
    B.hiddenNames = {}; // and their names (a pro's rows are matched by name)
    B.rangeChanged = {}; // shop items some pros were left out of
    function skinFilter(rules) {
      if (!isShop) {
        var all = B.ctx.services || [];
        var needAnswer = rules && all.some(function (s) { return C.webIsSkinService(s); });
        return (needAnswer ? C.loadWebSkinNotBookable(B.ctx.pro.id) : Promise.resolve(null)).then(function (answer) {
          var hidden = C.webProHiddenIds(all, rules, answer, B.place ? B.place.id : null);
          B.ctx.services = all.filter(function (s) {
            if (!hidden.has(s.id)) return true;
            B.hidden[s.id] = true;
            B.hiddenNames[s.name] = true;
            return false;
          });
        });
      }
      var ids = rules ? C.webShopSkinIds(shopPage) : [];
      return (ids.length ? C.loadWebSkinClosedEverywhere(ids) : Promise.resolve(null)).then(function (closed) {
        var before = shopPage.menu || [];
        var after = C.webShopPage(shopPage, rules, closed);
        var kept = {};
        (after.menu || []).forEach(function (m) { kept[m.shop_service_id] = m; });
        before.forEach(function (m) {
          var k = kept[m.shop_service_id];
          if (!k) { B.hidden[m.shop_service_id] = true; B.hiddenNames[m.name] = true; return; }
          if (k.min_price_cents !== m.min_price_cents || k.max_price_cents !== m.max_price_cents) B.rangeChanged[m.shop_service_id] = true;
        });
        shopPage = after;
        if (teamPro) teamPro = (after.team || []).filter(function (p) { return p.pro_id === teamPro.pro_id; })[0] || { pro_id: teamPro.pro_id, offerings: [] };
      });
    }

    // ---- The services the client can tap --------------------------------
    // A pro: the context's services, by position. A shop: the menu items
    // (for a team pro's link, only theirs).
    function serviceList() {
      var out = [];
      if (!isShop) {
        (B.ctx.services || []).forEach(function (s) {
          out.push({ key: s.id, id: s.id, name: s.name, duration: Number(s.duration_minutes) || 0, priceCents: Number(s.price_cents) || 0,
            mode: s.payment_mode === 'cash' || (s.payment_mode === undefined && B.ctx.pro && B.ctx.pro.payment_mode === 'cash') ? 'cash' : Number(s.deposit_cents) > 0 ? 'deposit' : 'card',
            depositCents: Number(s.deposit_cents) || 0, depositRefundable: !!s.deposit_refundable, inApp: inAppReason(s) });
        });
      } else {
        (shopPage.menu || []).forEach(function (m) {
          if (teamPro && !(teamPro.offerings || []).some(function (o) { return o.shop_service_id === m.shop_service_id; })) return;
          out.push({ key: m.shop_service_id, shopServiceId: m.shop_service_id, name: m.name, duration: Number(m.duration_minutes) || 0,
            minCents: m.min_price_cents, maxCents: m.max_price_cents, rangeChanged: !!B.rangeChanged[m.shop_service_id] });
        });
      }
      return out;
    }

    // A service the page shows but the web can't book: why, in plain words.
    // The server says so for each service (bookable false, `off` with its words).
    function inAppReason(s) {
      if (s.bookable !== false) return null;
      var off = s.off || {};
      return { text: off.message || 'Please book this service in the BookNStyle app.', app: !off.code || !!IN_THE_APP[off.code] };
    }
    // The rest of a pro's menu, drawn under the first three by the page's own
    // row function (index.html showPro), so every row looks the same.
    // The rows drawn first came from an earlier read: each gets its service
    // its own id, else the same name and price, else the only one of that name.
    // A row without an id whose service is gone or was renamed since is taken away;
    // one with an id is left out by wireServices, or gets its new name there.
    function matchRows() {
      var rows = Array.prototype.slice.call(list.children);
      var left = (B.ctx.services || []).slice();
      function give(li, s) { left.splice(left.indexOf(s), 1); li.setAttribute('data-svc', s.id); }
      function open(li) { return !li.getAttribute('data-svc'); }
      function named(li) { return left.filter(function (s) { return s.name === rowName(li); }); }
      rows.forEach(function (li) {
        var id = li.getAttribute('data-svc') || li.getAttribute('data-service-id');
        var s = id && left.filter(function (x) { return x.id === id; })[0];
        if (s) give(li, s);
      });
      rows.filter(open).forEach(function (li) {
        var same = named(li).filter(function (s) { return (Number(s.price_cents) || 0) === Number(li.getAttribute('data-cents')); });
        var s = same.filter(function (x) { return durationText(Number(x.duration_minutes) || 0) === rowMinutes(li); })[0] || same[0];
        if (s) give(li, s);
      });
      rows.filter(open).forEach(function (li) {
        var s = named(li);
        if (s.length === 1 && rows.filter(function (x) { return open(x) && rowName(x) === rowName(li); }).length === 1) { give(li, s[0]); return; }
        if (B.hiddenNames[rowName(li)]) return; // wireServices leaves it out
        list.removeChild(li);
      });
    }
    function rowName(li) { var n = li.querySelector('.svc-name'); return n && n.firstChild ? String(n.firstChild.textContent) : ''; }
    function rowMinutes(li) { var d = li.querySelector('.svc-dur'); return d ? d.textContent : null; }
    // The name a row shows, and its picture's, as the server has it now.
    function putName(li, name) {
      if (rowName(li) === name) return;
      li.querySelector('.svc-name').firstChild.textContent = name;
      var pic = li.querySelector('button.svc-pic');
      if (!pic || !pic.bnsPicture) return;
      pic.setAttribute('aria-label', (pic.bnsPicture.video ? 'Watch the video of ' : 'See the picture of ') + name);
      pic.bnsPicture.name = name;
    }
    // The minutes a row shows, as the server has them now, in the row's own words:
    // a row of the whole menu has its category beside them (index.html addService).
    function putMinutes(li, min) {
      var d = li.querySelector('.svc-dur');
      var craft = li.getAttribute('data-craft');
      var text = craft ? (min ? min + ' min \u00b7 ' : '') + craft : durationText(min);
      if (d && text) d.textContent = text;
      else if (d) d.parentNode.removeChild(d);
      else if (text) li.querySelector('.svc-name').appendChild(el('span', { class: 'svc-dur', text: text }));
    }
    function drawRest() {
      if (isShop || !page.addService || !list) return;
      matchRows();
      (B.ctx.services || []).forEach(function (s) {
        if (Array.prototype.some.call(list.children, function (li) { return li.getAttribute('data-svc') === s.id; })) return;
        // Left out of the first view on purpose (medical and skin services).
        if (s.bookable === false && s.off && s.off.code === 'service_in_app' && !s.needs_repro_ok) return;
        page.addService(s).setAttribute('data-svc', s.id);
      });
      if (list.children.length) list.hidden = false;
    }

    function wireServices() {
      var services = serviceList();
      var rows = list ? list.children : [];
      var byName = {};
      services.forEach(function (s) { (byName[s.name] = byName[s.name] || []).push(s); });
      for (var i = 0; i < rows.length; i++) {
        (function (li) {
          var nameNode = li.querySelector('.svc-name');
          var nm = nameNode && nameNode.firstChild ? String(nameNode.firstChild.textContent) : '';
          var key = li.getAttribute('data-svc');
          var s = key && B.hidden[key] ? null : (key && services.filter(function (x) { return x.key === key; })[0]) || (isShop && byName[nm] && byName[nm].shift());
          if (!s) {
            // A service the server would refuse: never shown, never tapped.
            if ((key && (B.hidden[key] || !isShop)) || B.hiddenNames[nm]) { li.hidden = true; li.setAttribute('aria-hidden', 'true'); var off = nameNode; if (off) { off.removeAttribute('tabindex'); off.removeAttribute('role'); } }
            return;
          }
          li.classList.add('bk-svc');
          s.opener = nameNode;
          nameNode.setAttribute('role', 'button');
          nameNode.setAttribute('tabindex', '0');
          nameNode.setAttribute('aria-expanded', 'false');
          nameNode.setAttribute('aria-label', 'Choose ' + s.name + (s.duration ? ', ' + durationText(s.duration) : ''));
          li.addEventListener('click', function (e) { if (e.target.closest('.bk-times') || onPicture(e)) return; pick(s, li); });
          li.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === nameNode) { e.preventDefault(); pick(s, li); } });
          s.li = li;
          if (!isShop) { putName(li, s.name); putMinutes(li, s.duration); li.setAttribute('data-cents', String(s.priceCents)); }
          li.removeAttribute('data-app-only');
          // A shop item some pros were left out of: its range from the pros left.
          // The page drew "$lo to $hi" with the fee in (index.html rangeText).
          if (isShop && !teamPro && s.rangeChanged) {
            var price = li.querySelector('.svc-price');
            var lo = Math.min(Number(s.minCents) || 0, Number(s.maxCents) || 0) + (Number(B.ctx.booking_fee_cents) || 0);
            var hi = Math.max(Number(s.minCents) || 0, Number(s.maxCents) || 0) + (Number(B.ctx.booking_fee_cents) || 0);
            if (price && price.firstChild && price.firstChild.nodeType === 3) price.firstChild.textContent = lo === hi ? money(lo) : money(lo) + ' to ' + money(hi);
          }
        })(rows[i]);
      }
      return services;
    }

    // ---- Prices after sign-in (decision 13 A): the same as the app ------
    // The server's me.display for this page (for a shop, with the shop's
    // state, as lib/shopPrices.ts shopAllIn): all-in or round prices, the
    // same rule for the menu and for "Who would you like?".
    function priceAllIn() { var d = B.me && B.me.display; return d && typeof d.all_in === 'boolean' ? d.all_in : page.allIn !== false; }
    function feeShown() { return priceAllIn() ? Number(B.ctx.booking_fee_cents) || 0 : 0; }
    function applyPriceDisplay() {
      refreshChooser();
      var fee = Number(B.ctx.booking_fee_cents) || 0;
      var allIn = priceAllIn();
      services.forEach(function (s) {
        var price = s.li && s.li.querySelector('.svc-price');
        if (!price) return;
        var text;
        var taxNote = null;
        if (!isShop) {
          text = money(s.priceCents + (allIn ? fee : 0));
          taxNote = C.menuTaxNote(B.taxSetup, s.id, B.place && B.place.id);
        } else {
          var own = teamPro ? (teamPro.offerings || []).filter(function (o) { return o.shop_service_id === s.shopServiceId; })[0] : null;
          var add = allIn ? fee : 0;
          text = own ? C.proPriceLine((Number(own.price_cents) || 0) + add, 0, false) : C.menuRangeLine((Number(s.minCents) || 0) + add, (Number(s.maxCents) || 0) + add, 0, false);
        }
        text = text.replace(/\.00\b/g, '');
        clear(price);
        price.appendChild(document.createTextNode(text));
        if (allIn && fee) price.appendChild(el('span', { class: 'svc-fee', text: 'includes ' + money(fee) + ' booking fee' }));
        if (taxNote) price.appendChild(el('span', { class: 'svc-fee', text: taxNote }));
      });
      // Round prices never stand alone where the law asks for the line (New Jersey).
      var note = document.getElementById('bk-fee-notice');
      if (note && note.parentNode) note.parentNode.removeChild(note);
      if (!allIn && B.me && B.me.display && B.me.display.fee_notice && list) {
        list.parentNode.insertBefore(el('p', { id: 'bk-fee-notice', class: 'state-note center', text: 'A ' + money(fee) + ' booking fee applies when you book.' }), list.nextSibling);
      }
    }
    // "Not you?": back to what a visitor sees.
    function resetPriceDisplay() { applyPriceDisplay(); }
    // Each pro's price in "Who would you like?", by the same rule as the menu.
    function refreshChooser() {
      var shown = document.querySelectorAll('.bk-pro[data-cents] .svc-price');
      for (var i = 0; i < shown.length; i++) {
        shown[i].textContent = money(Number(shown[i].parentNode.getAttribute('data-cents')) + feeShown());
      }
    }

    // The gold button with several services: what to do next, over the list, and one soft light on
    // the rows, so the tap is always answered. Gone once a service is opened.
    var chooseLine = null;
    function light(node) { node.classList.remove('bk-lit'); void node.offsetWidth; node.classList.add('bk-lit'); }
    function askService() {
      if (!chooseLine) {
        chooseLine = el('p', { class: 'bk-choose', text: 'Choose a service to see its times.' });
        list.parentNode.insertBefore(chooseLine, list);
      }
      light(list);
      reveal(chooseLine, chooseLine);
    }
    function serviceChosen(li) {
      list.classList.remove('bk-lit');
      if (!chooseLine) return;
      keepPlace(li, function () { chooseLine.parentNode.removeChild(chooseLine); chooseLine = null; });
    }

    // ---- Step 2: date strip and open times, in place under the service --
    var services = [];
    function opened(s, on) { s.li.classList.toggle('is-open', on); s.opener.setAttribute('aria-expanded', on ? 'true' : 'false'); }
    // byPage: the only service's times, shown before any tap.
    function pick(s, li, byPage) {
      if (B.svc === s && li.querySelector('.bk-times')) return;
      serviceChosen(li);
      services.forEach(function (x) { if (x.li) { opened(x, false); var t = x.li.querySelector('.bk-times'); if (t) t.parentNode.removeChild(t); } });
      if (B.restore && B.restore.svc !== s.key) B.restore = null;
      // The page's own row and placeholders from the tap (index.html waitOn): these take their place, unmoved.
      var here = li.querySelector('.bk-wait-box');
      if (here) { li.removeChild(here); li.classList.remove('bk-wait'); }
      B.svc = s;
      B.idPath = null;
      B.slot = null;
      B.dayIndex = 0;
      B.days = [];
      B.daysShown = DAYS_SHOWN;
      opened(s, true);
      hideAfterTimes();
      if (!byPage) API.count('service_chosen');
      var times = el('div', { class: 'bk-times' + (here ? ' is-here' : ''), role: 'group', 'aria-label': 'Choose a day and time for ' + s.name });
      li.appendChild(times);
      if (s.inApp) {
        times.setAttribute('aria-label', s.name);
        times.appendChild(el('p', { class: 'bk-help', role: 'status', text: s.inApp.text }));
        var go = s.inApp.app ? appLine() : null;
        if (go) times.appendChild(go);
        return;
      }
      if (!byPage) remember();
      return loadDays(times);
    }

    var week = null;
    var zone = null;
    function proZoneAndWeek() {
      if (isShop) return Promise.resolve();
      if (week && zone) return Promise.resolve();
      var proId = B.ctx.pro.id;
      return Promise.all([C.loadBookableWeek(proId), C.loadProTimeZones(proId)]).then(function (r) {
        week = r[0];
        zone = (B.place && B.place.time_zone) || C.zoneAt(r[1], B.place ? B.place.id : null) || 'America/New_York';
      });
    }
    function placeholderTimes(box) {
      var ph = el('div', { class: 'bk-times-ph', 'aria-hidden': 'true' });
      for (var i = 0; i < 8; i++) ph.appendChild(el('span', { class: 'ph bk-ph-chip' }));
      return ph;
    }
    // `day`: the day to stay on, while it is still open.
    function loadDays(box, day) {
      clear(box);
      sayWhy(box);
      box.appendChild(placeholderTimes());
      return proZoneAndWeek().then(function () {
        if (!box.isConnected) return; // another service was opened meanwhile
        var wanted = day || (B.restore && B.restore.day);
        var shown = B.daysShown;
        // A day under "Later dates" (kept from before a reload, say): as far as it takes.
        if (wanted) {
          var w = String(wanted).split('-');
          var now = isShop ? new Date() : C.pickerDateOf(C.civilDateIn(new Date(), zone));
          var away = Math.round((Date.UTC(w[0], w[1] - 1, w[2]) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
          while (away >= B.daysShown && B.daysShown < (isShop ? MAX_DAYS : 800)) B.daysShown = laterDays();
        }
        B.days = buildDays();
        var first = wanted ? dayAt(wanted) : -1;
        // Only when it really is one of them.
        if (wanted && first < 0 && B.daysShown !== shown) { B.daysShown = shown; B.days = buildDays(); }
        var from = 0;
        if (day && first >= 0 && !B.days[first].open) { from = first; first = -1; } // closed since: the next open day
        // No day asked for: the first open day, moving on by itself while a
        // day has no open times left (today after the last time, say).
        B.autoDay = first < 0;
        function openFrom(j) { for (; j < B.days.length; j++) if (B.days[j].open) return j; return -1; }
        if (first < 0) first = openFrom(from);
        if (first < 0) first = openFrom(0);
        B.dayIndex = Math.max(0, first);
        drawTimes(box);
      }, function () {
        if (!box.isConnected) return;
        clear(box);
        sayWhy(box);
        box.appendChild(el('p', { class: 'bk-err', role: 'alert', text: words('times_failed') }));
        box.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Try again', on: { click: function () { loadDays(box, day); } } }));
      });
    }
    function laterDays() { return B.daysShown < MAX_DAYS ? MAX_DAYS : B.daysShown + MORE_DAYS; }
    // Why the client is back at the times, over them.
    function sayWhy(box) {
      var why = B.timesNotice;
      if (why) box.appendChild(el('p', { class: 'bk-notice', role: 'alert', text: typeof why === 'string' ? words(why) : wordsFor(why) }));
    }
    function dayAt(key) { for (var i = 0; i < B.days.length; i++) if (B.days[i].key === key) return i; return -1; }
    function buildDays() {
      var out = [];
      if (isShop) {
        C.shopDays(shopPage, Math.min(B.daysShown, MAX_DAYS)).forEach(function (d) {
          var date = C.pickerDateOf(d.day);
          out.push({ civil: d.day, date: date, open: d.open, key: d.day.year + '-' + d.day.month + '-' + d.day.day });
        });
        return out;
      }
      var today = C.civilDateIn(new Date(), zone);
      for (var i = 0; i < B.daysShown; i++) {
        var date = new Date(today.year, today.month - 1, today.day + i);
        var civil = C.civilDateOf(date);
        out.push({ civil: civil, date: date, open: C.isDayOpen(week, date), key: civil.year + '-' + civil.month + '-' + civil.day });
      }
      return out;
    }
    // More than one place: the client picks, as in the app. The time zone, the
    // tax and how the pro is paid follow the place.
    function placePicker(box) {
      var g = el('div', { class: 'bk-places', role: 'group', 'aria-label': 'Where' }, [el('p', { class: 'bk-label', text: 'Where' })]);
      B.places.forEach(function (p) {
        var on = B.place && B.place.id === p.id;
        g.appendChild(el('button', { type: 'button', class: 'bk-pro' + (on ? ' is-on' : ''), 'aria-pressed': on ? 'true' : 'false', on: { click: function () {
          if (B.place && B.place.id === p.id) return;
          B.place = p;
          week = null; zone = null;
          B.slot = null;
          B.restore = null;
          B.another = false;
          B.days = [];
          remember();
          hideAfterTimes();
          applyPriceDisplay();
          loadDays(box);
        } } }, [el('span', { text: p.name || p.area || 'This place' }), p.name && p.area ? el('span', { class: 'bk-help', text: p.area }) : null]));
      });
      return g;
    }
    var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    // later: the first of the days just added, in view in the strip with the keyboard on it.
    function drawTimes(box, later) {
      clear(box);
      var why = B.timesNotice;
      var moved = B.placeGone;
      if (moved) box.appendChild(el('p', { class: 'bk-notice', role: 'alert', text: words('place_changed') }));
      sayWhy(box);
      B.timesNotice = null;
      B.placeGone = false;
      if (B.places.length > 1) box.appendChild(placePicker(box));
      var strip = el('div', { class: 'bk-days', role: 'listbox', 'aria-label': 'Day' });
      B.days.forEach(function (d, i) {
        var b = el('button', {
          type: 'button', class: 'bk-day' + (i === B.dayIndex ? ' is-on' : ''), role: 'option',
          'aria-selected': i === B.dayIndex ? 'true' : 'false', disabled: !d.open,
          'aria-label': d.date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + (d.open ? '' : ', closed')
        }, [el('span', { class: 'bk-dow', text: DOW[d.date.getDay()] }), el('span', { class: 'bk-dnum', text: String(d.date.getDate()) }), el('span', { class: 'bk-mon', text: MON[d.date.getMonth()] })]);
        b.addEventListener('click', function () { B.autoDay = false; B.dayIndex = i; B.slot = null; B.restore = null; B.another = false; hideAfterTimes(); remember(); drawTimes(box); });
        strip.appendChild(b);
      });
      if (!isShop || B.daysShown < MAX_DAYS) {
        strip.appendChild(el('button', { type: 'button', class: 'bk-day bk-more', text: 'Later dates', on: { click: function () { var from = B.days.length; B.daysShown = laterDays(); B.days = buildDays(); drawTimes(box, from); } } }));
      }
      box.appendChild(strip);
      var note = isShop ? C.zoneNote(shopPage.shop.time_zone) : C.zoneNote(zone);
      if (note) box.appendChild(el('p', { class: 'bk-help', text: note }));
      var grid = el('div', { class: 'bk-slots', role: 'group', 'aria-label': 'Time' });
      box.appendChild(grid);
      grid.appendChild(placeholderTimes());
      var sel = B.days[B.dayIndex];
      if (sel) setTimeout(function () { var d = strip.children[later || B.dayIndex]; if (d && later) d.focus({ preventScroll: true }); if (d) strip.scrollLeft = d.offsetLeft - strip.offsetLeft - (strip.clientWidth - d.offsetWidth) / 2; }, 0); // the strip only: the page never moves
      if (!sel || !sel.open) { clear(grid); grid.appendChild(el('p', { class: 'bk-help', text: 'Closed this day. Please pick another day.' })); return; }
      openTimesFor(sel).then(function (slots) {
        if (!grid.isConnected) return; // drawn again meanwhile
        clear(grid);
        if (!slots.length && B.autoDay) {
          for (var n = B.dayIndex + 1; n < B.days.length && n <= B.dayIndex + 14; n++) {
            // Drawn again on the next day: what was said over the times is said there too.
            if (B.days[n].open) { B.dayIndex = n; B.timesNotice = why; B.placeGone = moved; drawTimes(box); return; }
          }
          B.autoDay = false;
        }
        if (!slots.length) { grid.appendChild(el('p', { class: 'bk-help', text: 'No open times this day. Please pick another day.' })); toTimesNow(); putBack(sel, slots, box, grid, {}); return; }
        B.autoDay = false;
        // Morning, Afternoon and Evening, as in the app: a day of quarter hours reads at a glance.
        var btnOf = {};
        C.groupByPartOfDay(slots, function (t) { return t.min; }).forEach(function (part) {
          grid.appendChild(el('p', { class: 'bk-part', text: part.label }));
          var g = el('div', { class: 'bk-grid' });
          grid.appendChild(g);
          part.items.forEach(function (t) {
            var on = B.slot && B.slot.start.getTime() === t.start.getTime();
            var b = el('button', { type: 'button', class: 'bk-time' + (on ? ' is-on' : ''), 'aria-pressed': on ? 'true' : 'false', text: t.label });
            b.addEventListener('click', function () { chooseTime(t, grid, b); });
            btnOf[t.start.getTime()] = b;
            g.appendChild(b);
          });
        });
        toTimesNow();
        putBack(sel, slots, box, grid, btnOf);
        if (B.unsettled) restTimes();
      }, function () {
        clear(grid);
        grid.appendChild(el('p', { class: 'bk-err', role: 'alert', text: words('times_failed') }));
        grid.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Try again', on: { click: function () { drawTimes(box); } } }));
      });
    }
    // The list was drawn again under a moving page (Safari stops the move there): into view now.
    function toTimesNow() { if (B.toTimes) { B.toTimes = false; reveal(B.svc.li); toOpener(); } }
    // Back after a reload: the same time (and at a shop the same pro), if it is still open.
    function putBack(sel, slots, box, grid, btnOf) {
      var r = B.restore;
      if (B.slot || !r || !r.slot) return;
      var again = slots.filter(function (t) { return t.start.toISOString() === r.slot && (!r.pro || !t.pros || t.pros.some(function (p) { return p.proId === r.pro; })); })[0];
      if (again) { chooseTime(again, grid, btnOf[again.start.getTime()], true); return; }
      B.restore = null;
      if (!B.another) return;
      // "Try another card", and the time can't be put back: taken only when its own day is the one shown.
      B.another = false;
      if (sel.key === r.day) box.insertBefore(el('p', { class: 'bk-notice', role: 'alert', text: words(new Date(r.slot) <= new Date() ? 'time_passed' : 'slot_taken') }), box.firstChild);
      reveal(B.svc.li);
      toOpener();
    }
    // The service as it is now: a pro may change its name or minutes while the
    // page is open (its price and policy come with the server's words). true
    // when what the client sees is no longer so, 'gone' when it is switched off.
    // No answer: the server decides.
    function serviceChanged() {
      var s = B.svc;
      if (isShop || !s || !s.id) return Promise.resolve(false);
      return Promise.race([fetch(SUPABASE_URL + '/rest/v1/services?select=id,name,duration_minutes&is_active=eq.true&id=eq.' + encodeURIComponent(s.id), { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } })
        .then(function (r) { return r.ok ? r.json() : null; }), wait(4000)]).then(function (rows) {
        var now = Array.isArray(rows) && rows.filter(function (x) { return x.id === s.id; })[0];
        var min = now ? Number(now.duration_minutes) || 0 : 0;
        if (Array.isArray(rows) && !now) return 'gone';
        if (!now || typeof now.name !== 'string' || (now.name === s.name && min === s.duration)) return false;
        s.name = now.name;
        s.duration = min;
        (B.ctx.services || []).forEach(function (x) { if (x.id === s.id) { x.name = now.name; x.duration_minutes = min; } });
        if (s.li) {
          putName(s.li, now.name);
          putMinutes(s.li, min);
          s.opener.setAttribute('aria-label', 'Choose ' + now.name + (min ? ', ' + durationText(min) : ''));
        }
        return true;
      }).catch(function () { return false; });
    }
    // Just before Book: null when the time and the service still stand, else why not.
    function whyNotNow() {
      var day = B.days[B.dayIndex];
      return Promise.all([serviceChanged(), openTimesFor(day)]).then(function (r) {
        if (!B.slot) return 'slot_taken';
        if (r[0] === 'gone') return 'not_bookable';
        if (!r[0]) return stillOpen(r[1]) ? null : 'slot_taken';
        // Longer or shorter now: its open times are worked out again.
        return openTimesFor(day).then(function (slots) { return { changed: true, open: stillOpen(slots) }; });
      });
    }
    function serviceNew(why) { if (why.open) { idle(B.ui); showReview(true, 'service_changed'); } else refuse('service_changed'); }
    // The review card was drawn again while the check was under way: nothing is
    // sent for the old one. What changed is said on the new one.
    function drawnAgain(ui, why) {
      if (B.ui === ui && B.slot && B.slot === ui.slot) return false;
      if (why && why.changed && B.slot && !reviewBox.hidden) showReview(true, 'service_changed');
      return true;
    }
    function minutesOf(slot) { var p = String(slot).split(':'); return Number(p[0]) * 60 + Number(p[1]); }
    function openTimesFor(day) {
      if (isShop) {
        var range = C.shopDayRange(shopPage, day.civil);
        if (!B.order) B.order = C.shuffledOrder((shopPage.team || []).map(function (p) { return p.pro_id; }), B.seed);
        return C.db.rpc('get_shop_busy_times', { p_shop_id: shopPage.shop.id, p_from: range.from.toISOString(), p_to: range.to.toISOString() }).then(function (r) {
          if (r.error) throw r.error;
          return C.openTimes({ page: shopPage, shopServiceId: B.svc.shopServiceId, day: day.civil, busy: r.data || [], proId: teamPro ? teamPro.pro_id : null, order: B.order })
            .map(function (o) { return { start: o.start, min: minutesOf(o.slot), label: C.formatSlotLabel(o.slot), pros: o.pros }; });
        });
      }
      return C.loadBusyRanges(B.ctx.pro.id, day.date, { timeZone: zone }).then(function (busy) {
        return C.openSlotsForDay({ day: day.date, week: week, durationMin: B.svc.duration, busy: busy, timeZone: zone })
          .map(function (s) { return { start: C.slotStart(day.date, s, zone), min: minutesOf(s), label: C.formatSlotLabel(s) }; });
      });
    }

    function chooseTime(t, grid, btn, quiet) {
      var buttons = grid.querySelectorAll('.bk-time');
      for (var i = 0; i < buttons.length; i++) { buttons[i].classList.remove('is-on'); buttons[i].setAttribute('aria-pressed', 'false'); }
      if (btn) { btn.classList.add('is-on'); btn.setAttribute('aria-pressed', 'true'); }
      var old = grid.parentNode.querySelector('.bk-pros');
      if (old) old.parentNode.removeChild(old);
      if (isShop && t.pros && t.pros.length > 1 && !teamPro) {
        // "Any available pro": every free pro, each with their own price, and the client picks (the app's rule).
        var box = el('div', { class: 'bk-pros', role: 'group', 'aria-label': 'Who would you like?' }, [el('p', { class: 'bk-label', text: 'Who would you like?' })]);
        t.pros.forEach(function (p) {
          var wasMine = quiet && B.restore && B.restore.pro === p.proId;
          var b = el('button', { type: 'button', class: 'bk-pro', 'data-cents': String(Number(p.priceCents) || 0) }, [el('span', { text: p.name }), el('span', { class: 'svc-price', text: money(p.priceCents + feeShown()) })]);
          b.addEventListener('click', function () {
            var all = box.querySelectorAll('.bk-pro');
            for (var k = 0; k < all.length; k++) all[k].classList.remove('is-on');
            b.classList.add('is-on');
            timeChosen({ start: t.start, label: t.label, pro: p });
          });
          box.appendChild(b);
          if (wasMine) { b.classList.add('is-on'); timeChosen({ start: t.start, label: t.label, pro: p }, true); }
        });
        grid.parentNode.appendChild(box);
        return;
      }
      timeChosen({ start: t.start, label: t.label, pro: isShop ? (t.pros || [])[0] : null }, quiet);
    }

    // While the steps after a time are open, they hold the one Book button:
    // the gold button under the services steps aside (no two Book buttons).
    var cta = gold ? gold.parentNode : null;
    function hideAfterTimes() {
      if (cta) cta.hidden = false;
      panel.hidden = true;
      detailsBox.hidden = true;
      reviewBox.hidden = true;
      stopTimer();
    }

    // The pro this time is with, signed in: the server never books a pro with themselves, so the page
    // says so before the card (a shop's owner may book their team).
    function ownPage() {
      var id = session && session.user_id;
      return !!id && id === (isShop ? B.slot && B.slot.pro && B.slot.pro.proId : B.ctx.pro && B.ctx.pro.id);
    }
    // ---- Step 3: the one screen, or the email and code -----------------
    function timeChosen(slot, quiet) {
      B.restore = null;
      B.slot = slot;
      if (!quiet) B.another = false;
      B.toTimes = false;
      remember();
      API.count('time_chosen');
      var over = !quiet && B.svc.li.querySelectorAll('.bk-times > .bk-notice');
      if (over && over.length) keepPlace(B.svc.li.querySelector('.bk-slots') || B.svc.li, function () { Array.prototype.forEach.call(over, function (n) { n.parentNode.removeChild(n); }); });
      if (!ownPage()) stripeReady().catch(function () { /* asked again by the card step */ }); // never before a time; the card box opens sooner
      hideBanner();
      panel.hidden = false;
      if (cta) cta.hidden = true;
      if (session) {
        detailsBox.hidden = true;
        return toReview(quiet);
      }
      if (guestsWelcome()) return toReview(quiet);
      askEmail(quiet);
    }
    // A new client books with their email and phone, no code (379): the server's answer in the context.
    function guestsWelcome() { return !!(B.ctx && B.ctx.guest === true); }
    // Signed in: the client's own facts and the pro's tax, then the review
    // card. The card never shows without the tax read: a total that leaves
    // the tax out is never shown as the total.
    // Until it is drawn, the card on the screen may be for another time: its Book rests.
    function toReview(quiet) {
      restBook();
      if (!session && guestsWelcome()) {
        return factsReady().then(function (ok) {
          if (tooLate()) return;
          if (!ok) { stuck(function () { toReview(quiet); }); return; }
          showReview(quiet);
          // Back after a reload while waiting for the code (Instagram, when the client goes to Mail).
          if (B.saved.stage === 'code' && B.saved.email) toCode({ why: B.saved.why, resumed: true });
        });
      }
      if (ownPage()) { showReview(quiet); return Promise.resolve(); }
      var outs = B.outs;
      return Promise.all([loadMe(), factsReady()]).then(function (r) {
        // "Not you?" meanwhile has drawn the next person's step already.
        if (tooLate() || outs !== B.outs) return;
        if (!r[0]) { if (session) { stuck(function () { toReview(quiet); }); return; } askEmail(quiet); return; }
        if (B.me.needs_details) { moreDetails(); return; }
        if (!r[1]) { stuck(function () { toReview(quiet); }); return; }
        // A guest's browser whose email has to be proven now: the code, in place.
        if (B.block && B.me.guest === true && codeInstead(B.block.code)) { guestToCode(B.block.code, { status: 403, data: { code: B.block.code } }); return; }
        showReview(quiet);
      });
    }
    function restBook() {
      if (!B.ui || sending()) return;
      B.ui.bookBtn.disabled = true;
      B.ui.bookBtn.removeAttribute('data-sent');
    }
    // An answer for the card that has nothing to draw any more: the client left the time, or a booking is on
    // its way or not settled yet. A card drawn over that one would let them book, and pay, a second time.
    function tooLate() { return !B.slot || B.unsettled || sending(); }
    function stuck(again) {
      clear(detailsBox);
      detailsBox.hidden = false;
      reviewBox.hidden = true;
      detailsBox.appendChild(el('p', { class: 'bk-err', role: 'alert', text: words('network') }));
      detailsBox.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Try again', on: { click: again } }));
      reveal(detailsBox);
    }
    var taxRead = null;
    function taxReady() {
      if (isShop) return Promise.resolve(true);
      if (taxRead) return taxRead;
      if (B.ctx.sales_tax !== undefined) { B.taxSetup = C.parseSalesTaxSetup(B.ctx.sales_tax); taxRead = Promise.resolve(true); return taxRead; }
      taxRead = C.db.rpc('pro_sales_tax_setup', { p_stylist_id: B.ctx.pro.id }).then(function (r) {
        if (r.error) { taxRead = null; return false; }
        B.taxSetup = C.parseSalesTaxSetup(r.data);
        return true;
      });
      return taxRead;
    }
    function factsReady() { return Promise.all([taxReady(), ownModeReady()]).then(function (r) { return r[0]; }); }
    // A pro who takes card and cash, whose card payments can't run right now, is paid in person only
    // (225), and the server's policies then have one more line. A pro whose own setting is cash looks
    // the same in the context but has no such line, so the setting itself is read then (public, the
    // read the app makes too: profiles.payment_mode). Without an answer the page goes on, and says
    // why the box is asked for twice.
    function ownModeReady() {
      if (payOptions() !== 'cash_only' || B.ownMode !== undefined) return Promise.resolve();
      var read = C.db.from('profiles').select('payment_mode').eq('id', B.ctx.pro.id).maybeSingle();
      return Promise.race([Promise.resolve(read).then(function (r) { if (!r.error) B.ownMode = (r.data && r.data.payment_mode) || null; }, function () {}), wait(4000)]);
    }
    // The way to pay the policies are written for, or null: the pro's own setting says it all.
    function choiceInWords(f) {
      if (f.mode === 'deposit') return null;
      var ways = payOptions();
      return ways === 'both' ? B.choice : ways === 'cash_only' && B.ownMode === 'card' ? 'in_person' : null;
    }
    // The ways this pro takes payment at this place now (225, from the server):
    // 'both' lets the client choose; the first deposit rule stays the server's.
    function payOptions() { return isShop ? 'card_only' : (B.place && B.place.pay_options) || null; }
    function modeNow(s) {
      if (s.mode === 'deposit') return 'deposit';
      var ways = payOptions();
      if (ways === 'both') return B.choice === 'in_person' ? 'cash' : 'card';
      return ways === 'cash_only' ? 'cash' : ways === 'card_only' ? 'card' : s.mode;
    }
    function askEmail(quiet) {
      B.agreed = null;
      detailsBox.hidden = false;
      reviewBox.hidden = true;
      signInCard({
        container: detailsBox,
        siteKey: B.ctx.turnstile_site_key,
        saved: { email: B.saved.email || B.typed.email || lastEmail, stage: B.saved.stage },
        onChange: function (email, stage) { B.saved.email = email; B.saved.stage = stage; remember(); },
        onSignedIn: function (info) {
          B.saved.stage = null;
          remember();
          if (info.newAccount) { knownDetails(function () { toReview(); }); return; }
          toReview();
        }
      });
      if (!quiet) reveal(detailsBox, detailsBox.querySelector('.bk-h'));
    }
    function loadMe() {
      var asked = session && session.user_id;
      return Promise.all([API.me({ handle: page.handle, shopHandle: page.shopHandle, proHandle: page.proHandle }), refreshIfNeeded().then(function (s) { return s ? C.fetchMyBookingBlock() : null; })]).then(function (r) {
        var res = r[0];
        // Someone else is booking now ("Not you?"): an answer about the one before is dropped.
        if ((session && session.user_id) !== asked) return false;
        if (!res.ok || !res.data) { if (res.status === 401) setSession(null); return false; }
        B.me = res.data;
        var stop = B.me.stop;
        B.block = stop && stop.code !== 'needs_details' ? { code: stop.code, text: stop.message || words(stop.code), app: !!IN_THE_APP[stop.code] } : r[1] ? { code: r[1] === 'restricted' ? 'client_restricted' : '', text: C.bookingBlockMessage(r[1]), app: false } : null;
        applyPriceDisplay();
        return true;
      });
    }

    // ---- Step 4: review and book ----------------------------------------
    // The facts the review is built from: the page's (the context, the shop
    // page) until the server's own words for the service arrive, then the
    // server's price, deposit and refund rule (web_policy_words); after a
    // booking the server summed differently, its amounts (web-booking-pay
    // 'summary').
    function chosenFacts() {
      var s = B.svc;
      var f;
      if (!isShop) {
        f = { mode: modeNow(s), priceCents: s.priceCents, depositCents: s.mode === 'deposit' ? s.depositCents : 0, depositRefundable: s.depositRefundable, serviceId: s.id, name: (B.ctx.pro && B.ctx.pro.name) || '' };
      } else {
        var p = B.slot.pro || {};
        var team = (shopPage.team || []).filter(function (x) { return x.pro_id === p.proId; })[0] || {};
        var off = (team.offerings || []).filter(function (o) { return o.shop_service_id === s.shopServiceId; })[0] || {};
        f = { mode: 'card', priceCents: Number(p.priceCents) || 0, depositCents: Number(p.depositCents) || 0, depositRefundable: !!off.deposit_refundable, serviceId: p.serviceId, name: shopPage.shop.name, proName: p.name };
      }
      var w = B.serverWords[wordsKey(f.serviceId)];
      if (w) {
        if (!isShop && typeof w.payment_mode === 'string') f.mode = w.payment_mode === 'cash' ? 'cash' : w.payment_mode === 'deposit' ? 'deposit' : 'card';
        if (typeof w.price_cents === 'number') f.priceCents = w.price_cents;
        if (typeof w.deposit_cents === 'number') {
          if (isShop) f.depositCents = w.deposit_cents;
          else {
            if (typeof w.payment_mode !== 'string' && f.mode !== 'cash') f.mode = w.deposit_cents > 0 ? 'deposit' : 'card';
            f.depositCents = f.mode === 'deposit' ? w.deposit_cents : 0;
          }
        }
        if (typeof w.deposit_refundable === 'boolean') f.depositRefundable = w.deposit_refundable;
      }
      return f;
    }
    // The server's words are for one way to pay, one place and one time.
    function wordsKey(serviceId) { return [serviceId, payOptions() === 'both' ? B.choice : '-', B.place ? B.place.id : '-', B.slot ? B.slot.start.getTime() : '-'].join('|'); }
    function factsKey(f) { return [f.mode, taxFor(f), f.priceCents, f.depositCents, f.depositCents > 0 ? !!f.depositRefundable : '-'].join('|'); }
    // Those words, when they are the kind this card shows.
    function toldWords(serviceId) { var w = B.serverWords[wordsKey(serviceId)]; return w && wordsKind(w) === B.kind ? w : null; }
    // The words for this card. A box ticked before the sign-in keeps the words it was ticked for.
    function wordsHere(f) {
      if (calmFor(B.ctx) && !B.noClean) {
        var words31 = C.withPrivacyWords(buildAck(f));
        B.kind = 'guest';
        var asNew = toldWords(f.serviceId) || C.withCleanWords(words31, true);
        if (!session || B.agreed === agreedKey(asNew)) return asNew;
        B.kind = 'client';
        return toldWords(f.serviceId) || C.withCleanWords(words31, false);
      }
      B.kind = 'plain';
      var before = toldWords(f.serviceId) || buildAck(f);
      if (B.noPrivacy || !wantsPrivacy(B.me) || B.agreed === agreedKey(before)) return before;
      B.kind = 'privacy';
      return toldWords(f.serviceId) || C.withPrivacyWords(buildAck(f));
    }
    // What is charged now, and how the card field must be set up (the
    // server's checkoutPlan: a deposit booking and a credit that covers the
    // fee save the card; anything else pays the fee now).
    function moneyNow(f) {
      var fee = Number(B.ctx.booking_fee_cents) || 0;
      var co = B.checkout[f.serviceId];
      if (co) {
        return { fee: fee, credit: !!co.credit_applied, feeNow: Number(co.fee_cents) || 0, depositNow: Number(co.deposit_cents) || 0,
          today: Number(co.due_now_cents) || 0, mode: co.kind === 'fee_payment' ? 'payment' : 'setup' };
      }
      var credit = Number(B.me && B.me.credit_cents) > 0;
      var split = isShop ? f.depositCents > 0 : f.mode === 'deposit' && f.depositCents >= 50;
      var depositNow = split ? f.depositCents : 0;
      var feeNow = credit ? 0 : fee;
      return { fee: fee, credit: credit, feeNow: feeNow, depositNow: depositNow, today: feeNow + depositNow, mode: split || credit ? 'setup' : 'payment' };
    }
    function buildAck(f) {
      if (isShop) {
        return C.buildWebShopPolicyAck({ shopName: shopPage.shop.name, policy: shopPage.policy && shopPage.policy.cancellation_policy, priceCents: f.priceCents,
          rescheduleCutoffHours: shopPage.policy ? shopPage.policy.reschedule_cutoff_hours : null, depositCents: f.depositCents, depositRefundable: f.depositRefundable,
          termsVersion: termsVersion, appVersion: WEB_VERSION });
      }
      var facts = { paymentMode: f.mode, priceCents: f.priceCents, depositCents: f.depositCents, depositRefundable: f.depositRefundable, rescheduleCutoffHours: B.ctx.pro.reschedule_cutoff_hours };
      var lines = C.policyLines(facts, { freeRescheduleLine: C.RESCHEDULE_FREE_LINE, proCancelLine: C.PRO_CANCEL_CREDIT_TERMS });
      return C.buildWebPolicyAck({ proName: B.ctx.pro.name, policy: B.ctx.pro.cancellation_policy, facts: facts, lines: lines, termsVersion: termsVersion, appVersion: WEB_VERSION,
        paymentChoice: choiceInWords(f), taxCents: choiceInWords(f) === 'in_person' ? taxFor(f) : 0 });
    }
    function whenText() {
      var z = isShop ? shopPage.shop.time_zone : zone;
      return C.formatInZone(B.slot.start, { weekday: 'long', month: 'long', day: 'numeric' }, z) + ' at ' + keepTime(B.slot.label);
    }
    // "Not you?" on the review card: this browser forgets the sign-in, and
    // the next person books with their own email.
    function notYou() {
      B.outs = (B.outs || 0) + 1;
      B.me = null;
      B.checkout = {};
      B.idPath = null;
      B.block = null;
      dropCard();
      stopTimer();
      resetPriceDisplay();
      B.saved.email = null;
      B.saved.stage = null;
      B.typed = {};
      B.agreed = null;
      B.idBlob = null;
      B.saved.note = null;
      remember();
      if (guestsWelcome()) toReview(); else askEmail();
    }
    function homeState() { return isShop ? shopPage.shop.state || '' : (B.place && B.place.state) || ''; }
    // The state where the visit is, until the client says another one.
    function guestTyped() { if (!B.typed.state) { var st = homeState(); if (C.US_STATES.some(function (x) { return x[0] === st; })) B.typed.state = st; } return B.typed; }
    // The words of the policy lines, in one order: the database sends a line's
    // parts back in its own order (key, text, label), and that is not a change.
    function lineWords(ack) { return JSON.stringify((Array.isArray(ack.lines) ? ack.lines : []).map(function (l) { return [l.key, l.label, l.text]; })); }
    function sameWords(a, b) { return a.label_text === b.label_text && a.button_line === b.button_line && a.policy_text_shown === b.policy_text_shown && lineWords(a) === lineWords(b); }
    // Only the "Paying in person" line is new, at a pro whose card payments can't run right now.
    function inPersonOnly(w, shown) {
      return w.payment_choice === 'in_person' && w.pay_options === 'cash_only' && !shown.payment_choice &&
        w.label_text === shown.label_text && w.button_line === shown.button_line && w.policy_text_shown === shown.policy_text_shown &&
        lineWords({ lines: (w.lines || []).filter(function (l) { return l.key !== 'in_person'; }) }) === lineWords(shown);
    }
    function agreedKey(ack) { return JSON.stringify([ack.label_version, ack.label_text, ack.button_line, ack.policy_text_shown, lineWords(ack), B.factsKey, C.cleanKind && C.cleanKind(ack.label_version) ? B.payKey : '']); }

    // notice: a code whose words go at the top (the amounts just changed, say).
    // still: the page is not moved to that notice.
    function showReview(quiet, notice, still) {
      var guest = !session;
      var another = B.another;
      B.another = false;
      detailsBox.hidden = true;
      clear(detailsBox);
      reviewBox.hidden = false;
      // A client who can't book right now hears it before the card.
      if (ownPage()) {
        dropCard();
        stopTimer();
        clear(reviewBox);
        reviewBox.appendChild(whoLine('Signed in as', notYou));
        reviewBox.appendChild(el('p', { class: 'bk-notice bk-own', role: 'status', text: isShop && !teamPro ? "This time is with you, so you can't book it with your pro account. To try a booking, use a different email."
          : "This is your own page, so you can't book here with your pro account. To try a booking, use a different email." }));
        if (!quiet || another) reveal(reviewBox);
        return;
      }
      if (B.block) {
        dropCard();
        clear(reviewBox);
        reviewBox.appendChild(whoLine('Booking as', notYou));
        reviewBox.appendChild(el('p', { class: 'bk-notice', role: 'status', text: B.block.text }));
        if (B.block.app) reviewBox.appendChild(appLine() || el('span'));
        if (!quiet || another) reveal(reviewBox);
        return;
      }
      var f = chosenFacts();
      var m = moneyNow(f);
      B.factsKey = factsKey(f);
      var credit = m.credit;
      var taxCents = taxFor(f);
      var withTax = C.formatUsd(f.priceCents + taxCents);
      // Within 48 hours the price is held right after Book (done() below, stripe-secure-holds).
      var heldNow = C.heldRightAway(B.slot.start, f.priceCents + taxCents);
      var note = isShop
        ? (m.depositNow > 0 ? null : C.shopCardHoldNote({ shopName: shopPage.shop.name, price: withTax, creditCoversFee: credit, heldNow: heldNow }))
        : f.mode === 'cash' ? C.cashPayNote({ price: withTax, fee: C.formatUsd(m.fee), creditCoversFee: credit, chosen: payOptions() === 'both' })
          : f.mode === 'deposit' ? C.depositPayNote({ deposit: C.formatUsd(f.depositCents) })
            : C.cardHoldNote({ price: withTax, creditCoversFee: credit, heldNow: heldNow });
      var restCents = Math.max(0, f.priceCents - m.depositNow) + taxCents;
      var payLine = C.cleanPayLine ? C.cleanPayLine({ shop: isShop ? shopPage.shop.name : null, mode: f.mode, price: withTax, deposit: m.depositNow > 0 || f.mode === 'deposit', refundable: f.depositRefundable === true,
        rest: restCents > 0 ? C.formatUsd(restCents) : '', heldNow: m.depositNow > 0 ? C.heldRightAway(B.slot.start, restCents) : heldNow }) : '';
      B.payKey = [payLine, note, credit].join('|');
      var ack = B.ack = wordsHere(f);
      var calm = B.kind === 'guest' || B.kind === 'client';
      var name = isShop ? (f.proName ? f.proName + ' at ' + shopPage.shop.name : shopPage.shop.name) : B.ctx.pro.name;
      var top = document.createDocumentFragment(); // above the card field
      var end = document.createDocumentFragment(); // below it

      // What and when.
      var h = el('h2', { class: 'bk-h', text: 'Review and book' });
      top.appendChild(h);
      if (notice) { B.agreed = null; top.appendChild(el('p', { class: 'bk-notice', role: 'status', text: words(notice) })); }
      var sum = el('dl', { class: 'bk-sum' });
      function row(label, value, sub) {
        sum.appendChild(el('dt', { text: label }));
        return sum.appendChild(el('dd', {}, [value, sub ? el('span', { class: 'bk-help', text: sub }) : null]));
      }
      row(isShop ? 'With' : 'Pro', name);
      row('Service', B.svc.name, durationText(B.svc.duration));
      row('When', whenText());
      var place = isShop ? null : B.place;
      var area = isShop ? [shopPage.shop.city, shopPage.shop.state].filter(Boolean).join(', ') : (place && place.area) || '';
      // A place whose address is public on the page says it here too (index.html streetOf).
      var street = (page.streetOf && page.streetOf(place && place.id)) || '';
      var LATER = calm ? C.CLEAN.addressLater : 'The full address shows once you book.';
      var whereIs = street ? row('Where', street) : area ? row('Where', area, LATER) : null;
      top.appendChild(sum);
      top.appendChild(el('button', { type: 'button', class: 'bk-link', text: 'Change the time', on: { click: changeTime } }));

      // Card or cash at the appointment, when the pro takes both (225), the app's choice.
      if (payOptions() === 'both' && f.mode !== 'deposit') top.appendChild(payChoice(B.ctx.pro.name, B.choice, function (c) { B.choice = c; remember(); if (B.ui.slot === B.slot) showReview(true); }));

      // The money, itemized (section 2, step 4), from the facts above. The
      // server decides every amount and checks them again before any charge.
      // A new client's own state isn't known yet: the total with the fee in it always shows.
      top.appendChild(moneyBox({ mode: f.mode, priceCents: f.priceCents, taxCents: taxCents, taxLabel: taxLabel(), depositNow: m.depositNow, restHeld: isShop,
        fee: m.fee, credit: credit, today: m.today, feeNow: m.feeNow, allIn: guest || priceAllIn(), who: isShop ? shopPage.shop.name : B.ctx.pro.name, note: calm ? payLine : note, calm: calm }));
      if (B.me && B.me.voucher_note) top.appendChild(el('p', { class: 'bk-note', text: B.me.voucher_note }));

      // Who is booking: a new client's short form, or the sign-in this browser has.
      var who = el('div', { class: 'bk-whobox' });
      var form = null;
      function whoIsBooking() {
        who.appendChild(whoLine('Booking as', notYou));
        if (B.me && B.me.is_pro) who.appendChild(el('p', { class: 'bk-help', text: 'Signed in as a pro. You are booking as a client.' }));
      }
      function drawForm() {
        form = guestForm({ typed: guestTyped(), onType: remember, onCode: function () { toCode({}); }, calm: calm });
        clear(who).appendChild(form.node);
      }
      if (guest) drawForm(); else whoIsBooking();
      top.appendChild(who);

      // ID photo, only when the pro requires it (kept if the card is drawn again).
      if (!isShop && B.ctx.pro.requires_id) {
        var idBox = el('div', { class: 'bk-id' });
        var idIn = el('input', { id: 'bk-id', type: 'file', accept: 'image/jpeg,image/png,image/heic,image/heif,image/webp', class: 'bk-file' });
        var idState = el('p', { class: 'bk-help', role: 'status', text: B.idPath || B.idBlob ? 'ID photo added.' : '' });
        idBox.appendChild(el('h3', { class: 'bk-h3', text: C.ID_PHOTO_ROW_TITLE }));
        if (!calm) idBox.appendChild(el('p', { class: 'bk-help', text: C.ID_PHOTO_CARD_TEXT }));
        idBox.appendChild(idIn);
        idBox.appendChild(el('label', { class: 'btn btn--ghost btn--block', for: 'bk-id', text: 'Add a photo of your ID' }));
        idBox.appendChild(idState);
        idBox.appendChild(el('p', { class: 'bk-help', text: C.ID_PHOTO_CONSENT_LINE }));
        idIn.addEventListener('change', function () {
          var file = idIn.files && idIn.files[0];
          if (!file) return;
          idState.textContent = session ? 'Uploading' : 'Adding';
          // With no sign-in yet it stays on this phone, and goes with Book.
          redrawIdPhoto(file).then(function (blob) {
            B.idPath = null;
            B.idBlob = blob;
            return session ? sendIdPhoto() : null;
          }).then(function () { idState.textContent = 'ID photo added.'; }, function () { B.idPath = null; B.idBlob = null; idState.textContent = words('id_photo_failed'); });
        });
        top.appendChild(idBox);
      }

      var wasOpen = reviewBox.querySelector('.bk-polfold');
      var pol = calm ? policyFold(ack, { fee: m.fee, credit: credit, payment: note, salesTax: taxCents > 0 ? C.taxCollectedByLine(isShop ? shopPage.shop.name : B.ctx.pro.name) : '',
        idPhoto: !isShop && B.ctx.pro.requires_id ? C.ID_PHOTO_CARD_TEXT : '', guest: B.kind === 'guest', open: wasOpen && wasOpen.open })
        : policyBox(isShop ? 'Shop policy' : 'Policies', ack, m.fee, credit);
      // The consent checkbox, right under the policies it is about.
      var tick = el('input', { id: 'bk-agree', type: 'checkbox', class: 'bk-check-input', checked: B.agreed === agreedKey(ack) });
      var agreeErr = el('p', { class: 'bk-err', role: 'alert', hidden: true });
      function putLabel(node, text) { return calm ? calmLabel(node, text, pol.show) : labelWithTerms(node, text); }
      var tickText = putLabel(el('span'), ack.label_text);
      // A new client's box says they are 18 or older too.
      function ticked() { if (B.kind === 'guest') B.typed.age = tick.checked; }
      ticked();

      // A note for the pro (optional): one quiet line until it is wanted.
      var noteIn = el('textarea', { id: 'bk-note', class: 'bk-input', rows: '2', maxlength: '500', 'aria-label': 'Note for ' + (isShop ? (f.proName || shopPage.shop.name) : B.ctx.pro.name), value: B.saved.note || '' });
      noteIn.addEventListener('input', function () { B.saved.note = noteIn.value; remember(); });
      var noteBox = el('details', { class: 'bk-notebox', open: !!B.saved.note }, [
        el('summary', { text: calm ? C.CLEAN.note : 'Add a note for ' + (isShop ? (f.proName || shopPage.shop.name) : B.ctx.pro.name) + ' (optional)' }),
        noteIn]);

      end.appendChild(noteBox);
      if (calm) end.appendChild(pol.view);
      end.appendChild(pol.node);
      // The calm screen has nothing between the box and Book: why the box is needed stands over it.
      if (calm) end.appendChild(agreeErr);
      end.appendChild(el('label', { class: 'bk-check bk-agree' + (calm ? ' bk-agree-calm' : ''), for: 'bk-agree' }, [tick, tickText]));
      if (!calm) end.appendChild(agreeErr);
      // The line above the Book button, the button.
      var hold = el('p', { class: 'bk-hold', role: 'status', text: C.WEB_HOLD_TEXT });
      if (!calm) end.appendChild(hold);
      var consentLine = el('p', { class: 'bk-consent-line', text: ack.button_line });
      if (!calm) end.appendChild(consentLine);
      var newTerms = guest && !calm ? linkWords(el('p', { class: 'bk-consent-line bk-terms-line' }), GUEST_TERMS, { 'BookNStyle Terms': TERMS_URL, 'Privacy Policy': PRIVACY_URL }) : null;
      if (newTerms) end.appendChild(newTerms);
      var bookBtn = el('button', { type: 'button', id: 'bk-book', class: 'btn btn--gold btn--block', text: 'Book' });
      var bookErr = el('p', { class: 'bk-err', role: 'alert', hidden: true });
      end.appendChild(bookBtn);
      end.appendChild(bookErr);
      tick.addEventListener('change', function () { B.agreed = tick.checked ? agreedKey(B.ack) : null; ticked(); if (tick.checked) agreeErr.hidden = true; });

      // The card already typed stays, never taken off the page (Stripe's form empties itself when it is),
      // while what it is for is the same. Everything else is drawn around it.
      var chooser = { ctx: B.ctx, me: B.me, plan: m.mode === 'payment' ? { mode: 'payment', amount: m.today } : { mode: 'setup' }, onReverified: function () { toReview(); }, another: another };
      var fresh = cardOffers(chooser);
      var keep = B.card && B.card.node.parentNode === reviewBox && B.card.plan === JSON.stringify(chooser.plan) && (B.card.offers === fresh || B.card.typed()) ? B.card : null;
      if (!keep) dropCard();
      Array.prototype.slice.call(reviewBox.childNodes).forEach(function (n) { if (!keep || n !== keep.node) reviewBox.removeChild(n); });
      if (!keep) {
        B.card = cardChooser(chooser);
        reviewBox.appendChild(B.card.node);
      }
      reviewBox.insertBefore(top, B.card.node);
      reviewBox.appendChild(end);
      B.card.say('');
      if (calm) stopTimer(); else startTimer(hold);

      // The live parts of this card, for the booking steps (a card drawn
      // again replaces them, so an answer always lands on the card shown).
      var ui = B.ui = {
        slot: B.slot, // the time this card is for
        bookBtn: bookBtn, bookErr: bookErr, tick: tick, facts: f, money: m, taxCents: taxCents, coding: null,
        form: function () { return form; },
        // The policies have to be read again: why, right under their box, with the box on the screen.
        // On the calm screen together with the policy itself, when the screen has room for both.
        readAgain: function (text) {
          agreeErr.textContent = text; agreeErr.hidden = false;
          var all = calm && !pol.view.hidden ? tick.parentNode.getBoundingClientRect().bottom - pol.view.getBoundingClientRect().top : Infinity;
          if (all + 20 < window.innerHeight) { tick.focus({ preventScroll: true }); reveal(pol.view); } else keepInView(tick);
        },
        // The form has done its part: who is booking, in its place, with the button staying where it is on the screen.
        joined: function () {
          keepPlace(bookBtn, function () { ui.coding = null; form = null; clear(who); whoIsBooking(); if (newTerms && newTerms.parentNode) newTerms.parentNode.removeChild(newTerms); });
        },
        // The emailed code, in the form's place. Everything else on the card stays.
        code: function (draw) { form = null; clear(who); ui.coding = draw(who); },
        backToForm: function () { ui.coding = null; clearSaid(); drawForm(); form.node.querySelector('#bk-email').focus(); }
      };

      // The pro may have moved, or made the place private, since the page was read: read again for this card.
      if (whereIs && page.placeNow) page.placeNow(place && place.id).then(function (now) {
        if (now === null || now === street || B.ui !== ui) return;
        keepPlace(whereIs.getBoundingClientRect().bottom < 0 ? bookBtn : sum, function () {
          clear(whereIs).appendChild(document.createTextNode(now || area));
          if (!now) whereIs.appendChild(el('span', { class: 'bk-help', text: LATER }));
        });
      });

      // The server's own words for this service (web-booking-create 'words',
      // web_policy_words, 375): what the client reads is exactly what the
      // server checks, and those are the words sent back with Book. The words
      // built here from the app's code show first (the same text), so nothing
      // waits. When the server's differ, the card shows the server's and the
      // box is unchecked; when its price, deposit or refund rule differ from
      // what this card was built from, the whole card (money, notes, card
      // field) is drawn again from the server's facts. They need a sign-in:
      // for a new client they are asked for on Book, before the booking.
      // Drawn again with what changed said on top. Not after a tap on Book: the page stays where the client is typing.
      // The calm screen holds the card field where it was itself (Safari let the line on top push it off the screen).
      function redraw(notice) {
        var still = !bookBtn.disabled && reviewBox.contains(document.activeElement);
        var at = calm && still && B.card.node.parentNode ? B.card.node.getBoundingClientRect().top : null;
        showReview(true, notice, still);
        if (at !== null && B.card && B.card.node.parentNode) window.scrollBy(0, B.card.node.getBoundingClientRect().top - at);
      }
      B.showWords = function (w) {
        if (!w || typeof w !== 'object' || typeof w.label_text !== 'string' || typeof w.button_line !== 'string') return 'none';
        B.serverWords[wordsKey(f.serviceId)] = w;
        setTerms(w);
        // The pro takes payment another way now: the client's choice follows the server's.
        if (w.payment_choice && w.pay_options !== 'cash_only') B.choice = w.payment_choice;
        if (w.pay_options && B.place) B.place.pay_options = w.pay_options;
        B.serverWords[wordsKey(f.serviceId)] = w;
        // The server went back to one that doesn't know the calm screen's words: the screen of before, with its line in
        // view, and its box to tick. Said only to someone who had ticked this one.
        if (calm && !(C.cleanKind(w.label_version))) {
          B.noClean = true;
          redraw(tick.checked ? 'policy_changed' : undefined);
          return 'rebuilt';
        }
        if (typeof w.sales_tax_cents === 'number') B.taxTold[taxKey(f)] = w.sales_tax_cents;
        if (factsKey(chosenFacts()) !== B.factsKey) {
          redraw('amount_changed');
          return 'rebuilt';
        }
        var changed = !sameWords(w, B.ack);
        B.wordsWhy = inPersonOnly(w, B.ack) ? 'in_person_words' : 'policy_changed';
        // A server without 389: the same words, only without the Privacy Policy. All of them were read and
        // agreed to in the longer ones, so the card shows the server's and a ticked box stays ticked.
        var shorter = changed && B.kind === 'privacy' && !hasPrivacy(w) && sameWords(C.withPrivacyWords(w), B.ack);
        if (B.kind === 'privacy' && !hasPrivacy(w)) B.noPrivacy = true;
        B.kind = wordsKind(w);
        B.ack = w;
        if (shorter) {
          putLabel(tickText, w.label_text);
          consentLine.textContent = w.button_line;
          changed = false;
        }
        if (!changed) { if (tick.checked) B.agreed = agreedKey(w); return 'same'; }
        putLabel(tickText, w.label_text);
        consentLine.textContent = w.button_line;
        pol.draw(w);
        tick.checked = false;
        ticked();
        B.agreed = null;
        return 'changed';
      };
      var shownWords = B.showWords;
      B.askWords = function () { return API.words(f.serviceId, Object.assign({ payment_choice: payOptions() === 'both' ? B.choice : null, location_id: !isShop && B.place ? B.place.id : null, start_at: B.slot.start.toISOString() }, B.kind === 'privacy' || (calm && wantsPrivacy(B.me)) ? { privacy_words: true } : {}, calm ? { clean_words: true } : {}, B.kind === 'guest' ? { guest_words: true } : {})).then(function (res) {
        // Once the booking itself is on its way, its own answer decides.
        // For a time the client has left meanwhile: that time's own card asks for its own.
        if (B.showWords !== shownWords || ui.going || ui.slot !== B.slot) return;
        if (res.ok && res.data) { B.showWords(res.data.words); return; }
        // The server refuses this service already: said now, not after the card is typed.
        if (res.status === 403 || res.status === 409) { idle(ui); say(res); bookBtn.disabled = true; return; }
        B.wordsAsked = null; // no answer: Book asks again
      }); };
      B.wordsAsked = guest ? Promise.resolve() : B.askWords();
      // The bot check is ready before Book asks for it.
      loadScript(TURNSTILE_JS).catch(function () {});

      bookBtn.addEventListener('click', function () {
        clearSaid();
        if (ui.coding) { sayText(words('code_first')); keepInView(ui.coding.focus()); return; }
        // Everything missing is said at once, each beside its own field.
        var bad = form ? form.check() : null;
        var idMissing = !isShop && B.ctx.pro.requires_id && !B.idPath && !B.idBlob;
        var cardReady = B.card.ready();
        B.card.say(cardReady ? '' : words('card_incomplete'));
        if (!tick.checked) {
          agreeErr.textContent = isShop ? C.shopPolicyAckError(shopPage.shop.name) : C.policyAckError(B.ctx.pro.name);
          agreeErr.hidden = false;
        }
        if (bad) { keepInView(bad); return; }
        if (idMissing) { sayText('Please add a photo of your ID first.'); return; }
        if (!cardReady) { keepInView(B.card.node, true); return; }
        if (!tick.checked) { keepInView(tick); return; }
        if (form) joinAndBook(); else book(f, m, taxCents);
      });
      if (another) { var cardH = B.card.node.querySelector('.bk-h3'); reveal(cardH, cardH); }
      else if (!quiet) reveal(reviewBox, h);
      // Said after a tap on Book, far below it: brought onto the screen.
      else if (notice && !still) keepInView(reviewBox.querySelector('.bk-notice'), true);
    }
    // Changes something above `node` without moving `node` on the screen.
    function keepPlace(node, change) {
      var was = node.getBoundingClientRect().top;
      change();
      var by = node.getBoundingClientRect().top - was;
      if (by) window.scrollBy(0, by);
    }

    // ---- A new client on Book: their details once, then the booking -------
    // Answers that end in the emailed code. For a guest's own browser too:
    // the code proves whose account it is.
    var CODE_INSTEAD = { needs_code: 1, guest_off: 1, account_refused: 1, client_restricted: 1, account_limited: 1, account_closed: 1, client_dispute_open: 1 };
    function codeInstead(code) { return !!CODE_INSTEAD[code]; }
    function whyCode(code, res) { return code === 'needs_code' || code === 'guest_off' ? words('guest_off') : code === 'account_refused' ? words(code) : (res ? wordsFor(res) : words(code)) + ' ' + words('use_code'); }
    // Book is on again, but never for a time the client has left.
    function idle(ui) { ui.going = false; ui.bookBtn.disabled = ui.slot !== B.slot; ui.bookBtn.removeAttribute('data-sent'); ui.bookBtn.textContent = 'Book'; }
    function joinAndBook() {
      var ui = B.ui;
      var v = ui.form().values();
      ui.bookBtn.disabled = true;
      ui.bookBtn.setAttribute('data-sent', '1');
      ui.bookBtn.textContent = 'Booking';
      stopTimer();
      B.saved.email = v.email;
      remember();
      // Is the time still open? Before any account is made for it.
      whyNotNow().then(function (why) {
        if (drawnAgain(ui, why)) return null;
        if (why) { if (why.changed) serviceNew(why); else refuse(why); return null; }
        return turnstileToken(B.ctx.turnstile_site_key, 'signin').then(function (t) {
          return API.guest(Object.assign(v, { terms_version: termsVersion, handle: API.handle, turnstile_token: t }));
        }).then(function (res) {
          var d = res.data || {};
          if (B.ui !== ui) return;
          if (res.ok && d.session) {
            setSession(Object.assign({}, d.session, { email: v.email }));
            writeJson('session', FRESH_KEY, freshId(session));
            // The server just made this client: no credit, no saved card, and every refusal comes with the booking.
            B.me = { guest: true, state: v.state, credit_cents: 0, needs_details: false };
            ui.joined();
            B.agreed = agreedKey(B.ack);
            B.wordsAsked = B.askWords();
            book(ui.facts, ui.money, ui.taxCents);
            return;
          }
          // The email has an account: its code is on the way already.
          if (res.ok && d.needs_code) { toCode({ why: words('needs_code'), sent: true, finish: true }); return; }
          var code = codeOf(res);
          idle(ui);
          if (code === 'guest_off') { B.ctx.guest = false; toCode({ why: words('guest_off'), send: true, finish: true }); return; }
          if (codeInstead(code)) { toCode({ why: whyCode(code, res), finish: true }); return; }
          if (code === 'bad_email' || code === 'bad_phone') { keepInView(ui.form().say(code === 'bad_email' ? 'email' : 'phone', words(code))); return; }
          if (code === 'policy_ack_invalid') { say('terms_changed'); return; }
          // Something typed is not what the server takes, and it doesn't say what.
          if (code === 'bad_request') { keepInView(ui.form().say('first', 'Please check your name and state.')); return; }
          say(res);
        });
      }, function () { refuse('times_failed'); }).catch(function () { idle(ui); say('network'); });
    }
    // The emailed code in the form's place: the time, the card and the boxes stay.
    // finish: Book was tapped already, so the right code carries on with it.
    // o: { why, sent, send, finish }
    function toCode(o) {
      var ui = B.ui;
      idle(ui);
      clearSaid();
      var email = String(B.typed.email || B.saved.email || '').trim().toLowerCase();
      if (!EMAIL.test(email)) email = '';
      B.saved.email = email;
      B.saved.stage = o.sent || o.resumed ? 'code' : null;
      B.saved.why = o.why || null;
      remember();
      ui.code(function (box) {
        return signInCard({
          container: box, heading: 'Confirm your email', why: o.why, sent: o.sent, send: o.send && !!email, siteKey: B.ctx.turnstile_site_key,
          saved: { email: email, stage: o.resumed ? 'code' : null },
          verifyLabel: o.finish ? 'Confirm and book' : 'Continue',
          onChange: function (e, stage) { B.saved.email = e; B.typed.email = e; B.saved.stage = stage; remember(); },
          onOther: function () { B.saved.stage = null; B.saved.why = null; remember(); if (guestsWelcome() && !session) ui.backToForm(); else askEmail(); },
          onSignedIn: function (info) {
            B.saved.stage = null;
            B.saved.why = null;
            remember();
            if (B.ui !== ui) { toReview(); return; }
            ui.coding = null;
            // Book rests until the client's own facts are here, so a tap meanwhile sends nothing.
            ui.bookBtn.disabled = true;
            if (info.newAccount) { knownDetails(function () { signedInOnCard(ui, o.finish); }); return; }
            signedInOnCard(ui, o.finish);
          }
        });
      });
      keepInView(reviewBox.querySelector('.bk-why') || reviewBox.querySelector('.bk-whobox'), true);
      if (!o.sent && !o.send && ui.coding) ui.coding.focus();
      if (o.why === undefined && ui.coding) keepInView(ui.coding.focus());
    }
    // A guest's browser whose account needs its email proven: the guest part ends here.
    function guestToCode(code, res) {
      var email = session && session.email;
      var state = B.me && B.me.state;
      setSession(null);
      B.me = null;
      B.block = null;
      B.typed.email = email || B.typed.email;
      if (state && !B.typed.state) B.typed.state = state;
      showReview(true);
      toCode({ why: whyCode(code, res), send: code === 'needs_code' || code === 'guest_off', finish: false });
    }
    // Signed in by code on the card itself: the client's own facts, then on with Book when it was tapped.
    function signedInOnCard(ui, finish) {
      return Promise.all([loadMe(), taxReady()]).then(function (r) {
        if (B.ui !== ui) return;
        // A new account still has its details to save: Book waits for that too.
        if (!r[0] || !B.me.needs_details) idle(ui);
        // Another time was chosen while the code was on its way: that time's card first, then Book.
        if (ui.slot !== B.slot) { toReview(); return; }
        if (!r[0]) { if (session) { ui.joined(); B.wordsAsked = B.askWords(); say('network'); } else askEmail(); return; }
        if (B.me.needs_details) { knownDetails(function () { signedInOnCard(ui, finish); }); return; }
        if (B.block || ownPage()) { showReview(); return; }
        var f = chosenFacts();
        var m = moneyNow(f);
        if (factsKey(f) !== B.factsKey || m.today !== ui.money.today || m.mode !== ui.money.mode) { showReview(false, m.credit ? 'credit_found' : 'amount_changed'); return; }
        var ready = finish && ui.tick.checked && B.card.ready();
        if (!ready) { showReview(!finish); return; }
        ui.joined();
        B.agreed = agreedKey(B.ack);
        B.wordsAsked = B.askWords();
        book(ui.facts, ui.money, ui.taxCents);
      });
    }
    // A brand new account after a code: what the form already has goes with it; the rest is asked for.
    function knownDetails(then) {
      var t = B.typed;
      var have = { first: String(t.first || '').trim(), last: String(t.last || '').trim(), state: t.state || '' };
      var ask = function () { moreDetails(then, have); };
      if (!have.first || !have.last || !have.state || t.age !== true) { ask(); return; }
      API.saveProfile({ first_name: have.first, last_name: have.last, state: have.state, adult: true, terms_version: termsVersion }).then(function (res) { if (res.ok) { newHere = session && session.email; then(); } else ask(); });
    }
    function dropCard() { if (B.card) { B.card.destroy(); B.card = null; } }
    // The line under the Book button: the words for an answer, and the app
    // where the app is the way on.
    function clearSaid() {
      B.ui.bookErr.hidden = true;
      var more = reviewBox.querySelector('.bk-applink');
      if (more) more.parentNode.removeChild(more);
    }
    function sayText(text) { B.ui.bookErr.textContent = text; B.ui.bookErr.hidden = false; }
    // Answers about the card itself: said by the card field, with that step on the screen, and only there.
    var CARD_SAID = { declined: 1, card_incomplete: 1, wallet_card: 1, not_a_card: 1, banned_card: 1, card_not_yours: 1, shop_card_refused: 1, bank_check_failed: 1 };
    function say(res) {
      var code = typeof res === 'string' ? res : codeOf(res);
      clearSaid();
      if (CARD_SAID[code] && B.card && B.card.node.parentNode === reviewBox && !reviewBox.hidden) {
        var cardH = B.card.node.querySelector('.bk-h3');
        B.card.say(typeof res === 'string' ? words(res) : wordsFor(res));
        cardH.setAttribute('tabindex', '-1');
        try { cardH.focus({ preventScroll: true }); } catch (e) { cardH.focus(); }
        keepInView(B.card.node, true);
        return;
      }
      sayText(typeof res === 'string' ? words(res) : wordsFor(res));
      if (IN_THE_APP[code]) { var a = appLine(); if (a) reviewBox.appendChild(a); }
    }
    function stillOpen(slots) { return slots.some(function (t) { return t.start.getTime() === B.slot.start.getTime(); }); }
    // An answer that stops the booking: why, and the way on.
    function refuse(res) {
      var code = typeof res === 'string' ? res : codeOf(res);
      idle(B.ui);
      if (RETIME[code]) { changeTime(code); return; }
      if (MORE_DETAILS[code]) { moreDetails(); return; }
      if (code === 'policy_changed' || code === 'policy_ack_invalid') { B.ui.tick.checked = false; B.agreed = null; }
      // The sign in ended (it ran out, or was ended elsewhere): the email again, then this card.
      if (code === 'signed_out' && !session) { askEmail(); return; }
      if (session && B.me && B.me.guest === true && codeInstead(code)) { guestToCode(code, typeof res === 'string' ? null : res); return; }
      say(res);
    }
    // Back to the times, with why, when there is a why.
    function changeTime(code) {
      B.timesNotice = typeof code === 'string' || (code && code.data) ? code : null;
      B.slot = null;
      hideAfterTimes();
      remember();
      var t = B.svc && B.svc.li && B.svc.li.querySelector('.bk-times');
      if (!t) return;
      // Why there is a why: the pro's hours may have just changed, so their week is read again, on the same day.
      if (B.timesNotice && !isShop) { week = null; zone = null; loadDays(t, (B.days[B.dayIndex] || {}).key); } else drawTimes(t);
      reveal(B.svc.li);
    }
    function durationText(min) {
      if (!min) return null;
      return min >= 60 ? Math.floor(min / 60) + ' hr' + (min % 60 ? ' ' + (min % 60) + ' min' : '') : min + ' min';
    }

    // ---- NYC sales tax (206) ---------------------------------------------
    // The app's own line and sums (lib/salesTax.ts): on the service, held or
    // paid in person with it, never in "Charged today". The server saves the
    // tax itself and refuses a booking whose tax the client didn't see, and
    // its amount then stands in for the page's.
    function taxKey(f) { return [f.serviceId, B.place && B.place.id, B.slot && B.slot.start.getTime()].join('|'); }
    function taxFor(f) {
      var told = B.taxTold[taxKey(f)];
      if (typeof told === 'number') return told;
      if (isShop) return 0;
      return C.taxForChoice(B.taxSetup, { serviceId: f.serviceId, locationId: B.place ? B.place.id : null, priceCents: f.priceCents, startAt: B.slot ? B.slot.start : null });
    }
    function taxLabel() { return B.taxSetup ? C.salesTaxLabel(B.taxSetup.rate_bp, B.taxSetup.label) : 'Sales tax'; }

    function startTimer(node) {
      stopTimer();
      var end = Date.now() + 5 * 60000;
      B.timer = setInterval(function () {
        if (Date.now() >= end) { node.textContent = C.WEB_HOLD_DONE_TEXT; stopTimer(); }
      }, 1000);
    }
    function stopTimer() { if (B.timer) { clearInterval(B.timer); B.timer = null; } }

    // Drawn again on a canvas, so the photo's hidden location data never leaves the phone.
    function redrawIdPhoto(file) {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          var max = 2000;
          var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          var cv = document.createElement('canvas');
          cv.width = Math.round(img.naturalWidth * scale);
          cv.height = Math.round(img.naturalHeight * scale);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          URL.revokeObjectURL(url);
          cv.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('encode')); }, 'image/jpeg', 0.88);
        };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('read')); };
        img.src = url;
      });
    }
    // Into the client's own private folder, once there is a sign-in to send it with.
    function sendIdPhoto() {
      var blob = B.idBlob;
      if (!blob || B.idPath) return Promise.resolve();
      return refreshIfNeeded().then(function (s) {
        if (!s || !s.user_id) throw new Error('signed out');
        var path = s.user_id + '/id-' + Date.now() + '.jpg';
        return fetch(SUPABASE_URL + '/storage/v1/object/id-verifications/' + path, {
          method: 'POST',
          headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
          body: blob
        }).then(function (r) { if (!r.ok) throw new Error('upload'); if (B.idBlob === blob) { B.idPath = path; B.idBlob = null; } });
      });
    }

    // ---- Book: the web booking function, then the web payment function ---
    // The time is let go from here only on a plain answer that nothing was
    // charged (a decline, or a refusal before any charge). When the page
    // can't know (no answer, a server fault), it asks the server again, and
    // if that still doesn't settle it, the server's own release job finishes
    // it: the page never lets a time go that may have been paid for.
    var RETIME = { slot_taken: 1, time_passed: 1, outside_hours: 1, pro_away: 1, service_changed: 1 };
    var MORE_DETAILS = { details_needed: 1, needs_details: 1, age_required: 1, client_state_missing: 1 };
    var unpaid = null; // a time taken and not yet being paid for: let go if the client leaves
    window.addEventListener('pagehide', function () {
      if (!unpaid || !session) return;
      try {
        fetch(SUPABASE_URL + '/rest/v1/rpc/abandon_booking', { method: 'POST', keepalive: true,
          headers: { apikey: KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_appointment_id: unpaid }) });
      } catch (e) { /* the server lets it go within 15 minutes */ }
      unpaid = null;
      rememberPaying(null);
    });
    function book(f, m, taxCents) {
      var btn = B.ui.bookBtn;
      btn.disabled = true;
      btn.setAttribute('data-sent', '1');
      btn.textContent = 'Booking';
      // Only the server's own words are ever agreed to: wait for them, or ask again when the last question had no answer.
      if (!toldWords(f.serviceId)) {
        var card0 = B.showWords;
        (B.wordsAsked || (B.wordsAsked = B.askWords())).then(function () {
          if (B.showWords !== card0) return;
          btn.disabled = false;
          btn.removeAttribute('data-sent');
          btn.textContent = 'Book';
          if (!toldWords(f.serviceId)) {
            if (!B.ui.bookErr.hidden) { idle(B.ui); btn.disabled = true; return; }
            // The sign in ended meanwhile: the email again, then this card.
            if (!session) { askEmail(); return; }
            say('network');
            return;
          }
          if (B.ui.tick.checked) book(f, m, taxCents); else B.ui.readAgain(words(B.wordsWhy));
        });
        return;
      }
      stopTimer();
      B.ui.going = true;
      var chooser = B.card;
      function release(id) {
        unpaid = null;
        rememberPaying(null);
        return API.release(id).then(function () {}, function () {});
      }
      var show = refuse;
      function taxTold(cents, code) {
        if (typeof cents === 'number' && cents !== taxCents) {
          B.taxTold[taxKey(f)] = cents;
          showReview(true, 'tax_changed');
          return;
        }
        show(code);
      }
      function done(id, settling) {
        unpaid = null;
        rememberPaying(null);
        API.count('booked');
        writeJson('session', CHECKOUT_KEY + ':' + location.pathname, null);
        dropCard();
        // A card booking: the service-price hold now when the visit is under
        // 48 hours away, as the app does (the server places it only then).
        booked(id, settling, !settling && (isShop || f.mode === 'card') ? holdNow(B.ctx, id) : null);
      }
      function next(id, r) {
        if (r.kind === 'booked') return done(id, false);
        if (r.kind === 'settling') return done(id, true);
        // The time goes first, and Book comes back only after that, so a
        // quick second tap never meets this booking still holding the time.
        if (r.kind === 'fail') {
          return letGo(id, r).then(function (r2) {
            if (r2.kind !== 'fail') return next(id, r2);
            unpaid = null;
            rememberPaying(null);
            backToReview(function () { show(r2.res || r2.code); });
          });
        }
        unpaid = null;
        if (r.kind === 'gone') { rememberPaying(null); backToReview(function () { show(r.code); }); return; }
        // The choices stay saved, so a reload comes straight back to this question.
        unsettled(id, r, function (r2) { next(id, r2); }, function (how) {
          rememberPaying(null);
          // Everything typed is still here: the same card step, or the times.
          if (how === 'card') { B.another = true; remember(); toReview(); return; }
          clear(detailsBox);
          B.toTimes = true;
          changeTime();
          toOpener();
        });
      }
      // The review card is still there, unless the page was asking about the payment meanwhile.
      function backToReview(then) {
        if (!reviewBox.hidden) { then(); return; }
        remember();
        toReview().then(then);
      }
      // Is the time still open? Read again just before Book.
      var ui = B.ui;
      whyNotNow().then(function (why) {
        if (drawnAgain(ui, why)) return;
        if (why) { if (why.changed) serviceNew(why); else show(why); return; }
        return sendIdPhoto().then(function () { return true; }, function () { return false; }).then(function (sent) {
          if (!sent) { show('id_photo_failed'); return; }
          return withToken();
        });
      }, function () { show('times_failed'); }).catch(function () {
        if (unpaid) { next(unpaid, { kind: 'fail', code: 'network', sure: true }); return; }
        show('network');
      });
      function withToken() {
        return turnstileToken(B.ctx.turnstile_site_key, 'book').then(function (t) {
          // The server picks the booking step by the service (a shop's goes
          // through create_shop_booking) and stamps the booking as web itself.
          return API.create({
            service_id: f.serviceId,
            location_id: !isShop && B.place ? B.place.id : null,
            start_at: B.slot.start.toISOString(),
            notes: String(B.saved.note || '').trim() || null,
            id_photo_path: B.idPath,
            policy: B.ack,
            payment_choice: B.ack.payment_choice || null,
            terms_version: termsVersion,
            link_source: isShop ? (teamPro ? 'team_link' : 'shop_link') : 'pro_link',
            booked_via: isShop && teamPro ? 'pro_page' : 'shop_page',
            tax_line: true,
            sales_tax_cents_shown: taxCents,
            turnstile_token: t
          });
        }).then(function (res) {
          if (!res.ok || !res.data || !res.data.appointment_id) {
            // policy_changed comes with the server's fresh words: shown first
            // (the whole card again when the amounts moved), then the words why.
            var fresh = res.data && res.data.words && B.showWords ? B.showWords(res.data.words) : '';
            if (fresh !== 'rebuilt' && codeOf(res) === 'tax_changed') { taxTold(res.data.sales_tax_cents, res); return; }
            show(res);
            if (fresh === 'changed' && (B.wordsWhy === 'in_person_words' || ((B.kind === 'guest' || B.kind === 'client') && /^policy_/.test(codeOf(res))))) { clearSaid(); B.ui.readAgain(words(B.wordsWhy)); }
            if (fresh === 'rebuilt') B.ui.bookErr.hidden = true;
            return;
          }
          var id = res.data.appointment_id;
          unpaid = id;
          rememberPaying({ id: id, kind: 'booking', path: location.pathname, pk: B.ctx.stripe_publishable_key });
          btn.textContent = 'Paying';
          // The server's own amounts before any card is used: the client must
          // have seen them, and the card field must be set up for them.
          return API.summary(id).then(function (sr) {
            var co = sr.ok && sr.data && sr.data.checkout;
            if (co && typeof co.due_now_cents === 'number') {
              var mode = co.kind === 'fee_payment' ? 'payment' : 'setup';
              var taxMoved = typeof co.sales_tax_cents === 'number' && co.sales_tax_cents !== taxCents;
              if (co.due_now_cents !== m.today || mode !== m.mode || taxMoved) {
                B.checkout[f.serviceId] = co;
                if (taxMoved) B.taxTold[taxKey(f)] = co.sales_tax_cents;
                return release(id).then(function () { showReview(true, 'amount_changed'); });
              }
            } else if (!sr.ok && refused(sr)) {
              // Refused before any card: never on to 'pay'.
              return next(id, codeOf(sr) === 'signed_out' ? { kind: 'signin', code: 'signed_out' } : { kind: 'fail', code: codeOf(sr), res: sr, sure: true });
            } else if (m.credit) {
              // No answer, and the client saw "nothing today" because of a credit. 'pay' refuses a tax the client
              // didn't see, and the policies cover the deposit, but only this answer says the credit is still there.
              return next(id, { kind: 'fail', code: 'network', sure: true });
            }
            unpaid = null; // from here the payment decides, never this page
            return payAndSettle({ ctx: B.ctx, id: id, chooser: chooser, taxCents: taxCents }).then(function (r) { return next(id, r); });
          });
        });
      }
    }
    // The review card waits underneath, with the card typed in it.
    function moreDetails(then, have) {
      reviewBox.hidden = true;
      detailsBox.hidden = false;
      newClientCard(detailsBox, function () { if (then && B.ui) { detailsBox.hidden = true; clear(detailsBox); reviewBox.hidden = false; then(); } else toReview(); }, have);
      reveal(detailsBox);
    }

    // ---- Step 6: "You're booked" ------------------------------------------
    // hold: the service price hold still being placed, or null.
    function booked(id, settling, hold) {
      var card = document.getElementById('card');
      var view = el('div', { id: 'bk-done', class: 'view bk-done' });
      var h = el('h1', {}, [settling ? 'Almost ' : "You're ", el('em', { text: settling ? 'there.' : 'booked.' })]);
      view.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: settling ? 'Finishing' : 'Confirmed' }), h]));
      host.hidden = true;
      Array.prototype.forEach.call(card.querySelectorAll('.view, #soon, #perks'), function (n) { if (n !== view) n.hidden = true; });
      // Booking is over: the banner's held space goes, so no empty band sits
      // above "You're booked" (the view is new and scrolled to, so nothing jumps).
      if (window.BNSBanner && window.BNSBanner.release) { hideBanner(); window.BNSBanner.release(); }
      card.insertBefore(view, card.firstChild);
      reveal(view, h);
      if (settling) view.appendChild(el('p', { class: 'sub center', text: "Your payment is still going through. We'll email you as soon as it's settled." }));
      var wait1 = el('div', { class: 'bk-box', 'aria-hidden': 'true' }, [el('div', { class: 'ph bk-ph-field' })]);
      view.appendChild(wait1);
      if (hold) hold.then(function (refused) { if (refused) view.insertBefore(holdRefusedNote(id), view.children[1] || null); });
      API.booking(id).then(function (res) {
        view.removeChild(wait1);
        confirmation(view, res.ok && res.data ? res.data : null, id, B.me && B.me.state);
      });
    }

    // ---- The banner never shows during booking ---------------------------
    function hideBanner() {
      if (window.BNSBanner && window.BNSBanner.hideForBooking) window.BNSBanner.hideForBooking();
    }

    // ---- Go -------------------------------------------------------------
    // The rule table is read beside the context, never in front of it.
    var skinRules = C.loadWebSkinRules();
    var asked = page.context || Promise.resolve(null);
    page.context = null;
    return asked.then(function (r) { return r && r.ok && r.data ? r : API.context({ handle: page.handle, shopHandle: page.shopHandle, proHandle: page.proHandle }); }).then(function (res) {
      if (!res.ok) throw new Error('context');
      if (!res.data || res.data.enabled !== true) {
        var why = res.data && res.data.why;
        return { message: (why && why.message) || null };
      }
      B.ctx = res.data;
      setTerms(B.ctx);
      if (!isShop) {
        B.places = Array.isArray(B.ctx.locations) && B.ctx.locations.length ? B.ctx.locations : B.ctx.location ? [B.ctx.location] : [];
        var openPlaces = B.places.filter(function (p) { return p.open !== false; });
        if (openPlaces.length) B.places = openPlaces;
        B.place = B.places.filter(function (p) { return B.ctx.location && p.id === B.ctx.location.id; })[0] || B.places[0] || null;
        // Back after a reload or the bank's page: the place and the way to pay picked before,
        // ahead of everything that is read or drawn for a place.
        if (B.restore && B.saved.place) {
          var kept = B.places.filter(function (p) { return p.id === B.saved.place; })[0];
          if (kept) B.place = kept;
          else { B.placeGone = B.toTimes = true; B.restore.day = B.restore.slot = B.restore.pro = null; }
        }
        if (payOptions() === 'both' && B.saved.choice === 'in_person') B.choice = 'in_person';
        if (!(B.ctx.services || []).length) return { message: words('not_taking_bookings') };
      }
      return skinRules.then(skinFilter).then(go);
    }).then(function (ok) { if (ok !== true) removePanel(); return ok; }, function (e) { removePanel(); throw e; });
    function removePanel() { if (panel.parentNode) panel.parentNode.removeChild(panel); }
    // In place of every booking step until the server has said how it ended.
    // left(how): the client let it go for another card or another time.
    function unsettled(id, r, after, left) {
      B.unsettled = true;
      restTimes();
      stopTimer();
      dropCard();
      if (cta) cta.hidden = true;
      reviewBox.hidden = true;
      panel.hidden = false;
      detailsBox.hidden = false;
      unsettledCard({ ctx: B.ctx, id: id, container: detailsBox, siteKey: B.ctx.turnstile_site_key, r: r, ways: ['card', 'time'], onSettled: function (r2) {
        B.unsettled = false;
        restTimes();
        after(r2);
      }, onLeave: function (how) {
        B.unsettled = false;
        restTimes();
        left(how);
      } });
      reveal(detailsBox);
    }
    // While a payment is unsettled the days and times rest: dimmed, and said so to a screen reader.
    // The guard above (toUnsettled) is what stops a tap.
    function restTimes() {
      var box = B.svc && B.svc.li && B.svc.li.querySelector('.bk-times');
      if (!box) return;
      box.classList.toggle('is-resting', B.unsettled);
      Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) { if (B.unsettled) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled'); });
    }
    // The keyboard on the open service, over its times.
    function toOpener() { if (B.svc && B.svc.opener) B.svc.opener.focus({ preventScroll: true }); }
    function pageKey(path) { return String(path || '').replace(/^\/(?:book\/|@|%40)/i, '').replace(/\/$/, '').toLowerCase(); }
    // Back after a reload in the middle of paying (or a bank's page that never
    // came back): the server says how that payment ended before anything else,
    // after the email code when the sign-in has ended meanwhile.
    function unfinished(carryOn) {
      var p = readJson('session', PAYING_KEY);
      if (!p || p.kind !== 'booking' || !p.id || pageKey(p.path) !== pageKey(location.pathname) || !(Date.now() - Number(p.at || 0) < 24 * 3600 * 1000)) return false;
      hideBanner();
      unsettled(p.id, session ? null : { kind: 'signin', code: 'signed_out' }, function (r) {
        rememberPaying(null);
        if (r.kind === 'booked' || r.kind === 'settling') {
          writeJson('session', CHECKOUT_KEY + ':' + location.pathname, null);
          dropCard();
          booked(p.id, r.kind === 'settling');
          return;
        }
        // Not paid: why, here and over the times the page goes back to.
        if (cta) cta.hidden = false;
        B.timesNotice = r.res || r.code;
        clear(detailsBox).appendChild(el('p', { class: 'bk-notice', role: 'status', text: r.res ? wordsFor(r.res) : words(r.code) }));
        if (session && !B.me) loadMe();
        carryOn();
      }, function (how) {
        rememberPaying(null);
        if (cta) cta.hidden = false;
        if (session && !B.me) loadMe();
        page.firstLi = null;
        page.firstGold = false;
        backOn(how, carryOn);
      });
      return true;
    }
    // Back to the same service: its times, or the same time with the card step open.
    function backOn(how, carryOn) {
      if (how === 'card' && B.restore && B.restore.slot) B.another = true;
      else { B.toTimes = true; if (B.restore) B.restore.slot = null; }
      carryOn();
      if (!B.svc) { B.another = B.toTimes = false; hideAfterTimes(); reveal(list); return; }
      if (B.toTimes) { reveal(B.svc.li); toOpener(); }
    }
    function go() {
      // Left by /pay-return/ for this one visit: the step to open on ("Try another card", "Pick another time").
      var openOn = B.saved.open;
      if (openOn) { delete B.saved.open; writeJson('session', CHECKOUT_KEY + ':' + location.pathname, B.saved); }
      drawRest();
      services = wireServices();
      applyPriceDisplay();
      taxReady().then(applyPriceDisplay);
      ownModeReady();
      if (session) loadMe();
      // The gold button starts booking in place (section 2): the only service's
      // times, or the services themselves.
      var bookable = services.filter(function (s) { return s.li && !s.inApp; });
      function goldTap() {
        var one = bookable.length === 1 ? bookable[0] : services.length === 1 && services[0].li ? services[0] : null;
        if (one) { pick(one, one.li); reveal(one.li); }
        else if (B.svc && B.svc.li.querySelector('.bk-times')) { reveal(B.svc.li); toOpener(); light(B.svc.li); }
        else askService();
      }
      if (gold) gold.addEventListener('click', function (e) { e.preventDefault(); goldTap(); });
      if (!unfinished(carryOn)) { if (openOn && !page.firstLi && !page.firstGold) backOn(openOn, carryOn); else carryOn(); }
      return true;
      function carryOn() {
        // Back after a reload (switching to Mail inside Instagram can reload the page).
        var again = B.saved.svc && services.filter(function (s) { return s.key === B.saved.svc; })[0];
        // A saved service that is now left out is never put back.
        if (B.restore && !(again && again.li)) B.restore = null;
        var tapped = page.firstLi && services.filter(function (s) { return s.li === page.firstLi; })[0];
        if (tapped) pick(tapped, tapped.li);
        else if (again && again.li) pick(again, again.li);
        // The page opened it by itself: the only bookable service's times, with nothing moved on the screen.
        else if (page.auto && !page.firstGold) { if (bookable.length === 1) pick(bookable[0], bookable[0].li, true); }
        else if (page.firstGold || (page.firstLi && (page.firstLi.hidden || !page.firstLi.parentNode))) goldTap();
      }
    }
  }

  window.BNSBook = { start: start, shared: shared };
})();
