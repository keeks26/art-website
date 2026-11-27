/**
 * Newsletter: the sign-up popup (a modal <dialog>), the inline section in [data-newsletter-section]
 * and the floating envelope that opens the popup. Styles: css/newsletter.css.
 * Load on any page with <script type="module" src="js/newsletter.js">.
 *
 * Settings come from data/site.json:
 *   "email": "…"                         mailto: fallback while no provider is connected
 *   "newsletter": { "formAction": "", "method": "POST", "emailField": "email",
 *                   "privacyUrl": "privacy.html", "termsUrl": "terms.html" }
 * With a formAction (the embed-form URL from Brevo, Mailchimp, Buttondown, MailerLite …) the address
 * is POSTed there; if the provider refuses the request from this page (network or CORS), the same
 * form is submitted the classic way in a new tab. Without one, signing up opens the visitor's email
 * app with a message to site.email.
 *
 * The popup opens by itself 4 s after the landing page loads, unless the visitor closed it in the
 * last 14 days or has signed up (localStorage "kirtana-newsletter"). The envelope always opens it.
 * Test params: ?newsletter=1 forces the auto-open; ?shake=1 makes the envelope shake every few seconds.
 */
import { loadSite, siteEmail } from './data.js';
import { mountEnvelope } from './envelope.js';
import { isEmail, makeStarButton, setFieldError, postForm, openMailto } from './forms.js';
import { sound } from './sound.js';

const STORAGE_KEY = 'kirtana-newsletter';
const AUTO_OPEN_MS = 4000;
const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
const DRAWING = 'assets/brand/birds-sketch.png';

const COPY = {
  title: 'Subscribe to my Newsletter',
  text: 'Find my latest work, limited-time offers, exclusive early access and more!',
  thanks: 'Thank you, you\u2019re on the list.',
  thanksMail: 'Your email app will open to confirm. Thank you!',
  thanksTab: 'Thank you! Please finish signing up in the tab that just opened.',
};

const params = new URLSearchParams(location.search);
const isLanding = /(^|\/)(index\.html)?$/.test(location.pathname);

/** @returns {{ closedAt?: number, subscribedAt?: number }} */
function readState() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
}
function writeState(state) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* private mode */ }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Decorative Birds drawing; removes itself if the file is missing. */
function drawing(className) {
  const img = el('img', className);
  img.alt = '';
  img.decoding = 'async';
  img.addEventListener('error', () => img.remove());
  img.src = DRAWING;
  return img;
}

function smallPrint(config) {
  const p = el('p', 'nl-form__fine');
  const link = (href, text) => {
    const a = el('a', '', text);
    a.href = href;
    return a;
  };
  p.append(
    'By signing up, you agree to receive marketing emails. View our ',
    link(config.privacyUrl || 'privacy.html', 'privacy policy'),
    ' and ',
    link(config.termsUrl || 'terms.html', 'terms of service'),
    ' for more info.',
  );
  return p;
}

/**
 * Sends the address: provider form (fetch, then a classic POST in a new tab) or mailto:.
 * @returns {Promise<{ message: string, mailto?: string }>}
 */
async function signUp(email, site, config) {
  const action = (config.formAction || '').trim();
  if (action) {
    const how = await postForm(action, config.method, { [config.emailField || 'email']: email });
    return { message: how === 'tab' ? COPY.thanksTab : COPY.thanks };
  }
  const to = siteEmail(site);
  if (!to) throw new Error('Signing up isn\u2019t available just yet. Please try again soon.');
  const mailto = openMailto(to, 'Newsletter sign-up',
    `Hello ${site.artist || 'Kirtana'},\n\nPlease add me to your newsletter.\n\nEmail: ${email}\n`);
  return { message: COPY.thanksMail, mailto };
}

/**
 * One sign-up form (field, Sign Up, error line, small print) plus its thank-you state.
 * `onSuccess` lets every form on the page switch to the thank-you state together.
 */
function buildForm(site, config, idPrefix, onSuccess) {
  const wrap = el('div', 'nl-form-wrap');
  const form = el('form', 'nl-form');
  form.noValidate = true;
  form.setAttribute('aria-label', 'Newsletter sign-up');

  const label = el('label', 'nl-form__label', 'Email address');
  label.htmlFor = `${idPrefix}-email`;
  const controls = el('div', 'nl-form__controls');
  const input = el('input', 'nl-form__input');
  Object.assign(input, {
    type: 'email', id: `${idPrefix}-email`, name: config.emailField || 'email', required: true,
    autocomplete: 'email', placeholder: 'name@example.com', spellcheck: false,
  });
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('aria-describedby', `${idPrefix}-error`);
  const submit = el('button', '', 'Sign Up');
  submit.type = 'submit';
  makeStarButton(submit);
  controls.append(input, submit);
  const error = el('p', 'nl-form__error');
  error.id = `${idPrefix}-error`;
  error.setAttribute('aria-live', 'polite');
  form.append(label, controls, error, smallPrint(config));

  const thanks = el('div', 'nl-thanks');
  thanks.hidden = true;
  thanks.tabIndex = -1;
  thanks.setAttribute('role', 'status');
  const thanksText = el('p', 'nl-thanks__text');
  const thanksNote = el('p', 'nl-thanks__note');
  thanks.append(thanksText, thanksNote);

  const showError = (message) => setFieldError(input, error, message);
  input.addEventListener('input', () => { if (error.textContent) showError(''); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = input.value.trim();
    input.value = email;
    if (!email) { showError('Please enter your email address.'); input.focus(); return; }
    if (!isEmail(input)) {
      showError('Please check the address, e.g. name@example.com.');
      input.focus();
      return;
    }
    showError('');
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      const result = await signUp(email, site, config);
      writeState({ subscribedAt: Date.now() });
      sound.play('paper');
      onSuccess(result);
    } catch (err) {
      showError(err.message);
    } finally {
      submit.disabled = false;
      form.removeAttribute('aria-busy');
    }
  });

  /** Switch to the thank-you state; `focus` moves focus there (the form that was submitted). */
  const showThanks = ({ message, mailto }, focus) => {
    const hadFocus = wrap.contains(document.activeElement);
    thanksText.textContent = message;
    thanksNote.replaceChildren();
    if (mailto) {
      const a = el('a', 'nl-thanks__link', siteEmail(site));
      a.href = mailto;
      thanksNote.append('If nothing opened, write to ', a, '.');
    }
    form.hidden = true;
    thanks.hidden = false;
    if (focus || hadFocus) thanks.focus({ preventScroll: true });
  };

  wrap.append(form, thanks);
  return { element: wrap, input, showThanks };
}

