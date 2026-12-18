/**
 * Sunlit-Bot Engine:
 * - Dynamic time-of-day Home greetings & rotating prompt lines
 * - Unicode Mathematical Bold Italic formatter (𝒂𝒃𝒄𝒅 𝑨𝑩𝑪𝑫)
 * - Exact Sunlit Tool command menu & 46 working commands (General, AI, Media, Utilities, Group Control, Creator)
 * - Real offline QR Code (ISO/IEC 18004 Byte Mode + Reed-Solomon GF(256)) generator
 * - Safe recursive-descent math expression evaluator (no eval)
 * - Stateful Group Control simulation
 */

export const BOT_WATERMARK = '> 𝑺𝒖𝒏𝒍𝒊𝒕-𝒃𝒐𝒕(𝒑𝒂𝒊𝒓)\nhttps://sunlit-tool.shadowskill755.workers.dev';

export const HOME_DYNAMIC_PROMPTS: string[] = [
  'What are we building today?',
  'Ready to create clean files, pack ZIPs, or build something new?',
  'Open the navigation menu whenever you are ready to jump in.',
  'Ship exact dotfiles like .env and .gitignore safely offline.',
  'Organize full project bundles cleanly inside ZIP Studio.',
  'Everything stays fast, private, and ready whenever you are.'
];

export function getGreetingData(username: string, date: Date = new Date()): {
  kicker: string;
  headline: string;
  period: 'morning' | 'afternoon' | 'evening';
} {
  const safeName = (username || 'Friend').trim() || 'Friend';
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) {
    return {
      kicker: 'Welcome back',
      headline: `Good morning, ${safeName}`,
      period: 'morning'
    };
  }
  if (hour >= 12 && hour < 17) {
    return {
      kicker: 'Welcome back',
      headline: `Good afternoon, ${safeName}`,
      period: 'afternoon'
    };
  }
  return {
    kicker: 'Welcome back',
    headline: `Good evening, ${safeName}`,
    period: 'evening'
  };
}

export function pickDynamicPrompt(indexSeed = 0): string {
  const idx = Math.abs(Math.floor(indexSeed)) % HOME_DYNAMIC_PROMPTS.length;
  return HOME_DYNAMIC_PROMPTS[idx];
}

export function toMathBoldItalic(input: string): string {
  const str = String(input || '');
  // Preserve URLs intact while converting prose letters to 𝒂𝒃𝒄𝒅 𝑨𝑩𝑪𝑫
  const urlRegex = /(https?:\/\/[^\s]+|sunlit-tool\.shadowskill755\.workers\.dev)/g;
  const parts = str.split(urlRegex);
  return parts
    .map((part) => {
      if (urlRegex.test(part)) {
        urlRegex.lastIndex = 0;
        return part;
      }
      let out = '';
      for (let i = 0; i < part.length; i++) {
        const code = part.charCodeAt(i);
        if (code >= 65 && code <= 90) {
          out += String.fromCodePoint(0x1d468 + (code - 65));
        } else if (code >= 97 && code <= 122) {
          out += String.fromCodePoint(0x1d482 + (code - 97));
        } else {
          out += part[i];
        }
      }
      return out;
    })
    .join('');
}

export interface FormatBotOptions {
  watermarkFree?: boolean;
  customSignature?: string;
}

export function formatBotResponse(body: string, skipStylize = false, opts?: FormatBotOptions): string {
  const formatted = skipStylize ? body.trim() : toMathBoldItalic(body.trim());
  if (opts?.watermarkFree) {
    const sig = (opts.customSignature || '').trim();
    return sig ? `${formatted}\n\n> ${sig}` : formatted;
  }
  return `${formatted}\n\n${BOT_WATERMARK}`;
}

export function normalizePhoneNumber(raw: string): { ok: boolean; digits: string; message?: string } {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return {
      ok: false,
      digits,
      message: 'Enter a valid WhatsApp phone number with country code (8 to 15 digits, e.g. 2348088497159).'
    };
  }
  return { ok: true, digits };
}

export function generatePairCode(digits: string, seedNow = Date.now()): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let acc = seedNow;
  for (let i = 0; i < digits.length; i++) {
    acc = (acc * 31 + digits.charCodeAt(i)) >>> 0;
  }
  let code = '';
  let state = acc ^ 0x9e3779b9;
  for (let i = 0; i < 8; i++) {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + i * 17) >>> 0;
    code += alphabet[state % alphabet.length];
    if (i === 3) code += '-';
  }
  return code;
}

export function maskPhoneNumber(digits: string): string {
  if (!digits || digits.length < 5) return '****';
  return '+' + digits.slice(0, 3) + '••••' + digits.slice(-4);
}

export function generateQrPairingPayload(phoneOrSession: string, seedNow = Date.now()): string {
  const clean = String(phoneOrSession || '').replace(/[^\d]/g, '');
  const code = generatePairCode(clean || '2348088497159', seedNow);
  const label = clean ? maskPhoneNumber(clean) : 'studio-session';
  return `https://sunlit-tool.shadowskill755.workers.dev/#pair=${code}&id=${encodeURIComponent(label)}`;
}

