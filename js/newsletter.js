/* ============================================================
   reachakash.com — newsletter pop-up
   A small card (bottom left) on a visitor's first visit, after 12 seconds or once they've
   scrolled a third of the page, whichever comes first. Closing it or subscribing keeps it away
   for good (localStorage "newsletter"); the footer's Newsletter link opens it any time.
   Sign-ups go to SITE_CONFIG.subscribeEndpoint (the contact Worker's /subscribe).
   The contact form, chat and suggestion box have their own "also send me the newsletter" box,
   sent with the message; they call window.newsletterJoined() so this card stays away after.
   ============================================================ */
(function () {
  'use strict';
  var CONFIG = window.SITE_CONFIG || {};
  var KEY = 'newsletter';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var box = null, autoTimer = null, closeTimer = null;

  // 'subscribed' or 'dismissed' once decided; 'unavailable' when storage is blocked, so a
  // visitor who can't be remembered isn't asked on every page.
  function state() { try { return localStorage.getItem(KEY); } catch (e) { return 'unavailable'; } }
  function remember(value) { try { localStorage.setItem(KEY, value); } catch (e) { /* not remembered */ } }
  window.newsletterJoined = function () { remember('subscribed'); };

  function build() {
    box = document.createElement('aside');
    box.className = 'nl-pop';
    box.id = 'nl-pop';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', 'nl-title');
    box.setAttribute('aria-describedby', 'nl-text');
    box.hidden = true;
    box.innerHTML = [
      '<button type="button" class="nl-close" aria-label="Close the newsletter sign-up">&times;</button>',
      '<p class="nl-eyebrow">Newsletter</p>',
      '<h2 class="nl-title" id="nl-title">Stay in the loop</h2>',
      '<p class="nl-text" id="nl-text">Now and then: what I\'m building, AI tips you can use, and new referral offers. No spam, and you can unsubscribe any time.</p>',
      '<form class="nl-form" novalidate>',
      '  <div class="nl-trap" aria-hidden="true"><label for="nl-website">Website (leave this empty)</label><input type="text" id="nl-website" name="website" tabindex="-1" autocomplete="off"></div>',
      '  <label class="visually-hidden" for="nl-email">Your email</label>',
      '  <input type="email" id="nl-email" name="email" maxlength="254" autocomplete="email" placeholder="you@example.com" required>',
      '  <button type="submit" class="btn btn-primary nl-submit">Subscribe</button>',
      '</form>',
      '<p class="nl-status" role="status" aria-live="polite"></p>',
      '<button type="button" class="nl-later">No thanks</button>'
    ].join('');
    document.body.appendChild(box);

    var form = box.querySelector('.nl-form');
    var status = box.querySelector('.nl-status');
    box.querySelector('.nl-close').addEventListener('click', function () { close(true); });
    box.querySelector('.nl-later').addEventListener('click', function () { close(true); });
    box.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(true); });

    wire(form, status, function () { return box.getAttribute('data-source') || 'popup'; }, function () {
      box.querySelector('.nl-later').hidden = true;
      closeTimer = setTimeout(function () { close(false); }, 5000);
    });
  }

  // One sign-up form: the card's, or one on a page (form[data-newsletter-form], e.g. /newsletter).
  function wire(form, status, source, done) {
    var email = form.querySelector('input[type="email"]');
    var submit = form.querySelector('.nl-submit');
    var say = function (msg, isError) { status.textContent = msg; status.classList.toggle('is-error', !!isError); };
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var addr = email.value.trim();
      if (!EMAIL_RE.test(addr)) { say("That email doesn't look right.", true); email.focus(); return; }
      var fd = new FormData();
      fd.set('email', addr);
      fd.set('source', source());
      var trap = form.querySelector('input[name="website"]');
      if (trap && trap.value) fd.set('website', trap.value);
      submit.disabled = true;
      submit.textContent = 'Subscribing…';
      say('');
      fetch(CONFIG.subscribeEndpoint, { method: 'POST', body: fd })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            if (!res.ok || !data.success) throw new Error(data.error || 'Could not reach the server. Please try again in a minute.');
            return data;
          });
        })
        .then(function (data) {
          remember('subscribed');
          form.hidden = true;
          say(data.already ? "You're already on the list. Thanks!" : "You're subscribed. Thanks!");
          if (done) done();
        })
        .catch(function (err) { say(err.message, true); })
        .then(function () { submit.disabled = false; submit.textContent = 'Subscribe'; });
    });
  }
  function wirePageForms() {
    document.querySelectorAll('form[data-newsletter-form]').forEach(function (form) {
      var status = form.parentNode.querySelector('.nl-status');
      wire(form, status, function () { return form.getAttribute('data-source') || 'page'; }, null);
    });
  }

  // source: where the sign-up came from ('popup' when it opens on its own, 'footer' from the link).
  function open(source, focus) {
    if (!box) build();
    clearTimeout(closeTimer);
    box.setAttribute('data-source', source);
    box.querySelector('.nl-form').hidden = false;
    box.querySelector('.nl-later').hidden = false;
    box.querySelector('.nl-status').textContent = '';
    box.hidden = false;
    if (focus) box.querySelector('#nl-email').focus();   // only when the visitor asked for it
  }
  function close(dismissed) {
    if (!box || box.hidden) return;
    var hadFocus = box.contains(document.activeElement);
    box.hidden = true;
    if (dismissed && state() !== 'subscribed') remember('dismissed');
    if (hadFocus && lastOpener) lastOpener.focus();
  }

  var lastOpener = null;
  document.addEventListener('click', function (e) {
    var link = e.target.closest('[data-newsletter]');
    if (link) { e.preventDefault(); lastOpener = link; open('footer', true); return; }
    // The chat and the card share the bottom of the screen on phones: opening the chat closes the card.
    if (e.target.closest('#chat-launcher') && box && !box.hidden) close(true);
  });

  // The first-visit card: not on pages with their own form or box (contact, suggestions, newsletter, the bots' control panel),
  // not while the terminal or chat is open, and only once.
  function maybeAutoOpen() {
    if (!CONFIG.newsletterPopup || !CONFIG.subscribeEndpoint || state()) return;
    if (/^\/(contact|suggestions|newsletter|bots\/control)(\.html|\/.*)?$/.test(location.pathname)) return;
    var fire = function () {
      clearTimeout(autoTimer);
      window.removeEventListener('scroll', onScroll);
      var chat = document.getElementById('chat-panel');
      if (state() || document.body.classList.contains('term-active') || (chat && !chat.hidden)) return;
      open('popup', false);
    };
    var onScroll = function () {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      if (max > 0 && window.scrollY / max > 0.33) fire();
    };
    autoTimer = setTimeout(fire, 12000);
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function init() { wirePageForms(); maybeAutoOpen(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
