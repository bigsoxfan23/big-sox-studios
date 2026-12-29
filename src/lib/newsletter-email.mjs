// The Sock Drawer's email design, "The Cuff". One place builds every newsletter email:
// weekly issues, quiet-week notes and the sign-up confirmation. Mail apps need tables and
// inline styles, and they ignore most modern CSS.
export const SITE = 'https://bigsoxstudios.com';
export const UNSUBSCRIBE = '{{{RESEND_UNSUBSCRIBE_URL}}}';
const INK = '#17202b', CREAM = '#fbf6ea', ORANGE = '#e8590c', RUST = '#b84300', GREY = '#5c6470';
const SANS = 'font-family:Arial,Helvetica,sans-serif;', SERIF = "font-family:Georgia,'Times New Roman',serif;";

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const row = (style, content) => `<tr><td style="${style}">${content}</td></tr>`;
const paragraph = (text) => `<p style="margin:0 0 16px;${SANS}font-size:17px;line-height:1.55;color:${INK}">${escape(text)}</p>`;
const heading = (text) => `<h1 style="margin:0 0 18px;${SERIF}font-size:38px;line-height:1.08;color:${INK}">${escape(text)}</h1>`;
const picture = (src, alt, width, style = '') => `<img src="${escape(new URL(src, SITE).href)}" width="${width}" alt="${escape(alt)}" style="display:block;border:0;${style}">`;
const button = ({ label, href }) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${INK};border-radius:999px"><a href="${escape(href)}" style="display:inline-block;padding:15px 28px;${SANS}font-size:17px;font-weight:bold;color:${CREAM};text-decoration:none">${escape(label)}</a></td></tr></table>`;
const stripes = [[14, ORANGE], [9, CREAM], [14, ORANGE]].map(([height, color]) => row(`height:${height}px;line-height:${height}px;font-size:0;background:${color}`, '&nbsp;')).join('');
const small = (html) => `<p style="margin:0 0 6px;${SANS}font-size:13px;line-height:1.6;color:${GREY}">${html}</p>`;
const link = (href, label) => `<a href="${href}" style="color:${GREY}">${label}</a>`;

function layout({ title, preview, kicker, rows, footer }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escape(title)}</title></head><body style="margin:0;padding:0;background:${CREAM}"><div style="display:none;max-height:0;overflow:hidden">${escape(preview)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM}"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left">${stripes}${row('padding:22px 24px 0', picture('/newsletter/logo.png', 'Big Sox Studios', 180))}${row('padding:26px 24px 8px', `<p style="margin:0;${SANS}font-size:13px;font-weight:bold;color:${RUST}">${escape(kicker)}</p>`)}${rows}${row('padding:24px', footer)}${stripes}</table></td></tr></table></body></html>`;
}
const leave = `You signed up for The Sock Drawer at bigsoxstudios.com. ${link(UNSUBSCRIBE, 'Unsubscribe')} any time. No hard feelings, just one less sock.`;
const leaveText = `You signed up for The Sock Drawer at bigsoxstudios.com.\nUnsubscribe any time: ${UNSUBSCRIBE}`;

/** @param {any} issue */
export function issueEmail({ id, number, title, summary, story, picture: image, button: action, socks = [] }) {
  const online = `${SITE}/newsletter/${id}/`;
  const rows = row('padding:0 24px', heading(title)) +
    (image ? row('padding:0 24px', picture(image.src, image.alt, 552, 'width:100%;max-width:552px;height:auto;border-radius:14px')) : '') +
    row('padding:20px 24px 28px', story.map(paragraph).join('') + button(action)) +
    (socks.length ? row('padding:26px 24px 24px;background:#ffffff', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td><h2 style="margin:0;${SERIF}font-size:27px;color:${INK}">Loose socks</h2></td><td align="right" width="74">${picture('/newsletter/wave.png', '', 74)}</td></tr></table>${socks.map(({ lead, text }) => `<p style="margin:14px 0 0;${SANS}font-size:16px;line-height:1.5;color:${INK}"><strong>${escape(lead)}</strong> ${escape(text)}</p>`).join('')}`) : '');
  return {
    id, subject: title,
    html: layout({ title, preview: summary, kicker: `The Sock Drawer, issue ${number}`, rows, footer: small(link(online, 'Read this issue on the site')) + small(leave) }),
    text: [`THE SOCK DRAWER, ISSUE ${number}`, title, ...story, `${action.label}: ${action.href}`, ...(socks.length ? ['LOOSE SOCKS', ...socks.map(({ lead, text }) => `- ${lead} ${text}`)] : []), `Read this issue on the site: ${online}`, leaveText].join('\n\n')
  };
}

const HOME = { label: 'Look around the studio', href: `${SITE}/` };
/** @param {any} note */
export function quietEmail({ id, title, story }) {
  const rows = row('padding:0 24px', heading(title) + story.map(paragraph).join('') + button(HOME)) + row('padding:26px 24px 0', picture('/newsletter/mascot.png', 'The studio’s sock mascot', 170, 'margin:0 auto'));
  return { id, subject: title, html: layout({ title, preview: story[0], kicker: 'The Sock Drawer, a quiet week', rows, footer: small(leave) }), text: ['THE SOCK DRAWER, A QUIET WEEK', title, ...story, `${HOME.label}: ${HOME.href}`, leaveText].join('\n\n') };
}

export function confirmationContent(href) {
  const title = 'One last step.';
  const why = 'Someone, hopefully you, asked to get The Sock Drawer, a short weekly email from Big Sox Studios.';
  const ignore = 'The link works for 48 hours. If this wasn’t you, ignore this email and you won’t hear from us again.';
  return {
    subject: 'One last step to open The Sock Drawer',
    html: layout({ title, preview: 'Press the button to confirm your email address.', kicker: 'The Sock Drawer', rows: row('padding:0 24px 12px', heading(title) + paragraph(why) + button({ label: 'Open the drawer', href })), footer: small(ignore) }),
    text: `${why}\n\nConfirm here:\n${href}\n\n${ignore}`
  };
}

// A fingerprint of the exact email. The site and the private Worker must arrive at the same one.
/** @param {any} email */
export async function emailDigest({ id, subject, html, text }) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([id, subject, html, text])));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// The last check before anything is sent. The site build runs it too, so an issue that
// could not be sent on Thursday stops the build on Monday instead.
/** @param {any} issue */
export function canSend(issue) {
  const good = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  return Boolean(issue) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(issue.id ?? '') && good(issue.subject, 150) && !/[\r\n]|\{\{/.test(issue.subject) &&
    [issue.html, issue.text].every((body) => good(body, 90000) && body.split(UNSUBSCRIBE).length === 2 && !body.replace(UNSUBSCRIBE, '').includes('{{')) && !/<script/i.test(issue.html);
}
