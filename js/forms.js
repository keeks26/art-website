/**
 * Shared form helpers for the newsletter (js/newsletter.js) and the contact page (js/contact.js):
 * email check, the black star button, inline field errors, and the two send paths
 * (POST to a form service, or a mailto: to the artist).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** @param {HTMLInputElement} input an <input type="email"> whose value is already trimmed */
export function isEmail(input) {
  return !input.validity.typeMismatch && EMAIL_RE.test(input.value);
}

// Six four-point sparkles for the star button; css/newsletter.css hides them at rest and scatters
// them on hover. One shared path, drawn with concave sides.
const STAR_PATH = 'M12 0C12.9 7.4 16.6 11.1 24 12 16.6 12.9 12.9 16.6 12 24 11.1 16.6 7.4 12.9 0 12 7.4 11.1 11.1 7.4 12 0Z';
const STARS = Array.from({ length: 6 }, (_, i) =>
  `<svg class="nl-star nl-star--${i + 1}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${STAR_PATH}"/></svg>`).join('');

/**
 * Turns a button into the black star button (class `nl-form__submit`): wraps its text in the label
 * span and adds the sparkles.
 * @param {HTMLButtonElement} button
 */
export function makeStarButton(button) {
  const label = document.createElement('span');
  label.className = 'nl-form__submit-label';
  label.textContent = button.textContent.trim();
  button.classList.add('nl-form__submit');
  button.innerHTML = STARS;
  button.prepend(label);
  return button;
}

/**
 * Shows or clears the inline error for one field (`message` empty = clear).
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @param {HTMLElement} errorEl the element referenced by the field's aria-describedby
 */
export function setFieldError(field, errorEl, message) {
  errorEl.textContent = message || '';
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}

/**
 * POSTs `fields` to a form service. If the request can't be made from this page (network error,
 * or the service doesn't allow cross-origin requests) the same form is submitted the classic way
 * in a new tab. Throws when the service answers with an error status.
 * @param {string} action
 * @param {string} method
 * @param {Record<string, string>} fields
 * @returns {Promise<'sent'|'tab'>}
 */
export async function postForm(action, method, fields) {
  method = (method || 'POST').toUpperCase();
  let res;
  try {
    res = await fetch(action, {
      method,
      body: new URLSearchParams(fields),
      headers: { Accept: 'application/json, text/html;q=0.9' },
    });
  } catch {
    const form = document.createElement('form');
    form.action = action;
    form.method = method;
    form.target = '_blank';
    form.hidden = true;
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
    form.remove();
    return 'tab';
  }
  if (!res.ok) throw new Error('That didn\u2019t go through. Please try again in a moment.');
  return 'sent';
}

/**
 * Opens the visitor's email app with a prefilled message and returns the mailto: href
 * (show it as a fallback link in case nothing opens).
 */
export function openMailto(to, subject, body) {
  const href = `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.location.href = href;
  return href;
}
