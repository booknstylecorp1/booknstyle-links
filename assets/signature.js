// Signature on the website's billing pages (/pro/ and /shop-plan/): the one
// list of what Signature includes, and its words. Both pages read it, so a
// new Signature feature is added here once, the day it is live.
//
// Rules for this list (owner, Dec 17 2026):
//   * Only features that exist at launch. Today that is arrival check-in and
//     what comes with it. Nothing is ever marked "coming soon".
//   * The same lines as the app (lib/signatureText.ts SIGNATURE_TEXT.included,
//     without its first line, which each page words for itself).
//   * No outcome promises: the record helps, the bank decides.
//   * No long dashes, no prices (prices live next to each page's plan cards).
//
// Nothing here talks to a server or sets anything on the page by itself.
// A page that can't load this file offers nothing new (no choice, no move
// up), but still shows a Signature plan as Signature, from the server.
(function () {
  'use strict';
  window.BNS_SIGNATURE = Object.freeze({
    features: Object.freeze([
      'An arrival code and QR for visits with check-in, checked at the chair',
      'Smart or Always: you choose which visits need the code',
      'An after photo for the booking record, only with your client’s OK',
      'Your check-in record added to your answer when a client disputes a charge',
      'No repeat case fee on a lost dispute when the visit was checked in with the code or QR'
    ]),
    // The pitch and the honest line, as in the app.
    pitch: 'Everything in Pro, plus arrival check-in.',
    honest: 'A check-in record helps your answer to a dispute. The bank still decides.',
    shopPitch: 'Arrival check-in at your shop, for you and your team, except for massage and other health related visits.',
    // Said under every list of what Signature includes, before anyone pays
    // (owner, Dec 21 2026; the app's SIGNATURE_TEXT.notOffered). The shop page
    // leaves out proOnly: a shop's add-on has no "Pro may suit you better".
    notOffered: 'Arrival check-in and after photos aren’t offered for health related visits: massage, pregnancy related, Injectables and IV, and services whose name or description mentions things like Brazilian or bikini waxing, acne, scars, hair loss, scalp micropigmentation or microneedling. The repeat case fee exception doesn’t apply to those visits.',
    proOnly: 'If most of your visits are like these, Pro may suit you better.',
    // The free month (owner, Dec 17 2026): one free month, with
    // Signature in it, except priority support.
    freeMonth: 'Your free month already includes Signature, except priority support.'
  });
})();
