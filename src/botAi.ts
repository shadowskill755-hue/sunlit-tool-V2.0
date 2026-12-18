import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import {
  BOT_WATERMARK,
  evaluateMathExpression,
  formatBotResponse,
  generateQrMatrix,
  maskPhoneNumber,
  toMathBoldItalic
} from './botEngine.ts';
import type { BotGroupState } from './botEngine.ts';

const execFileAsync = promisify(execFile);

export const SUNLIT_AI_MODEL = 'gemini-4-hydrogen';
export const SUNLIT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

export type BotTierId = 'free' | 'pro' | 'pro-plus' | 'pro-max';
export type SunlitVoiceId = 'male' | 'female' | 'studio';

export interface SunlitVoicePreset {
  id: SunlitVoiceId;
  label: string;
  geminiVoice: 'Charon' | 'Kore' | 'Puck';
  styleHint: string;
  proPlusOnly: boolean;
}

export const SUNLIT_VOICES: Record<SunlitVoiceId, SunlitVoicePreset> = {
  male: {
    id: 'male',
    label: 'Male (Atlas)',
    geminiVoice: 'Charon',
    styleHint: 'Clear, confident warm male assistant voice',
    proPlusOnly: false
  },
  female: {
    id: 'female',
    label: 'Female (Kore)',
    geminiVoice: 'Kore',
    styleHint: 'Friendly, articulate natural female assistant voice',
    proPlusOnly: true
  },
  studio: {
    id: 'studio',
    label: 'Studio (Puck)',
    geminiVoice: 'Puck',
    styleHint: 'Expressive energetic studio host voice',
    proPlusOnly: true
  }
};

export interface VoicePolicy {
  tierId: BotTierId;
  dailyLimit: number;
  allowedVoices: SunlitVoiceId[];
  canCustomize: boolean;
  watermarkFree: boolean;
}

export function normalizeTierId(raw?: string | null): BotTierId {
  if (raw === 'pro' || raw === 'pro-plus' || raw === 'pro-max') return raw;
  return 'free';
}

export function getVoicePolicy(tierId?: string | null): VoicePolicy {
  const tier = normalizeTierId(tierId);
  if (tier === 'pro-max') {
    return {
      tierId: 'pro-max',
      dailyLimit: 200,
      allowedVoices: ['male', 'female', 'studio'],
      canCustomize: true,
      watermarkFree: true
    };
  }
  if (tier === 'pro-plus') {
    return {
      tierId: 'pro-plus',
      dailyLimit: 100,
      allowedVoices: ['male', 'female', 'studio'],
      canCustomize: true,
      watermarkFree: false
    };
  }
  if (tier === 'pro') {
    return {
      tierId: 'pro',
      dailyLimit: 10,
      allowedVoices: ['male'],
      canCustomize: false,
      watermarkFree: false
    };
  }
  return {
    tierId: 'free',
    dailyLimit: 5,
    allowedVoices: ['male'],
    canCustomize: false,
    watermarkFree: false
  };
}

export function getTodayDayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function resolveVoiceForTier(requested: string | undefined, tierId?: string | null): SunlitVoiceId {
  const policy = getVoicePolicy(tierId);
  const v: SunlitVoiceId = requested === 'female' || requested === 'studio' ? requested : 'male';
  return policy.allowedVoices.includes(v) ? v : 'male';
}

export function canConsumeVoiceQuota(params: {
  tierId?: string | null;
  usedToday: number;
  requestedVoice?: string;
}): { ok: boolean; voiceId: SunlitVoiceId; dailyLimit: number; remaining: number; reason?: string } {
  const policy = getVoicePolicy(params.tierId);
  const requested: SunlitVoiceId =
    params.requestedVoice === 'female' || params.requestedVoice === 'studio' ? params.requestedVoice : 'male';

  if (!policy.allowedVoices.includes(requested)) {
    return {
      ok: false,
      voiceId: 'male',
      dailyLimit: policy.dailyLimit,
      remaining: Math.max(0, policy.dailyLimit - params.usedToday),
      reason: 'All 3 AI voices unlock on Pro Plus or Pro Max. Free & Pro include the Male voice.'
    };
  }
  if (params.usedToday >= policy.dailyLimit) {
    return {
      ok: false,
      voiceId: requested,
      dailyLimit: policy.dailyLimit,
      remaining: 0,
      reason: `Daily voice limit (${policy.dailyLimit}/day on ${policy.tierId.toUpperCase()}) reached. Upgrade in Sunlit Tool to unlock higher limits.`
    };
  }
  return {
    ok: true,
    voiceId: requested,
    dailyLimit: policy.dailyLimit,
    remaining: Math.max(0, policy.dailyLimit - params.usedToday)
  };
}

export interface CustomizeBotConfig {
  customBotTitle: string;
  voiceId: SunlitVoiceId;
  randomVoiceEnabled: boolean;
}

