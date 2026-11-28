/** 設定の保存（この端末のブラウザだけ。保存できなくても遊べる） */
export interface Settings {
  music: number;
  sfx: number;
  sensitivity: number;
  cpuCount: number;
  /** 鬼ごっこのステージ */
  stage: 'town' | 'station';
  /** オンラインのなまえと合言葉 */
  playerName: string;
  roomName: string;
}

const KEY = 'kabu-party.settings';
const DEFAULTS: Settings = { music: 0.6, sfx: 0.8, sensitivity: 1, cpuCount: 3, stage: 'town', playerName: '', roomName: '' };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const s = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULTS, ...s };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できない環境（プライベートブラウズなど）
  }
}
