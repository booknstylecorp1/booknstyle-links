/* A booking the client's pro made for them, on the web (owner, Dec 30 2026):
 * app.booknstyle.com/visit/?offer=<32 letters and numbers>, where /book/app
 * sends a browser that has no app when web booking is open for that pro.
 *
 * The same steps and rules as the app's screen (app/offer/[token].tsx): a
 * first look for a signed out visitor (the pro, services, day, time and
 * total, never the address), then sign in by email code, the pro's policies
 * and the same box, a card, the booking fee and Confirm, or "Not for me". The
 * server decides everything: whether this person is the client it was sent
 * to, whether the time is still held, the words, the amounts and the tax.
 *
 * Text from the database is only ever set as text. No page spinners.
 */
(function () {
  'use strict';
  var C = window.BNSCore;
  var S = window.BNSBook && window.BNSBook.shared;
  var root = document.getElementById('visit');
  var token = (new URLSearchParams(location.search).get('offer') || '').trim().toLowerCase();
  if (!C || !S || !root || !new URLSearchParams(location.search).has('offer')) return;
  // visit.js leaves this address to this file.
  window.BNSOfferPage = true;
  var el = S.el, clear = S.clear, API = S.API, words = S.words, codeOf = S.codeOf;
  var APP = '/book/app?app=1&offer=' + encodeURIComponent(token);

  // app/offer/[token].tsx ENDED, with "see their page" where a page exists.
  var ENDED = {
    not_found: ["This link isn't working", function () { return 'Ask your pro to send it again.'; }],
    someone_else: ['This booking is for someone else', function (p) { return 'It was sent to another client of ' + p + '. If you have another email, sign in with that one.'; }],
    not_available: ["This booking isn't available", function () { return 'You can find another pro in the app.'; }],
    declined: ['You said not this time', function (p) { return p + ' knows. You can book another time on their page.'; }],
    cancelled: ['Your pro cancelled this booking', function (p) { return 'You can book another time on ' + p + "'s page."; }],
    expired: ['This time was released', function (p) { return "It wasn't confirmed in time. You can book another time on " + p + "'s page."; }]
  };
  var WHEN = { weekday: 'long', month: 'long', day: 'numeric' };
  var TIME = { hour: 'numeric', minute: '2-digit' };

  var ctx = null;
  var offer = null;
  var me = null;
  var skew = 0;
  var choice = 'card';
  var told = null;   // the server's own amounts for this booking, when they differed
  var chooser = null;
  var tick = null;
  var another = false; // the client asked for another card: the offer opens on a new one
  var nowTerms = null; // what the client confirmed last

  function stopTick() { if (tick) { clearInterval(tick); tick = null; } }
  function head(title, italic) {
    stopTick();
    if (chooser) { chooser.destroy(); chooser = null; }
    clear(root);
    var h = el('h1', {}, [title, italic ? el('em', { text: italic }) : null]);
    root.appendChild(el('div', { class: 'center' }, [el('p', { class: 'eyebrow', text: 'Your booking' }), h]));
    return h;
  }
  function inApp(label) { return el('a', { class: 'btn btn--ghost btn--block', href: APP, rel: 'noopener', text: label || 'Open it in the app' }); }
  function message(title, text, kids) {
    head(title);
    root.appendChild(el('p', { class: 'sub center', text: text }));
    if (kids && kids.length) root.appendChild(el('div', { class: 'vs-actions' }, kids));
  }
  function tryAgain() { message("Couldn't load your booking", 'Check your connection and try again.', [el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Try again', on: { click: begin } })]); }

  function begin() {
    if (!C.OFFER_TOKEN.test(token)) { message('This booking link is incomplete', 'Copy the whole link from your text, or ask your pro to send it again.'); return; }
    API.offerOpen(token).then(function (open) {
      if (!open) {
        message('Confirm this one in the app', 'Download the app, then open the link in your text or email again to see the time and confirm.', [el('a', { class: 'btn btn--gold btn--block', href: APP, rel: 'noopener', text: 'Download the app' })]);
        return null;
      }
      return API.context({}).then(function (c) {
        if (!c.ok || !c.data) { tryAgain(); return; }
        ctx = c.data;
        S.setTerms(ctx);
        // Back in the middle of paying: how that payment ended comes first.
        var p = S.readJson('session', S.PAYING_KEY);
        if (p && p.kind === 'booking' && p.id && p.path === location.pathname + location.search && Date.now() - Number(p.at || 0) < 24 * 3600 * 1000) { unsettled(p.id, S.session() ? null : { kind: 'signin', code: 'signed_out' }); return; }
        return S.session() ? load() : firstLook();
      });
    }).catch(tryAgain);
  }

  // A payment whose end isn't known: in place of Confirm, so it can't be paid twice.
  function unsettled(id, r) {
    var h = head('Your ', 'payment.');
    var box = el('div', { class: 'bk-box' });
    root.appendChild(box);
    S.unsettledCard({ ctx: ctx, id: id, container: box, siteKey: ctx.turnstile_site_key, r: r, onSettled: function (r2) { settled(id, r2, nowTerms); },
      // Let go: this offer again, as the server has it now, on a new card. Another
      // time is the pro's to give, so it isn't offered here.
      ways: ['card'], onLeave: function () { S.rememberPaying(null); another = true; load(); } });
    S.reveal(root, h);
  }
  // Once confirmed, the time is a booking waiting for its payment. A plain no
  // lets that booking go by the app's own rule, and the server says what is
  // left of the send (still waiting, or released).
  function settled(id, r, terms) {
    if (r.kind === 'booked' || r.kind === 'settling') {
      S.rememberPaying(null);
      // The server places the hold only for a card booking whose visit is near.
      showBooked(id, r.kind === 'settling', r.kind === 'booked' && (!terms || terms.mode === 'card') ? S.holdNow(ctx, id) : null);
      return null;
    }
    if (r.kind === 'fail') return S.letGo(id, r).then(function (r2) { if (r2.kind !== 'fail') return settled(id, r2, terms); S.rememberPaying(null); return load(r2.res || r2.code); });
    if (r.kind === 'gone') { S.rememberPaying(null); return load(r.code); }
    unsettled(id, r);
    return null;
  }

  // Signed out: what the app shows a signed out person, never the address.
  var outs = 0; // what is still being read for whoever just left is never drawn over the next person's sign-in
  function firstLook() {
    outs += 1;
    return C.db.rpc('get_pro_added_offer_preview', { p_token: token }).then(function (r) {
      var p = r.error ? null : C.parseOfferPreview(r.data);
      head(p ? p.proName + ' booked you ' : 'Sign in to see your ', p ? 'a time.' : 'booking.');
      if (p) {
        var z = p.zone || C.deviceTimeZone();
        var dl = el('dl', { class: 'bk-sum' });
        var row = function (a, b) { if (b) { dl.appendChild(el('dt', { text: a })); dl.appendChild(el('dd', { text: b })); } };
        row('Service', p.services.join(', '));
        row('When', S.keepTime(C.formatInZone(new Date(p.startAt), WHEN, z) + ' at ' + C.formatInZone(new Date(p.startAt), TIME, z)));
        if (p.totalCents !== null) row('Total', S.money(p.totalCents));
        root.appendChild(el('div', { class: 'bk-box' }, [dl]));
      } else root.appendChild(el('p', { class: 'sub center', text: 'Your pro booked you a time. Sign in to see it and confirm.' }));
      var box = el('div', { class: 'bk-box' });
      root.appendChild(box);
      S.signInCard({ container: box, heading: 'Sign in to confirm', siteKey: ctx.turnstile_site_key, onSignedIn: function (info) {
        if (info.newAccount) { S.newClientCard(box, load); return; }
        load();
      } });
      root.appendChild(el('div', { class: 'vs-actions' }, [inApp('Have the app? Open it')]));
    });
  }

  function load(notice) {
    var turn = outs;
    return Promise.all([API.offer(token), API.me({ offer: token })]).then(function (r) {
      if (turn !== outs) return;
      if (r[0].status === 401) { firstLook(); return; }
      if (!r[0].ok || !r[1].ok) { tryAgain(); return; }
      offer = r[0].data || { state: 'not_found' };
      me = r[1].data || {};
      skew = C.clockSkewMs(offer.server_now);
      if (me.needs_details && offer.state === 'waiting') {
        head('A few ', 'details.');
        var box = el('div', { class: 'bk-box' });
        root.appendChild(box);
        S.newClientCard(box, load);
        return;
      }
      var stop = me.stop;
      if (stop && offer.state === 'waiting') {
        message("This account can't confirm it", stop.message || words(stop.code), [S.IN_THE_APP[stop.code] ? inApp('Download the app') : null, el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Use another email', on: { click: switchAccount } })]);
        return;
      }
      draw(typeof notice === 'string' || (notice && notice.data) ? notice : null);
    });
  }
  function proName() { return (offer.pro && offer.pro.name) || 'your pro'; }
  function switchAccount() { S.signOut().then(firstLook); }

  function draw(notice) {
    var state = offer.state;
    if (state === 'confirmed') {
      if (offer.appointment_id) { location.replace('/visit/?b=' + encodeURIComponent(offer.appointment_id)); return; }
      message("You're booked", 'Your confirmation email has every detail.');
      return;
    }
    if (state === 'yours_as_pro') { message('This is the link you sent', "Your client opens it to confirm and pay. You'll see it on your Schedule in the app until they do."); return; }
    if (state !== 'waiting') {
      var e = ENDED[state] || ENDED.not_found;
      var kids = [];
      if (state === 'someone_else') kids.push(el('button', { type: 'button', class: 'btn btn--gold btn--block', text: 'Use another email', on: { click: switchAccount } }));
      else if (offer.pro && offer.pro.handle) kids.push(el('a', { class: 'btn btn--gold btn--block', href: '/@' + encodeURIComponent(offer.pro.handle), text: 'See ' + proName() + "'s page" }));
      message(e[0], e[1](proName()), kids);
      return;
    }
    var copy = { freeRescheduleLine: C.RESCHEDULE_FREE_LINE, proCancelLine: C.PRO_CANCEL_CREDIT_TERMS, termsVersion: S.terms(), appVersion: 'web' };
    var terms = C.offerTerms(offer, choice, copy);
    if (!terms) { message(ENDED.not_found[0], ENDED.not_found[1]()); return; }
    if (terms.choices.indexOf(choice) < 0) { choice = terms.choices[0]; terms = C.offerTerms(offer, choice, copy); }
    var turn = outs;
    // A client signed in already gets the words that also name the Privacy Policy (booking.js wantsPrivacy), and
    // the calm screen's short line from a server that knows it (calmFor). The card is drawn by what came back.
    API.offerWords(token, terms.choices.length > 1 ? choice : null, !!S.wantsPrivacy && S.wantsPrivacy(me), !!S.calmFor && S.calmFor(ctx)).then(function (r) {
      if (turn !== outs) return;
      if (!r.ok || !r.data || !r.data.words) { cannot(r); return; }
      var w = r.data.words;
      S.setTerms(w);
      // The pro takes payment another way now: the card follows the server's words.
      if (w.payment_choice && w.payment_choice !== choice) { choice = w.payment_choice; terms = C.offerTerms(offer, choice, copy) || terms; }
      review(terms, w, notice);
    });
  }
  function cannot(res) {
    message('Confirm this one in the app', S.wordsFor(res), [el('a', { class: 'btn btn--gold btn--block', href: APP, rel: 'noopener', text: 'Download the app' }), el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Try again', on: { click: begin } })]);
  }

  function review(terms, ack, notice) {
    var h = head(proName() + ' ', 'booked you.');
    var calm = !!S.calmFor && !!C.cleanKind && !!C.cleanKind(ack.label_version);
    var zone = offer.zone || 'America/New_York';
    var start = new Date(offer.start_at);
    if (notice) root.appendChild(el('p', { class: 'bk-notice', role: 'status', text: typeof notice === 'string' ? words(notice) : S.wordsFor(notice) }));
    var box = el('div', { class: 'bk-box' });
    root.appendChild(box);
    box.appendChild(S.whoLine('Booking as', firstLook));
    var dl = el('dl', { class: 'bk-sum' });
    function row(a, b, sub) { if (!b) return; dl.appendChild(el('dt', { text: a })); dl.appendChild(el('dd', {}, [b, sub ? el('span', { class: 'bk-help', text: sub }) : null])); }
    row('Pro', (offer.shop && offer.shop.member_name) || proName(), C.bookedByLine(proName()));
    row('When', C.formatInZone(start, WHEN, zone), C.formatInZone(start, TIME, zone) + (offer.end_at ? ' to ' + C.formatInZone(new Date(offer.end_at), TIME, zone) : '') + ', ' + C.zoneLabel(zone));
    (offer.services || []).forEach(function (s, i) { row(i ? '' : 'Service', s.name, S.money(s.price_cents)); if (i) dl.insertBefore(el('dt', { 'aria-hidden': 'true' }), dl.lastChild); });
    var p = offer.location || {};
    var place = [offer.shop && offer.shop.name, p.name, p.address, p.city, p.address_hidden ? p.state : null].filter(Boolean).join(', ');
    row('Where', place, p.address_hidden ? (calm ? C.CLEAN.addressLater : C.ADDRESS_HIDDEN_LINE) : null);
    box.appendChild(dl);
    // On the calm screen nothing stands under Book, so the other two answers are up here, beside the time.
    var no = el('button', { type: 'button', class: 'bk-link', text: 'Not for me' });
    var other = el('a', { class: 'bk-link bk-applink', href: APP, rel: 'noopener', text: 'Ask for another time in the app' });
    var ways = el('div', { class: 'bk-links' + (calm ? ' bk-ways' : '') }, [other, no]);
    no.addEventListener('click', function () { notForMe(calm ? ways : box.lastChild, no); });
    if (calm) box.appendChild(ways);
    var held = el('p', { class: 'bk-hold', role: 'status' });
    function holdText() {
      var now = new Date(Date.now() + skew);
      if (offer.expires_at && new Date(offer.expires_at) <= now) { stopTick(); load(); return; }
      var line = offer.expires_at ? C.holdCountdown(offer.expires_at, now) || 'Held for you until ' + C.formatInZone(new Date(offer.expires_at), { weekday: 'short', hour: 'numeric', minute: '2-digit' }, zone) + '.' : '';
      held.hidden = !line;
      if (held.textContent !== line) held.textContent = line;
    }
    box.appendChild(held);

    if (terms.choices.length > 1) {
      box.appendChild(S.payChoice(proName(), choice, function (c) { choice = c; told = null; draw(); }));
    }

    var fee = C.PLATFORM_FEE_CENTS;
    var credit = told ? !!told.credit_applied : Number(me.credit_cents) > 0;
    var feeNow = credit ? 0 : fee;
    var tax = told && typeof told.sales_tax_cents === 'number' ? told.sales_tax_cents : typeof ack.sales_tax_cents === 'number' ? ack.sales_tax_cents : Number(offer.sales_tax_cents) || 0;
    var deposit = terms.mode === 'deposit' || (offer.shop && terms.depositCents > 0) ? terms.depositCents : 0;
    var today = told ? Number(told.due_now_cents) || 0 : feeNow + deposit;
    var withTax = C.formatUsd(terms.priceCents + tax);
    var shopName = offer.shop && offer.shop.name;
    var rest = Math.max(0, terms.priceCents - deposit) + tax;
    var soon = function (cents) { return C.heldRightAway(start, cents, Date.now() + skew); };
    var note = calm && shopName && !deposit ? C.shopCardHoldNote({ shopName: shopName, price: withTax, creditCoversFee: credit, heldNow: soon(terms.priceCents + tax) })
      : calm && shopName ? '' : terms.mode === 'cash' ? C.cashPayNote({ price: withTax, fee: C.formatUsd(fee), creditCoversFee: credit, chosen: terms.choices.length > 1 })
      : deposit > 0 ? C.depositPayNote({ deposit: C.formatUsd(deposit) }) : C.cardHoldNote({ price: withTax, creditCoversFee: credit, heldNow: C.heldRightAway(start, terms.priceCents + tax, Date.now() + skew) });
    box.appendChild(S.moneyBox({ mode: terms.mode, priceCents: terms.priceCents, taxCents: tax, taxLabel: offer.sales_tax_label || 'NYC sales tax', depositNow: deposit, restHeld: !!offer.shop,
      fee: fee, credit: credit, feeNow: feeNow, today: today, allIn: !(me.display && me.display.all_in === false), who: terms.policyName, calm: calm,
      note: !calm ? note : C.cleanPayLine({ shop: shopName, mode: terms.mode, price: withTax, deposit: deposit > 0 || terms.mode === 'deposit', refundable: ack.deposit_refundable === true,
        rest: rest > 0 ? C.formatUsd(rest) : '', heldNow: soon(deposit > 0 ? rest : terms.priceCents + tax) }) }));

    if (me.voucher_note) box.appendChild(el('p', { class: 'bk-note', text: me.voucher_note }));
    var hasFee = (ack.lines || []).some(function (l) { return l.key === 'late_fee'; }) && terms.priceCents > 0;
    var late = C.lateConfirmLine({ startAt: offer.start_at, now: Date.now() + skew, lateFee: hasFee, noShowFee: hasFee, charger: offer.shop && offer.shop.name });
    var pol = calm ? S.policyFold(ack, { fee: fee, credit: credit, payment: note, late: late, salesTax: tax > 0 ? C.taxCollectedByLine(terms.policyName) : '' })
      : S.policyBox(offer.shop ? 'Shop policy' : 'Policies', ack, fee, credit);
    if (!calm) box.appendChild(pol.node);
    if (late) box.appendChild(el('p', { class: 'bk-note' + (calm ? ' bk-soon' : ''), text: calm ? C.CLEAN.within24 : late }));

    var payment = deposit > 0 || credit ? 'setup' : 'payment';
    var plan = payment === 'payment' ? { mode: 'payment', amount: today } : { mode: 'setup' };
    chooser = S.cardChooser({ ctx: ctx, me: me, plan: plan, onReverified: function () { load(); }, another: another });
    box.appendChild(chooser.node);

    var agree = el('input', { id: 'bk-agree', type: 'checkbox', class: 'bk-check-input' });
    var agreeErr = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    if (calm) { box.appendChild(pol.view); box.appendChild(pol.node); box.appendChild(agreeErr); }
    box.appendChild(el('label', { class: 'bk-check bk-agree' + (calm ? ' bk-agree-calm' : ''), for: 'bk-agree' }, [agree, calm ? S.calmLabel(el('span'), ack.label_text, pol.show) : S.labelWithTerms(el('span'), ack.label_text)]));
    if (!calm) box.appendChild(agreeErr);
    agree.addEventListener('change', function () { if (agree.checked) agreeErr.hidden = true; });
    if (!calm) box.appendChild(el('p', { class: 'bk-consent-line', text: ack.button_line }));
    var btn = el('button', { type: 'button', id: 'bk-book', class: 'btn btn--gold btn--block', text: 'Book' });
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    box.appendChild(btn);
    box.appendChild(err);
    if (!calm) box.appendChild(ways);

    holdText();
    tick = setInterval(function () { if (!btn.disabled) holdText(); }, 15000);
    btn.addEventListener('click', function () {
      err.hidden = true;
      if (!agree.checked) { agreeErr.textContent = 'Almost there. Please tick the box to agree to ' + terms.policyName + "'s policies."; agreeErr.hidden = false; agree.focus(); return; }
      if ((offer.services || []).some(function (s) { return s.active === false; })) { err.textContent = proName() + ' no longer offers one of these services. Ask them for another time.'; err.hidden = false; return; }
      // Said by the card field, with it on the screen.
      if (!chooser.ready()) { chooser.say(words('card_incomplete')); S.keepInView(chooser.node, true); return; }
      chooser.say('');
      confirm(ack, { tax: tax, today: today, mode: payment, credit: credit, terms: terms }, btn, err);
    });
    if (another) { another = false; var cardH = chooser.node.querySelector('.bk-h3'); S.reveal(cardH, cardH); }
    else S.reveal(root, h);
  }

  function confirm(ack, m, btn, err) {
    btn.disabled = true;
    btn.textContent = 'Confirming';
    var started = null;
    function show(res) {
      btn.disabled = false;
      btn.textContent = 'Book';
      err.textContent = typeof res === 'string' ? words(res) : S.wordsFor(res);
      err.hidden = false;
    }
    nowTerms = m.terms;
    function next(id, r) { return settled(id, r, m.terms); }
    return S.turnstileToken(ctx.turnstile_site_key, 'book').then(function (t) {
      return API.offerConfirm({ token: token, policy: ack, payment_choice: ack.payment_choice || null, terms_version: S.terms(), tax_line: true, sales_tax_cents_shown: m.tax, turnstile_token: t });
    }).then(function (res) {
      if (!res.ok || !res.data || !res.data.appointment_id) {
        var code = codeOf(res);
        if (code === 'policy_changed' || code === 'policy_ack_invalid' || code === 'pay_choice_changed' || code === 'tax_changed') return load(code === 'policy_ack_invalid' ? 'policy_changed' : code);
        if (S.IN_THE_APP[code]) { cannot(res); return; }
        show(res);
        return;
      }
      var id = res.data.appointment_id;
      started = id;
      S.rememberPaying({ id: id, kind: 'booking', path: location.pathname + location.search, pk: ctx.stripe_publishable_key });
      btn.textContent = 'Paying';
      return API.summary(id).then(function (sr) {
        var co = sr.ok && sr.data && sr.data.checkout;
        if (co && typeof co.due_now_cents === 'number') {
          var moved = typeof co.sales_tax_cents === 'number' && co.sales_tax_cents !== m.tax;
          if (co.due_now_cents !== m.today || (co.kind === 'fee_payment' ? 'payment' : 'setup') !== m.mode || moved) {
            told = co;
            S.rememberPaying(null);
            return API.release(id).then(function () { return load('amount_changed'); });
          }
        } else if (!sr.ok && S.refused(sr)) {
          // Refused before any card: never on to 'pay'.
          return next(id, codeOf(sr) === 'signed_out' ? { kind: 'signin', code: 'signed_out' } : { kind: 'fail', code: codeOf(sr), res: sr, sure: true });
        } else if (m.credit) {
          // No answer: only it says the credit that covers the fee is still there (booking.js book()).
          return next(id, { kind: 'fail', code: 'network', sure: true });
        }
        return S.payAndSettle({ ctx: ctx, id: id, chooser: chooser, taxCents: m.tax }).then(function (r) { return next(id, r); });
      });
    }).catch(function () { if (started) next(started, { kind: 'checking' }); else show('network'); });
  }

  // Asked right under the links that lead to it (`after`).
  function notForMe(after, btn) {
    var box = after.parentNode;
    if (box.querySelector('.bk-ask')) return;
    var err = el('p', { class: 'bk-err', role: 'alert', hidden: true });
    var yes = el('button', { type: 'button', class: 'btn btn--ghost btn--block', text: 'Not for me' });
    var ask = el('div', { class: 'bk-note bk-ask' }, [el('strong', { text: 'Not for you?' }), el('p', { class: 'bk-help', text: "We'll let " + proName() + ' know, and the time opens again.' }), err, yes,
      el('div', { class: 'bk-links' }, [el('button', { type: 'button', class: 'bk-link', text: 'Go back', on: { click: function () { box.removeChild(ask); btn.focus(); } } })])]);
    box.insertBefore(ask, after.nextSibling);
    S.reveal(ask, ask.firstChild);
    yes.addEventListener('click', function () {
      yes.disabled = true;
      yes.textContent = 'Sending';
      API.offerDecline(token).then(function (r) {
        if (r.ok) { load(); return; }
        yes.disabled = false;
        yes.textContent = 'Not for me';
        err.textContent = S.wordsFor(r);
        err.hidden = false;
      });
    });
  }

  function showBooked(id, settling, hold) {
    var h = head(settling ? 'Almost ' : "You're ", settling ? 'there.' : 'booked.');
    if (settling) root.appendChild(el('p', { class: 'sub center', text: "Your payment is still going through. We'll email you as soon as it's settled." }));
    if (hold) hold.then(function (refused) { if (refused) root.insertBefore(S.holdRefusedNote(id), root.children[1] || null); });
    API.booking(id).then(function (r) { S.confirmation(root, r.ok && r.data ? r.data : null, id, me && me.state); });
    S.reveal(root, h);
    // The address becomes this booking's own, so a reload shows it and never the finished offer.
    try { history.replaceState(null, '', '/visit/?b=' + encodeURIComponent(id)); } catch (e) { /* stays */ }
  }

  begin();
})();
