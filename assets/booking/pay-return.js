/* Back from the bank's check (web plan, phase 3): /pay-return/.
 *
 * Some banks and in-app browsers open the bank's check (3-D Secure) as a whole
 * page instead of a pop-up. Stripe then sends the client here with
 * payment_intent (or setup_intent) and redirect_status in the address. The
 * address decides nothing: the page asks our server where the payment stands
 * (web-booking-pay 'resume', or 'update_card_resume' for a new card) and says
 * so. Which booking: this tab's own note (kept before the payment started),
 * else the server's 'find' for that payment (the client's own only).
 *
 * Text from the database is only ever set as text. No page spinners.
 */
(function () {
  'use strict';
  var C = window.BNSCore;
  var S = window.BNSBook && window.BNSBook.shared;
  if (!C || !S) return;
  var el = S.el, clear = S.clear, API = S.API, words = S.words;

  var root = document.getElementById('payret');
  var loading = document.getElementById('payret-loading');
  var params = new URLSearchParams(location.search);
  var intentId = params.get('payment_intent') || params.get('setup_intent') || '';
  if (!/^(pi|seti)_[A-Za-z0-9_]{6,200}$/.test(intentId)) intentId = '';
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var note = S.readJson('session', S.PAYING_KEY) || {};
  var id = UUID.test(String(note.id || '')) ? note.id : '';
  // A note older than a day is not this payment.
  if (id && !(Date.now() - Number(note.at || 0) < 24 * 3600 * 1000)) id = '';

  function done() { if (loading) loading.hidden = true; }
  function view(eyebrow, title, italic, text, link) {
    done();
    clear(root);
    var h = el('h1', {}, [title, italic ? el('em', { text: italic }) : null]);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: eyebrow }), h]));
    if (text) root.appendChild(el('p', { class: 'sub center', text: text }));
    if (link) root.appendChild(el('div', { class: 'center' }, [el('a', { class: 'btn btn--gold', href: link.href, text: link.text })]));
    S.reveal(root, h);
  }
  function visitLink() { return { href: '/visit/?b=' + encodeURIComponent(id), text: 'See your booking' }; }
  function backLink() {
    var path = typeof note.path === 'string' && /^\/(book\/|@|%40)[A-Za-z0-9_@%-]+(\/[A-Za-z0-9_@%-]+)?\/?$|^\/visit\/\?offer=[0-9a-f]{32}$/i.test(note.path) ? note.path : '';
    return path ? { href: path, text: 'Pick a time again' } : null;
  }
  function finished() {
    S.rememberPaying(null);
    if (typeof note.path === 'string') S.writeJson('session', S.CHECKOUT_KEY + ':' + note.path, null);
  }

  var key = null;
  function siteKey() {
    if (key !== null) return Promise.resolve(key);
    return API.context({}).then(function (res) {
      key = (res.ok && res.data && typeof res.data.turnstile_site_key === 'string' && res.data.turnstile_site_key) || (window.BNSConfig && window.BNSConfig.turnstileSiteKey) || '';
      return key;
    });
  }
  function signIn() {
    done();
    clear(root);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: 'Your payment' }), el('h1', {}, ['Sign in to ', el('em', { text: 'continue.' })])]));
    var box = el('div', { class: 'bk-box' });
    root.appendChild(box);
    siteKey();
    S.signInCard({ container: box, heading: 'Your email', siteKey: siteKey, onSignedIn: function () { start(); } });
  }

  function checking() {
    view('Your payment', "We're still ", 'checking.', words('checking'), id ? visitLink() : null);
  }

  function cardOutcome(out, first) {
    if (out.status === 'error' && out.code === 'signed_out') { signIn(); return; }
    finished();
    if (out.status === 'saved') {
      view('Your booking', 'Card ', 'saved.', 'Your new card is saved for this booking. Nothing is charged now.', visitLink());
      // A visit under 48 hours away: the hold on the new card now, as on /visit/.
      S.holdOnNewCard(ctx(), id, out, note.before === true).then(function (refused) {
        if (refused) root.replaceChild(S.newCardNote(el('a', { class: 'bk-link', href: S.cardLink(id), text: C.CARD_DECLINED.button })), root.children[1]);
      });
      return;
    }
    if (out.status === 'declined') { view('Your booking', "Your card wasn't ", 'saved.', S.cardWords(out, first) + ' Your booking still has the card it had.', visitLink()); return; }
    view('Your booking', 'Check your ', 'card.', S.cardWords(out, first), visitLink());
  }

  // What the server says about the booking's payment (booking.js outcomeOf).
  function settled(r) {
    if (r.kind === 'booked') {
      finished();
      // A card booking under 48 hours away: the hold now, as the app does.
      view('Confirmed', "You're ", 'booked.', 'Your confirmation email has every detail.', visitLink());
      S.holdNow(ctx(), id).then(function (refused) { if (refused) root.insertBefore(S.holdRefusedNote(id), root.children[1] || null); });
      return;
    }
    if (r.kind === 'settling') {
      finished();
      view('Finishing', 'Almost ', 'there.', "Your payment is still going through. We'll email you as soon as it's settled.", visitLink());
      return;
    }
    if (r.kind === 'gone') {
      finished();
      view('Your payment', 'This booking is ', 'closed.', words(r.code), backLink());
      return;
    }
    if (r.kind === 'fail') {
      finished();
      view('Your payment', "That didn't ", 'go through.', r.res ? S.wordsFor(r.res) : words(r.code || 'declined'), backLink());
      return;
    }
    // Not known yet, or the sign-in ended: this same booking is asked about again, here.
    unsettled(r);
  }
  function unsettled(r) {
    if (r.kind === 'signin') view('Your payment', 'Sign in to ', 'continue.');
    else if (r.code === 'bank_check_cancelled') view('Your payment', 'Not booked ', 'yet.');
    else view('Your payment', "We're still ", 'checking.');
    var box = el('div', { class: 'bk-box' });
    root.appendChild(box);
    S.unsettledCard({ ctx: ctx(), id: id, container: box, siteKey: siteKey, r: r, ways: /^\/visit\//.test(String(note.path || '')) ? ['card'] : ['card', 'time'], onSettled: settled, onLeave: leave });
  }

  // Let go for another card or another time: back to the page it was booked on.
  // That page puts back what this tab still has of it: the same time and what
  // was typed, or with another time the service's times. `open` tells it, once, which step to open on.
  function leave(how) {
    var link = backLink();
    if (!link) { settled({ kind: 'gone', code: 'released' }); return; }
    S.rememberPaying(null);
    var key = S.CHECKOUT_KEY + ':' + note.path;
    var kept = S.readJson('session', key);
    if (kept) S.writeJson('session', key, Object.assign(kept, how === 'time' ? { slot: null } : {}, { open: how }));
    location.replace(link.href);
  }

  function ctx() { return { stripe_publishable_key: typeof note.pk === 'string' ? note.pk : null }; }

  function start() {
    if (!S.session()) { if (id && note.kind !== 'update_card') unsettled({ kind: 'signin', code: 'signed_out' }); else signIn(); return; }
    if (!id) {
      if (!intentId) { checking(); return; }
      API.find(intentId).then(function (res) {
        var found = res.ok && res.data && UUID.test(String(res.data.appointment_id || '')) ? res.data.appointment_id : '';
        if (!found) { if (res.status === 401) { signIn(); return; } checking(); return; }
        id = found;
        // The key for a further bank check comes with the page's settings.
        return API.context({}).then(function (c) {
          note = { id: found, kind: res.data.kind === 'update_card' ? 'update_card' : 'booking', pk: (c.ok && c.data && c.data.stripe_publishable_key) || null };
          start();
        });
      });
      return;
    }
    if (note.kind === 'update_card') {
      API.updateCardResume(id).then(function (res) {
        return S.finishPayment(ctx(), id, res, { resume: API.updateCardResume }).then(function (out) { cardOutcome(out, res); });
      });
      return;
    }
    S.settleNow(ctx(), id).then(settled);
  }

  start();
})();