/** The popup. */
function buildDialog(site, config, makeForm) {
  const dialog = el('dialog', 'nl-dialog');
  dialog.setAttribute('aria-labelledby', 'nl-dialog-title');
  dialog.setAttribute('aria-describedby', 'nl-dialog-text');

  const card = el('div', 'nl-dialog__card');
  const close = el('button', 'nl-dialog__close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const title = el('h2', 'nl-dialog__title', COPY.title);
  title.id = 'nl-dialog-title';
  const text = el('p', 'nl-dialog__text', COPY.text);
  text.id = 'nl-dialog-text';
  const form = makeForm('nl-dialog');
  const artbox = el('div', 'nl-dialog__artbox');
  artbox.setAttribute('aria-hidden', 'true');
  artbox.append(drawing('nl-dialog__art'));
  card.append(artbox, title, text, form.element, close);
  dialog.append(card);
  document.body.append(dialog);

  let returnTo = null;
  const open = () => {
    if (dialog.open) return;
    returnTo = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null;
    dialog.showModal();
    const target = form.element.querySelector('.nl-thanks:not([hidden])') || form.input;
    target.focus({ preventScroll: true });
  };
  const shut = () => { if (dialog.open) dialog.close(); };

  dialog.addEventListener('close', () => {
    const state = readState();
    if (!state.subscribedAt) writeState({ closedAt: Date.now() });
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = null;
  });
  close.addEventListener('click', shut);
  // Backdrop click: the card fills the dialog box, so a click whose target is the dialog itself
  // landed on the backdrop. Both ends must be outside the card, so a text selection that ends
  // outside doesn't close it.
  let downOnBackdrop = false;
  dialog.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === dialog; });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && downOnBackdrop) shut();
    downOnBackdrop = false;
  });
  // Keep Tab inside the card (a modal <dialog> makes the page inert, but Tab can still reach the
  // browser's own UI; wrap around instead).
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusable = [...card.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]')]
      .filter((node) => node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !card.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  });

  return { open, close: shut, form, isOpen: () => dialog.open };
}

/** The inline section after "Meet the artist". */
function renderSection(section, makeForm) {
  const art = el('div', 'newsletter__art');
  art.setAttribute('aria-hidden', 'true');
  art.append(drawing('newsletter__drawing'));
  const title = el('h2', 'newsletter__title', COPY.title);
  title.id = section.getAttribute('aria-labelledby') || 'newsletter-title';
  const body = el('div', 'newsletter__body');
  body.append(el('p', 'newsletter__text', COPY.text), makeForm('nl-section').element);
  section.replaceChildren(art, title, body);
}

async function main() {
  const site = await loadSite();
  const config = site.newsletter || {};
  const forms = [];
  const makeForm = (idPrefix) => {
    const form = buildForm(site, config, idPrefix, (result) => {
      for (const f of forms) f.showThanks(result, f === form);
    });
    forms.push(form);
    return form;
  };

  const section = document.querySelector('[data-newsletter-section]');
  if (section) renderSection(section, makeForm);
  const popup = buildDialog(site, config, makeForm);

  mountEnvelope({
    onOpen: () => { sound.play('paper'); popup.open(); },
    avoid: '#wall-hang, #checklist, #work-art, [data-contact-form], .site-footer',
    keepClear: 'main.work a[href], main.work button',
    debugShake: params.get('shake') === '1',
  });

  const forced = params.get('newsletter') === '1';
  const state = readState();
  const snoozed = state.subscribedAt || (state.closedAt && Date.now() - state.closedAt < SNOOZE_MS);
  if (forced || (isLanding && !snoozed)) {
    window.setTimeout(() => {
      const typing = document.activeElement?.matches('input, textarea, select, [contenteditable]');
      if (popup.isOpen() || (typing && !forced)) return;
      popup.open();
    }, Math.max(0, AUTO_OPEN_MS - performance.now()));
  }
}

main().catch((err) => console.error(err));
