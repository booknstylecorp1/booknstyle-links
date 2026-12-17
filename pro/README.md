# /pro/ — BookNStyle Pro billing page

`https://app.booknstyle.com/pro/` — where pros start or manage their Pro plan.

Why it exists: Google Play doesn't let the Android app sell the Pro plan, so
pros pay here and the app just unlocks what they paid for. The iPhone app may
open Stripe Checkout in Safari (Apple 3.1.1(a), US); Stripe then comes back to
`/pro/?checkout=success&from=app`, which shows an "Open BookNStyle" button.
A pro who signed in and paid here (from an email, on any phone) also gets an
"Open BookNStyle" button in the account view after the payment: an `intent:`
link on Android (Google Play when the app isn't installed), the same
`booknstyle://subscription` on iPhone, and only a line on a computer. The
active plan says "Clients can find you and book you." only when the pro's
`bookable` and `listing_ready` are both true; otherwise it points to the app.

- `index.html` — the page (styles inline).
- `app.js` — the page's script. Only `textContent` for anything from the
  server; only sends the browser to `checkout.stripe.com` / `billing.stripe.com`.
- supabase-js is loaded from jsDelivr at a pinned version with an SRI hash. To
  upgrade, change the version and the `integrity` hash together:
  `curl -s https://cdn.jsdelivr.net/npm/@supabase/supabase-js@<v>/dist/umd/supabase.js | openssl dgst -sha384 -binary | openssl base64 -A`

Nothing else on this site links here (the Android app opens the site's
`/book/` pages). Pros get here from the welcome email (send-pro-welcome-emails)
or by typing the address. The `/pro/` path is not in the app-link files
(`.well-known/`), so it always opens in the browser.

## Server pieces

- Migration 044: `get_my_pro_plan()` (the signed-in user's own plan),
  `get_billing_config()` / `app_config` (the iPhone switch).
- Edge function `stripe-create-subscription-checkout`:
  `{ plan, return_to: 'web' }` starts Checkout;
  `{ action: 'portal', return_to: 'web' }` opens Stripe's billing page
  (update card, invoices, cancel at period end).

## Supabase Auth settings (Dashboard → Authentication), one time

1. **URL Configuration → Redirect URLs**: add `https://app.booknstyle.com/pro/`
   (keep the existing `booknstyle://auth-callback` and `booknstyle://**`).
   Leave the Site URL as it is.
2. **Email Templates → Magic Link** (the email `signInWithOtp` sends to an
   existing user): it must contain `{{ .Token }}`, or pros get a link but no
   code. Suggested:
   - Subject: `Your BookNStyle sign-in code`
   - Body:
     ```html
     <h2>Your BookNStyle sign-in code</h2>
     <p>Enter this code on the BookNStyle billing page:</p>
     <p style="font-size:28px;font-weight:700;letter-spacing:6px">{{ .Token }}</p>
     <p>It works once and expires soon. If you didn't ask for it, ignore this email.</p>
     ```
   The app itself never sends this email (it doesn't use magic links), so
   changing it affects only this page.
3. **Emails / SMTP Settings**: must use the custom sender (Resend). Supabase's
   built-in sender only delivers to your own team's addresses and a few an hour.
4. **Rate Limits → emails sent per hour**: check it's high enough for launch
   (each code is one email).
5. Nothing to change for passwords, Apple, Google or Facebook.

## Signature (migration 310, not released)

Only when `get_signature_access` (310) says `open` for the signed-in pro; a
closed switch, an error or a server from before 310 leaves the page as it was.
`/assets/signature.js` is the one list of what Signature includes (shared with
`/shop-plan/`); only features live at launch go in it.

- No plan, or the free days: a Pro or Signature choice; Signature sends
  `tier: 'signature'` with the consent line beside the button.
  `?tier=signature` (the iPhone app's link for a website Pro plan) opens on it.
- A website Pro plan: "Move up to Signature", then a confirm step that says
  what is charged today (an estimate of Stripe's proration, "about", plus tax;
  nothing inside the plan's first free period), then `action: 'change_tier'`.
  A referral month shows its end date instead of the button.
- A website Signature plan: "Move back to Pro" (always, even with the switch
  closed, as the server allows).
- Every refusal shows the server's own words with a next step (402
  `upgrade_not_paid` adds an Update card button to its Stripe URL).
- `/shop-plan/`: a Shop Signature box; every checkout and change sends
  `signature` true or false when the page knows the plan's own flag
  (`get_signature_access.shop.plan_signature`), and leaves it out otherwise
  (the server then keeps what the plan has).
