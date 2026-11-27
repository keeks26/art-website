// "Reserve / Buy": an email to Kirtana with the subject filled in; until her address is set in
// data/site.json, the contact section of the landing page. Used by the painting page and the room.
import { formatSize, siteEmail } from "../data.js";

/** @returns {{ href: string, label: string, short: string }} */
export function reserveLink(work, site) {
  const email = siteEmail(site);
  const verb = { available: "Reserve", reserved: "Ask about", sold: "Ask about" }[work.status] || "Reserve";
  const label = { available: "Reserve / Buy", reserved: "Ask about this painting", sold: "Ask about a similar painting" }[work.status] || "Reserve / Buy";
  const short = { available: "Reserve", reserved: "Ask about it", sold: "Ask about it" }[work.status] || "Reserve";
  const subject = `${verb}: ${work.title}`;
  const body = `Hello ${site?.artist || "Kirtana"},\n\nI'm writing about "${work.title}" (${formatSize(work)}).\n\n`;
  const href = email
    ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    : "contact.html";
  return { href, label, short };
}
