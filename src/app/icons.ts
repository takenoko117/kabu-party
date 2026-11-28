/**
 * UI のアイコン（インラインの SVG）。絵文字は使わない（端末で見た目が変わるため）。
 * 太い縁取り（--ink）とぽってりした形で、かぶくんの世界に合わせる。
 */
const S = (body: string, vb = '0 0 48 48'): string =>
  `<svg viewBox="${vb}" aria-hidden="true" fill="none" stroke="#1d2546" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;

export const ICONS = {
  heart: S('<path d="M24 41C10 32 5 24 7 16c2-7 11-9 17-2 6-7 15-5 17 2 2 8-3 16-17 25z" fill="#ff5a7a"/><ellipse cx="15" cy="17" rx="3" ry="2" fill="#fff" stroke="none" opacity=".7" transform="rotate(-30 15 17)"/>'),
  heartEmpty: S('<path d="M24 41C10 32 5 24 7 16c2-7 11-9 17-2 6-7 15-5 17 2 2 8-3 16-17 25z" fill="#dfe3ee"/>'),
  rocket: S('<path d="M24 5c7 6 9 15 7 25H17c-2-10 0-19 7-25z" fill="#fff"/><path d="M17 30l-6 7 7-1M31 30l6 7-7-1" fill="#4dabf7"/><circle cx="24" cy="18" r="4" fill="#4dabf7"/><path d="M20 34c1 4 2 6 4 9 2-3 3-5 4-9z" fill="#ffa94d"/><path d="M19 9h10" stroke="#ff6b6b"/>'),
  clock: S('<circle cx="24" cy="26" r="16" fill="#fff"/><path d="M24 16v10l7 5" /><path d="M19 5h10M24 5v5"/>'),
  people: S('<circle cx="17" cy="17" r="7" fill="#fff"/><circle cx="32" cy="19" r="6" fill="#ffd43b"/><path d="M5 40c1-8 6-12 12-12s11 4 12 12z" fill="#fff"/><path d="M24 40c1-7 4-11 9-11s9 4 10 11z" fill="#ffd43b"/>'),
  pause: S('<rect x="12" y="10" width="8" height="28" rx="2" fill="#fff"/><rect x="28" y="10" width="8" height="28" rx="2" fill="#fff"/>'),
  jump: S('<path d="M24 8l13 15h-8v14H19V23h-8z" fill="#fff"/>'),
  punch: S('<path d="M10 20c0-4 3-7 7-7h14c5 0 8 4 8 9v4c0 6-4 10-10 10H19c-5 0-9-4-9-9z" fill="#ffd2a8"/><path d="M18 13v9M25 13v9M32 14v8M10 25h9"/>'),
  dash: S('<path d="M8 16h14M4 24h16M8 32h14"/><path d="M26 12l14 12-14 12z" fill="#fff"/>'),
  sound: S('<path d="M8 19h7l10-8v26l-10-8H8z" fill="#fff"/><path d="M31 18c3 3 3 9 0 12M35 13c6 6 6 16 0 22"/>'),
  back: S('<path d="M28 10L14 24l14 14" />'),
  play: S('<path d="M16 9l23 15-23 15z" fill="#fff"/>'),
  crown: S('<path d="M7 36l-2-22 11 9 8-13 8 13 11-9-2 22z" fill="#ffd43b"/><circle cx="24" cy="29" r="3" fill="#ff6b6b"/>'),
  eye: S('<path d="M4 24c5-9 12-13 20-13s15 4 20 13c-5 9-12 13-20 13S9 33 4 24z" fill="#fff"/><circle cx="24" cy="24" r="6" fill="#1d2546"/>'),
  ff: S('<path d="M6 12l16 12-16 12zM24 12l16 12-16 12z" fill="#fff"/>'),
  lock: S('<rect x="10" y="21" width="28" height="20" rx="4" fill="#fff"/><path d="M16 21v-6a8 8 0 0116 0v6"/>'),
  chain: S('<rect x="5" y="17" width="16" height="12" rx="6" fill="#fff"/><rect x="27" y="17" width="16" height="12" rx="6" fill="#fff"/><path d="M17 23h14"/>'),
  minus: S('<path d="M12 24h24"/>'),
  plus: S('<path d="M12 24h24M24 12v24"/>'),
} as const;

export type IconName = keyof typeof ICONS;