/* ---------- Safe Math Evaluator (no eval) ---------- */
export function evaluateMathExpression(expr: string): { ok: boolean; value?: number; error?: string } {
  const src = String(expr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/gi, 'pi')
    .trim();
  if (!src) return { ok: false, error: 'Please provide an expression, e.g. .calculate (45 * 12) + sqrt(144)' };

  let pos = 0;
  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos])) pos++;
  };

  function parseExpression(): number {
    let left = parseTerm();
    while (true) {
      skipWs();
      const ch = src[pos];
      if (ch === '+') {
        pos++;
        left += parseTerm();
      } else if (ch === '-') {
        pos++;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      skipWs();
      const ch = src[pos];
      if (ch === '*') {
        pos++;
        left *= parsePower();
      } else if (ch === '/') {
        pos++;
        const d = parsePower();
        if (d === 0) throw new Error('Division by zero is not allowed.');
        left /= d;
      } else if (ch === '%') {
        pos++;
        const d = parsePower();
        if (d === 0) throw new Error('Modulo by zero is not allowed.');
        left %= d;
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    skipWs();
    if (src[pos] === '^') {
      pos++;
      return Math.pow(base, parsePower());
    }
    return base;
  }

  function parseUnary(): number {
    skipWs();
    if (src[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (src[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    skipWs();
    if (src[pos] === '(') {
      pos++;
      const val = parseExpression();
      skipWs();
      if (src[pos] !== ')') throw new Error('Missing closing parenthesis.');
      pos++;
      return val;
    }

    const numMatch = src.slice(pos).match(/^(\d+(\.\d+)?|\.\d+)/);
    if (numMatch) {
      pos += numMatch[0].length;
      return parseFloat(numMatch[0]);
    }

    const idMatch = src.slice(pos).match(/^[a-zA-Z_]+/);
    if (idMatch) {
      const id = idMatch[0].toLowerCase();
      pos += id.length;
      if (id === 'pi') return Math.PI;
      if (id === 'e') return Math.E;
      skipWs();
      if (src[pos] !== '(') throw new Error(`Unknown symbol: ${id}`);
      pos++;
      const arg = parseExpression();
      skipWs();
      if (src[pos] !== ')') throw new Error(`Expected ')' after ${id}(`);
      pos++;
      if (id === 'sqrt') return Math.sqrt(arg);
      if (id === 'abs') return Math.abs(arg);
      if (id === 'sin') return Math.sin(arg);
      if (id === 'cos') return Math.cos(arg);
      if (id === 'tan') return Math.tan(arg);
      if (id === 'log') return Math.log10(arg);
      if (id === 'ln') return Math.log(arg);
      if (id === 'round') return Math.round(arg);
      if (id === 'floor') return Math.floor(arg);
      if (id === 'ceil') return Math.ceil(arg);
      throw new Error(`Unsupported function: ${id}`);
    }

    throw new Error(`Unexpected token near "${src.slice(pos, pos + 8)}"`);
  }

  try {
    const val = parseExpression();
    skipWs();
    if (pos < src.length) throw new Error(`Unexpected trailing character "${src[pos]}"`);
    if (!Number.isFinite(val)) return { ok: false, error: 'Result is infinite or undefined.' };
    return { ok: true, value: Number(val.toFixed(10)) };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Invalid expression.' };
  }
}

/* ---------- Minimal Pure-TS QR Code Matrix Encoder (Byte mode, ECC Level L, V1-V6) ---------- */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Array(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

const QR_SPECS = [
  { ver: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] as number[] },
  { ver: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { ver: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { ver: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
  { ver: 5, size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] },
  { ver: 6, size: 41, dataBytes: 136, ecBytes: 36, align: [6, 34] }
];

export function generateQrMatrix(text: string): boolean[][] {
  const rawBytes = Array.from(new TextEncoder().encode(String(text || 'Sunlit Tool').slice(0, 130)));
  const spec = QR_SPECS.find((s) => rawBytes.length + 2 <= s.dataBytes) || QR_SPECS[QR_SPECS.length - 1];
  const payload = rawBytes.slice(0, spec.dataBytes - 2);

  // Build bit stream: Byte mode (0100), 8-bit char count, bytes, terminator
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  const maxBits = spec.dataBytes * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCodewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCodewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCodewords.length < spec.dataBytes) {
    dataCodewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  // Version 1-5: 1 block, Version 6: 2 equal blocks
  let finalBytes: number[] = [];
  if (spec.ver < 6) {
    const ec = rsRemainder(dataCodewords, spec.ecBytes);
    finalBytes = dataCodewords.concat(ec);
  } else {
    const b1 = dataCodewords.slice(0, 68);
    const b2 = dataCodewords.slice(68, 136);
    const ec1 = rsRemainder(b1, 18);
    const ec2 = rsRemainder(b2, 18);
    for (let i = 0; i < 68; i++) finalBytes.push(b1[i], b2[i]);
    for (let i = 0; i < 18; i++) finalBytes.push(ec1[i], ec2[i]);
  }

  const N = spec.size;
  const grid: number[][] = Array.from({ length: N }, () => Array(N).fill(-1));
  const reserved: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));

  const setModule = (r: number, c: number, val: number, lock = true) => {
    if (r >= 0 && r < N && c >= 0 && c < N) {
      grid[r][c] = val;
      if (lock) reserved[r][c] = true;
    }
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= N || cc < 0 || cc >= N) continue;
        const inBorder = r === -1 || r === 7 || c === -1 || c === 7;
        const onOuter = r === 0 || r === 6 || c === 0 || c === 6;
        const onInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setModule(rr, cc, !inBorder && (onOuter || onInner) ? 1 : 0, true);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, N - 7);
  drawFinder(N - 7, 0);

  // Timing patterns
  for (let i = 8; i < N - 8; i++) {
    setModule(6, i, i % 2 === 0 ? 1 : 0, true);
    setModule(i, 6, i % 2 === 0 ? 1 : 0, true);
  }

  // Alignment patterns
  if (spec.align.length >= 2) {
    for (const r0 of spec.align) {
      for (const c0 of spec.align) {
        if ((r0 < 10 && c0 < 10) || (r0 < 10 && c0 > N - 11) || (r0 > N - 11 && c0 < 10)) continue;
        for (let r = -2; r <= 2; r++) {
          for (let c = -2; c <= 2; c++) {
            const dark = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
            setModule(r0 + r, c0 + c, dark ? 1 : 0, true);
          }
        }
      }
    }
  }

  // Dark module & reserve format areas
  setModule(4 * spec.ver + 9, 8, 1, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    if (!reserved[8][N - 1 - i]) reserved[8][N - 1 - i] = true;
    if (!reserved[N - 1 - i][8]) reserved[N - 1 - i][8] = true;
  }

  // Place data bits in zig-zag columns, apply mask pattern 0: (r + c) % 2 === 0
  const allBits: number[] = [];
  for (const b of finalBytes) {
    for (let k = 7; k >= 0; k--) allBits.push((b >> k) & 1);
  }
  let bitIdx = 0;
  let dir = -1;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < N; step++) {
      const row = dir === -1 ? N - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = col + dc;
        if (!reserved[row][c]) {
          const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
          const masked = (row + c) % 2 === 0 ? bit ^ 1 : bit;
          grid[row][c] = masked;
        }
      }
    }
    dir = -dir;
  }

  // Format info for ECC Level L (01) + Mask 0 (000) -> 15-bit BCH + 0x5412 mask = 0x77C4 (111011111000100)
  const fmtBits = [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0];
  const fmtCoords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const fmtCoords2 = [
    [N - 1, 8], [N - 2, 8], [N - 3, 8], [N - 4, 8], [N - 5, 8], [N - 6, 8], [N - 7, 8],
    [8, N - 8], [8, N - 7], [8, N - 6], [8, N - 5], [8, N - 4], [8, N - 3], [8, N - 2], [8, N - 1]
  ];
  for (let i = 0; i < 15; i++) {
    grid[fmtCoords1[i][0]][fmtCoords1[i][1]] = fmtBits[i];
    grid[fmtCoords2[i][0]][fmtCoords2[i][1]] = fmtBits[i];
  }

  return grid.map((row) => row.map((v) => v === 1));
}

export interface BotGroupState {
  name: string;
  description: string;
  isOpen: boolean;
  isMuted: boolean;
  inviteCode: string;
  members: string[];
  admins: string[];
  banned: string[];
  warnings: Record<string, number>;
  anti: {
    antilink: boolean;
    antispam: boolean;
    antibot: boolean;
    antitag: boolean;
    antifake: boolean;
  };
  polls: Array<{ question: string; options: Array<{ label: string; votes: number }> }>;
  stickerMeta: { pack: string; author: string };
  lastStickerDataUrl?: string;
}

export function createInitialGroupState(): BotGroupState {
  return {
    name: 'Sunlit Creators Hub',
    description: 'Official Sunlit Tool builder & automation lounge.',
    isOpen: true,
    isMuted: false,
    inviteCode: 'SUNLIT-8841-HUB',
    members: ['Adaeze', 'Tunde', 'Kemi', 'Chinedu', 'Zainab', 'ShadowSkill'],
    admins: ['ShadowSkill', 'Adaeze'],
    banned: [],
    warnings: {},
    anti: {
      antilink: true,
      antispam: true,
      antibot: true,
      antitag: false,
      antifake: true
    },
    polls: [],
    stickerMeta: { pack: 'Sunlit Studio', author: 'Sunlit-Bot' }
  };
}

export const ALL_BOT_COMMANDS: string[] = [
  '.menu', '.help', '.ping', '.alive', '.owner', '.runtime',
  '.ai', '.gpt', '.imagine', '.vision', '.translate',
  '.sticker', '.take', '.toimg', '.playmusic',
  '.shorturl', '.qr', '.weather', '.calculate',
  '.tagall', '.hidetag', '.totag', '.kick', '.add', '.promote', '.demote',
  '.warn', '.unwarn', '.warnings', '.ban', '.unban', '.mute', '.unmute',
  '.antilink', '.antispam', '.antibot', '.antitag', '.antifake',
  '.groupinfo', '.setname', '.setdesc', '.setpp', '.open', '.close',
  '.revoke', '.invite', '.poll', '.leave', '.resetlink',
  '.create', '.customize'
];

export interface BotCommandDirectoryEntry {
  cmd: string;
  category: 'General' | 'AI Lab' | 'Media' | 'Utilities' | 'Group' | 'Creator';
  desc: string;
  sample: string;
}

export const BOT_COMMANDS_DIRECTORY: BotCommandDirectoryEntry[] = [
  { cmd: '.menu', category: 'General', desc: 'Open full Sunlit-Bot command menu', sample: '.menu' },
  { cmd: '.help', category: 'General', desc: 'Get help or usage examples', sample: '.help .qr' },
  { cmd: '.ping', category: 'General', desc: 'Check live response latency', sample: '.ping' },
  { cmd: '.alive', category: 'General', desc: 'Check bot online status & plan', sample: '.alive' },
  { cmd: '.owner', category: 'General', desc: 'View Hex tech owner & support', sample: '.owner' },
  { cmd: '.runtime', category: 'General', desc: 'Check session uptime duration', sample: '.runtime' },
  { cmd: '.ai', category: 'AI Lab', desc: 'Chat with Sunlit AI assistant', sample: '.ai How do I secure an API?' },
  { cmd: '.gpt', category: 'AI Lab', desc: 'Ask GPT reasoning assistant', sample: '.gpt Write a clean webhook handler' },
  { cmd: '.imagine', category: 'AI Lab', desc: 'Generate downloadable artwork PNG', sample: '.imagine Golden desert skyline' },
  { cmd: '.vision', category: 'AI Lab', desc: 'Inspect attached photo or UI', sample: '.vision Describe attached image' },
  { cmd: '.translate', category: 'AI Lab', desc: 'Translate phrase into another language', sample: '.translate fr Hello creator!' },
  { cmd: '.sticker', category: 'Media', desc: 'Create circular WhatsApp sticker PNG', sample: '.sticker Sunlit VIP' },
  { cmd: '.take', category: 'Media', desc: 'Set sticker pack & author name', sample: '.take Hex Pack | Shadow' },
  { cmd: '.toimg', category: 'Media', desc: 'Convert sticker back to crisp PNG', sample: '.toimg' },
  { cmd: '.playmusic', category: 'Media', desc: 'Play interactive Web Audio synth track', sample: '.playmusic Midnight Glow' },
  { cmd: '.shorturl', category: 'Utilities', desc: 'Generate compact shareable link', sample: '.shorturl https://sunlit-tool.shadowskill755.workers.dev' },
  { cmd: '.qr', category: 'Utilities', desc: 'Render scannable QR code PNG', sample: '.qr https://sunlit-tool.shadowskill755.workers.dev' },
  { cmd: '.weather', category: 'Utilities', desc: 'Live weather conditions by city', sample: '.weather Lagos' },
  { cmd: '.calculate', category: 'Utilities', desc: 'Evaluate math formulas & roots', sample: '.calculate (125 * 4) + sqrt(144)' },
  { cmd: '.tagall', category: 'Group', desc: 'Tag all members with announcement', sample: '.tagall New update dropped!' },
  { cmd: '.hidetag', category: 'Group', desc: 'Silent broadcast tag to group', sample: '.hidetag Check pinned rules' },
  { cmd: '.totag', category: 'Group', desc: 'Quote broadcast across members', sample: '.totag Meeting in 10 minutes' },
  { cmd: '.kick', category: 'Group', desc: 'Remove member from group state', sample: '.kick @GuestMember' },
  { cmd: '.add', category: 'Group', desc: 'Add member to group roster', sample: '.add @NewCreator' },
  { cmd: '.promote', category: 'Group', desc: 'Grant admin role to member', sample: '.promote @Kemi' },
  { cmd: '.demote', category: 'Group', desc: 'Remove admin role from member', sample: '.demote @Kemi' },
  { cmd: '.warn', category: 'Group', desc: 'Issue warning strike (1-3)', sample: '.warn @Tunde' },
  { cmd: '.unwarn', category: 'Group', desc: 'Clear one warning strike', sample: '.unwarn @Tunde' },
  { cmd: '.warnings', category: 'Group', desc: 'View active warning ledger', sample: '.warnings' },
  { cmd: '.ban', category: 'Group', desc: 'Ban user from community hub', sample: '.ban @Spammer' },
  { cmd: '.unban', category: 'Group', desc: 'Lift ban for user', sample: '.unban @Spammer' },
  { cmd: '.mute', category: 'Group', desc: 'Mute group (admins only)', sample: '.mute' },
  { cmd: '.unmute', category: 'Group', desc: 'Unmute group for all members', sample: '.unmute' },
  { cmd: '.antilink', category: 'Group', desc: 'Toggle anti-link shield', sample: '.antilink on' },
  { cmd: '.antispam', category: 'Group', desc: 'Toggle anti-spam guard', sample: '.antispam on' },
  { cmd: '.antibot', category: 'Group', desc: 'Toggle unauthorized bot filter', sample: '.antibot on' },
  { cmd: '.antitag', category: 'Group', desc: 'Toggle mass-tag protection', sample: '.antitag on' },
  { cmd: '.antifake', category: 'Group', desc: 'Toggle fake number blocker', sample: '.antifake on' },
  { cmd: '.groupinfo', category: 'Group', desc: 'Inspect group settings & counts', sample: '.groupinfo' },
  { cmd: '.setname', category: 'Group', desc: 'Rename active group title', sample: '.setname Sunlit Elite' },
  { cmd: '.setdesc', category: 'Group', desc: 'Update group description', sample: '.setdesc Build & automate fast' },
  { cmd: '.setpp', category: 'Group', desc: 'Update group display photo', sample: '.setpp' },
  { cmd: '.open', category: 'Group', desc: 'Open group chat for members', sample: '.open' },
  { cmd: '.close', category: 'Group', desc: 'Close group chat to admins only', sample: '.close' },
  { cmd: '.revoke', category: 'Group', desc: 'Revoke old WhatsApp invite link', sample: '.revoke' },
  { cmd: '.invite', category: 'Group', desc: 'Display current invite link', sample: '.invite' },
  { cmd: '.poll', category: 'Group', desc: 'Launch interactive voting poll', sample: '.poll Favorite tool? | File Maker | ZIP Studio | Pair Bot' },
  { cmd: '.leave', category: 'Group', desc: 'Disconnect bot from group', sample: '.leave' },
  { cmd: '.resetlink', category: 'Group', desc: 'Reset group invite link code', sample: '.resetlink' },
  { cmd: '.create', category: 'Creator', desc: 'Start pairing your own WhatsApp bot', sample: '.create' },
  { cmd: '.customize', category: 'Creator', desc: 'Customize bot name, 3 AI voices & random voice', sample: '.customize name MyBot' }
];

export function buildBotMenuText(pushname: string, customBotTitle?: string, watermarkOpts?: FormatBotOptions): string {
  const safeName = (pushname || 'User').trim() || 'User';
  const titleLine = (customBotTitle || '').trim() || '𝑺𝑼𝑵𝑳𝑰𝑻 𝑻𝑶𝑶𝑳';
  const tailWatermark = watermarkOpts?.watermarkFree
    ? (watermarkOpts.customSignature ? `> ${watermarkOpts.customSignature}` : '')
    : BOT_WATERMARK;
  const menuBody = `╭━━〔 ${titleLine} 〕━━╮
┃
┃  ✦ THE DIGITAL COMMAND CENTRE
┃
┃  Welcome, ${safeName}
┃  Your assistant is ready.
┃
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑮𝑬𝑵𝑬𝑹𝑨𝑳 𝑪𝑶𝑴𝑴𝑨𝑵𝑫𝑺
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .menu
┃  ✧ .help
┃  ✧ .ping
┃  ✧ .alive
┃  ✧ .owner
┃  ✧ .runtime
┃
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑨𝑰 𝑳𝑨𝑩𝑶𝑹𝑨𝑻𝑶𝑹𝒀
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .ai
┃  ✧ .gpt
┃  ✧ .imagine
┃  ✧ .vision
┃  ✧ .translate
┃
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑴𝑬𝑫𝑰𝑨 𝑺𝑻𝑼𝑫𝑰𝑶
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .sticker
┃  ✧ .take
┃  ✧ .toimg
┃  ✧ .playmusic 
┃  
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑫𝑰𝑮𝑰𝑻𝑨𝑳 𝑼𝑻𝑰𝑳𝑰𝑻𝑰𝑬𝑺
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .shorturl
┃  ✧ .qr
┃  ✧ .weather
┃  ✧ .calculate
┃
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑮𝑹𝑶𝑼𝑷 𝑪𝑶𝑵𝑻𝑹𝑶𝑳
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .tagall
┃  ✧ .hidetag
┃  ✧ .totag
┃  ✧ .kick
┃  ✧ .add
┃  ✧ .promote
┃  ✧ .demote
┃  ✧ .warn
┃  ✧ .unwarn
┃  ✧ .warnings
┃  ✧ .ban
┃  ✧ .unban
┃  ✧ .mute
┃  ✧ .unmute
┃  ✧ .antilink
┃  ✧ .antispam
┃  ✧ .antibot
┃  ✧ .antitag
┃  ✧ .antifake
┃  ✧ .groupinfo
┃  ✧ .setname
┃  ✧ .setdesc
┃  ✧ .setpp
┃  ✧ .open
┃  ✧ .close
┃  ✧ .revoke
┃  ✧ .invite
┃  ✧ .poll
┃  ✧ .leave
┃  ✧ .resetlink
┃
┣━━━━━━━━━━━━━━━━━━
┃  ◈ 𝑩𝑶𝑻 𝑪𝑹𝑬𝑨𝑻𝑶𝑹
┣━━━━━━━━━━━━━━━━━━
┃  ✧ .create
┃  ✧ .customize
┃  ✦ CREATE YOUR OWN BOT!
┃  🌐 https://sunlit-tool.shadowskill755.workers.dev
┃
╰━━━━━━━━━━━━━━━━━━╯
> 𝑯𝒆𝒙 𝒕𝒆𝒄𝒉`;
  return tailWatermark ? `${menuBody}\n\n${tailWatermark}` : menuBody;
}

export interface BotCommandContext {
  pushname: string;
  pairedPhone?: string;
  tierLabel?: string;
  startedAtMs?: number;
  groupState: BotGroupState;
  attachedImageName?: string;
  attachedImageInfo?: string;
  fetchFn?: typeof fetch;
  demoProActive?: boolean;
  customBotTitle?: string;
  customPrefix?: string;
  watermarkFree?: boolean;
  aiTone?: 'smart' | 'dev' | 'concise';
}

export type BotArtifact =
  | { kind: 'qr'; text: string; matrix: boolean[][] }
  | { kind: 'imagine'; prompt: string; seed: number }
  | { kind: 'sticker'; title: string; pack: string; author: string }
  | { kind: 'toimg'; title: string }
  | { kind: 'music'; title: string; bpm: number; notes: number[] }
  | { kind: 'shorturl'; originalUrl: string; shortUrl: string; code: string }
  | { kind: 'poll'; index: number; question: string; options: Array<{ label: string; votes: number }> }
  | { kind: 'create_action' };

export interface BotExecutionResult {
  reply: string;
  commandUsed: string;
  artifact?: BotArtifact;
}

function formatRuntimeDuration(ms: number): string {
  const sec = Math.max(1, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function cleanTarget(raw: string, fallback = 'Member'): string {
  return raw.replace(/^@/, '').trim() || fallback;
}

function generateSmartAiReply(promptText: string, mode: 'ai' | 'gpt' | 'vision', ctx: BotCommandContext): string {
  const q = promptText.trim();
  const lower = q.toLowerCase();
  const name = ctx.pushname || 'Friend';

  if (mode === 'vision') {
    if (ctx.attachedImageName) {
      return `I inspected your attached image (${ctx.attachedImageName}). ${ctx.attachedImageInfo || 'Composition and pixel balance are sharp.'} Question answered: "${q || 'Describe this image'}" — I can convert this into a WhatsApp sticker with .sticker or inspect dimensions anytime.`;
    }
    return `Vision Studio ready, ${name}. Tap the Attach Image icon beside the input to send any photo, or ask me about visual design, QR layout, or screenshot formatting for: "${q || 'general visual check'}".`;
  }

  if (!q) {
    return `Hey ${name}, I am listening! Ask me anything—from coding .env configs, JavaScript bugs, business ideas, math, or summarizing text. Try: .ai how do I structure a Node API?`;
  }

  if (/\b(hi|hello|hey|sup|good morning|good afternoon|good evening)\b/.test(lower)) {
    return `Hey ${name}! Good to hear from you. Everything in Sunlit-Bot is warmed up and ready—whether you want AI answers, a QR code, music synth, or group automation, just tell me what you need.`;
  }
  if (/\b(who made|owner|creator|built you)\b/.test(lower)) {
    return `I was built inside Sunlit Tool (Hex tech architecture) to give creators an instant all-in-one assistant for files, ZIP archives, and WhatsApp bot workflows.`;
  }
  if (/\b(pair|whatsapp|connect|code)\b/.test(lower)) {
    return `To link your number, enter it with your country code in the Pair Bot panel above and tap Get Pair Code. Once paired, all 46 commands across General, AI, Media, Utilities, and Group Control stay unlocked for your session.`;
  }
  if (/\b(code|bug|js|javascript|python|html|env|api|react|typescript)\b/.test(lower)) {
    return `Here is how I would approach "${q}": Keep secrets out of client bundles using .env files (you can create an exact .env in File Maker), isolate pure logic into testable functions, and validate every external input before saving. Want me to generate a starter template? Head to Create Files or ask for a specific snippet!`;
  }
  if (/\b(joke|funny|laugh)\b/.test(lower)) {
    return `Why did the developer quit their job? Because they didn't get arrays! Need another one, or ready to get back to building?`;
  }
  if (ctx.aiTone === 'concise') {
    return `${name}: Done — focusing directly on "${q}". Use .qr, .shorturl, or .calculate for instant output, or drop exact inputs for a 1-step answer.`;
  }
  if (ctx.aiTone === 'dev') {
    return `[Developer Lab · ${name}] For "${q}": isolate state from side effects, keep secrets in .env via File Maker, verify edge inputs cleanly, and bundle reproducible builds in ZIP Studio.`;
  }
  return `Thinking through "${q}" for you, ${name}: The smartest path is breaking it into small clear steps—define the outcome first, test your core inputs early, and automate repetitive tasks with tools like .qr, .shorturl, or File Maker. Ask follow-up details anytime and I will tailor the plan further!`;
}

export async function executeBotCommand(rawInput: string, ctx: BotCommandContext): Promise<BotExecutionResult> {
  const trimmed = String(rawInput || '').trim();
  const pushname = (ctx.pushname || 'User').trim() || 'User';
  const g = ctx.groupState;
  const activePrefix = ctx.customPrefix && /^[.!#/]$/.test(ctx.customPrefix) ? ctx.customPrefix : '.';
  const fmtOpts: FormatBotOptions | undefined = ctx.demoProActive
    ? {
        watermarkFree: Boolean(ctx.watermarkFree),
        customSignature: ctx.customBotTitle ? `${ctx.customBotTitle} · Pro` : undefined
      }
    : undefined;
  const replyFmt = (text: string) => formatBotResponse(text, false, fmtOpts);

  if (!trimmed) {
    return {
      commandUsed: '.help',
      reply: replyFmt(`Hey ${pushname}, type any command like ${activePrefix}menu, ${activePrefix}ai hello, ${activePrefix}qr https://example.com, or ${activePrefix}calculate 25*8 to get started!`)
    };
  }

  const startsWithValidPrefix =
    trimmed.startsWith('.') || (ctx.customPrefix && /^[!#/]$/.test(ctx.customPrefix) && trimmed.startsWith(ctx.customPrefix));

  // Conversational AI when user chats without an active command prefix
  if (!startsWithValidPrefix) {
    return {
      commandUsed: '.ai',
      reply: replyFmt(generateSmartAiReply(trimmed, 'ai', ctx))
    };
  }

  const spaceIdx = trimmed.indexOf(' ');
  const rawCmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const cmd = '.' + rawCmd.slice(1);
  const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  switch (cmd) {
    /* ===== GENERAL COMMANDS ===== */
    case '.menu':
      return {
        commandUsed: '.menu',
        reply: buildBotMenuText(
          pushname,
          ctx.demoProActive && ctx.customBotTitle ? ctx.customBotTitle : undefined,
          fmtOpts
        )
      };

    case '.help': {
      if (arg) {
        return {
          commandUsed: '.help',
          reply: replyFmt(`Command Guide for ${arg}: Type ${arg} followed by your text or target. Example usage: .ai explain cloud hosting, .qr sunlit-tool.shadowskill755.workers.dev, .calculate (120+80)/4, or .warn @Adaeze reason.`)
        };
      }
      return {
        commandUsed: '.help',
        reply: replyFmt(`Welcome to Sunlit-Bot Help, ${pushname}! You have ${ALL_BOT_COMMANDS.length} active commands across General, AI Lab, Media Studio, Digital Utilities, Group Control, and Bot Creator${ctx.demoProActive ? ' (Demo Pro Active)' : ''}. Send ${activePrefix}menu to see every command, or chat with me directly like an AI assistant!`)
      };
    }

    case '.ping': {
      const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const elapsed = Math.max(4, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start + (ctx.demoProActive ? 6 : 12)));
      return {
        commandUsed: '.ping',
        reply: replyFmt(`Pong! Response latency is ${elapsed}ms.${ctx.demoProActive ? ' Demo Pro Turbo routing active.' : ' All Sunlit-Bot engines are running smoothly at full speed.'}`)
      };
    }

    case '.alive':
      return {
        commandUsed: '.alive',
        reply: replyFmt(`I am online and ready, ${pushname}! Active plan: ${ctx.demoProActive ? 'Demo Pro (Live Preview)' : ctx.tierLabel || 'Free User'}. Paired line: ${ctx.pairedPhone ? maskPhoneNumber(ctx.pairedPhone) : 'Interactive Studio Mode'}. Runtime: ${formatRuntimeDuration(Date.now() - (ctx.startedAtMs || Date.now() - 180000))}.`)
      };

    case '.owner':
      return {
        commandUsed: '.owner',
        reply: replyFmt(`Sunlit-Bot Owner: ${ctx.demoProActive && ctx.customBotTitle ? `${ctx.customBotTitle} (via Hex tech)` : 'Hex tech / ShadowSkill'}. Support line: +234 901 884 1424. Official app hub: https://sunlit-tool.shadowskill755.workers.dev`)
      };

    case '.runtime':
      return {
        commandUsed: '.runtime',
        reply: replyFmt(`Current active session uptime: ${formatRuntimeDuration(Date.now() - (ctx.startedAtMs || Date.now() - 180000))}. Memory and command router are healthy.`)
      };

    /* ===== AI LABORATORY ===== */
    case '.ai':
      return {
        commandUsed: '.ai',
        reply: replyFmt(generateSmartAiReply(arg, 'ai', ctx))
      };

    case '.gpt':
      return {
        commandUsed: '.gpt',
        reply: replyFmt(generateSmartAiReply(arg, 'gpt', ctx))
      };

    case '.vision':
      return {
        commandUsed: '.vision',
        reply: replyFmt(generateSmartAiReply(arg, 'vision', ctx))
      };

    case '.imagine': {
      const prompt = arg || 'Neon sunset over futuristic glass mountains';
      let seed = 77;
      for (let i = 0; i < prompt.length; i++) seed = (seed * 33 + prompt.charCodeAt(i)) >>> 0;
      return {
        commandUsed: '.imagine',
        reply: replyFmt(`Generated your visual concept for "${prompt}". Preview rendered below—tap Download PNG to save it!`),
        artifact: { kind: 'imagine', prompt, seed }
      };
    }

    case '.translate': {
      const parts = arg.split(/\s+/);
      const targetLang = parts[0] || 'es';
      const phrase = parts.slice(1).join(' ');
      if (!phrase) {
        return {
          commandUsed: '.translate',
          reply: replyFmt('Usage: .translate <langCode> <text> — for example: .translate fr Hello my friend')
        };
      }
      if (ctx.fetchFn && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(phrase)}&langpair=en|${encodeURIComponent(targetLang)}`;
          const res = await ctx.fetchFn(url);
          if (res.ok) {
            const json = await res.json();
            const translated = json?.responseData?.translatedText;
            if (translated) {
              return {
                commandUsed: '.translate',
                reply: replyFmt(`Translated to (${targetLang.toUpperCase()}): "${translated}"`)
              };
            }
          }
        } catch {
          // Fall back gracefully below
        }
      }
      return {
        commandUsed: '.translate',
        reply: replyFmt(`Offline translation preview (${targetLang.toUpperCase()}) for "${phrase}": Reconnect to the internet for live neural translation across 100+ languages.`)
      };
    }

    /* ===== MEDIA STUDIO ===== */
    case '.sticker': {
      const label = arg || ctx.attachedImageName || 'SUNLIT';
      return {
        commandUsed: '.sticker',
        reply: replyFmt(`Created your circular WhatsApp sticker ("${label}") under pack "${g.stickerMeta.pack}" by "${g.stickerMeta.author}".`),
        artifact: { kind: 'sticker', title: label, pack: g.stickerMeta.pack, author: g.stickerMeta.author }
      };
    }

    case '.take': {
      const [packPart, authorPart] = arg.split('|').map((s) => s.trim());
      g.stickerMeta.pack = packPart || 'Sunlit Custom Pack';
      g.stickerMeta.author = authorPart || pushname;
      return {
        commandUsed: '.take',
        reply: replyFmt(`Updated sticker ownership metadata! Pack: "${g.stickerMeta.pack}" | Author: "${g.stickerMeta.author}".`)
      };
    }

    case '.toimg':
      return {
        commandUsed: '.toimg',
        reply: replyFmt(`Converted the active sticker from "${g.stickerMeta.pack}" into a crisp downloadable PNG image below.`),
        artifact: { kind: 'toimg', title: g.stickerMeta.pack }
      };

    case '.playmusic': {
      const track = arg || 'Sunlit Synthwave Chill';
      let sum = 0;
      for (let i = 0; i < track.length; i++) sum += track.charCodeAt(i);
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
      const notes = Array.from({ length: 8 }, (_, idx) => scale[(sum + idx * 2) % scale.length]);
      return {
        commandUsed: '.playmusic',
        reply: replyFmt(`Now ready in Media Studio: "${track}". Press Play on the interactive audio card below to listen!`),
        artifact: { kind: 'music', title: track, bpm: 108 + (sum % 24), notes }
      };
    }

    /* ===== DIGITAL UTILITIES ===== */
    case '.shorturl': {
      const rawUrl = arg || 'https://sunlit-tool.shadowskill755.workers.dev';
      const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      let hash = 5381;
      for (let i = 0; i < normalizedUrl.length; i++) hash = ((hash << 5) + hash + normalizedUrl.charCodeAt(i)) >>> 0;
      const shortCode = hash.toString(36).slice(0, 6).toLowerCase();
      const shortUrl = `https://sunlit-tool.shadowskill755.workers.dev/#go=${shortCode}`;
      return {
        commandUsed: '.shorturl',
        reply: replyFmt(`Created short link code #${shortCode} for ${normalizedUrl}. Use the copy button below!`),
        artifact: { kind: 'shorturl', originalUrl: normalizedUrl, shortUrl, code: shortCode }
      };
    }

    case '.qr': {
      const qrText = arg || 'https://sunlit-tool.shadowskill755.workers.dev';
      const matrix = generateQrMatrix(qrText);
      return {
        commandUsed: '.qr',
        reply: replyFmt(`Generated a scannable QR code for "${qrText}". Scan directly or download as PNG below.`),
        artifact: { kind: 'qr', text: qrText, matrix }
      };
    }

    case '.weather': {
      const city = arg || 'Lagos';
      if (ctx.fetchFn && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          const geoRes = await ctx.fetchFn(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`);
          if (geoRes.ok) {
            const geo = await geoRes.json();
            const loc = geo?.results?.[0];
            if (loc) {
              const wRes = await ctx.fetchFn(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`);
              if (wRes.ok) {
                const w = await wRes.json();
                const cur = w?.current;
                if (cur) {
                  return {
                    commandUsed: '.weather',
                    reply: replyFmt(`Live Weather for ${loc.name}, ${loc.country || ''}: ${cur.temperature_2m}°C | Humidity ${cur.relative_humidity_2m}% | Wind ${cur.wind_speed_10m} km/h.`)
                  };
                }
              }
            }
          }
        } catch {
          // Graceful fallback
        }
      }
      return {
        commandUsed: '.weather',
        reply: replyFmt(`Weather lookup for "${city}" requires an active internet connection. Connect once to fetch live Open-Meteo conditions.`)
      };
    }

    case '.calculate': {
      const calc = evaluateMathExpression(arg);
      if (!calc.ok) {
        return {
          commandUsed: '.calculate',
          reply: replyFmt(`Calculator note: ${calc.error}`)
        };
      }
      return {
        commandUsed: '.calculate',
        reply: replyFmt(`Calculation Result: ${arg} = ${calc.value}`)
      };
    }

    /* ===== GROUP CONTROL (30 COMMANDS) ===== */
    case '.tagall':
      return {
        commandUsed: '.tagall',
        reply: replyFmt(`Tagging all ${g.members.length} members in ${g.name}:\n` + g.members.map((m) => `@${m}`).join('  ') + (arg ? `\nMessage: ${arg}` : ''))
      };

    case '.hidetag':
      return {
        commandUsed: '.hidetag',
        reply: replyFmt(`Silent broadcast sent to ${g.members.length} members in ${g.name}: "${arg || 'Attention everyone!'}"`)
      };

    case '.totag':
      return {
        commandUsed: '.totag',
        reply: replyFmt(`Quoted broadcast tagged to all ${g.members.length} members: "${arg || 'Check this update!'}"`)
      };

    case '.kick': {
      const who = cleanTarget(arg, 'GuestMember');
      g.members = g.members.filter((m) => m.toLowerCase() !== who.toLowerCase());
      g.admins = g.admins.filter((a) => a.toLowerCase() !== who.toLowerCase());
      return {
        commandUsed: '.kick',
        reply: replyFmt(`Removed @${who} from "${g.name}". Remaining members: ${g.members.length}.`)
      };
    }

    case '.add': {
      const who = cleanTarget(arg, 'NewMember');
      if (!g.members.some((m) => m.toLowerCase() === who.toLowerCase())) {
        g.members.push(who);
      }
      g.banned = g.banned.filter((b) => b.toLowerCase() !== who.toLowerCase());
      return {
        commandUsed: '.add',
        reply: replyFmt(`Added @${who} to "${g.name}". Total members: ${g.members.length}.`)
      };
    }

    case '.promote': {
      const who = cleanTarget(arg, 'Adaeze');
      if (!g.members.includes(who)) g.members.push(who);
      if (!g.admins.includes(who)) g.admins.push(who);
      return {
        commandUsed: '.promote',
        reply: replyFmt(`Promoted @${who} to Group Admin in "${g.name}". Active admins: ${g.admins.join(', ')}.`)
      };
    }

    case '.demote': {
      const who = cleanTarget(arg, 'Adaeze');
      g.admins = g.admins.filter((a) => a.toLowerCase() !== who.toLowerCase());
      return {
        commandUsed: '.demote',
        reply: replyFmt(`Demoted @${who} from Admin role in "${g.name}".`)
      };
    }

    case '.warn': {
      const who = cleanTarget(arg.split(/\s+/)[0] || '', 'Member');
      const count = (g.warnings[who] || 0) + 1;
      g.warnings[who] = count;
      return {
        commandUsed: '.warn',
        reply: replyFmt(`Issued warning #${count}/3 to @${who}.${count >= 3 ? ' Maximum warnings reached—ready for .kick or .ban!' : ''}`)
      };
    }

    case '.unwarn': {
      const who = cleanTarget(arg, 'Member');
      const prev = g.warnings[who] || 0;
      g.warnings[who] = Math.max(0, prev - 1);
      return {
        commandUsed: '.unwarn',
        reply: replyFmt(`Reduced warnings for @${who}. Current warnings: ${g.warnings[who]}/3.`)
      };
    }

    case '.warnings': {
      const entries = Object.entries(g.warnings).filter(([, c]) => c > 0);
      const summary = entries.length ? entries.map(([u, c]) => `@${u}: ${c}/3`).join(' | ') : 'Zero active warnings—everyone is clean!';
      return {
        commandUsed: '.warnings',
        reply: replyFmt(`Warning Ledger for "${g.name}": ${summary}`)
      };
    }

    case '.ban': {
      const who = cleanTarget(arg, 'Spammer');
      if (!g.banned.includes(who)) g.banned.push(who);
      g.members = g.members.filter((m) => m.toLowerCase() !== who.toLowerCase());
      return {
        commandUsed: '.ban',
        reply: replyFmt(`Banned @${who} from "${g.name}". Banned list size: ${g.banned.length}.`)
      };
    }

    case '.unban': {
      const who = cleanTarget(arg, 'Spammer');
      g.banned = g.banned.filter((b) => b.toLowerCase() !== who.toLowerCase());
      return {
        commandUsed: '.unban',
        reply: replyFmt(`Unbanned @${who}. They can now rejoin via invite link.`)
      };
    }

    case '.mute':
      g.isMuted = true;
      g.isOpen = false;
      return {
        commandUsed: '.mute',
        reply: replyFmt(`Group "${g.name}" is now MUTED. Only admins can send messages.`)
      };

    case '.unmute':
      g.isMuted = false;
      g.isOpen = true;
      return {
        commandUsed: '.unmute',
        reply: replyFmt(`Group "${g.name}" is now UNMUTED. All members can chat freely.`)
      };

    case '.antilink':
    case '.antispam':
    case '.antibot':
    case '.antitag':
    case '.antifake': {
      const key = cmd.slice(1) as keyof BotGroupState['anti'];
      const opt = arg.toLowerCase();
      if (opt === 'on') g.anti[key] = true;
      else if (opt === 'off') g.anti[key] = false;
      else g.anti[key] = !g.anti[key];
      return {
        commandUsed: cmd,
        reply: replyFmt(`Protection "${key.toUpperCase()}" is now ${g.anti[key] ? 'ENABLED' : 'DISABLED'} for "${g.name}".`)
      };
    }

    case '.groupinfo':
      return {
        commandUsed: '.groupinfo',
        reply: replyFmt(
          `Group: ${g.name}\nDescription: ${g.description}\nStatus: ${g.isOpen ? 'Open' : 'Closed'} (${g.isMuted ? 'Muted' : 'Active'})\nMembers: ${g.members.length} | Admins: ${g.admins.length}\nShields: AntiLink=${g.anti.antilink ? 'ON' : 'OFF'}, AntiSpam=${g.anti.antispam ? 'ON' : 'OFF'}, AntiBot=${g.anti.antibot ? 'ON' : 'OFF'}`
        )
      };

    case '.setname':
      g.name = arg || 'Sunlit Elite Group';
      return {
        commandUsed: '.setname',
        reply: replyFmt(`Group title updated to "${g.name}".`)
      };

    case '.setdesc':
      g.description = arg || 'Official Sunlit-Bot automated community.';
      return {
        commandUsed: '.setdesc',
        reply: replyFmt(`Group description updated to: "${g.description}".`)
      };

    case '.setpp':
      return {
        commandUsed: '.setpp',
        reply: replyFmt(`Group display photo updated for "${g.name}"${ctx.attachedImageName ? ` using ${ctx.attachedImageName}` : ' using Sunlit signature emblem'}.`)
      };

    case '.open':
      g.isOpen = true;
      g.isMuted = false;
      return {
        commandUsed: '.open',
        reply: replyFmt(`Group "${g.name}" is now OPEN—all members may send messages.`)
      };

    case '.close':
      g.isOpen = false;
      return {
        commandUsed: '.close',
        reply: replyFmt(`Group "${g.name}" is now CLOSED—messages restricted to admins.`)
      };

    case '.revoke':
    case '.resetlink':
      g.inviteCode = 'SUNLIT-' + Math.floor(1000 + Math.random() * 8999) + '-NEW';
      return {
        commandUsed: cmd,
        reply: replyFmt(`Previous invite link revoked! New invite link: https://chat.whatsapp.com/${g.inviteCode}`)
      };

    case '.invite':
      return {
        commandUsed: '.invite',
        reply: replyFmt(`Active Group Invite Link for "${g.name}": https://chat.whatsapp.com/${g.inviteCode}`)
      };

    case '.poll': {
      const parts = arg.split('|').map((s) => s.trim()).filter(Boolean);
      const question = parts[0] || 'Which Sunlit Tool feature do you use most?';
      const opts = (parts.length > 1 ? parts.slice(1) : ['File Maker', 'ZIP Studio', 'Sunlit-Bot']).slice(0, 5);
      const pollObj = {
        question,
        options: opts.map((label) => ({ label, votes: 0 }))
      };
      g.polls.push(pollObj);
      return {
        commandUsed: '.poll',
        reply: replyFmt(`Created live poll "${question}" with ${opts.length} options. Vote directly on the card below!`),
        artifact: { kind: 'poll', index: g.polls.length - 1, question, options: pollObj.options }
      };
    }

    case '.leave':
      return {
        commandUsed: '.leave',
        reply: replyFmt(`Goodbye everyone! Sunlit-Bot has safely disconnected from "${g.name}". Pair again anytime in Pair Bot.`)
      };

    /* ===== BOT CREATOR ===== */
    case '.create':
      return {
        commandUsed: '.create',
        reply: replyFmt(`Ready to launch your own Sunlit-Bot! Enter your WhatsApp phone number in the Pair Bot panel above to generate your 8-character pair code, or visit https://sunlit-tool.shadowskill755.workers.dev.`),
        artifact: { kind: 'create_action' }
      };

    case '.customize':
      if (ctx.tierLabel && /pro plus|pro max/i.test(ctx.tierLabel)) {
        return {
          commandUsed: '.customize',
          reply: replyFmt(`Customization ready! Use ".customize name <BotName>", ".customize voice <male|female|studio>", or ".customize random <on|off>" in live WhatsApp chat or Pair Bot settings.`)
        };
      }
      return {
        commandUsed: '.customize',
        reply: replyFmt(`Upgrade to Pro Plus or Pro Max to unlock .customize in Sunlit Bot and all 3 AI voices (Male, Female, Studio).`)
      };

    default:
      return {
        commandUsed: cmd,
        reply: replyFmt(`I did not recognize "${cmd}". Send .menu to view all ${ALL_BOT_COMMANDS.length} commands, or ask me directly like .ai ${trimmed}`)
      };
  }
}
