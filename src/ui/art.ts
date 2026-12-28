// Pictures drawn for the game: the crown, the dice, the tokens on their glowing ring, and the dice friend.
import { DEFS, tokenSvg } from './boardSvg';

const GOLD = `<linearGradient id="gold" x2="0" y2="1"><stop offset="0" stop-color="#fff3a0"/><stop offset=".45" stop-color="#ffc21f"/><stop offset="1" stop-color="#e07a00"/></linearGradient>`;
const pips = (at: [number, number][]) => at.map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".105"/>`).join('');
const FIVE: [number, number][] = [[0.24, 0.24], [0.76, 0.24], [0.5, 0.5], [0.24, 0.76], [0.76, 0.76]];

/** A dice seen from a corner, about 104 wide and 120 high, centred on 0,0. */
const dice = `<g stroke="#fff" stroke-width="13" stroke-linejoin="round"><path d="M0 -52 46 -27 0 -2 -46 -27Z" fill="#fff"/><path d="M-46 -27 0 -2V52L-46 27Z" fill="#e4e8f8" stroke="#e4e8f8"/><path d="M46 -27 0 -2V52L46 27Z" fill="#c3cbea" stroke="#c3cbea"/><path d="M0 -52 46 -27 0 -2 -46 -27Z" fill="#fff"/></g>
<g fill="#141a4d"><g transform="matrix(49 27 -49 27 0 -56)">${pips(FIVE)}</g><g transform="matrix(49 27 0 57 -50 -28)">${pips([[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]])}</g><g transform="matrix(49 -27 0 57 1 -1)">${pips([[0.28, 0.24], [0.28, 0.5], [0.28, 0.76], [0.72, 0.24], [0.72, 0.5], [0.72, 0.76]])}</g></g>`;

const crown = `<path d="M8 58 2 20 27 36 50 4 73 36 98 20 92 58Z" fill="url(#gold)" stroke="#b45c00" stroke-width="3" stroke-linejoin="round"/><path d="M9 58H91V68Q50 76 9 68Z" fill="url(#gold)" stroke="#b45c00" stroke-width="3" stroke-linejoin="round"/>
<g fill="#ffe27a" stroke="#b45c00" stroke-width="2.5"><circle cx="50" cy="6" r="5.5"/><circle cx="4" cy="20" r="4.5"/><circle cx="96" cy="20" r="4.5"/></g><g><circle cx="50" cy="50" r="5" fill="#e2263b"/><circle cx="29" cy="52" r="3.6" fill="#1f74e0"/><circle cx="71" cy="52" r="3.6" fill="#12a150"/></g>`;

export const crownSvg = () => `<svg class="crown" viewBox="-3 -3 106 80" aria-hidden="true"><defs>${GOLD}</defs>${crown}</svg>`;

/** Four tokens and a dice on a glowing ring. */
export const heroSvg = () => {
  const token = (seat: number, x: number, y: number, s: number) => `<g transform="translate(${x} ${y}) scale(${s})" class="art-token">${tokenSvg(seat)}</g>`;
  return `<svg class="hero-art" viewBox="0 0 400 160" aria-hidden="true">${DEFS}<defs><radialGradient id="glow"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<ellipse cx="200" cy="112" rx="198" ry="46" fill="url(#glow)"/><ellipse cx="200" cy="116" rx="176" ry="33" fill="none" stroke="#ffd76a" stroke-width="3"/><ellipse cx="200" cy="116" rx="184" ry="37" fill="none" stroke="#ffc21f" stroke-width="2" opacity=".7"/>
${token(0, 62, 98, 78)}${token(2, 338, 98, 78)}${token(1, 116, 116, 70)}${token(3, 284, 116, 70)}<g transform="translate(200 78) scale(1.08)">${dice}</g></svg>`;
};

/** The cheerful dice in the waiting room. */
export const friendSvg = () => `<svg class="friend" viewBox="0 0 260 190" aria-hidden="true"><defs><linearGradient id="fr" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfd6f5"/></linearGradient></defs>
<g fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"><path d="M78 92Q52 96 44 66"/><path d="M182 92Q208 96 216 66"/></g>
<g fill="#fff" stroke="#c5cdf0" stroke-width="2"><circle cx="43" cy="58" r="15"/><circle cx="217" cy="58" r="15"/><rect x="38" y="30" width="11" height="26" rx="5.5"/><rect x="211" y="30" width="11" height="26" rx="5.5"/></g>
<rect x="76" y="22" width="108" height="112" rx="26" fill="url(#fr)" stroke="#aeb9ea" stroke-width="3" transform="rotate(-4 130 78)"/>
<g fill="#141a4d"><ellipse cx="110" cy="66" rx="8" ry="11"/><ellipse cx="150" cy="63" rx="8" ry="11"/></g><g fill="#fff"><circle cx="113" cy="62" r="3"/><circle cx="153" cy="59" r="3"/></g>
<path d="M108 86Q131 92 154 83Q150 112 132 112Q113 112 108 86Z" fill="#7a1020"/><path d="M118 104Q131 94 145 102Q140 112 132 112Q124 112 118 104Z" fill="#ff6b7d"/>
<g fill="#ff9db0" opacity=".85"><ellipse cx="95" cy="84" rx="9" ry="6"/><ellipse cx="167" cy="79" rx="9" ry="6"/></g>
<path d="M22 140 50 132V166L22 178 32 158Z" fill="#4a14b0"/><path d="M238 140 210 132V166L238 178 228 158Z" fill="#4a14b0"/><path d="M42 126Q130 146 218 126V164Q130 184 42 164Z" fill="#7a2cf0" stroke="#a873ff" stroke-width="2"/>
<path id="fp" d="M50 159Q130 176 210 159" fill="none"/><text fill="#ffe14d" font-size="23" font-weight="800" text-anchor="middle"><textPath href="#fp" startOffset="50%">Ludo Royale!</textPath></text>
<g fill="#ffcf33"><path d="M70 12l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z"/><path d="M196 8l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z"/></g></svg>`;

/** Leaves on both sides of the winner's picture. */
export const laurelSvg = () => {
  const side = Array.from({ length: 7 }, (_, i) => { const a = (200 - i * 21) * Math.PI / 180; return `<ellipse cx="${(100 + 74 * Math.cos(a)).toFixed(1)}" cy="${(72 + 74 * Math.sin(a)).toFixed(1)}" rx="15" ry="7" transform="rotate(${200 - i * 21 + 62} ${(100 + 74 * Math.cos(a)).toFixed(1)} ${(72 + 74 * Math.sin(a)).toFixed(1)})"/>`; }).join('');
  return `<svg class="laurel" viewBox="0 0 200 160" aria-hidden="true"><defs>${GOLD}</defs><g fill="url(#gold)" stroke="#b45c00" stroke-width="1.5">${side}<g transform="translate(200 0) scale(-1 1)">${side}</g></g></svg>`;
};
