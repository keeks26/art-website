/**
 * Contact page (contact.html): validates the form and sends it.
 * With site.contact.formAction set (a form service such as Formspree, Basin or Web3Forms), the
 * fields name / email / phone / message are POSTed there (new-tab form POST if the service refuses
 * the request from this page). Without one, the visitor's email app opens a message to site.email.
 */
import { loadSite, siteEmail, isTodo } from './data.js';
import { isEmail, makeStarButton, setFieldError, postForm, openMailto } from './forms.js';
import { sound, mountSoundToggle } from './sound.js';
import { mountSocials } from './footer.js';

const PHONE_RE = /^[+(]?[\d\s()./-]{5,}$/;

const form = document.querySelector('[data-contact-form]');
const submit = form.querySelector('[data-contact-submit]');
const sendError = form.querySelector('[data-send-error]');
const thanks = document.querySelector('[data-contact-thanks]');
const fields = {
  name: form.elements.namedItem('name'),
  email: form.elements.namedItem('email'),
  phone: form.elements.namedItem('phone'),
  message: form.elements.namedItem('message'),
};
const errorFor = (field) => document.getElementById(field.getAttribute('aria-describedby'));

mountSoundToggle();
makeStarButton(submit);

/** @returns {string} the message for this field, or '' when it is fine */
function check(name) {
  const field = fields[name];
  const value = field.value.trim();
  switch (name) {
    case 'name': return value ? '' : 'Please enter your name.';
    case 'email':
      if (!value) return 'Please enter your email address.';
      field.value = value;
      return isEmail(field) ? '' : 'Please check the address, e.g. name@example.com.';
    case 'phone': return !value || PHONE_RE.test(value) ? '' : 'Please check the phone number, or leave it empty.';
    case 'message': return value ? '' : 'Please write a message.';
    default: return '';
  }
}

for (const [name, field] of Object.entries(fields)) {
  // once a field has shown an error, re-check it as the visitor types so the message goes away
  field.addEventListener('input', () => {
    if (field.hasAttribute('aria-invalid')) setFieldError(field, errorFor(field), check(name));
  });
}

async function send(site, values) {
  const action = (site.contact?.formAction || '').trim();
  if (action) {
    const how = await postForm(action, site.contact.method, values);
    return {
      message: how === 'tab'
        ? 'Thank you! Please finish sending in the tab that just opened.'
        : 'Thank you, I\u2019ll get back to you soon.',
    };
  }
  const to = siteEmail(site);
  if (!to) throw new Error('Sending isn\u2019t available just yet. Please try again soon.');
  const lines = [`Name: ${values.name}`, `Email: ${values.email}`];
  if (values.phone) lines.push(`Phone: ${values.phone}`);
  const mailto = openMailto(to, `Message from ${values.name}`, `${lines.join('\n')}\n\n${values.message}\n`);
  return { message: 'Your email app will open with your message. Thank you!', mailto, to };
}

function showThanks({ message, mailto, to }) {
  thanks.querySelector('.contact-thanks__text').textContent = message;
  const note = thanks.querySelector('.contact-thanks__note');
  note.replaceChildren();
  if (mailto) {
    const a = document.createElement('a');
    a.href = mailto;
    a.textContent = to;
    note.append('If nothing opened, write to ', a, '.');
    document.querySelector('[data-contact-direct]').hidden = true; // the note above already says it
  }
  form.hidden = true;
  thanks.hidden = false;
  thanks.focus({ preventScroll: true });
}

const sitePromise = loadSite();

// Listen straight away (the site settings are awaited inside), so an early submit never falls
// through to a native GET of this page.
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  sendError.textContent = '';
  let firstInvalid = null;
  for (const [name, field] of Object.entries(fields)) {
    const message = check(name);
    setFieldError(field, errorFor(field), message);
    if (message && !firstInvalid) firstInvalid = field;
  }
  if (firstInvalid) { firstInvalid.focus(); return; }

  const values = Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.value.trim()]));
  submit.disabled = true;
  form.setAttribute('aria-busy', 'true');
  try {
    const result = await send(await sitePromise, values);
    sound.play('paper');
    showThanks(result);
  } catch (err) {
    sendError.textContent = err.message;
  } finally {
    submit.disabled = false;
    form.removeAttribute('aria-busy');
  }
});

sitePromise.then((site) => {
  mountSocials(site);
  const email = siteEmail(site);
  if (email) {
    const direct = document.querySelector('[data-contact-direct]');
    const a = document.createElement('a');
    a.href = `mailto:${email}`;
    a.textContent = email;
    direct.append('Or write to ', a);
    direct.hidden = false;
  }
  if (site.shipping && !isTodo(site.shipping)) {
    const shipping = document.querySelector('[data-contact-shipping]');
    shipping.textContent = site.shipping;
    shipping.hidden = false;
  }
}).catch((err) => console.error(err));
