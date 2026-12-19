/* ===========================================================================
   app.js — the little scripting Backups' pages use. Everything works
   without it.
     • "Copy" buttons next to the Terminal commands.
     • The Macs page reloads itself every 30 seconds while a backup is
       running, to follow its progress.
   "Are you sure?" questions come from dialog.js (forms with data-confirm).
   =========================================================================== */
(function () {
  'use strict';
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = document.querySelector(btn.getAttribute('data-copy'));
      if (!box) return;
      box.select();
      const done = () => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 2000); };
      if (navigator.clipboard) navigator.clipboard.writeText(box.value).then(done, () => { document.execCommand('copy'); done(); });
      else { document.execCommand('copy'); done(); }
    });
  });
  if (document.querySelector('.hb-state.run')) setTimeout(() => { if (!document.querySelector('.cl-dialog')) location.reload(); }, 30000);
}());
