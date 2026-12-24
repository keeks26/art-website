// "Reserve / Buy" is "Coming soon" until checkout is ready: the painting page shows a disabled
// button with this label (no mailto, no navigation) and the room shows no Reserve link.

/** Label for the painting page's (disabled) primary button. */
export function reserveLabel(work) {
  return { available: "Reserve / Buy", reserved: "Ask about this painting", sold: "Ask about a similar painting" }[work.status] || "Reserve / Buy";
}

// Re-enable when checkout/payment is ready: an email to Kirtana with the subject filled in; until
// her address is set in data/site.json, the contact page. Used by the painting page and the room.
// import { formatSize, siteEmail } from "../data.js";
//
// /** @returns {{ href: string, label: string, short: string }} */
// export function reserveLink(work, site) {
//   const email = siteEmail(site);
//   const verb = { available: "Reserve", reserved: "Ask about", sold: "Ask about" }[work.status] || "Reserve";
//   const label = reserveLabel(work);
//   const short = { available: "Reserve", reserved: "Ask about it", sold: "Ask about it" }[work.status] || "Reserve";
//   const subject = `${verb}: ${work.title}`;
//   const body = `Hello ${site?.artist || "Kirtana"},\n\nI'm writing about "${work.title}" (${formatSize(work)}).\n\n`;
//   const href = email
//     ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
//     : "contact.html";
//   return { href, label, short };
// }