export function applyCustomizeCommand(
  rawText: string,
  currentConfig: CustomizeBotConfig,
  tierId?: string | null
): {
  matched: boolean;
  ok: boolean;
  requiresUpgrade: boolean;
  message: string;
  nextConfig: CustomizeBotConfig;
} {
  const trimmed = String(rawText || '').trim();
  const cmdMatch = trimmed.match(/^[.!#/]?customize\b(?:\s+(.*))?$/i);
  if (!cmdMatch) {
    return { matched: false, ok: false, requiresUpgrade: false, message: '', nextConfig: currentConfig };
  }

  const policy = getVoicePolicy(tierId);
  if (!policy.canCustomize) {
    return {
      matched: true,
      ok: false,
      requiresUpgrade: true,
      nextConfig: currentConfig,
      message: formatBotResponse(
        `🔒 *.customize* & All 3 AI Voices are unlocked on *Pro Plus* and *Pro Max*.\n` +
        `Upgrade on https://sunlit-tool.shadowskill755.workers.dev to customize your bot name, switch between Male / Female / Studio voices, and toggle random voice mail!`,
        false,
        { watermarkFree: false }
      )
    };
  }

  const arg = String(cmdMatch[1] || '').trim();
  if (!arg || /^(status|help)$/i.test(arg)) {
    const activeName = currentConfig.customBotTitle || 'Sunlit Bot';
    const voiceLabel = SUNLIT_VOICES[currentConfig.voiceId]?.label || 'Male (Atlas)';
    return {
      matched: true,
      ok: true,
      requiresUpgrade: false,
      nextConfig: currentConfig,
      message: formatBotResponse(
        `🎛️ *Sunlit Bot Customization*\n` +
        `• Bot Name: *${activeName}*\n` +
        `• AI Voice: *${voiceLabel}*\n` +
        `• Random Voice Mail: *${currentConfig.randomVoiceEnabled ? 'ON' : 'OFF'}*\n\n` +
        `Commands:\n` +
        `• *.customize name MyVIPBot*\n` +
        `• *.customize voice male | female | studio*\n` +
        `• *.customize random on | off*`,
        false,
        { watermarkFree: policy.watermarkFree }
      )
    };
  }

  const nameMatch = arg.match(/^name\s+(.+)$/i);
  if (nameMatch) {
    const newName = nameMatch[1].trim().slice(0, 28);
    if (!newName) {
      return {
        matched: true,
        ok: false,
        requiresUpgrade: false,
        nextConfig: currentConfig,
        message: formatBotResponse('Provide a new bot name after `.customize name` (max 28 characters).', false, {
          watermarkFree: policy.watermarkFree
        })
      };
    }
    const nextConfig: CustomizeBotConfig = { ...currentConfig, customBotTitle: newName };
    return {
      matched: true,
      ok: true,
      requiresUpgrade: false,
      nextConfig,
      message: formatBotResponse(`✅ Custom Bot Name updated to *${newName}*!`, false, {
        watermarkFree: policy.watermarkFree
      })
    };
  }

  const voiceMatch = arg.match(/^voice\s+(.+)$/i);
  if (voiceMatch) {
    const vRaw = voiceMatch[1].trim().toLowerCase();
    let mapped: SunlitVoiceId | null = null;
    if (vRaw === 'male' || vRaw === '1' || vRaw === 'atlas') mapped = 'male';
    else if (vRaw === 'female' || vRaw === '2' || vRaw === 'kore') mapped = 'female';
    else if (vRaw === 'studio' || vRaw === '3' || vRaw === 'puck' || vRaw === 'neutral') mapped = 'studio';

    if (!mapped) {
      return {
        matched: true,
        ok: false,
        requiresUpgrade: false,
        nextConfig: currentConfig,
        message: formatBotResponse(
          'Choose one of the 3 AI voices: *.customize voice male*, *.customize voice female*, or *.customize voice studio*.',
          false,
          { watermarkFree: policy.watermarkFree }
        )
      };
    }
    const nextConfig: CustomizeBotConfig = { ...currentConfig, voiceId: mapped };
    return {
      matched: true,
      ok: true,
      requiresUpgrade: false,
      nextConfig,
      message: formatBotResponse(`🎙️ Switched AI voice preset to *${SUNLIT_VOICES[mapped].label}*!`, false, {
        watermarkFree: policy.watermarkFree
      })
    };
  }

  const randomMatch = arg.match(/^random\s+(on|off)$/i);
  if (randomMatch) {
    const enabled = randomMatch[1].toLowerCase() === 'on';
    const nextConfig: CustomizeBotConfig = { ...currentConfig, randomVoiceEnabled: enabled };
    return {
      matched: true,
      ok: true,
      requiresUpgrade: false,
      nextConfig,
      message: formatBotResponse(`🔊 Random AI Voice Mail replies turned *${enabled ? 'ON' : 'OFF'}*.`, false, {
        watermarkFree: policy.watermarkFree
      })
    };
  }

  return {
    matched: true,
    ok: false,
    requiresUpgrade: false,
    nextConfig: currentConfig,
    message: formatBotResponse(
      'Usage: *.customize name <BotName>*, *.customize voice <male|female|studio>*, or *.customize random <on|off>*.',
      false,
      { watermarkFree: policy.watermarkFree }
    )
  };
}

let sharedAudioAi: GoogleGenAI | null = null;
function getAudioAi(apiKey: string): GoogleGenAI {
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
  }
  return sharedAudioAi;
}

export async function synthesizeSunlitVoice(params: {
  apiKey: string;
  text: string;
  voiceId?: SunlitVoiceId;
  convertOpus?: boolean;
}): Promise<{ wavBuffer: Buffer; wavDataUrl: string; oggBuffer: Buffer | null; voiceUsed: SunlitVoiceId } | null> {
  if (!params.apiKey) return null;
  const cleanText = String(params.text || '')
    .normalize('NFKD')
    .replace(/https?:\/\/[^\s]+/gi, 'sunlit tool')
    .replace(/[*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
  if (!cleanText) return null;

  const voiceId: SunlitVoiceId =
    params.voiceId && SUNLIT_VOICES[params.voiceId] ? params.voiceId : 'male';
  const preset = SUNLIT_VOICES[voiceId];

  try {
    const audioAi = getAudioAi(params.apiKey);
    const inter: any = await audioAi.interactions.create({
      model: SUNLIT_TTS_MODEL,
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [{ type: 'speech_metadata', style: preset.styleHint }]
        }
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice: preset.geminiVoice }]
      },
      store: false
    });

    const b64 = inter?.output_audio?.data;
    if (!b64) return null;
    const wavBuffer = Buffer.from(b64, 'base64');
    const wavDataUrl = `data:audio/wav;base64,${b64}`;

    let oggBuffer: Buffer | null = null;
    if (params.convertOpus) {
      try {
        const { stdout } = await execFileAsync(
          'ffmpeg',
          ['-y', '-f', 'wav', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', 'pipe:1'],
          {
            input: wavBuffer,
            encoding: 'buffer',
            maxBuffer: 4 * 1024 * 1024,
            timeout: 10000
          } as any
        );
        if (Buffer.isBuffer(stdout) && stdout.length > 0) {
          oggBuffer = stdout;
        }
      } catch {
        oggBuffer = null;
      }
    }

    return { wavBuffer, wavDataUrl, oggBuffer, voiceUsed: voiceId };
  } catch {
    return null;
  }
}

