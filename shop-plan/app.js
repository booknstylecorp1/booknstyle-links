// BookNStyle Shop plan billing page (https://app.booknstyle.com/shop-plan/).
// See the comment in index.html for why it exists. The Pro plan page's
// script (/pro/app.js), for shop owners.
//
// Safety rules for this file (the same as /pro/):
//   * Text from the server or the user is only ever set with textContent,
//     never innerHTML, so nothing typed into a shop can become markup.
//   * We only send the browser to Stripe's own pages (checked below).
//   * No trackers or analytics.
(function () {
  'use strict';

  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    return;
  }

  var SUPABASE_URL = 'https://ebrxekhmlxlccuvcwiwb.supabase.co';
  // Supabase's PUBLIC publishable key, the same one inside the app and /pro/.
  var SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Vc4MPxSdXx1FmL3562bLUQ_A_KwQeVe';
  // This page's own address, where a sign-in link brings the pro back:
  // app.booknstyle.com today, billing.booknstyle.com once the billing pages
  // move there (cloudflare/README.md). Only those two, so a copy of the page
  // anywhere else still links home.
  var PAGE_URL = (location.hostname === 'billing.booknstyle.com' ? 'https://billing.booknstyle.com' : 'https://app.booknstyle.com') + '/shop-plan/';
  var FUNCTION = 'shop-plan-billing';
  var STRIPE_URL = /^https:\/\/(checkout|billing)\.stripe\.com\//;

  var ACTIVE = ['active', 'trialing'];
  // 'paused': a plan Stripe paused after its retries (_shared/shopBilling.ts).
  var PROBLEM = ['past_due', 'unpaid', 'incomplete', 'paused'];
  // Decision H (owner, Nov 22 2026), then how to get help. The same words as
  // SHOP_PAUSED in supabase/functions/shop-plan-billing/handler.ts.
  var SHOP_PAUSED = 'Your shop’s page is paused right now. Clients can’t book through it until it is back. Write to support@booknstyle.com and we will help.';

  // The approved web prices in cents (owner, Nov 14 2026; Shops plan L.7).
  // Must equal SHOP_PLAN_PRICE_CENTS in supabase/functions/_shared/shopBilling.ts
  // (scripts/tests/shop-billing.test.ts checks). Tax is added on top.
  // Shop Signature (migration 310; owner Dec 4 2026): the plan plus $3 a seat
  // a month, $10 minimum, annual 10.8 times monthly to the dollar. Must equal
  // SHOP_SIGNATURE_PRICE_CENTS in _shared/shopBilling.ts.
  var TIERS = [
    { tier: 'shop_2', seats: 2, monthly: 3900, annual: 42100, sigMonthly: 4900, sigAnnual: 52900 },
    { tier: 'shop_3', seats: 3, monthly: 5500, annual: 59400, sigMonthly: 6500, sigAnnual: 70200 },
    { tier: 'shop_4', seats: 4, monthly: 7200, annual: 77800, sigMonthly: 8400, sigAnnual: 90700 },
    { tier: 'shop_5', seats: 5, monthly: 8500, annual: 91800, sigMonthly: 10000, sigAnnual: 108000 },
    { tier: 'shop_6', seats: 6, monthly: 9500, annual: 102600, sigMonthly: 11300, sigAnnual: 122000 },
    { tier: 'shop_8', seats: 8, monthly: 12000, annual: 129600, sigMonthly: 14400, sigAnnual: 155500 },
    { tier: 'shop_10', seats: 10, monthly: 14500, annual: 156600, sigMonthly: 17500, sigAnnual: 189000 }
  ];
  function tierOf(name) {
    for (var i = 0; i < TIERS.length; i++) if (TIERS[i].tier === name) return TIERS[i];
    return null;
  }
  function dollars(cents) { return '$' + Math.round(cents / 100).toLocaleString('en-US'); }
  function perPro(cents, seats) { return '$' + (cents / 100 / seats).toFixed(2); }
  // The price of a size, with Shop Signature when `withSig` is true.
  function cents(t, period, withSig) {
    return period === 'annual' ? (withSig ? t.sigAnnual : t.annual) : (withSig ? t.sigMonthly : t.monthly);
  }
  function priceLine(t, period, withSig) {
    return dollars(cents(t, period, withSig)) + (period === 'annual' ? '/year + tax' : '/month + tax');
  }
  function planLabel(t, period, withSig) {
    return 'Shop ' + t.seats + (withSig ? ' Signature' : '') + ' · ' + (period === 'annual' ? 'Annual' : 'Monthly') + ' · ' + priceLine(t, period, withSig);
  }
  // When a change takes effect: the server's rule (_shared/shopBilling.ts
  // changeTiming), shown here so the owner knows before pressing. The server
  // decides; this only words it. Shop Signature on the same size and period:
  // adding it is now, dropping it waits for the end of the period. More
  // seats are always now, even when Shop Signature is dropped with them (it
  // ends today; a cheaper plan leaves a credit).
  function timing(from, to) {
    if (from.tier === to.tier && from.plan === to.plan) {
      if (!!from.signature === !!to.signature) return 'same';
      return to.signature ? 'now' : 'at_period_end';
    }
    // Annual to a bigger monthly plan: at once, the unused part of the year
    // credited (owner, Nov 28 2026). Annual to monthly otherwise waits.
    if (from.plan === 'annual' && to.plan === 'monthly') return tierOf(to.tier).seats > tierOf(from.tier).seats ? 'now' : 'at_period_end';
    return tierOf(to.tier).seats < tierOf(from.tier).seats ? 'at_period_end' : 'now';
  }

  function $(id) { return document.getElementById(id); }
  function show(id) { $(id).hidden = false; }
  function hide(id) { $(id).hidden = true; }
  var VIEWS = ['loading', 'view-signin', 'view-account', 'view-error'];
  function view(id, focusId) {
    VIEWS.forEach(function (v) { $(v).hidden = v !== id; });
    if (focusId) { try { $(focusId).focus(); } catch (e) { /* ignore */ } }
  }
  function notice(id, kind, text) {
    var el = $(id);
    if (!text) { el.hidden = true; el.textContent = ''; return; }
    el.className = 'notice ' + kind;
    el.textContent = text;
    el.hidden = false;
  }
  function busy(button, on, label) {
    if (on) {
      button.dataset.label = button.textContent;
      button.textContent = label || 'One moment…';
      button.disabled = true;
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.disabled = false;
    }
  }
  function longDate(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  }

  var params = new URLSearchParams(location.search);
  var checkout = params.get('checkout');       // 'success' | 'cancel'
  var portalDone = params.get('portal') === 'done';
  var linkProblem = params.get('link') === 'problem';
  var linkManage = params.get('link') === 'manage';
  // A link straight to one plan (?tier=shop_N&plan=monthly or annual): the
  // iPhone app's yearly Shop 6, 8 and 10 cards and booknstyle.com's Buy links
  // for every tier (owner Dec 10 2026). Chosen once, when a plan is first
  // offered; the owner can still pick another.
  var preset = { tier: params.get('tier'), plan: params.get('plan') === 'annual' || params.get('plan') === 'monthly' ? params.get('plan') : null };
  var LINK_PROBLEM_TEXT = 'That link couldn’t be opened. Email support@booknstyle.com and we’ll send your receipt or help with your plan.';
  var LINK_MANAGE_TEXT = 'Your plan has a change waiting. Sign in to cancel your plan here.';
  var LINK_MANAGE_SIGNED_IN = 'Your plan has a change waiting. To cancel, press Cancel plan below. This also drops the waiting change.';
  if ((checkout || portalDone || linkProblem || linkManage) && history.replaceState) {
    try { history.replaceState(null, '', '/shop-plan/' + location.hash); } catch (e) { /* keep it */ }
  }

  if (!window.supabase || !window.supabase.createClient) {
    view('view-error', 'error-title');
    return;
  }

  var client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Off, as on /pro/: sign-in is by password or the emailed code only.
      detectSessionInUrl: false,
      flowType: 'implicit',
      storageKey: 'booknstyle-shop-billing'
    }
  });

  // ---------------------------------------------------------------------
  // Signed out (the /pro/ page's sign-in, word for word).
  // ---------------------------------------------------------------------
  var otpEmail = '';

  function showSignIn(message, kind) {
    hide('code-form');
    show('otp-form');
    notice('signin-notice', kind || 'info', message || '');
    view('view-signin', 'signin-title');
  }

  $('password-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var email = $('pw-email').value.trim();
    var password = $('pw-password').value;
    if (!email || !password) {
      notice('signin-notice', 'error', 'Enter your email and password.');
      return;
    }
    var button = $('pw-submit');
    busy(button, true, 'Signing in…');
    client.auth.signInWithPassword({ email: email, password: password }).then(function (res) {
      busy(button, false);
      if (res.error) {
        notice('signin-notice', 'error', res.error.status === 429
          ? 'Too many tries. Wait a minute and try again.'
          : 'That email and password don’t match. Signed up with Apple, Google or Facebook? Use a sign-in code instead.');
        return;
      }
      $('pw-password').value = '';
    });
  });

  $('otp-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var email = $('otp-email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      notice('signin-notice', 'error', 'Enter the email on your BookNStyle account.');
      return;
    }
    var button = $('otp-send');
    busy(button, true, 'Sending…');
    client.auth.signInWithOtp({
      email: email,
      options: { shouldCreateUser: false, emailRedirectTo: PAGE_URL }
    }).then(function (res) {
      busy(button, false);
      if (res.error && res.error.status === 429) {
        notice('signin-notice', 'error', 'Too many codes asked for. Wait a minute and try again.');
        return;
      }
      if (res.error && res.error.status >= 500) {
        notice('signin-notice', 'error', 'We couldn’t send a code right now. Try again in a minute.');
        return;
      }
      otpEmail = email;
      $('code-email').textContent = email;
      $('otp-code').value = '';
      hide('otp-form');
      show('code-form');
      notice('signin-notice', 'info', 'If there’s a BookNStyle account for that email, we sent it a sign-in code. It can take a minute. Check spam, too.');
      $('otp-code').focus();
    });
  });

  $('code-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = $('otp-code').value.replace(/\s+/g, '');
    if (!/^[0-9]{6,10}$/.test(code)) {
      notice('signin-notice', 'error', 'Enter the code from the email.');
      return;
    }
    var button = $('code-submit');
    busy(button, true, 'Signing in…');
    client.auth.verifyOtp({ email: otpEmail, token: code, type: 'email' }).then(function (res) {
      busy(button, false);
      if (res.error) {
        notice('signin-notice', 'error', 'That code didn’t work. Check it, or send a new one.');
      }
    });
  });

  $('code-back').addEventListener('click', function () {
    showSignIn('');
    $('otp-email').value = otpEmail;
    $('otp-email').focus();
  });

  // ---------------------------------------------------------------------
  // Signed in: the owner's shop and its plan (get_my_shop_plan, migration 125).
  // ---------------------------------------------------------------------
  var data = null;          // { shop, seats_in_use, annual_held, plan }
  var shownFor = null;
  var mode = 'start';       // 'start' (no plan) or 'change'

  // ---------------------------------------------------------------------
  // Shop Signature. `sig` is get_signature_access (migration 310) for the
  // owner, or null (an error, or a server from before 310). The server
  // decides; the page never guesses: with Signature closed for this owner
  // and no Shop Signature on the plan, nothing new shows.
  // ---------------------------------------------------------------------
  var sig = null;
  // The Signature read failed on a server that has it (not a server from
  // before 310): the page can't tell a Shop Signature plan from a plain one.
  var sigFailed = false;
  function sigKit() {
    var k = window.BNS_SIGNATURE;
    return k && Array.isArray(k.features) ? k : null;
  }
  function sigPage() { return !!($('sig-option') && $('sig-add') && $('sig-consent') && sigKit()); }
  // The server's reading of this owner's shop (its id must be this shop's).
  function shopSig() {
    var s = sig && sig.shop;
    return s && data && data.shop && s.shop_id === data.shop.id ? s : null;
  }
  function sigOpen() { return !!(sig && sig.open === true && sigPage() && shopSig()); }
  // Whether the plan has Shop Signature now: true, false, or null when the
  // page can't know (then every call leaves `signature` out, and the server
  // keeps what the plan has). plan_signature is the plan's own flag, read
  // even with the switch closed; `signature` (live Shop Signature) is only
  // used while the switch is open, when the two agree.
  function planSignature() {
    var s = shopSig();
    if (!s) return null;
    if (typeof s.plan_signature === 'boolean') return s.plan_signature;
    return sig.open === true ? s.signature === true : null;
  }
  // The Shop Signature box shows when it is open, or the plan has it (so a
  // change can keep or drop it).
  function sigShown() {
    return sigPage() && (sigOpen() || (mode === 'change' && planSignature() === true));
  }
  function wantSig() {
    if (sigShown()) return !!$('sig-add').checked;
    return mode === 'change' && planSignature() === true;
  }
  // `signature` for the call: explicit true or false whenever the page knows
  // the plan's own Shop Signature (or no plan yet); left out otherwise.
  function sigField() {
    if (!sig || !shopSig()) return {};
    if (mode === 'change' && planSignature() === null) return {};
    return { signature: wantSig() };
  }
  // Read even when /assets/signature.js didn't load, so a Shop Signature plan
  // always shows its own price. A server from before 310 has no such
  // function (PostgREST 404, PGRST202): today's page, not a failure.
  function noSuchFunction(res) {
    var e = res && res.error;
    return !!(res && (res.status === 404 || (e && (e.code === 'PGRST202' || e.code === '42883'))));
  }
  function loadSig() {
    return client.rpc('get_signature_access').then(function (res) {
      var d = res && !res.error ? res.data : null;
      sig = d && typeof d === 'object' && !Array.isArray(d) && typeof d.open === 'boolean' ? d : null;
      sigFailed = !!(res && res.error) && !noSuchFunction(res);
      return sig;
    }, function () { sig = null; sigFailed = true; return null; });
  }
  // Shop Signature in the change that waits (311's pending_signature), or null.
  function pendingSignature() {
    var s = shopSig();
    return data && data.plan && data.plan.pending_tier && s && typeof s.pending_signature === 'boolean' ? s.pending_signature : null;
  }

  function heldAnnual(tier) {
    // The server's list (get_my_shop_plan). When it can't be read, the three
    // stay held, as on the server (fail closed); the owner's step empties the
    // list so every yearly plan sells here (Dec 10 2026).
    var held = data && Array.isArray(data.annual_held) ? data.annual_held : ['shop_6', 'shop_8', 'shop_10'];
    return held.indexOf(tier) >= 0;
  }
  function selectedPeriod() {
    var c = document.querySelector('input[name="period"]:checked');
    return c && c.value === 'annual' ? 'annual' : 'monthly';
  }
  function selectedTier() {
    var c = document.querySelector('input[name="tier"]:checked');
    return c ? c.value : null;
  }
  function seatsInUse() { return data && typeof data.seats_in_use === 'number' ? data.seats_in_use : 0; }
  function currentChoice() {
    var p = data && data.plan;
    return p && tierOf(p.tier) ? { tier: p.tier, plan: p.plan === 'annual' ? 'annual' : 'monthly', signature: planSignature() === true } : null;
  }

  // Why a tier can't be chosen right now, or ''.
  function tierBlock(t, period) {
    if (period === 'annual' && heldAnnual(t.tier)) return 'Monthly only for now';
    if (mode === 'change') {
      var from = currentChoice();
      if (from && timing(from, { tier: t.tier, plan: period, signature: wantSig() }) === 'at_period_end' && t.seats < seatsInUse()) {
        return 'Fewer seats than your team uses';
      }
    }
    return '';
  }

  // The plan the link asked for, once: its billing period, then its tier.
  function takePreset() {
    if (!preset) return null;
    var want = preset;
    preset = null;
    if (want.plan) {
      var period = document.querySelector('input[name="period"][value="' + want.plan + '"]');
      if (period) period.checked = true;
    }
    return tierOf(want.tier) ? want.tier : null;
  }

  function buildTiers(wanted) {
    var box = $('tiers');
    while (box.firstChild) box.removeChild(box.firstChild);
    var period = selectedPeriod();
    var chosen = (typeof wanted === 'string' && wanted) || selectedTier();
    TIERS.forEach(function (t) {
      var label = document.createElement('label');
      label.className = 'plan';
      var input = document.createElement('input');
      input.type = 'radio';
      input.name = 'tier';
      input.value = t.tier;
      var block = tierBlock(t, period);
      input.disabled = !!block;
      if (block) label.classList.add('unavailable');
      if (t.tier === chosen && !block) input.checked = true;
      var top = document.createElement('span');
      top.className = 'plan-top';
      var name = document.createElement('span');
      name.className = 'plan-name';
      name.textContent = 'Shop ' + t.seats;
      top.appendChild(name);
      var current = currentChoice();
      if (mode === 'change' && current && current.tier === t.tier && current.plan === period && current.signature === wantSig()) {
        var pill = document.createElement('span');
        pill.className = 'pill';
        pill.textContent = 'Your plan';
        top.appendChild(pill);
      }
      var price = document.createElement('span');
      price.className = 'tier-price';
      price.textContent = dollars(cents(t, period, wantSig()));
      var per = document.createElement('small');
      per.textContent = period === 'annual' ? ' /year + tax' : ' /month + tax';
      price.appendChild(per);
      var note = document.createElement('span');
      note.className = 'plan-note';
      note.style.display = 'block';
      note.textContent = block || ('Up to ' + t.seats + ' team pros · ' +
        perPro(period === 'annual' ? cents(t, period, wantSig()) / 12 : cents(t, period, wantSig()), t.seats) + ' a pro each month when full');
      label.appendChild(input);
      label.appendChild(top);
      label.appendChild(price);
      label.appendChild(note);
      box.appendChild(label);
    });
    // Nothing chosen (or the choice became unavailable): the smallest that fits the team.
    if (!document.querySelector('input[name="tier"]:checked')) {
      var need = Math.max(seatsInUse(), 1);
      var inputs = document.querySelectorAll('input[name="tier"]:not([disabled])');
      var pick = null;
      for (var i = 0; i < inputs.length; i++) {
        if (tierOf(inputs[i].value).seats >= need) { pick = inputs[i]; break; }
      }
      if (!pick && inputs.length) pick = inputs[inputs.length - 1];
      if (pick) pick.checked = true;
    }
    renderChoose();
  }

  // The Shop Signature box: the add-on's price for the chosen size, what it
  // includes, and the consent line when it is being added.
  function renderSig(t, period) {
    if (!sigPage()) return;
    var shown = sigShown();
    $('sig-option').hidden = !shown;
    var adding = shown && wantSig() && !(mode === 'change' && planSignature() === true);
    $('sig-consent').hidden = !adding;
    if (!shown) return;
    var kit = sigKit();
    $('sig-add-card').classList.toggle('selected', wantSig());
    $('sig-add-price').textContent = t
      ? '+' + dollars(cents(t, period, true) - cents(t, period, false)) + (period === 'annual' ? '/year' : '/month')
      : '';
    $('sig-add-pitch').textContent = kit.shopPitch + (t ? ' For Shop ' + t.seats + ', the plan plus $3 a seat a month, $10 at least.' : '');
    $('sig-honest').textContent = kit.honest;
    if (!$('sig-list').firstChild) {
      ['Everything in your Shop plan'].concat(kit.features).forEach(function (line) {
        var li = document.createElement('li');
        li.textContent = line;
        $('sig-list').appendChild(li);
      });
    }
    // Which visits have no check-in (a page saved before Dec 21 has no place for it).
    if ($('sig-not')) $('sig-not').textContent = kit.notOffered || '';
  }

  function renderChoose() {
    var period = selectedPeriod();
    $('period-monthly').classList.toggle('selected', period === 'monthly');
    $('period-annual').classList.toggle('selected', period === 'annual');
    var inputs = document.querySelectorAll('input[name="tier"]');
    for (var i = 0; i < inputs.length; i++) inputs[i].parentNode.classList.toggle('selected', inputs[i].checked);
    var t = tierOf(selectedTier());
    var withSig = wantSig();
    renderSig(t, period);
    var team = seatsInUse();
    if (team > 0) {
      $('choose-team').textContent = team === 1
        ? '1 pro on your team uses a seat today.'
        : team + ' pros on your team use a seat today.';
      show('choose-team');
    } else {
      hide('choose-team');
    }
    var start = $('start');
    if (!t) {
      start.textContent = 'Choose a plan';
      start.disabled = true;
      $('choose-fine').textContent = '';
      renderRenewal(null, period, 'now');
      return;
    }
    start.disabled = false;
    var then = period === 'annual'
      ? ' Then ' + dollars(cents(t, period, withSig)) + ' plus tax once a year, on that same date each year.'
      : ' Then ' + dollars(cents(t, period, withSig)) + ' plus tax each month on that same date.';
    var tax = ' Sales tax is added where it applies and we are registered to collect, based on your shop’s address, and shown separately on your receipt.';
    if (mode === 'start') {
      renderRenewal(t, period, 'now');
      start.textContent = 'Continue to payment: ' + priceLine(t, period, withSig);
      $('choose-fine').textContent = 'You’re charged today.' + then + tax +
        ' If you cancel, you keep your plan until the end of your billing period.' +
        (t.seats < team ? ' Pros past your plan’s seats wait for a seat, and you choose who keeps one.' : '');
      return;
    }
    var from = currentChoice();
    var when = from ? timing(from, { tier: t.tier, plan: period, signature: withSig }) : 'now';
    // Only Shop Signature moves (the same size and period).
    var sigOnly = !!from && from.tier === t.tier && from.plan === period && from.signature !== withSig;
    renderRenewal(t, period, when);
    if (when === 'same') {
      start.textContent = data.plan && data.plan.pending_tier ? 'Keep my current plan' : 'This is your plan';
      start.disabled = !(data.plan && data.plan.pending_tier);
      $('choose-fine').textContent = '';
    } else if (when === 'now' && sigOnly) {
      start.textContent = 'Add Shop Signature now';
      $('choose-fine').textContent = 'You’re charged today for Shop Signature for the rest of this billing period, less what’s left of your current plan.' + then + tax + replacesText();
    } else if (when === 'now') {
      start.textContent = 'Change to Shop ' + t.seats + (withSig && !(from && from.signature) ? ' with Shop Signature' : '') + ' now';
      // Monthly to annual: Stripe starts a new year today (the bill date moves).
      // Shop Signature dropped with more seats (always now): it ends today.
      // In the same period, a new plan that costs less leaves a credit, one
      // that costs the same is nothing today, one that costs more is charged.
      var sigEnds = !!(from && from.signature && !withSig);
      var newCents = cents(t, period, withSig);
      var oldCents = from ? cents(tierOf(from.tier), from.plan, !!from.signature) : 0;
      // A shop referral month (the Shop plan is paid from day one, so a
      // trialing plan is always one): Stripe's trial bills nothing for a
      // change today and leaves no credit; the new plan's price starts on
      // the referral month's end date.
      var referralEnd = data.plan && data.plan.status === 'trialing' ? longDate(data.plan.current_period_end) : '';
      $('choose-fine').textContent = (referralEnd
        ? 'Nothing is charged today, and no credit is left: your free referral month goes on. Your next bill, on ' + referralEnd + ', is for the new plan.'
        : from && from.plan === 'monthly' && period === 'annual'
        ? 'Your annual plan starts today. You’re charged today for one year of the new plan, less the unused part of this month. Your next bill is one year from today.'
        : from && from.plan === 'annual' && period === 'monthly'
        ? 'Your monthly plan starts today. The unused part of your annual plan comes off today’s charge, and anything left over stays on your account as a credit that comes off your next bills until it is used up. If your plan ends with credit left over, we refund it to your card.'
        : sigEnds && newCents < oldCents
        ? 'Nothing is charged today. The new plan costs less, so what’s left of your current plan is more than the new plan for the rest of this billing period. The difference stays on your account as a credit that comes off your next bills until it is used up. If your plan ends with credit left over, we refund it to your card.'
        : sigEnds && newCents === oldCents
        ? 'Nothing is charged today: the new plan costs the same as your current one.'
        : 'You’re charged today for the rest of this billing period on the new plan, less what’s left of your current one.') +
        (sigEnds ? ' Shop Signature ends today, and arrival check-in with a code stops for visits at your shop.' : '') +
        then + tax + replacesText();
    } else {
      var on = longDate(data.plan && data.plan.current_period_end) || 'the end of your billing period';
      if (sigOnly) {
        start.textContent = 'Remove Shop Signature on ' + on;
        $('choose-fine').textContent = 'Shop Signature stays on until ' + on + '. After that, arrival check-in with a code stops for visits at your shop.' + then + tax + replacesText();
      } else {
        start.textContent = 'Change to Shop ' + t.seats + ' on ' + on;
        $('choose-fine').textContent = 'Your plan changes on ' + on + '. You keep your current plan and its seats until then.' +
          (from && from.signature && !withSig ? ' Shop Signature ends then too.' : '') + then + tax + replacesText();
      }
    }
  }

  // A change already waiting is replaced by any new one (the server releases
  // or rewrites its schedule): say so before the owner presses.
  function replacesText() {
    var p = data && data.plan;
    if (!p || !p.pending_tier) return '';
    var on = longDate(p.pending_change_at) || longDate(p.current_period_end);
    return ' This replaces the change waiting' + (on ? ' for ' + on : '') + '.';
  }

  // A yearly plan: the renewal words beside the button (Shop Terms item 16,
  // legal review S14), and for a Wisconsin shop the initials box (Wis. Stat.
  // 134.49). The server keeps its own copy of the line with the initials
  // (shop-plan-billing, _shared/shopBilling.ts yearlyRenewalLine).
  function wisconsin() {
    return !!(data && data.shop && String(data.shop.state || '').toUpperCase() === 'WI');
  }
  function yearlyLine(date, price) {
    return 'Your yearly plan renews automatically for one more year on ' + date + ' unless you cancel before then. ' +
      'At renewal it costs ' + price + ' plus tax, unless we tell you of a price change at least 30 days before. ' +
      'To decline, press Cancel plan on this page before ' + date + '.';
  }
  function renderRenewal(t, period, when) {
    var yearly = !!t && period === 'annual' && when !== 'same';
    if (!yearly) {
      hide('choose-renewal');
      hide('initials-row');
      return;
    }
    var from = new Date();
    if (when === 'at_period_end' && data && data.plan && data.plan.current_period_end) from = new Date(data.plan.current_period_end);
    // A change today in a shop referral month (a trialing Shop plan is always
    // one): the new plan's first bill is the referral month's end, so the year
    // runs from that date, the same date the words above the button give.
    if (when === 'now' && mode === 'change' && data && data.plan && data.plan.status === 'trialing' && data.plan.current_period_end) {
      from = new Date(data.plan.current_period_end);
    }
    var renews = new Date(from.getTime());
    renews.setFullYear(renews.getFullYear() + 1);
    $('choose-renewal').textContent = yearlyLine(longDate(renews), dollars(cents(t, 'annual', wantSig())));
    show('choose-renewal');
    if (wisconsin()) show('initials-row'); else hide('initials-row');
  }
  function initialsTyped() {
    var v = String($('renewal-initials').value || '').replace(/\s+/g, ' ').trim();
    return /^[A-Za-z](?:[A-Za-z .'-]{0,6}[A-Za-z.])?$/.test(v) ? v : '';
  }

  // The "done" note after a change that took effect today. New seats only when
  // the seats rose; a new annual plan when monthly became annual.
  function changedNowText(from, to, answer) {
    var a = from && tierOf(from.tier);
    var b = to && tierOf(to.tier);
    var more = a && b ? b.seats > a.seats : false;
    var yearly = !!(from && to && from.plan === 'monthly' && to.plan === 'annual');
    var monthly = !!(from && to && from.plan === 'annual' && to.plan === 'monthly');
    var parts = ['Done.'];
    if (more) parts.push('Your bigger plan is on, and the new seats are open now.');
    if (yearly) parts.push('Your annual plan starts today.');
    if (monthly) {
      var credit = answer && typeof answer.credit_cents === 'number' ? answer.credit_cents : 0;
      parts.push(credit > 0
        ? 'Your monthly plan starts today, and ' + dollarsCents(credit) + ' of credit from your annual plan is on your account for your next bills.'
        : 'Your monthly plan starts today, and the unused part of your annual plan came off today’s charge.');
    }
    var sigOn = !!(to && to.signature && !(from && from.signature));
    if (sigOn) parts.push('Shop Signature is on for your shop now.');
    var sigOff = !!(from && from.signature && !(to && to.signature));
    if (sigOff) parts.push('Shop Signature ended today.');
    // More seats with Shop Signature dropped: the cheaper plan's difference.
    if (sigOff && !monthly && answer && typeof answer.credit_cents === 'number' && answer.credit_cents > 0) {
      parts.push(dollarsCents(answer.credit_cents) + ' of credit is on your account for your next bills.');
    }
    if (!more && !yearly && !monthly && !sigOn) parts.push('Your new plan is on.');
    // Nothing is charged when the credit covers today's bill: no receipt then.
    var charged = !answer || typeof answer.paid_today_cents !== 'number' || answer.paid_today_cents > 0;
    parts.push(charged ? 'We emailed you a receipt.' : 'We emailed you the details.');
    return parts.join(' ');
  }
  function dollarsCents(cents) { return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function showMessage(title, text) {
    $('account-title').textContent = title;
    $('message-text').textContent = text;
    show('plan-message');
  }

  function renderPlan(user) {
    ['plan-message', 'plan-active', 'plan-problem', 'plan-choose'].forEach(hide);
    $('who-email').textContent = user.email || '';
    var shop = data && data.shop;
    var sub = $('account-sub');
    if (shop && shop.name) { sub.textContent = shop.name; sub.hidden = false; } else { sub.hidden = true; }
    $('account-title').textContent = 'Your Shop plan';

    if (!shop) {
      showMessage('No shop yet', 'This page is for shop owners on BookNStyle. To start a shop, open the BookNStyle app and choose “I own a shop”.');
      return;
    }
    if (!shop.open_to_owner) {
      showMessage('Your Shop plan', 'Shop plans aren’t open yet. We’ll email you when they are.');
      return;
    }
    var plan = data.plan;
    var status = plan ? plan.status : 'none';

    if (plan && plan.source === 'apple' && (ACTIVE.indexOf(status) >= 0 || PROBLEM.indexOf(status) >= 0)) {
      showMessage('Your Shop plan', 'Your Shop plan is billed through Apple. Manage it on your iPhone: Settings > Apple Account > Subscriptions.');
      return;
    }
    if (shop.status === 'closed' && !(plan && ACTIVE.indexOf(status) >= 0)) {
      showMessage('Your Shop plan', 'This shop is closed. Write to support@booknstyle.com if you’d like to open it again.');
      return;
    }
    // A closed shop's website plan is set to end for it (the server's daily
    // job, migration 130): nothing to change or keep here.
    if (shop.status === 'closed') {
      var ends = longDate(plan.current_period_end);
      showMessage('Your Shop plan', 'This shop is closed, so its Shop plan won’t renew' + (ends ? ' and ends on ' + ends : '') +
        '. You won’t be charged again. Any credit left on your plan account is refunded to your card.');
      return;
    }

    // An invited shop's free plan (migration 129): nothing to manage here, so
    // choose a plan; the plan bought takes over from the free one and the
    // shop stays open.
    if (plan && plan.source === 'free' && ACTIVE.indexOf(status) >= 0) {
      mode = 'start';
      hide('choose-back-row');
      var until = longDate(plan.current_period_end);
      notice('account-notice', 'info', (until ? 'Your shop has a free Shop plan until ' + until + '.' : 'Your shop has a free Shop plan for now.') +
        ' When you start a plan here, it takes over from the free one and your shop stays open.');
      buildTiers(takePreset());
      show('plan-choose');
      return;
    }
    if (plan && ACTIVE.indexOf(status) >= 0) {
      // A website plan whose Shop Signature can't be read: no guessed price,
      // and no change taken. Reload to read it again.
      if (sigFailed) throw new Error('signature access unread');
      var t = tierOf(plan.tier);
      var period = plan.plan === 'annual' ? 'annual' : 'monthly';
      $('active-badge').textContent = plan.cancel_at_period_end ? 'Set to end' : 'Active';
      $('active-plan').textContent = t ? planLabel(t, period, planSignature() === true) : 'Shop plan';
      $('active-seats').textContent = seatsInUse() + ' of ' + (plan.seats || (t ? t.seats : 0)) + ' in use';
      var date = longDate(plan.current_period_end) || 'Not available';
      if (plan.cancel_at_period_end) {
        $('active-date-label').textContent = 'Ends on';
        $('active-text').textContent = 'Your plan is set to end. You keep it until then. After that, clients can’t book your shop until you start a plan again.';
        hide('change-open'); hide('cancel'); show('resume');
      } else {
        $('active-date-label').textContent = 'Next bill on';
        $('active-text').textContent = shop.suspended
          ? SHOP_PAUSED
          : 'You’re all set. Your team can take bookings.';
        // Paid Shop Signature whose features the server has turned off (only
        // its emergency stop does that now: a paid plan keeps them while
        // Signature is closed to new buyers). Say so, with a way out.
        if (planSignature() === true && shopSig() && shopSig().signature === false) {
          $('active-text').textContent += ' Shop Signature features are paused for your shop right now. You can remove Shop Signature under Change plan, or write to support@booknstyle.com and we will help.';
        }
        show('change-open'); show('cancel'); hide('resume');
      }
      $('active-date').textContent = date;
      var pt = plan.pending_tier ? tierOf(plan.pending_tier) : null;
      if (pt && !plan.cancel_at_period_end) {
        // Shop Signature in the waiting plan (311's pending_signature, read
        // through get_signature_access): null when unknown or not involved.
        var ss = shopSig();
        var pendingSig = ss && typeof ss.pending_signature === 'boolean' ? ss.pending_signature : null;
        var pendingPeriod = plan.pending_plan === 'annual' ? 'annual' : 'monthly';
        var pendingOn = longDate(plan.pending_change_at) || date;
        $('pending-text').textContent = pendingSig === false && planSignature() === true && pt.tier === plan.tier && pendingPeriod === period
          ? 'Shop Signature ends on ' + pendingOn + '. Your Shop plan stays as it is.'
          : 'Changes to ' + planLabel(pt, pendingPeriod, pendingSig === true) + ' on ' + pendingOn + '.';
        show('pending');
      } else {
        hide('pending');
      }
      show('plan-active');
      return;
    }
    if (plan && PROBLEM.indexOf(status) >= 0) {
      show('plan-problem');
      return;
    }
    // No plan, or one that has ended: choose one.
    mode = 'start';
    hide('choose-back-row');
    if (plan && status !== 'none') {
      notice('account-notice', 'info', 'Your Shop plan has ended. Start a plan to take bookings again.');
    }
    buildTiers(takePreset());
    show('plan-choose');
  }

  function loadPlan() {
    return client.rpc('get_my_shop_plan').then(function (res) {
      if (res.error) throw res.error;
      data = res.data || null;
      return loadSig();
    }).then(function () { return data; });
  }

  // A paid plan is running (an invited shop's free plan, 129, is not one yet).
  function paidPlanActive() {
    return !!(data && data.plan && ACTIVE.indexOf(data.plan.status) >= 0 && data.plan.source !== 'free');
  }

  function waitForActive(triesLeft) {
    return loadPlan().then(function () {
      if (paidPlanActive() || triesLeft <= 0) return;
      return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return waitForActive(triesLeft - 1); });
    });
  }

  function showAccount(user, message, kind) {
    shownFor = user.id;
    view('loading');
    var loading = checkout === 'success' ? waitForActive(6) : loadPlan();
    loading.then(function () {
      notice('account-notice', 'info', '');
      renderPlan(user);
      if (message) {
        notice('account-notice', kind || 'info', message);
      } else if (checkout === 'success') {
        notice('account-notice', 'ok', paidPlanActive()
          ? 'Thanks! Your Shop plan is active. Open the BookNStyle app to finish setting up your shop.'
          : 'Thanks! Your payment went through. Your plan will show here in a minute. Reload to check.');
      } else if (checkout === 'cancel') {
        notice('account-notice', 'info', 'No changes made. You weren’t charged.');
      } else if (portalDone) {
        notice('account-notice', 'info', 'Back from billing. Changes can take a minute to show here.');
      } else if (linkProblem) {
        notice('account-notice', 'info', LINK_PROBLEM_TEXT);
      } else if (linkManage) {
        notice('account-notice', 'info', LINK_MANAGE_SIGNED_IN);
      }
      checkout = null;
      portalDone = false;
      linkProblem = false;
      linkManage = false;
      view('view-account', 'account-title');
    }).catch(function () {
      $('error-title').textContent = 'We couldn’t load your plan';
      $('error-text').textContent = 'Check your connection and reload the page.';
      view('view-error', 'error-title');
    });
  }

  function reshow(message, kind) {
    return client.auth.getUser().then(function (u) {
      if (u.data && u.data.user) showAccount(u.data.user, message, kind);
    });
  }

  // Call the function. A Stripe address in the answer: go there. Otherwise
  // draw the plan again with a note.
  function call(body, button, label, done) {
    notice('account-notice', 'info', '');
    busy(button, true, label);
    client.functions.invoke(FUNCTION, { body: body }).then(function (res) {
      if (res.error) {
        busy(button, false);
        var ctx = res.error.context;
        var status = ctx && typeof ctx.status === 'number' ? ctx.status : 0;
        if (status === 401) { client.auth.signOut(); return; }
        var read = ctx && typeof ctx.json === 'function' ? ctx.json().catch(function () { return null; }) : Promise.resolve(null);
        return read.then(function (answer) {
          var text = answer && typeof answer.error === 'string' ? answer.error : '';
          // 402: the bigger plan's difference wasn't paid, so nothing changed.
          // Back to the plan, where "Update card or see invoices" is.
          if (status === 402 || status === 409 || status === 404 || status === 403) {
            return reshow(text || 'Please check your plan and try again.', 'error');
          }
          notice('account-notice', 'error', status === 503
            ? 'Paying on our website opens soon. Please check back shortly, or write to support@booknstyle.com and we will help.'
            : 'We couldn’t reach Stripe. Try again in a minute.');
        });
      }
      var url = res.data && res.data.url;
      if (url !== undefined) {
        if (typeof url !== 'string' || !STRIPE_URL.test(url)) {
          busy(button, false);
          notice('account-notice', 'error', 'We couldn’t open the payment page. Try again in a minute.');
          return;
        }
        location.assign(url); // leave the button busy: the browser is on its way to Stripe
        return;
      }
      busy(button, false);
      reshow(done(res.data || {}), 'ok');
    }).catch(function () {
      busy(button, false);
      notice('account-notice', 'error', 'We couldn’t reach BookNStyle. Check your connection and try again.');
    });
  }

  document.querySelectorAll('input[name="period"]').forEach(function (r) {
    r.addEventListener('change', buildTiers);
  });
  $('tiers').addEventListener('change', renderChoose);
  // Shop Signature on or off: the cards' prices change with it.
  if (sigPage()) $('sig-add').addEventListener('change', function () { buildTiers(selectedTier()); });
  $('plan-choose').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var tier = selectedTier();
    if (!tier) return;
    var period = selectedPeriod();
    // A Wisconsin shop's yearly plan: the initials first (the server checks too).
    var initials = '';
    if (!$('initials-row').hidden) {
      initials = initialsTyped();
      if (!initials) {
        notice('account-notice', 'error', 'Please type your initials next to the yearly renewal words, then try again.');
        $('renewal-initials').focus();
        return;
      }
    }
    var extra = initials ? { renewal_initials: initials } : {};
    if (mode === 'start') {
      call(Object.assign({ action: 'checkout', tier: tier, plan: period }, sigField(), extra), $('start'), 'Opening secure checkout…');
      return;
    }
    // Only Shop Signature moves: the server sends no plan-changed email then.
    var from = currentChoice();
    var sigOnly = !!from && from.tier === tier && from.plan === period && from.signature !== wantSig() && 'signature' in sigField();
    // What the page saw (from_signature): the server refuses the change if
    // another tab or the app has moved Shop Signature since.
    var seen = planSignature() === null ? {} : { from_signature: planSignature() === true };
    call(Object.assign({ action: 'change', tier: tier, plan: period }, sigField(), seen, extra), $('start'), 'Changing your plan…', function (answer) {
      if (answer.change === 'kept') return 'Done. You keep your current plan.';
      if (answer.change === 'at_period_end') {
        return sigOnly
          ? 'Done. Shop Signature ends on ' + (longDate(answer.change_at) || 'the date shown') + '. Your Shop plan stays as it is.'
          : 'Done. Your plan changes on ' + (longDate(answer.change_at) || 'the date shown') + '. We emailed you the details.';
      }
      if (sigOnly) return 'Done. Shop Signature is on for your shop now. Your receipt is under Update card or see invoices.';
      return changedNowText(answer.from, answer.to, answer);
    });
  });
  $('change-open').addEventListener('click', function () {
    mode = 'change';
    // A change already waiting with its own Shop Signature (a removal at the
    // end of the period): start from that, so a size change keeps it.
    if (sigPage()) $('sig-add').checked = pendingSignature() !== null ? pendingSignature() : planSignature() === true;
    var c = currentChoice();
    if (c) {
      document.querySelector('input[name="period"][value="' + c.plan + '"]').checked = true;
    }
    hide('plan-active');
    show('choose-back-row');
    buildTiers();
    var cur = c ? document.querySelector('input[name="tier"][value="' + c.tier + '"]') : null;
    if (cur && !cur.disabled) { cur.checked = true; renderChoose(); }
    show('plan-choose');
  });
  $('choose-back').addEventListener('click', function () { reshow(''); });
  $('keep-current').addEventListener('click', function () {
    call({ action: 'cancel_change' }, $('keep-current'), 'One moment…', function () { return 'Done. You keep your current plan.'; });
  });
  $('manage').addEventListener('click', function () {
    call({ action: 'portal' }, $('manage'), 'Opening…');
  });
  $('fix-card').addEventListener('click', function () {
    call({ action: 'portal' }, $('fix-card'), 'Opening…');
  });
  $('cancel').addEventListener('click', function () {
    var date = longDate(data && data.plan && data.plan.current_period_end) || 'the end of your billing period';
    if (!window.confirm('Cancel your Shop plan? You keep it until ' + date + ', and you won’t be charged again. After that, clients can’t book your shop until you start a plan again.')) return;
    call({ action: 'cancel' }, $('cancel'), 'Cancelling…', function () {
      return 'Your plan is set to end on ' + date + '. We emailed you a confirmation.';
    });
  });
  $('resume').addEventListener('click', function () {
    call({ action: 'resume' }, $('resume'), 'One moment…', function () { return 'Done. Your plan will keep going.'; });
  });
  $('sign-out').addEventListener('click', function () { client.auth.signOut(); });

  client.auth.onAuthStateChange(function (event, session) {
    setTimeout(function () {
      var user = session && session.user;
      if (!user) {
        shownFor = null;
        data = null;
        if (checkout === 'success') {
          showSignIn('Thanks! Your payment went through. Sign in to see your plan.', 'ok');
        } else if (checkout === 'cancel') {
          showSignIn('No changes made. You weren’t charged.', 'info');
        } else {
          showSignIn(linkProblem ? LINK_PROBLEM_TEXT + ' Or sign in to see your plan and invoices.'
            : linkManage ? LINK_MANAGE_TEXT
            : event === 'SIGNED_OUT' ? 'You’re signed out.' : '');
        }
        checkout = null;
        portalDone = false;
        return;
      }
      if (shownFor === user.id) return;
      showAccount(user);
    }, 0);
  });
})();
