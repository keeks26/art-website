/**
 * Footer social links (Instagram, YouTube, Facebook) from `site.socials`.
 * Only networks with a non-empty URL are shown, so there are never dead links.
 *
 * Usage (any page): put `<div class="site-footer__socials" data-socials></div>` in the footer, then
 *   import { mountSocials } from './js/footer.js';
 *   mountSocials(site);   // site from loadSite()
 * Styles live in css/base.css (`.site-footer__socials`, `.social-link`).
 */

const ICONS = {
  instagram: '<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="4.1" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor"/>',
  youtube: '<rect x="2.4" y="5.4" width="19.2" height="13.2" rx="4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.1 9.1v5.8l5-2.9z" fill="currentColor"/>',
  facebook: '<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M13.2 20.8v-6.6h2.2l.35-2.6H13.2V10c0-.75.22-1.27 1.3-1.27h1.38V6.4a18 18 0 0 0-2-.1c-2 0-3.35 1.2-3.35 3.43v1.87H8.3v2.6h2.23v6.6" fill="currentColor"/>',
};
const NAMES = { instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook' };

/**
 * Fills every `[data-socials]` element under `root` with icon links for the networks that have a URL.
 * An element with no links is hidden.
 * @param {import('./data.js').Site} site
 * @param {ParentNode} [root=document]
 */
export function mountSocials(site, root = document) {
  const artist = site?.artist || 'Kirtana';
  const socials = site?.socials ?? {};
  for (const slot of root.querySelectorAll('[data-socials]')) {
    slot.replaceChildren();
    for (const key of Object.keys(ICONS)) {
      const url = typeof socials[key] === 'string' ? socials[key].trim() : '';
      if (!/^https?:\/\//i.test(url)) continue;
      const a = document.createElement('a');
      a.className = 'social-link';
      a.href = url;
      a.target = '_blank';
      a.rel = 'me noopener';
      a.setAttribute('aria-label', `${artist} on ${NAMES[key]}`);
      a.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">${ICONS[key]}</svg>`;
      slot.append(a);
    }
    slot.hidden = !slot.childElementCount;
  }
}

/**
 * Fills every `<a data-site-email>` under `root` with the address from site.json (text + mailto),
 * so the email lives only in data/site.json. Without a usable address the link points to the
 * contact page instead.
 * @param {import('./data.js').Site} site
 * @param {ParentNode} [root=document]
 */
export function mountEmails(site, root = document) {
  const email = site?.email?.trim();
  const usable = email && email.includes('@') && !email.startsWith('TODO');
  for (const a of root.querySelectorAll('a[data-site-email]')) {
    a.href = usable ? `mailto:${email}` : 'contact.html';
    a.textContent = usable ? email : 'the contact page';
  }
}