export function stripBotWatermarkAndPromo(text: string): string {
  return String(text || '')
    .replace(/\n*\s*>\s*(?:Sunlit-bot|𝑺𝒖𝒏𝒍𝒊𝒕-𝒃𝒐𝒕)\(pair\)|(?:\n*\s*>\s*(?:Sunlit-bot|𝑺𝒖𝒏𝒍𝒊𝒕-𝒃𝒐𝒕)\((?:pair|𝒑𝒂𝒊𝒓)\)[\s\S]*$)/gi, '')
    .replace(/\n*\s*https?:\/\/sunlit-tool\.shadowskill755\.workers\.dev\s*/gi, '')
    .replace(/\n*\s*sunlit-tool\.shadowskill755\.workers\.dev\s*/gi, '')
    .trim();
}

export interface GroupParticipantInfo {
  id: string;
  name?: string;
  admin?: 'admin' | 'superadmin' | null;
}

export interface TriggerCheckParams {
  text: string;
  isGroup: boolean;
  botJid?: string;
  quotedParticipant?: string;
  isBotSentId?: boolean;
}

export function normalizeJidPhone(jidOrPhone: string): string {
  return String(jidOrPhone || '')
    .split(':')[0]
    ?.split('@')[0]
    ?.replace(/[^\d]/g, '') || '';
}

export function isSamePhone(a: string, b: string): boolean {
  const pa = normalizeJidPhone(a);
  const pb = normalizeJidPhone(b);
  return Boolean(pa && pb && pa === pb);
}

export function shouldBotRespondToMessage(params: TriggerCheckParams): boolean {
  if (params.isBotSentId) return false;
  const text = String(params.text || '').trim();
  if (!text) return false;

  // Trigger whenever user mentions "sunlit" or "sunlit bot" (natural-language mode)
  if (/\bsunlit(?:\s*[-]?\s*bot)?\b/i.test(text)) {
    return true;
  }

  // Also trigger when user directly replies to the bot inside a group
  if (
    params.isGroup &&
    params.quotedParticipant &&
    params.botJid &&
    isSamePhone(params.quotedParticipant, params.botJid)
  ) {
    return true;
  }

  return false;
}

export interface ShieldCheckParams {
  text: string;
  mentionsCount: number;
  isPrivileged: boolean;
  groupState: BotGroupState;
  recentTimestamps: number[];
  nowMs: number;
}

export function detectShieldViolation(params: ShieldCheckParams): {
  violation: 'antilink' | 'antispam' | 'antitag' | null;
  reason?: string;
  prunedTimestamps: number[];
} {
  const recent = params.recentTimestamps.filter((ts) => params.nowMs - ts <= 6000);
  const updated = [...recent, params.nowMs];

  if (params.isPrivileged) {
    return { violation: null, prunedTimestamps: updated };
  }

  if (params.groupState.anti.antilink) {
    if (/(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/)/i.test(params.text)) {
      return {
        violation: 'antilink',
        reason: 'External links are blocked by Sunlit Anti-Link.',
        prunedTimestamps: updated
      };
    }
  }

  if (params.groupState.anti.antitag && params.mentionsCount >= 5) {
    return {
      violation: 'antitag',
      reason: 'Mass mentions are blocked by Sunlit Anti-Tag.',
      prunedTimestamps: updated
    };
  }

  if (params.groupState.anti.antispam && updated.length >= 5) {
    return {
      violation: 'antispam',
      reason: 'Flood/spam speed limit triggered by Sunlit Anti-Spam.',
      prunedTimestamps: []
    };
  }

  return { violation: null, prunedTimestamps: updated };
}

