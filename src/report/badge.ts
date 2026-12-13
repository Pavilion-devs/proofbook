// "Measured by Proofbook" badge: a flat two-part SVG a README can embed.
// Width is estimated from character counts so it needs no font metrics.

export type BadgeTone = "win" | "hurt" | "neutral";

const TONES: Record<BadgeTone, string> = { win: "#157A4C", hurt: "#B3261E", neutral: "#4A4842" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textWidth = (s: string) => Math.round(s.length * 6.6 + 16);

export function badgeSvg(o: { label: string; message: string; tone: BadgeTone }): string {
  const lw = textWidth(o.label), mw = textWidth(o.message), w = lw + mw;
  const title = esc(`${o.label}: ${o.message}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="22" viewBox="0 0 ${w} 22" role="img" aria-label="${title}">` +
    `<title>${title}</title>` +
    `<rect width="${w}" height="22" rx="4" fill="#141413"/>` +
    `<rect x="${lw}" width="${mw}" height="22" rx="4" fill="${TONES[o.tone]}"/><rect x="${lw}" width="4" height="22" fill="${TONES[o.tone]}"/>` +
    `<g fill="#FFFFFF" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11">` +
    `<text x="8" y="15">${esc(o.label)}</text><text x="${lw + 8}" y="15">${esc(o.message)}</text></g></svg>`;
}
