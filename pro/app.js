// BookNStyle Pro billing page (https://app.booknstyle.com/pro/).
// See the comment in index.html for why it exists.
//
// Safety rules for this file:
//   * Text from the server or the user is only ever set with textContent,
//     never innerHTML, so nothing typed into a profile can become markup.
//   * We only send the browser to Stripe's own pages (checked below).
//   * No trackers or analytics.
(function () {
  'use strict';

  // Never run inside another site's frame (clickjacking). GitHub Pages
  // can't send the frame-ancestors header, so the page refuses instead.
  if (window.top !== window.self) {
    document.documentElement.style.display = 'none';
    return;
  }

  var SUPABASE_URL = 'https://ebrxekhmlxlccuvcwiwb.supabase.co';
  // Supabase's PUBLIC publishable key, the same one inside the app and on
  // this site's invite pages. It can only do what the anon role may do.
  var SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Vc4MPxSdXx1FmL3562bLUQ_A_KwQeVe';
  // This page's own address, where a sign-in link brings the pro back:
  // app.booknstyle.com today, billing.booknstyle.com once the billing pages
  // move there (cloudflare/README.md). Only those two, so a copy of the page
  // anywhere else still links home.
  var PAGE_URL = (location.hostname === 'billing.booknstyle.com' ? 'https://billing.booknstyle.com' : 'https://app.booknstyle.com') + '/pro/';
  var FUNCTION = 'stripe-create-subscription-checkout';
  // Stripe Checkout and the Stripe billing page. Nothing else.
  var STRIPE_URL = /^https:\/\/(checkout|billing)\.stripe\.com\//;

  // This phone, for the "Open BookNStyle" button after a payment. iPadOS
  // Safari says "Macintosh"; a touch screen tells it apart from a Mac.
  var UA = navigator.userAgent || '';
  var ON_ANDROID = /android/i.test(UA);
  var ON_PHONE = /iPhone|iPod|iPad|Android/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  // The same app screen the iPhone return view opens (booknstyle://subscription).
  // Android Chrome: an intent: link, which opens the app, or Google Play
  // when it isn't installed (the /book/ pages use the same form).
  var APP_LINK = ON_ANDROID
    ? 'intent://subscription#Intent;scheme=booknstyle;package=com.booknstyle.app;end'
    : 'booknstyle://subscription';
  var STORE_HINT = ON_ANDROID
    ? 'Don’t have the app on this phone? Get BookNStyle on Google Play, then sign in.'
    : 'Don’t have the app on this phone? Get BookNStyle on the App Store, then sign in.';

  var ACTIVE = ['active', 'trialing'];
  // The free-days version of this page (Android plan step 1 item 2, migration
  // 270): scripts/switch-free-days.sh looks for this marker before the free
  // days can be switched on.
  var FREE_DAYS_WEB = 'free-days-web-1';
  // Stripe's first charge is at least 49 hours out (its 48-hour floor, the
  // checkout function's rule, _shared/freeDaysCheckout.ts).
  var MIN_FIRST_CHARGE_MS = 49 * 3600 * 1000;
  var PROBLEM = ['past_due', 'unpaid', 'incomplete'];
  var PRICES = {
    monthly: { label: '$20', per: '/month + tax', then: ' Then $20 plus tax each month on that same date.' },
    annual: { label: '$216', per: '/year + tax', then: ' Then $216 plus tax once a year, on that same date each year. 10% less than paying monthly.' }
  };

  // SIGNATURE (migration 310; the server's SIGNATURE_PRICE_CENTS in
  // _shared/signatureTier.ts). Everything Signature on this page shows only
  // when the server's get_signature_access says it is open for this pro
  // (sig.open). Closed, or a server from before 310, or /assets/signature.js
  // not loaded: the page is exactly as it was. The server decides every move;
  // this page only words it.
  var SIG_PRICES = {
    monthly: { label: '$30', per: '/month + tax', then: ' Then $30 plus tax each month on that same date.' },
    annual: { label: '$324', per: '/year + tax', then: ' Then $324 plus tax once a year, on that same date each year. 10% less than paying monthly.' }
  };
  var PLAN_NOTES = {
    pro: 'Save 10% · $24/yr. $18/mo billed once a year, vs $20/mo monthly, before tax.',
    signature: 'Save 10% · $36/yr. $27/mo billed once a year, vs $30/mo monthly, before tax.'
  };
  var CENTS = { pro: { monthly: 2000, annual: 21600 }, signature: { monthly: 3000, annual: 32400 } };
  var SIG_GOOGLE_LINE = 'Your plan is billed through Google Play. To move to Signature, cancel it in Google Play, then choose Signature on this page once it ends.';

  function $(id) { return document.getElementById(id); }
  function show(id) { $(id).hidden = false; }
  function hide(id) { $(id).hidden = true; }
  var VIEWS = ['loading', 'view-return', 'view-signin', 'view-account', 'view-error'];
  function view(id, focusId) {
    VIEWS.forEach(function (v) { $(v).hidden = v !== id; });
    // Move focus to the new heading so screen readers announce the change.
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
    // New York time: the free days end at 11:59 PM there (270), so the day
    // shown is the same one the app and the emails show.
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  }
  // The free month ends on the same calendar day next month (clamped to the
  // month's last day). Same rule as the app and the checkout function.
  function trialEndDate() {
    var d = new Date();
    var day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return d;
  }

  // The first 30 days with no card (270): 'trialing' with no plan bought
  // behind it. Not "nothing to pay here": the plan choice shows, and the
  // first charge is the day the free days end.
  function onFreeDaysOnly(p) {
    return !!p && !p.source && !p.plan && (p.free_days_state === 'running' || p.free_days_state === 'waiting');
  }
  function planBought(p) {
    return !!p && ACTIVE.indexOf(p.status) >= 0 && !onFreeDaysOnly(p);
  }
  // 11:59:59 PM New York time on the 30th day after today's New York date:
  // the server's freeDaysEndFor (270's pro_free_days_end_for), both clock changes.
  function nyParts(ms) {
    var o = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date(ms)).forEach(function (x) { o[x.type] = Number(x.value); });
    return o;
  }
  function freeDaysEndFor(ms) {
    var p = nyParts(ms);
    var wall = Date.UTC(p.year, p.month - 1, p.day + 30, 23, 59, 59);
    var guess = wall + 5 * 3600000;
    var q = nyParts(guess);
    return new Date(guess - (Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second) - wall));
  }
  // When the first charge would be if the plan started now: the free days'
  // end (or, before the page is live, the date they would end if they began
  // today), never sooner than 49 hours from now.
  function firstChargeDate() {
    var end = plan && plan.free_days_ends_at ? new Date(plan.free_days_ends_at) : null;
    if (!end || isNaN(end.getTime())) end = freeDaysEndFor(Date.now());
    var floor = new Date(Date.now() + MIN_FIRST_CHARGE_MS);
    return end < floor ? floor : end;
  }
  function freeDaysRunning() {
    return !!(plan && plan.free_days_state === 'running' && longDate(plan.free_days_ends_at));
  }
  // The line above the plan choice (shown once; the fine print only gives
  // the charge date). Before the page is live the 30 days have not started.
  function freeUntilText() {
    if (!freeDaysRunning()) return 'Your 30 free days start the day your page goes live.';
    return 'Free until ' + longDate(plan.free_days_ends_at) + '.';
  }
  // The fine print: when the first charge would be. Running: the day the
  // free days end. Not live yet: starting a plan now counts the 30 days
  // from today (the server's rule, freeDaysCheckout.ts), so say so.
  function firstChargeText() {
    var when = longDate(firstChargeDate());
    return freeDaysRunning()
      ? 'You won’t be charged until ' + when + '.'
      : 'If you start your plan now, your 30 days count from today: you won’t be charged until ' + when + '.';
  }

  // What Stripe sent the pro back with, read once and then cleared from the
  // address bar so a reload doesn't repeat the message.
  var params = new URLSearchParams(location.search);
  var checkout = params.get('checkout');       // 'success' | 'cancel'
  var portalDone = params.get('portal') === 'done';
  var fromApp = params.get('from') === 'app';
  // Back from paying: kept until the account view shows, so a pro who has to
  // sign in first still gets the Open BookNStyle button after.
  var paidReturn = checkout === 'success';
  // A signed link from a billing email that couldn't be opened (pro-billing-link).
  var linkProblem = params.get('link') === 'problem';
  // The iPhone app's "Upgrade on our website" link (?tier=signature): open on
  // Signature, once, when it is open for this pro.
  var wantSignature = params.get('tier') === 'signature';
  var LINK_PROBLEM_TEXT = 'That link couldn’t be opened. Email support@booknstyle.com and we’ll send your receipt or help with your plan.';
  if ((checkout || portalDone || fromApp || linkProblem) && history.replaceState) {
    try { history.replaceState(null, '', '/pro/' + location.hash); } catch (e) { /* keep it */ }
  }

  // Back from Stripe, sent there by the iPhone app: the pro isn't signed in
  // here, and doesn't need to be. Point them back to the app.
  if (fromApp && (checkout || portalDone)) {
    if (checkout === 'success') {
      $('return-title').textContent = 'You’re all set';
      // Tier-neutral: the app sends both Pro and Signature checkouts here.
      $('return-text').textContent = 'Your plan is ready. Open BookNStyle to keep going.';
    } else if (checkout === 'cancel') {
      $('return-title').textContent = 'No changes made';
      $('return-text').textContent = 'You weren’t charged. Open BookNStyle to go back.';
    } else {
      $('return-title').textContent = 'All done';
      $('return-text').textContent = 'Open BookNStyle to go back.';
    }
    view('view-return', 'return-title');
    return;
  }

  if (!window.supabase || !window.supabase.createClient) {
    view('view-error', 'error-title');
    return;
  }

  var client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Off: this page signs in only with a password or the 6-digit emailed
      // code (the magic-link email carries {{ .Token }}, no link). With it
      // on, a link carrying someone else's #access_token could sign a
      // visitor into that other account.
      detectSessionInUrl: false,
      flowType: 'implicit',
      storageKey: 'booknstyle-pro-billing'
    }
  });

  // ---------------------------------------------------------------------
  // Signed out: email + password, or an emailed code.
  // ---------------------------------------------------------------------
  var otpEmail = '';

  function showSignIn(message, kind) {
    hide('code-form');
    show('otp-form');
    notice('signin-notice', kind || 'info', message || '');
    view('view-signin', 'signin-title');
  }

  // The eye in the password box (as in the app): shows or hides what was
  // typed, and its label says what a tap will do.
  // Guarded: an older cached copy of this page has no eye button, and the rest of
  // this script must still run.
  function showPassword(show) {
    var box = $('pw-password'), eye = $('pw-show');
    if (!box || !eye) return;
    box.type = show ? 'text' : 'password';
    eye.setAttribute('data-showing', show ? 'true' : 'false');
    eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }
  if ($('pw-show')) {
    $('pw-show').addEventListener('click', function () {
      showPassword($('pw-password').type !== 'text');
    });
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
      showPassword(false);
      // onAuthStateChange shows the account.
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
      // Never creates an account: this page is for existing pros only.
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
      // Same message whether or not the email has an account, so this form
      // can't be used to find out who uses BookNStyle.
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
        return;
      }
      // onAuthStateChange shows the account.
    });
  });

  $('code-back').addEventListener('click', function () {
    showSignIn('');
    $('otp-email').value = otpEmail;
    $('otp-email').focus();
  });

  // ---------------------------------------------------------------------
  // Signed in: the pro's plan.
  // ---------------------------------------------------------------------
  var plan = null;          // the row from get_my_pro_plan
  // The pro's own listing answers (085, 073): can clients book them right
  // now? Null when it couldn't be read: the page then says nothing about it.
  var listing = null;
  var shownFor = null;      // user id the account view is showing

  function selectedPlan() {
    var checked = document.querySelector('input[name="plan"]:checked');
    return checked && checked.value === 'monthly' ? 'monthly' : 'annual';
  }

  // ---------------------------------------------------------------------
  // Signature. `sig` is get_signature_access (migration 310) for the
  // signed-in pro, or null (an error, or a server from before 310).
  // ---------------------------------------------------------------------
  var sig = null;
  // The Signature read failed on a server that has it (not "no such
  // function", which is a server from before 310): the page can't tell Pro
  // from Signature, so a bought plan is not drawn with a guessed price.
  var sigFailed = false;
  var shownUser = null;     // the user the account view is drawn for
  var sigMove = null;       // 'up' or 'down' while the confirm step shows
  var payFixUrl = null;     // Stripe's card page after a move up wasn't paid
  var pricesDrawn = false;  // the plan cards were redrawn for a tier

  function sigKit() {
    var k = window.BNS_SIGNATURE;
    return k && Array.isArray(k.features) ? k : null;
  }
  // This copy of the page has the Signature parts (an older cached HTML may not).
  function sigPage() { return !!($('tier-choose') && $('sig-block') && $('sig-confirm') && sigKit()); }
  function sigOpen() { return !!(sig && sig.open === true && sigPage()); }
  // A website plan on Signature: always shown as Signature, and it can always
  // move back to Pro, even with the switch closed (the server allows that move).
  // The plan's own tier: read from the server even when /assets/signature.js
  // didn't load, so a Signature plan is never shown with the Pro price.
  function onWebSignature() { return !!(sig && sig.tier === 'signature' && sig.source === 'stripe'); }
  function onAppleSignature() { return !!(sig && sig.tier === 'signature' && sig.source === 'apple'); }
  function selectedTier() {
    if (!sigOpen()) return 'pro';
    var c = document.querySelector('input[name="tier"]:checked');
    return c && c.value === 'signature' ? 'signature' : 'pro';
  }
  function money(cents) { return '$' + (Math.max(0, cents) / 100).toFixed(2); }
  function fillList(id, lines) {
    var list = $(id);
    while (list.firstChild) list.removeChild(list.firstChild);
    lines.forEach(function (line) {
      var li = document.createElement('li');
      li.textContent = line;
      list.appendChild(li);
    });
  }
  // Which visits have no check-in, under each list (a cached page may not have the place for it).
  function sayNotOffered(id, kit) {
    if ($(id)) $(id).textContent = kit.notOffered ? kit.notOffered + ' ' + (kit.proOnly || '') : '';
  }
  function setPrice(id, label, per) {
    var el = $(id);
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(document.createTextNode(label));
    var small = document.createElement('small');
    small.textContent = ' ' + per;
    el.appendChild(small);
  }
  // A server from before 310 has no get_signature_access (PostgREST answers
  // 404, PGRST202): that is not a failure, the page is today's page.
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
  // A website plan in its own first free period (the card free month, or a
  // plan added during the free days): a move between Pro and Signature costs
  // nothing today. A referral month is not one (the server refuses a move up then).
  function inFreePeriod() {
    return !!(plan && plan.status === 'trialing' && !(sig && sig.referral_month_ends_at));
  }
  // The part of the current period still to run, 0 to 1 (Stripe prorates by
  // the second). The period start is one month or one year before its end.
  function periodLeft(period) {
    var end = new Date(plan && plan.current_period_end);
    if (isNaN(end.getTime())) return null;
    // The server keeps only the period's end, so its start is worked out from
    // it. That can be off when the end fell on a short month's last day
    // (Stripe clamps the bill day: a plan billed on the 31st ends April 30,
    // and one billed on the 30th ends there too, after different starts), or
    // on February 28 for a yearly plan first billed on February 29. Then no
    // amount is shown, only the words.
    var endDay = end.getUTCDate();
    var monthLast = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
    if (period === 'annual' ? (end.getUTCMonth() === 1 && endDay === 28 && monthLast === 28) : (endDay === monthLast && monthLast < 31)) {
      return null;
    }
    // Stripe keeps the anchor day and clamps it to a short month's last day
    // (a period ending March 31 started February 28), so clamp here too.
    var y = end.getUTCFullYear() - (period === 'annual' ? 1 : 0);
    var m = end.getUTCMonth() - (period === 'annual' ? 0 : 1);
    if (m < 0) { m += 12; y -= 1; }
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var start = new Date(Date.UTC(y, m, Math.min(end.getUTCDate(), last),
      end.getUTCHours(), end.getUTCMinutes(), end.getUTCSeconds()));
    var total = end.getTime() - start.getTime();
    var left = end.getTime() - Date.now();
    if (total <= 0 || left <= 0) return null;
    return Math.min(1, left / total);
  }

  // Pro or Signature on the plan choice (only while Signature is open for
  // this pro): the two cards' prices, what is included, the consent line.
  function renderTierChoice() {
    if (!sigPage()) return;
    var open = sigOpen();
    var tier = selectedTier();
    $('tier-choose').hidden = !open;
    $('choose-consent').hidden = !(open && tier === 'signature');
    $('sig-benefits-box').hidden = !(open && tier === 'signature');
    $('pro-benefits').hidden = open && tier === 'signature';
    $('plan-legend').textContent = open ? 'How often to pay' : 'Choose a plan';
    if (!open && !pricesDrawn) return;
    $('tier-pro').classList.toggle('selected', tier === 'pro');
    $('tier-signature').classList.toggle('selected', tier === 'signature');
    var prices = tier === 'signature' ? SIG_PRICES : PRICES;
    setPrice('price-annual', prices.annual.label, prices.annual.per);
    setPrice('price-monthly', prices.monthly.label, prices.monthly.per);
    $('note-annual').textContent = PLAN_NOTES[tier];
    pricesDrawn = tier === 'signature';
    if (open && tier === 'signature') {
      var kit = sigKit();
      $('sig-choose-pitch').textContent = kit.pitch;
      $('sig-choose-honest').textContent = kit.honest;
      fillList('sig-benefits', ['Everything in Pro'].concat(kit.features));
      sayNotOffered('sig-choose-not', kit);
    }
  }

  function renderChoose() {
    var chosen = selectedPlan();
    $('plan-annual').classList.toggle('selected', chosen === 'annual');
    $('plan-monthly').classList.toggle('selected', chosen === 'monthly');
    renderTierChoice();
    var price = (selectedTier() === 'signature' ? SIG_PRICES : PRICES)[chosen];
    var freeDays = onFreeDaysOnly(plan);
    var trial = !freeDays && !!(plan && plan.trial_eligible);
    $('start').textContent = freeDays
      ? 'Start your plan: ' + price.label + price.per
      : trial
        ? 'Start free month, then ' + price.label + price.per
        : 'Continue to payment: ' + price.label + price.per;
    $('choose-fine').textContent = (freeDays
      ? firstChargeText() + price.then
      : trial
        ? 'First month free: you won’t be charged until ' + longDate(trialEndDate()) + '.' + price.then
        : 'You’re charged today.' + price.then) +
      ' Sales tax is added where it applies and we are registered to collect, based on the address we have for your business, and shown separately on your receipt.' +
      ' If you cancel, you keep access until the end of your billing period.';
  }

  function renderPlan(user) {
    ['plan-notpro', 'plan-active', 'plan-problem', 'plan-choose'].forEach(hide);
    resetSigBlock();
    if ($('free-until')) hide('free-until');
    $('who-email').textContent = user.email || '';
    var sub = $('account-sub');
    if (plan && plan.name) {
      sub.textContent = plan.name;
      sub.hidden = false;
    } else {
      sub.hidden = true;
    }

    if (!plan || !plan.is_pro) {
      $('account-title').textContent = 'Not a pro account';
      show('plan-notpro');
      return;
    }
    // A bought plan with its tier unknown (the Signature read failed): no
    // guessed price, title or move. Reload to read it again.
    if (sigFailed && planBought(plan) && (plan.source === 'stripe' || plan.source === 'apple')) {
      throw new Error('signature access unread');
    }
    $('account-title').textContent = onWebSignature() || onAppleSignature() ? 'Your Signature plan' : 'Your Pro plan';
    var status = plan.status || 'none';

    // Billed through Apple (In-App Purchase on the iPhone, migration 051).
    // Nothing on this page can change what Apple charges: no Manage button,
    // no card page and no prices (the App Store shows them). Apple's own
    // settings are where the plan is managed. A lapsed Apple plan falls
    // through to the plan choice below (a web plan may replace it); one
    // Apple is still retrying is refused by the server, so it shows as a
    // payment problem here, with Apple's instructions.
    var appleText = 'Your plan is billed through Apple. Manage or cancel it on your iPhone: Settings > Apple Account > Subscriptions.';
    if (plan.source === 'apple') {
      if (ACTIVE.indexOf(status) >= 0) {
        $('active-badge').textContent = status === 'trialing' ? 'Free month' : 'Active';
        $('active-plan').textContent = (onAppleSignature() ? 'Signature · ' : '') + (plan.plan === 'annual' ? 'Annual plan' : 'Monthly plan');
        $('active-date-row').hidden = true;
        $('manage').hidden = true;
        $('manage-fine').hidden = true;
        $('active-text').textContent = plan.cancel_at_period_end
          ? appleText + ' It is set to end on ' + (longDate(plan.current_period_end) || 'the date in your Apple settings') + '. You keep full access until then.'
          : appleText;
        // Signature open, an Apple Pro plan: Apple moves it, in the app. In
        // the free month the app offers it only from choice_opens_at (Apple
        // charges at once and ends the free month), so say that, as the app does.
        if (sigOpen() && sig.source === 'apple' && sig.tier === 'pro' && !plan.cancel_at_period_end) {
          var opens = sig.free_month ? new Date(sig.choice_opens_at || '') : null;
          if (sig.free_month && !(opens && !isNaN(opens.getTime()) && opens.getTime() <= Date.now())) {
            $('active-text').textContent += ' ' + sigKit().freeMonth + (opens && longDate(opens)
              ? ' You can move up to Signature in BookNStyle on your iPhone from ' + longDate(opens) + ', near the end of your free month.'
              : ' You can move up to Signature in BookNStyle on your iPhone near the end of your free month.');
          } else if (sig.free_month) {
            $('active-text').textContent += ' To move up to Signature, open BookNStyle on your iPhone. Through Apple, Signature starts and is charged the day you confirm, and your free month ends.';
          } else {
            $('active-text').textContent += ' To move up to Signature, open BookNStyle on your iPhone, or go to Settings > Apple Account > Subscriptions.';
          }
        }
        show('plan-active');
        return;
      }
      if (status === 'past_due') {
        $('problem-text').textContent = 'Apple couldn\'t charge your payment method, so new bookings are paused. Update it on your iPhone: Settings > Apple Account > Subscriptions. Your plan comes back as soon as the payment goes through. Or cancel it there to switch to paying on this website.';
        $('fix-card').hidden = true;
        show('plan-problem');
        return;
      }
    } else if (onFreeDaysOnly(plan)) {
      // On the free days with no card (270): "Free until {date}", the plan
      // choice and the Start button (the first charge waits for the date).
      var until = $('free-until');
      if (until) {
        until.textContent = freeUntilText() + (freeDaysRunning()
          ? ' Start your plan now or any time before then, and keep taking bookings after.'
          : ' You can also start your plan now.');
        // Signature open: the free month already has it; the choice of Pro or
        // Signature is for after it, and nothing is charged before its end.
        if (sigOpen()) until.textContent += ' Your 30 free days include Signature, except priority support. Choose Pro or Signature for after them.';
        until.hidden = false;
      }
      presetTier();
      renderChoose();
      show('plan-choose');
      return;
    } else {
      // The Stripe wording, in case this page was drawn for an Apple plan before.
      $('problem-text').textContent = 'Your last payment didn\'t go through. Update your card to keep taking new bookings.';
      $('fix-card').hidden = false;
    }

    if (ACTIVE.indexOf(status) >= 0) {
      var trialing = status === 'trialing';
      $('active-badge').textContent = trialing ? 'Free month' : 'Active';
      // Active with no billing record (plan is null): a demo or comped pro
      // that BookNStyle turned on by hand. There's no Stripe plan, no bill
      // date and nothing to manage, so don't show a made-up $20/month plan
      // or a Manage button that can only fail.
      var billed = !!plan.plan;
      $('active-date-row').hidden = !billed;
      $('manage').hidden = !billed;
      $('manage-fine').hidden = !billed;
      if (!billed) {
        $('active-plan').textContent = 'Pro';
        $('active-text').textContent = sigOpen() && sig.source === 'google'
          ? SIG_GOOGLE_LINE
          : 'Your Pro plan is set up by BookNStyle. There’s nothing to pay here.';
        show('plan-active');
        return;
      }
      // Website prices only: an iPhone plan has Apple's price, and Apple handles
      // its tax. An Apple plan is handled further up and never reaches this.
      $('active-plan').textContent = onWebSignature()
        ? (plan.plan === 'annual' ? 'Signature · Annual · $324/year + tax' : 'Signature · Monthly · $30/month + tax')
        : plan.plan === 'annual' ? 'Annual · $216/year + tax' : 'Monthly · $20/month + tax';
      var date = longDate(plan.current_period_end);
      if (plan.cancel_at_period_end) {
        $('active-date-label').textContent = 'Ends on';
        $('active-text').textContent = 'Your plan is set to end. You keep full access until then.';
      } else {
        $('active-date-label').textContent = 'Next bill on';
        // Only when the database says clients can book them now (a license
        // waiting for approval or a state not open yet says no); otherwise
        // the app shows what is left.
        $('active-text').textContent = listing && listing.bookable === true && listing.listing_ready === true
          ? 'You’re all set. Clients can find you and book you.'
          : 'Your plan is active. The BookNStyle app shows anything left before clients can book you.';
      }
      $('active-date').textContent = date || 'Not available';
      // A Signature plan whose features the server has turned off: its
      // emergency stop, or a plan still in its free period (it has paid
      // nothing) while Signature is closed for the pro. A paid plan keeps
      // them while Signature is closed to new buyers. Say so, with a way out.
      if (onWebSignature() && sig.features === false && !plan.cancel_at_period_end) {
        $('active-text').textContent += ' Signature features are paused for your account right now. ' +
          (sigPage() ? 'You can move back to Pro below, or write' : 'Write') + ' to support@booknstyle.com and we will help.';
      }
      renderSigBlock();
      show('plan-active');
      return;
    }
    if (PROBLEM.indexOf(status) >= 0) {
      show('plan-problem');
      return;
    }
    presetTier();
    renderChoose();
    show('plan-choose');
  }

  // The app's ?tier=signature link: Signature chosen once, when it is open.
  function presetTier() {
    if (!wantSignature || !sigOpen()) return;
    wantSignature = false;
    var input = document.querySelector('input[name="tier"][value="signature"]');
    if (input) input.checked = true;
  }

  function resetSigBlock() {
    if (!sigPage()) return;
    ['sig-block', 'sig-up', 'sig-up-line', 'sig-down-open', 'sig-note', 'sig-confirm', 'sig-pay-fix'].forEach(hide);
    $('manage').hidden = false;
    $('manage-fine').hidden = false;
    sigMove = null;
  }

  // A website plan, live and billed: move up to Signature (open only), or
  // back to Pro (always, from Signature).
  function renderSigBlock() {
    if (!sigPage() || !sig || sig.source !== 'stripe' || !plan || plan.source !== 'stripe' || !plan.plan) return;
    if (ACTIVE.indexOf(plan.status) < 0) return;
    if (payFixUrl && STRIPE_URL.test(payFixUrl)) show('sig-pay-fix');
    if (sig.tier === 'signature') {
      if (plan.cancel_at_period_end) return;
      show('sig-down-open');
      show('sig-block');
      return;
    }
    if (!sigOpen() || sig.tier !== 'pro') return;
    var kit = sigKit();
    $('sig-up-pitch').textContent = kit.pitch;
    $('sig-up-honest').textContent = kit.honest;
    fillList('sig-up-list', ['Everything in Pro'].concat(kit.features));
    sayNotOffered('sig-up-not', kit);
    var line = '';
    var canMove = false;
    if (plan.cancel_at_period_end) {
      line = 'Your plan is set to end. To move up, turn renewal back on under Manage billing first.';
    } else if (sig.referral_month_ends_at) {
      // The server refuses a move up in a referral month (code referral_month).
      line = 'You can move up after your free referral month ends on ' + (longDate(sig.referral_month_ends_at) || 'its end date') + '.';
    } else {
      canMove = true;
      if (inFreePeriod()) {
        line = sigKit().freeMonth + ' Move up now and your first charge, on ' +
          (longDate(plan.current_period_end) || 'the end of your free month') + ', is for Signature. Nothing is charged today.';
      }
    }
    $('sig-up-line').textContent = line;
    $('sig-up-line').hidden = !line;
    $('sig-up-open').hidden = !canMove;
    show('sig-up');
    show('sig-block');
  }

  function sigPeriodChosen() {
    var c = document.querySelector('input[name="sig-period"]:checked');
    return c && c.value === 'annual' ? 'annual' : 'monthly';
  }

  // Before the pro confirms: what the move does and what is charged today.
  function renderConfirm() {
    var from = plan.plan === 'annual' ? 'annual' : 'monthly';
    var free = inFreePeriod();
    var end = longDate(plan.current_period_end) || 'the end of your billing period';
    var text, fine = '', go;
    if (sigMove === 'up') {
      $('sig-confirm-title').textContent = 'Move up to Signature';
      // A monthly plan may move up to monthly or annual Signature; a yearly
      // plan stays yearly (as today, a plan never switches to monthly mid-year).
      $('sig-period-box').hidden = from !== 'monthly';
      if (from !== 'monthly') {
        document.querySelector('input[name="sig-period"][value="annual"]').checked = true;
      }
      $('sig-monthly-price').textContent = SIG_PRICES.monthly.label;
      $('sig-annual-price').textContent = SIG_PRICES.annual.label;
      var to = sigPeriodChosen();
      $('sig-period-monthly').classList.toggle('selected', to === 'monthly');
      $('sig-period-annual').classList.toggle('selected', to === 'annual');
      var each = to === 'annual' ? ' plus tax once a year.' : ' plus tax each month.';
      if (free) {
        text = 'Nothing is charged today. ' + sigKit().freeMonth + ' Your first charge, on ' + end + ', is for Signature: ' +
          SIG_PRICES[to].label + each;
        go = 'Move up to Signature';
      } else {
        var left = periodLeft(from);
        if (to === from) {
          var diff = left === null ? null : Math.round((CENTS.signature[to] - CENTS.pro[from]) * left);
          text = (diff === null ? 'You’re charged today' : 'You’re charged about ' + money(diff) + ' plus tax today') +
            ' for Signature for the rest of this billing period, less what’s left of your Pro plan. Then ' +
            SIG_PRICES[to].label + each.replace('.', '') + ', from ' + end + ', until you cancel.';
        } else {
          var unused = left === null ? null : Math.round(CENTS.pro[from] * left);
          text = (unused === null ? 'You’re charged today' : 'You’re charged about ' + money(CENTS.signature.annual - unused) + ' plus tax today') +
            ' for one year of Signature, less the unused part of this month. Then ' + SIG_PRICES.annual.label +
            ' plus tax once a year, on that same date each year, until you cancel.';
        }
        fine = 'Signature starts only once this charge goes through. Sales tax is added where it applies, based on the address we have for your business, and shown separately on your receipt.';
        go = 'Move up and pay today';
      }
      // The plan choice's cancel line, here too.
      fine = (fine ? fine + ' ' : '') + 'If you cancel, you keep access until the end of your billing period.';
      $('sig-confirm-consent').hidden = false;
    } else {
      $('sig-confirm-title').textContent = 'Move back to Pro';
      $('sig-period-box').hidden = true;
      var proEach = from === 'annual' ? ' plus tax once a year.' : ' plus tax each month.';
      // A referral month is a free trial on Stripe: no Signature time was paid
      // for in it, so there is nothing to credit.
      var referralEnd = sig && sig.referral_month_ends_at ? longDate(sig.referral_month_ends_at) : '';
      text = referralEnd
        ? 'Your plan moves to Pro now. Nothing is charged today. Your next bill, on ' + referralEnd + ', is for Pro: ' +
          PRICES[from].label + proEach + ' Arrival check-in and the other Signature features stop now.'
        : free
        ? 'Nothing is charged today. Your first charge, on ' + end + ', is for Pro: ' + PRICES[from].label + proEach +
          ' Your free month keeps its Signature features until it ends.'
        : 'Your plan moves to Pro now. Nothing is charged today: the unused part of Signature comes off your next bill, on ' + end +
          '. Then ' + PRICES[from].label + proEach + ' Arrival check-in and the other Signature features stop now.';
      $('sig-confirm-consent').hidden = true;
      go = 'Move back to Pro';
    }
    $('sig-confirm-text').textContent = text;
    $('sig-confirm-fine').textContent = fine;
    $('sig-confirm-fine').hidden = !fine;
    $('sig-confirm-go').textContent = go;
  }

  function openConfirm(move) {
    sigMove = move;
    var from = plan.plan === 'annual' ? 'annual' : 'monthly';
    var input = document.querySelector('input[name="sig-period"][value="' + from + '"]');
    if (input) input.checked = true;
    notice('account-notice', 'info', '');
    hide('sig-block');
    hide('manage');
    hide('manage-fine');
    renderConfirm();
    show('sig-confirm');
    try { $('sig-confirm-title').focus(); } catch (e) { /* ignore */ }
  }

  function closeConfirm() {
    if (shownUser) renderPlan(shownUser);
    try { $('account-title').focus(); } catch (e) { /* ignore */ }
  }

  // After a move: the webhook saves the new tier a few seconds later.
  function waitForTier(tier, triesLeft) {
    return Promise.all([loadPlan(), loadSig()]).then(function () {
      if ((sig && sig.tier === tier) || triesLeft <= 0) return;
      return new Promise(function (r) { setTimeout(r, 2000); }).then(function () {
        return waitForTier(tier, triesLeft - 1);
      });
    });
  }

  // The server's answer body (a refusal carries { error, code, ... }).
  function readAnswer(ctx) {
    if (!ctx || typeof ctx.json !== 'function') return Promise.resolve(null);
    return ctx.json().catch(function () { return null; });
  }

  // Every refusal change_tier (and a Signature checkout) can answer, in
  // plain words with the next step. The plan is read again first, so the
  // page shows what is true now.
  function sigRefusal(status, answer) {
    var code = answer && typeof answer.code === 'string' ? answer.code : '';
    var text = answer && typeof answer.error === 'string' ? answer.error.trim() : '';
    // The server's words, always ending a sentence before the page adds its own.
    if (text && !/[.!?]$/.test(text)) text += '.';
    if (status === 503) {
      notice('account-notice', 'error', 'Paying on our website opens soon. Please check back shortly, or write to support@booknstyle.com and we will help.');
      return;
    }
    var message;
    if (status === 402 && code === 'upgrade_not_paid') {
      // Nothing changed; Stripe's card page fixes the card, then try again.
      payFixUrl = answer && typeof answer.url === 'string' && STRIPE_URL.test(answer.url) ? answer.url : null;
      message = (text || 'Your card couldn’t be charged for Signature, so nothing changed.') +
        (payFixUrl ? ' Press Update card below.' : ' Update your card under Manage billing.');
    } else if (status === 403) {
      // SIGNATURE_CLOSED: the switch closed for this pro since the page loaded.
      message = (text || 'Signature isn’t open for your account yet.') + ' Your plan stays as it is.';
    } else if (code === 'referral_month' || code === 'use_change_tier' || code === 'apple_plan' ||
               code === 'google_plan' || code === 'discount_on_plan' || code === 'pro_period_change') {
      message = text || 'Nothing changed. Please check your plan and try again.';
    } else if (status === 404 || status === 409) {
      message = (text || 'Nothing changed.') + ' Your plan is shown below as it is now.';
    } else {
      message = 'We couldn’t change your plan, and nothing changed. Try again in a minute.';
    }
    if (shownUser) showAccount(shownUser, message, 'error');
  }

  function changeTier(tier, period) {
    var button = $('sig-confirm-go');
    var free = inFreePeriod();
    var end = longDate(plan && plan.current_period_end) || 'the date shown';
    var referralEnd = sig && sig.referral_month_ends_at ? longDate(sig.referral_month_ends_at) : '';
    notice('account-notice', 'info', '');
    payFixUrl = null;
    busy(button, true, tier === 'signature' ? 'Moving up…' : 'Moving to Pro…');
    client.functions.invoke(FUNCTION, { body: { action: 'change_tier', tier: tier, plan: period, return_to: 'web' } }).then(function (res) {
      if (res.error) {
        busy(button, false);
        var ctx = res.error.context;
        var status = ctx && typeof ctx.status === 'number' ? ctx.status : 0;
        if (status === 401) { client.auth.signOut(); return; }
        return readAnswer(ctx).then(function (answer) { sigRefusal(status, answer); });
      }
      var a = res.data || {};
      if (!a.ok) {
        busy(button, false);
        notice('account-notice', 'error', 'We couldn’t change your plan, and nothing changed. Try again in a minute.');
        return;
      }
      view('loading');
      return waitForTier(tier, 6).then(function () {
        var seen = !!(sig && sig.tier === tier);
        var done = tier === 'signature'
          ? (a.in_free_period ? 'Done. You’re on Signature. Your first charge, on ' + end + ', is for Signature.'
                              : 'Done. You’re on Signature now. Your receipt is under Manage billing.')
          : (a.in_free_period ? 'Done. You’re back on Pro. Your first charge, on ' + end + ', is for Pro.'
                              : referralEnd ? 'Done. You’re back on Pro. Your next bill, on ' + referralEnd + ', is for Pro.'
                              : 'Done. You’re back on Pro. The unused part of Signature comes off your next bill.');
        busy(button, false);
        showAccount(shownUser, done + (seen ? '' : ' It can take a minute to show here.'), 'ok');
      });
    }).catch(function () {
      busy(button, false);
      if ($('view-account').hidden && shownUser) { showAccount(shownUser, 'We couldn’t reach BookNStyle. Check your connection, then check your plan below.', 'error'); return; }
      notice('account-notice', 'error', 'We couldn’t reach BookNStyle. Check your connection and try again.');
    });
  }

  function loadPlan() {
    return client.rpc('get_my_pro_plan').then(function (res) {
      if (res.error) throw res.error;
      var rows = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
      plan = rows[0] || null;
      return plan;
    });
  }

  // Whether clients can book this pro now (profiles.bookable, 085, and
  // listing_ready, 073; both readable by anyone). A failed read: null.
  function loadListing(user) {
    return client.from('profiles').select('bookable, listing_ready').eq('id', user.id).maybeSingle()
      .then(function (res) {
        listing = res.error ? null : (res.data || null);
      }, function () { listing = null; });
  }

  // After a payment: the way back to the app. A phone gets the button (and
  // a line for a phone without the app); a computer gets a line only.
  function showOpenApp(on) {
    if (!$('open-app-block')) return;  // an older cached copy of the page
    if (!on) { hide('open-app-block'); return; }
    var button = $('account-open-app');
    if (ON_PHONE) {
      button.href = APP_LINK;
      button.hidden = false;
      $('account-open-hint').textContent = STORE_HINT;
    } else {
      button.hidden = true;
      $('account-open-hint').textContent = 'Open BookNStyle on your phone to keep going.';
    }
    show('open-app-block');
  }

  // After Stripe says "paid", our webhook updates the plan a few seconds
  // later. Check a few times before saying it's still on its way.
  function waitForActive(user, triesLeft) {
    return loadPlan().then(function () {
      // A plan bought: the free days (270) also read 'trialing'.
      if (planBought(plan) || triesLeft <= 0) return;
      return new Promise(function (r) { setTimeout(r, 2000); }).then(function () {
        return waitForActive(user, triesLeft - 1);
      });
    });
  }

  // `message` (optional): a note to show above the plan, e.g. why the page
  // was drawn again.
  // `kind` (optional): the note's look, 'info' unless said.
  function showAccount(user, message, kind) {
    shownFor = user.id;
    shownUser = user;
    view('loading');
    var paid = checkout === 'success' || paidReturn;
    paidReturn = false;
    var loading = (paid ? waitForActive(user, 6) : loadPlan()).then(function () {
      return Promise.all([loadListing(user), loadSig()]);
    });
    loading.then(function () {
      renderPlan(user);
      showOpenApp(paid);
      if (message) {
        notice('account-notice', kind || 'info', message);
      } else if (checkout === 'success') {
        notice('account-notice', 'ok', planBought(plan)
          ? 'Thanks! Your ' + (onWebSignature() ? 'Signature' : 'Pro') + ' plan is active. Open the BookNStyle app to keep going. It can take a few seconds to show in the app.'
          : 'Thanks! Your payment went through. Your plan will show here in a minute. Reload to check. It can take a few seconds to show in the app.');
      } else if (checkout === 'cancel') {
        notice('account-notice', 'info', 'No changes made. You weren’t charged.');
      } else if (portalDone) {
        notice('account-notice', 'info', 'Back from billing. Changes can take a minute to show here.');
      } else if (linkProblem) {
        notice('account-notice', 'info', LINK_PROBLEM_TEXT);
      }
      checkout = null;
      portalDone = false;
      linkProblem = false;
      view('view-account', 'account-title');
    }).catch(function () {
      $('error-title').textContent = 'We couldn’t load your plan';
      $('error-text').textContent = 'Check your connection and reload the page.';
      view('view-error', 'error-title');
    });
  }

  // Call the checkout function; it answers with a Stripe URL to go to.
  function goToStripe(body, button, label) {
    notice('account-notice', 'info', '');
    busy(button, true, label);
    client.functions.invoke(FUNCTION, { body: body }).then(function (res) {
      if (res.error) {
        busy(button, false);
        // The function's HTTP status (the error carries the response).
        var ctx = res.error.context;
        var status = ctx && typeof ctx.status === 'number' ? ctx.status : 0;
        // A Signature checkout: the server's refusal (use_change_tier,
        // apple_plan, google_plan, SIGNATURE_CLOSED, ...) in its own words.
        if (body.tier === 'signature' && (status === 403 || status === 409)) {
          return readAnswer(ctx).then(function (answer) { sigRefusal(status, answer); });
        }
        if (status === 409) {
          // Already subscribed (another tab, the app, or turned on by
          // BookNStyle). Show the plan again, and always say why, so the pro
          // is never left on a button that seems to do nothing.
          return client.auth.getUser().then(function (u) {
            if (u.data && u.data.user) showAccount(u.data.user, 'Your account already has an active Pro plan.');
          });
        }
        if (status === 401) {
          client.auth.signOut();
          return;
        }
        // 503: the server's PRO_WEB_TAX_READY switch isn't on yet.
        notice('account-notice', 'error', status === 503
          ? 'Paying on our website opens soon. Please check back shortly, or write to support@booknstyle.com and we will help.'
          : status === 404
          ? 'We couldn’t find a plan to manage. Reload the page.'
          : 'We couldn’t open the payment page. Try again in a minute.');
        return;
      }
      var url = res.data && res.data.url;
      if (typeof url !== 'string' || !STRIPE_URL.test(url)) {
        busy(button, false);
        notice('account-notice', 'error', 'We couldn’t open the payment page. Try again in a minute.');
        return;
      }
      // Leave the button busy: the browser is on its way to Stripe.
      location.assign(url);
    }).catch(function () {
      busy(button, false);
      notice('account-notice', 'error', 'We couldn’t reach BookNStyle. Check your connection and try again.');
    });
  }

  $('plan-choose').addEventListener('change', renderChoose);
  $('plan-choose').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var body = { plan: selectedPlan(), return_to: 'web' };
    if (selectedTier() === 'signature') body.tier = 'signature';
    goToStripe(body, $('start'), 'Opening secure checkout…');
  });
  if (sigPage()) {
    $('sig-up-open').addEventListener('click', function () { openConfirm('up'); });
    $('sig-down-open').addEventListener('click', function () { openConfirm('down'); });
    $('sig-confirm-back').addEventListener('click', closeConfirm);
    $('sig-confirm').addEventListener('change', renderConfirm);
    $('sig-confirm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!sigMove || !plan) return;
      var from = plan.plan === 'annual' ? 'annual' : 'monthly';
      if (sigMove === 'up') changeTier('signature', from === 'monthly' ? sigPeriodChosen() : 'annual');
      else changeTier('pro', from);
    });
    $('sig-pay-fix').addEventListener('click', function () {
      if (payFixUrl && STRIPE_URL.test(payFixUrl)) {
        busy($('sig-pay-fix'), true, 'Opening…');
        location.assign(payFixUrl);
      }
    });
  }
  $('manage').addEventListener('click', function () {
    goToStripe({ action: 'portal', return_to: 'web' }, $('manage'), 'Opening…');
  });
  $('fix-card').addEventListener('click', function () {
    goToStripe({ action: 'portal', return_to: 'web' }, $('fix-card'), 'Opening…');
  });
  $('sign-out').addEventListener('click', function () {
    client.auth.signOut();
  });

  // ---------------------------------------------------------------------
  // Start: whoever is signed in (a saved session, or one that just arrived
  // from an emailed link) decides the view.
  // ---------------------------------------------------------------------
  client.auth.onAuthStateChange(function (event, session) {
    // Supabase runs this callback while it holds its auth lock; do the
    // work just after, so our own calls don't wait on that lock.
    setTimeout(function () {
      var user = session && session.user;
      if (!user) {
        shownFor = null;
        plan = null;
        if (checkout === 'success') {
          showSignIn('Thanks! Your payment went through. Sign in to see your plan.', 'ok');
        } else if (checkout === 'cancel') {
          showSignIn('No changes made. You weren’t charged.', 'info');
        } else {
          showSignIn(linkProblem ? LINK_PROBLEM_TEXT + ' Sign in to see them.' : event === 'SIGNED_OUT' ? 'You’re signed out.' : '');
        }
        checkout = null;
        portalDone = false;
        return;
      }
      // Already showing this pro: token refreshes (and the SIGNED_IN that
      // Supabase repeats when the tab comes back) don't need a reload.
      if (shownFor === user.id) return;
      showAccount(user);
    }, 0);
  });
})();
