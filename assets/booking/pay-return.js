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

  function signIn() {
    done();
    clear(root);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: 'Your payment' }), el('h1', {}, ['Sign in to ', el('em', { text: 'continue.' })])]));
    var box = el('div', { class: 'bk-box' });
    root.appendChild(box);
    var key = null;
    function siteKey() {
      if (key !== null) return Promise.resolve(key);
      return API.context({}).then(function (res) {
        key = (res.ok && res.data && typeof res.data.turnstile_site_key === 'string' && res.data.turnstile_site_key) || (window.BNSConfig && window.BNSConfig.turnstileSiteKey) || '';
        return key;
      });
    }
    siteKey();
    S.signInCard({ container: box, heading: 'Your email', siteKey: siteKey, onSignedIn: function () { start(); } });
  }

  function checking() {
    view('Your payment', "We're still ", 'checking.', words('checking'), id ? visitLink() : null);
  }

  function cardOutcome(out) {
    finished();
    if (out.status === 'saved') { view('Your booking', 'Card ', 'saved.', 'Your new card is saved for this booking. Nothing is charged now.', visitLink()); return; }
    view('Your booking', "Your card wasn't ", 'saved.', words(out.code || 'bank_check_failed') + ' Your booking still has the card it had.', visitLink());
  }

  function bookingOutcome(out, asked) {
    if (out.status === 'confirmed') {
      finished();
      // A card booking under 48 hours away: the hold now, as the app does.
      view('Confirmed', "You're ", 'booked.', 'Your confirmation email has every detail.', visitLink());
      S.holdNow(ctx(), id).then(function (refused) { if (refused) root.insertBefore(S.holdRefusedNote(id), root.children[1] || null); });
      return;
    }
    if (out.status === 'processing') {
      finished();
      view('Finishing', 'Almost ', 'there.', "Your payment is still going through. We'll email you as soon as it's settled.", visitLink());
      return;
    }
    if (out.status === 'declined' || (out.status === 'error' && out.definite)) {
      // A plain no from the server: nothing was charged, so the time goes now.
      finished();
      S.letGo(id, { kind: 'fail' }).then(function (r) {
        if (r.kind === 'booked') { bookingOutcome({ status: 'confirmed' }); return; }
        if (r.kind === 'settling') { bookingOutcome({ status: 'processing' }); return; }
        if (r.kind === 'checking') { checking(); return; }
        view('Your payment', "That didn't ", 'go through.', words(out.code || 'declined'), backLink());
      });
      return;
    }
    if (out.status === 'closed') {
      finished();
      view('Your payment', 'This booking is ', 'closed.', words(out.code === 'expired_refunded' ? 'expired_refunded' : 'released'), backLink());
      return;
    }
    if (out.status === 'error' && !asked) {
      API.confirm(id).then(function (r) { return S.finishPayment(ctx(), id, r); }).then(function (o2) { bookingOutcome(o2, true); });
      return;
    }
    checking();
  }

  function ctx() { return { stripe_publishable_key: typeof note.pk === 'string' ? note.pk : null }; }

  function start() {
    if (!S.session()) { signIn(); return; }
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
        if (res.status === 401) { signIn(); return; }
        return S.finishPayment(ctx(), id, res, { resume: API.updateCardResume }).then(cardOutcome);
      });
      return;
    }
    API.confirm(id).then(function (res) {
      if (res.status === 401) { signIn(); return; }
      return S.finishPayment(ctx(), id, res).then(function (out) { bookingOutcome(out, false); });
    });
  }

  start();
})();
