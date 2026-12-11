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
  var PAGE_URL = 'https://app.booknstyle.com/pro/';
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
  var LINK_PROBLEM_TEXT = 'That link couldn’t be opened. Email support@booknstyle.com and we’ll send your receipt or help with your plan.';
  if ((checkout || portalDone || fromApp || linkProblem) && history.replaceState) {
    try { history.replaceState(null, '', '/pro/' + location.hash); } catch (e) { /* keep it */ }
  }

  // Back from Stripe, sent there by the iPhone app: the pro isn't signed in
  // here, and doesn't need to be. Point them back to the app.
  if (fromApp && (checkout || portalDone)) {
    if (checkout === 'success') {
      $('return-title').textContent = 'You’re all set';
      $('return-text').textContent = 'Your Pro plan is ready. Open BookNStyle to keep going.';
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

  function renderChoose() {
    var chosen = selectedPlan();
    $('plan-annual').classList.toggle('selected', chosen === 'annual');
    $('plan-monthly').classList.toggle('selected', chosen === 'monthly');
    var price = PRICES[chosen];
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
    $('account-title').textContent = 'Your Pro plan';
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
        $('active-plan').textContent = plan.plan === 'annual' ? 'Annual plan' : 'Monthly plan';
        $('active-date-row').hidden = true;
        $('manage').hidden = true;
        $('manage-fine').hidden = true;
        $('active-text').textContent = plan.cancel_at_period_end
          ? appleText + ' It is set to end on ' + (longDate(plan.current_period_end) || 'the date in your Apple settings') + '. You keep full access until then.'
          : appleText;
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
        until.hidden = false;
      }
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
        $('active-text').textContent = 'Your Pro plan is set up by BookNStyle. There’s nothing to pay here.';
        show('plan-active');
        return;
      }
      // Website prices only: an iPhone plan has Apple's price, and Apple handles
      // its tax. An Apple plan is handled further up and never reaches this.
      $('active-plan').textContent = plan.plan === 'annual' ? 'Annual · $216/year + tax' : 'Monthly · $20/month + tax';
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
      show('plan-active');
      return;
    }
    if (PROBLEM.indexOf(status) >= 0) {
      show('plan-problem');
      return;
    }
    renderChoose();
    show('plan-choose');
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
  function showAccount(user, message) {
    shownFor = user.id;
    view('loading');
    var paid = checkout === 'success' || paidReturn;
    paidReturn = false;
    var loading = (paid ? waitForActive(user, 6) : loadPlan()).then(function () { return loadListing(user); });
    loading.then(function () {
      renderPlan(user);
      showOpenApp(paid);
      if (message) {
        notice('account-notice', 'info', message);
      } else if (checkout === 'success') {
        notice('account-notice', 'ok', planBought(plan)
          ? 'Thanks! Your Pro plan is active. Open the BookNStyle app to keep going. It can take a few seconds to show in the app.'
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
    goToStripe({ plan: selectedPlan(), return_to: 'web' }, $('start'), 'Opening secure checkout…');
  });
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