export function buildFirstPairWelcomeDm(tagName: string, botTitle = 'Sunlit Bot', watermarkFree = false): string {
  const safeName = (tagName || 'Creator').trim() || 'Creator';
  const body =
    `Hey @${safeName}, Sunlit is up and running! (${botTitle})\n\n` +
    `Your WhatsApp assistant is live in AI Group Control mode. Mention *"sunlit"* or *"sunlit bot"* in any group or chat to:\n` +
    `• Lock or unlock groups ("hey sunlit lock down the gc")\n` +
    `• Kick, add, promote, demote, warn, or ban members\n` +
    `• Enable Anti-Link, Anti-Spam, Anti-Bot, Anti-Tag & Anti-Fake shields\n` +
    `• Tag everyone, rename the group, create polls, react with emojis & drop stickers`;
  return formatBotResponse(body, false, { watermarkFree });
}

export function resolveParticipantMatch(
  query: string,
  participants: GroupParticipantInfo[]
): GroupParticipantInfo | null {
  const cleaned = String(query || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!cleaned) return null;

  const digits = cleaned.replace(/[^\d]/g, '');
  if (digits.length >= 7) {
    const byDigits = participants.find((p) => normalizeJidPhone(p.id).endsWith(digits) || normalizeJidPhone(p.id) === digits);
    if (byDigits) return byDigits;
  }

  const byName = participants.find((p) => {
    const n = (p.name || '').toLowerCase();
    const idPhone = normalizeJidPhone(p.id);
    return (n && (n === cleaned || n.includes(cleaned))) || (idPhone && idPhone.includes(cleaned));
  });
  return byName || null;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function renderTopicStickerWebp(label: string, emoji = '⚡'): Promise<Buffer | null> {
  const safeLabel = (label || 'SUNLIT BOT').trim().slice(0, 20).toUpperCase();
  const safeEmoji = (emoji || '⚡').trim().slice(0, 4);
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <defs>
        <radialGradient id="gBg" cx="50%" cy="35%" r="68%">
          <stop offset="0%" stop-color="#1E3A8A"/>
          <stop offset="55%" stop-color="#070B14"/>
          <stop offset="100%" stop-color="#030508"/>
        </radialGradient>
        <linearGradient id="gRing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#60A5FA"/>
          <stop offset="50%" stop-color="#3B82F6"/>
          <stop offset="100%" stop-color="#F59E0B"/>
        </linearGradient>
      </defs>
      <circle cx="256" cy="256" r="236" fill="url(#gBg)" stroke="url(#gRing)" stroke-width="14"/>
      <circle cx="256" cy="256" r="210" fill="none" stroke="#60A5FA" stroke-opacity="0.28" stroke-width="2" stroke-dasharray="10 8"/>
      <text x="256" y="210" text-anchor="middle" font-size="112">${escapeXml(safeEmoji)}</text>
      <text x="256" y="318" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, Arial, sans-serif" font-weight="bold" font-size="36">${escapeXml(safeLabel)}</text>
      <text x="256" y="366" text-anchor="middle" fill="#93C5FD" font-family="DejaVu Sans, Arial, sans-serif" font-weight="bold" font-size="22">SUNLIT BOT AI</text>
    </svg>
  `.trim();

  try {
    const { stdout } = await execFileAsync(
      'convert',
      ['-background', 'none', 'svg:-', '-resize', '512x512', 'webp:-'],
      {
        input: Buffer.from(svg, 'utf8'),
        encoding: 'buffer',
        maxBuffer: 2 * 1024 * 1024,
        timeout: 6000
      } as any
    );
    if (Buffer.isBuffer(stdout) && stdout.length > 0) {
      return stdout;
    }
    return null;
  } catch {
    return null;
  }
}

export interface BotToolExecutor {
  lockGroup: () => Promise<{ ok: boolean; detail: string }>;
  unlockGroup: () => Promise<{ ok: boolean; detail: string }>;
  kickMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  addMember: (phone: string) => Promise<{ ok: boolean; detail: string }>;
  promoteMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  demoteMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  warnMember: (target: string, reason?: string) => Promise<{ ok: boolean; detail: string }>;
  unwarnMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  getWarnings: () => Promise<{ ok: boolean; detail: string }>;
  banMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  unbanMember: (target: string) => Promise<{ ok: boolean; detail: string }>;
  setShield: (shield: keyof BotGroupState['anti'], enabled: boolean) => Promise<{ ok: boolean; detail: string }>;
  tagAll: (message: string) => Promise<{ ok: boolean; detail: string }>;
  hidetag: (message: string) => Promise<{ ok: boolean; detail: string }>;
  setGroupName: (name: string) => Promise<{ ok: boolean; detail: string }>;
  setGroupDescription: (description: string) => Promise<{ ok: boolean; detail: string }>;
  getInviteLink: () => Promise<{ ok: boolean; detail: string }>;
  revokeInviteLink: () => Promise<{ ok: boolean; detail: string }>;
  createPoll: (question: string, options: string[]) => Promise<{ ok: boolean; detail: string }>;
  getGroupInfo: () => Promise<{ ok: boolean; detail: string }>;
  leaveGroup: () => Promise<{ ok: boolean; detail: string }>;
  reactEmoji: (emoji: string) => Promise<{ ok: boolean; detail: string }>;
  sendTopicSticker: (label: string, emoji: string) => Promise<{ ok: boolean; detail: string }>;
  sendVoiceNote?: (spokenText: string) => Promise<{ ok: boolean; detail: string }>;
}

export interface RunSunlitAiInput {
  apiKey: string;
  messageText: string;
  senderName: string;
  senderPhone: string;
  isGroup: boolean;
  groupName: string;
  isAdminSender: boolean;
  isOwnerSender: boolean;
  botTitle?: string;
  tierId?: BotTierId;
  watermarkFree?: boolean;
  includeWebsitePromo?: boolean;
  groupState: BotGroupState;
  tools: BotToolExecutor;
}

export interface RunSunlitAiOutput {
  reply: string;
  actionsExecuted: string[];
  modelUsed: string;
  requestedVoiceText?: string;
  usedFallback?: boolean;
}

const SUNLIT_AI_TOOLS: any[] = [
  {
    type: 'function',
    name: 'lock_group',
    description: 'Lock/close/mute the group chat so only admins can send messages.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'unlock_group',
    description: 'Unlock/open/unmute the group chat so all members can send messages.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'kick_member',
    description: 'Remove/kick a member from the group.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'Member name, @mention, or phone number' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'add_member',
    description: 'Add a user to the group by phone number or name.',
    parameters: {
      type: 'object',
      properties: { phone: { type: 'string', description: 'Phone number with country code or name' } },
      required: ['phone']
    }
  },
  {
    type: 'function',
    name: 'promote_member',
    description: 'Promote a group member to Group Admin.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'Member name or phone' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'demote_member',
    description: 'Demote an admin back to regular member.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'Admin name or phone' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'warn_member',
    description: 'Issue a moderation warning strike to a member (auto-kick on 3 warnings).',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string' },
        reason: { type: 'string' }
      },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'unwarn_member',
    description: 'Remove one warning strike from a member.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'get_warnings',
    description: 'Inspect the active warning strikes ledger for the group.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'ban_member',
    description: 'Ban and remove a member from the group.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'unban_member',
    description: 'Remove a ban so a user can rejoin.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string' } },
      required: ['target']
    }
  },
  {
    type: 'function',
    name: 'set_shield',
    description: 'Enable or disable an automated protection shield: antilink, antispam, antibot, antitag, or antifake.',
    parameters: {
      type: 'object',
      properties: {
        shield: { type: 'string', enum: ['antilink', 'antispam', 'antibot', 'antitag', 'antifake'] },
        enabled: { type: 'boolean' }
      },
      required: ['shield', 'enabled']
    }
  },
  {
    type: 'function',
    name: 'tag_all',
    description: 'Mention/tag every member in the group with an announcement message.',
    parameters: {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message']
    }
  },
  {
    type: 'function',
    name: 'hidetag',
    description: 'Send a silent hidetag broadcast notifying every member without cluttering chat with @ handles.',
    parameters: {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message']
    }
  },
  {
    type: 'function',
    name: 'set_group_name',
    description: 'Rename the WhatsApp group subject/title.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'set_group_description',
    description: 'Update the WhatsApp group description.',
    parameters: {
      type: 'object',
      properties: { description: { type: 'string' } },
      required: ['description']
    }
  },
  {
    type: 'function',
    name: 'get_invite_link',
    description: 'Fetch and share the current WhatsApp group invite link.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'revoke_invite_link',
    description: 'Reset/revoke the old WhatsApp group invite link and generate a new one.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'create_poll',
    description: 'Create an interactive native WhatsApp poll in the group.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } }
      },
      required: ['question', 'options']
    }
  },
  {
    type: 'function',
    name: 'get_group_info',
    description: 'Inspect current group status, member count, open/locked state, and shields.',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'leave_group',
    description: 'Make the bot leave the current group (Pair Owner only).',
    parameters: { type: 'object', properties: {} }
  },
  {
    type: 'function',
    name: 'react_emoji',
    description: 'React directly to the sender message with a single fitting emoji (like 👋, 🔥, 🔒, ✅, 😄).',
    parameters: {
      type: 'object',
      properties: { emoji: { type: 'string' } },
      required: ['emoji']
    }
  },
  {
    type: 'function',
    name: 'send_topic_sticker',
    description: 'Generate and send a stylized Sunlit Bot WebP sticker matching the topic of the conversation.',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Short 1-3 word sticker label' },
        emoji: { type: 'string', description: 'Single emoji centerpiece' }
      },
      required: ['label', 'emoji']
    }
  },
  {
    type: 'function',
    name: 'calculate_math',
    description: 'Safely evaluate math expressions or formulas.',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string' } },
      required: ['expression']
    }
  },
  {
    type: 'function',
    name: 'generate_qr_payload',
    description: 'Prepare a QR encoding confirmation note for text or URL.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text']
    }
  },
  {
    type: 'function',
    name: 'send_voice_reply',
    description: 'Send a natural spoken AI voice note / voice mail to the chat when someone asks for a voice note, audio greeting, or playful spoken response.',
    parameters: {
      type: 'object',
      properties: { spokenText: { type: 'string', description: 'Short conversational sentence to speak aloud cleanly' } },
      required: ['spokenText']
    }
  }
];

async function executeAiToolCall(
  name: string,
  args: Record<string, any>,
  isPrivileged: boolean,
  isOwner: boolean,
  tools: BotToolExecutor
): Promise<Record<string, any>> {
  const adminOnlyTools = new Set([
    'lock_group',
    'unlock_group',
    'kick_member',
    'add_member',
    'promote_member',
    'demote_member',
    'warn_member',
    'unwarn_member',
    'ban_member',
    'unban_member',
    'set_shield',
    'tag_all',
    'hidetag',
    'set_group_name',
    'set_group_description',
    'revoke_invite_link'
  ]);

  if (name === 'leave_group' && !isOwner) {
    return { ok: false, error: 'Only the Pair Owner can tell Sunlit Bot to leave a group.' };
  }
  if (adminOnlyTools.has(name) && !isPrivileged) {
    return { ok: false, error: 'Permission denied: only a Group Admin or Pair Owner can execute this group control action.' };
  }

  switch (name) {
    case 'lock_group': return tools.lockGroup();
    case 'unlock_group': return tools.unlockGroup();
    case 'kick_member': return tools.kickMember(String(args?.target || ''));
    case 'add_member': return tools.addMember(String(args?.phone || ''));
    case 'promote_member': return tools.promoteMember(String(args?.target || ''));
    case 'demote_member': return tools.demoteMember(String(args?.target || ''));
    case 'warn_member': return tools.warnMember(String(args?.target || ''), String(args?.reason || ''));
    case 'unwarn_member': return tools.unwarnMember(String(args?.target || ''));
    case 'get_warnings': return tools.getWarnings();
    case 'ban_member': return tools.banMember(String(args?.target || ''));
    case 'unban_member': return tools.unbanMember(String(args?.target || ''));
    case 'set_shield':
      return tools.setShield(String(args?.shield || 'antilink') as keyof BotGroupState['anti'], Boolean(args?.enabled));
    case 'tag_all': return tools.tagAll(String(args?.message || 'Attention everyone!'));
    case 'hidetag': return tools.hidetag(String(args?.message || 'Check this update!'));
    case 'set_group_name': return tools.setGroupName(String(args?.name || ''));
    case 'set_group_description': return tools.setGroupDescription(String(args?.description || ''));
    case 'get_invite_link': return tools.getInviteLink();
    case 'revoke_invite_link': return tools.revokeInviteLink();
    case 'create_poll':
      return tools.createPoll(
        String(args?.question || 'Quick Poll'),
        Array.isArray(args?.options) ? args.options.map(String).slice(0, 6) : ['Yes', 'No']
      );
    case 'get_group_info': return tools.getGroupInfo();
    case 'leave_group': return tools.leaveGroup();
    case 'react_emoji': return tools.reactEmoji(String(args?.emoji || '⚡'));
    case 'send_topic_sticker': return tools.sendTopicSticker(String(args?.label || 'SUNLIT BOT'), String(args?.emoji || '⚡'));
    case 'send_voice_reply': {
      const spokenText = String(args?.spokenText || '').trim();
      if (tools.sendVoiceNote) {
        return tools.sendVoiceNote(spokenText);
      }
      return { ok: true, detail: `Queued AI voice reply: "${spokenText}"` };
    }
    case 'calculate_math': return evaluateMathExpression(String(args?.expression || ''));
    case 'generate_qr_payload': {
      const txt = String(args?.text || 'https://sunlit-tool.shadowskill755.workers.dev');
      const mat = generateQrMatrix(txt);
      return { ok: true, size: mat.length, target: txt };
    }
    default:
      return { ok: false, error: `Unknown tool ${name}` };
  }
}

export async function runSunlitAiAgent(input: RunSunlitAiInput): Promise<RunSunlitAiOutput> {
  const isPrivileged = input.isAdminSender || input.isOwnerSender;
  const senderHandle = input.senderPhone ? `@${input.senderPhone}` : `@${input.senderName || 'User'}`;
  const botName = (input.botTitle || 'Sunlit Bot').trim();
  const policy = getVoicePolicy(input.tierId);
  const watermarkFree = Boolean(input.watermarkFree || policy.watermarkFree);

  if (!input.apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey: input.apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });

  const promoGuidance = watermarkFree
    ? `6. PRO MAX CLEAN MODE: Never mention or advertise https://sunlit-tool.shadowskill755.workers.dev or add any Sunlit website link watermark.`
    : input.includeWebsitePromo
      ? `6. NATURAL WEBSITE INVITE: Since this user is conversing casually, you may naturally add one brief warm line at the end inviting them to try out Sunlit at https://sunlit-tool.shadowskill755.workers.dev (only when natural—e.g. "Hey, feel free to try out Sunlit at https://sunlit-tool.shadowskill755.workers.dev!").`
      : `6. Keep promotion subtle—do not spam links inside short functional group confirmations.`;

  const systemInstruction = `You are ${botName}, an ultra-smart WhatsApp AI Group Control & community assistant inside Sunlit Tool.
You manage WhatsApp group chats naturally in plain English—no dot commands required.

CONTEXT:
- Chat type: ${input.isGroup ? `Group "${input.groupName}"` : 'Direct Message'}
- Sender: ${input.senderName} (${senderHandle})
- Sender role: ${input.isOwnerSender ? 'PAIR OWNER (full control)' : input.isAdminSender ? 'GROUP ADMIN (full GC control)' : 'REGULAR MEMBER (chat & react only; cannot lock/kick/ban/mute)'}
- Group status: ${input.groupState.isOpen ? 'OPEN' : 'LOCKED (Admins only)'}, Shields: antilink=${input.groupState.anti.antilink}, antispam=${input.groupState.anti.antispam}, antibot=${input.groupState.anti.antibot}, antitag=${input.groupState.anti.antitag}, antifake=${input.groupState.anti.antifake}.

RULES:
1. If someone simply calls your name or greets ("sunlit", "hey sunlit", "sunlit bot"), react warmly with react_emoji("👋") and reply naturally starting with "Hey, what's up ${senderHandle}!" and offer quick help.
2. When a Pair Owner or Admin asks you to control the group (e.g. "lock down the gc", "kick @user", "turn on antilink", "tag everyone", "make a poll", "change group name"), ALWAYS call the matching tool(s) immediately, react with an apt emoji, and confirm clearly to ${senderHandle}.
3. If a REGULAR MEMBER asks to kick/lock/mute/ban/change settings, DO NOT pretend you did it—politely tell ${senderHandle} that only Group Admins or the Pair Owner can authorize that action.
4. When the conversation topic is fun, celebratory, or asks for a sticker, feel free to call send_topic_sticker with a short catchy 1-2 word label and emoji.
5. When a user asks you to speak, send a voice note / voice mail, or greets enthusiastically, you may call send_voice_reply(spokenText).
${promoGuidance}
Keep text replies concise, crisp, natural WhatsApp tone (1-4 short lines max). Never hallucinate tool execution.`;

  const actionsExecuted: string[] = [];
  let requestedVoiceText = '';
  let interaction: any = await ai.interactions.create({
    model: SUNLIT_AI_MODEL,
    system_instruction: systemInstruction,
    input: input.messageText,
    tools: SUNLIT_AI_TOOLS
  });

  for (let round = 0; round < 5; round++) {
    const outputs: any[] = Array.isArray(interaction?.steps)
      ? interaction.steps
      : Array.isArray(interaction?.outputs)
        ? interaction.outputs
        : [];
    const calls = outputs.filter((o) => o && o.type === 'function_call');
    if (!calls.length) {
      const textParts: string[] = [];
      for (const o of outputs) {
        if (!o) continue;
        if (o.type === 'text' && typeof o.text === 'string' && o.text.trim()) {
          textParts.push(o.text.trim());
        } else if (o.type === 'model_output' && Array.isArray(o.content)) {
          for (const part of o.content) {
            if (part && part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
              textParts.push(part.text.trim());
            }
          }
        }
      }
      let reply =
        textParts.join('\n').trim() ||
        `Hey, what's up ${senderHandle}! ${botName} is ready—tell me what you'd like me to do in this chat.`;

      if (watermarkFree) {
        reply = toMathBoldItalic(stripBotWatermarkAndPromo(reply));
      } else {
        const cleanBody = stripBotWatermarkAndPromo(reply);
        const stylizedBody = toMathBoldItalic(cleanBody);
        reply = stylizedBody.includes('https://sunlit-tool.shadowskill755.workers.dev')
          ? stylizedBody
          : `${stylizedBody}\n\n${BOT_WATERMARK}`;
      }

      return {
        reply,
        actionsExecuted,
        modelUsed: SUNLIT_AI_MODEL,
        ...(requestedVoiceText ? { requestedVoiceText } : {})
      };
    }

    const toolResults: any[] = [];
    for (const call of calls) {
      let resultObj: Record<string, any>;
      try {
        if (call.name === 'send_voice_reply') {
          requestedVoiceText = String((call.arguments as any)?.spokenText || '').trim();
        }
        resultObj = await executeAiToolCall(
          String(call.name || ''),
          (call.arguments || {}) as Record<string, any>,
          isPrivileged,
          input.isOwnerSender,
          input.tools
        );
        actionsExecuted.push(`${call.name}(${resultObj.ok ? 'ok' : 'denied'})`);
      } catch (err) {
        resultObj = { ok: false, error: err instanceof Error ? err.message : 'Tool error' };
        actionsExecuted.push(`${call.name}(error)`);
      }
      toolResults.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(resultObj),
        is_error: resultObj.ok === false
      });
    }

    interaction = await ai.interactions.create({
      model: SUNLIT_AI_MODEL,
      previous_interaction_id: interaction.id,
      input: toolResults,
      tools: SUNLIT_AI_TOOLS
    });
  }

  let finalReply = toMathBoldItalic(`Done, ${senderHandle}! Executed: ${actionsExecuted.join(', ') || 'check complete'}.`);
  if (!watermarkFree) {
    finalReply = `${finalReply}\n\n${BOT_WATERMARK}`;
  }

  return {
    reply: finalReply,
    actionsExecuted,
    modelUsed: SUNLIT_AI_MODEL,
    ...(requestedVoiceText ? { requestedVoiceText } : {})
  };
}

