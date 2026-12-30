/* Settings for the "Your booking" page (/visit/): the same public address
   and publishable key as the booking page (index.html) and the app. The
   Turnstile site key is filled in when Cloudflare is set up (owner step);
   while it is empty the page sends no bot-check token. */
window.BNSConfig = {
  supabaseUrl: 'https://ebrxekhmlxlccuvcwiwb.supabase.co',
  supabaseKey: 'sb_publishable_Vc4MPxSdXx1FmL3562bLUQ_A_KwQeVe',
  turnstileSiteKey: ''
};