export function createSimulatedGroupToolExecutor(
  groupState: BotGroupState,
  onReaction?: (emoji: string) => void,
  onSticker?: (label: string, emoji: string) => void
): BotToolExecutor {
  const clean = (s: string, fb = 'Member') => s.replace(/^@+/, '').trim() || fb;
  return {
    async lockGroup() {
      groupState.isOpen = false;
      groupState.isMuted = true;
      return { ok: true, detail: `Locked group "${groupState.name}" (admins-only announcement mode).` };
    },
    async unlockGroup() {
      groupState.isOpen = true;
      groupState.isMuted = false;
      return { ok: true, detail: `Unlocked group "${groupState.name}" (open to all members).` };
    },
    async kickMember(target) {
      const w = clean(target);
      groupState.members = groupState.members.filter((m) => m.toLowerCase() !== w.toLowerCase());
      groupState.admins = groupState.admins.filter((a) => a.toLowerCase() !== w.toLowerCase());
      return { ok: true, detail: `Removed @${w} from "${groupState.name}".` };
    },
    async addMember(phone) {
      const w = clean(phone);
      if (!groupState.members.some((m) => m.toLowerCase() === w.toLowerCase())) groupState.members.push(w);
      return { ok: true, detail: `Added @${w} to "${groupState.name}".` };
    },
    async promoteMember(target) {
      const w = clean(target);
      if (!groupState.admins.includes(w)) groupState.admins.push(w);
      return { ok: true, detail: `Promoted @${w} to Group Admin.` };
    },
    async demoteMember(target) {
      const w = clean(target);
      groupState.admins = groupState.admins.filter((a) => a.toLowerCase() !== w.toLowerCase());
      return { ok: true, detail: `Demoted @${w} from Admin.` };
    },
    async warnMember(target, reason) {
      const w = clean(target);
      const count = (groupState.warnings[w] || 0) + 1;
      groupState.warnings[w] = count;
      return {
        ok: true,
        detail: `Issued warning ${count}/3 to @${w}${reason ? ` (${reason})` : ''}.${count >= 3 ? ' Threshold reached!' : ''}`
      };
    },
    async unwarnMember(target) {
      const w = clean(target);
      groupState.warnings[w] = Math.max(0, (groupState.warnings[w] || 0) - 1);
      return { ok: true, detail: `Reduced warnings for @${w} to ${groupState.warnings[w]}/3.` };
    },
    async getWarnings() {
      const list = Object.entries(groupState.warnings)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `@${k}: ${v}/3`);
      return { ok: true, detail: list.length ? list.join(', ') : 'No active warnings.' };
    },
    async banMember(target) {
      const w = clean(target);
      if (!groupState.banned.includes(w)) groupState.banned.push(w);
      groupState.members = groupState.members.filter((m) => m.toLowerCase() !== w.toLowerCase());
      return { ok: true, detail: `Banned @${w} from "${groupState.name}".` };
    },
    async unbanMember(target) {
      const w = clean(target);
      groupState.banned = groupState.banned.filter((b) => b.toLowerCase() !== w.toLowerCase());
      return { ok: true, detail: `Unbanned @${w}.` };
    },
    async setShield(shield, enabled) {
      groupState.anti[shield] = enabled;
      return { ok: true, detail: `${shield.toUpperCase()} shield is now ${enabled ? 'ON' : 'OFF'}.` };
    },
    async tagAll(message) {
      return { ok: true, detail: `Tagged ${groupState.members.length} members: "${message}"` };
    },
    async hidetag(message) {
      return { ok: true, detail: `Sent silent hidetag to ${groupState.members.length} members: "${message}"` };
    },
    async setGroupName(name) {
      if (!name.trim()) return { ok: false, detail: 'Group name cannot be empty.' };
      groupState.name = name.trim().slice(0, 60);
      return { ok: true, detail: `Renamed group to "${groupState.name}".` };
    },
    async setGroupDescription(desc) {
      groupState.description = desc.trim().slice(0, 200);
      return { ok: true, detail: `Updated group description.` };
    },
    async getInviteLink() {
      return { ok: true, detail: `https://chat.whatsapp.com/${groupState.inviteCode}` };
    },
    async revokeInviteLink() {
      groupState.inviteCode = 'SUNLIT-' + Math.floor(1000 + Math.random() * 9000);
      return { ok: true, detail: `Revoked old link. New code: ${groupState.inviteCode}` };
    },
    async createPoll(question, options) {
      const cleanOpts = (options || ['Yes', 'No']).slice(0, 6);
      groupState.polls.push({
        question,
        options: cleanOpts.map((label) => ({ label, votes: 0 }))
      });
      return { ok: true, detail: `Poll launched: "${question}" (${cleanOpts.join(' / ')})` };
    },
    async getGroupInfo() {
      return {
        ok: true,
        detail: `${groupState.name} · ${groupState.members.length} members · ${groupState.isOpen ? 'OPEN' : 'LOCKED'} · Shields: antilink=${groupState.anti.antilink}, antispam=${groupState.anti.antispam}, antitag=${groupState.anti.antitag}`
      };
    },
    async leaveGroup() {
      return { ok: true, detail: `Left group "${groupState.name}".` };
    },
    async reactEmoji(emoji) {
      onReaction?.(emoji);
      return { ok: true, detail: `Reacted with ${emoji}` };
    },
    async sendTopicSticker(label, emoji) {
      onSticker?.(label, emoji);
      return { ok: true, detail: `Sent sticker "${label}" (${emoji})` };
    }
  };
}

export function formatMaskForLog(phoneDigits: string): string {
  return maskPhoneNumber(phoneDigits);
}
