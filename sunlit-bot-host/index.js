import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import {
  createInitialGroupState,
  executeBotCommand,
  formatBotResponse,
  normalizePhoneNumber
} from './botEngine.js';
import {
  applyCustomizeCommand,
  buildFirstPairWelcomeDm,
  canConsumeVoiceQuota,
  createSimulatedGroupToolExecutor,
  detectShieldViolation,
  getTodayDayKey,
  getVoicePolicy,
  isSamePhone,
  normalizeJidPhone,
  normalizeTierId,
  renderTopicStickerWebp,
  resolveParticipantMatch,
  resolveVoiceForTier,
  runSunlitAiAgent,
  shouldBotRespondToMessage,
  SUNLIT_AI_MODEL,
  synthesizeSunlitVoice
} from './botAi.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || process.env.SERVER_PORT) || 3037;
const WEBSITE_URL = (process.env.WEBSITE_URL || 'https://sunlit-tool.shadowskill755.workers.dev').replace(/\/+$/, '');
const AUTO_TUNNEL = process.env.AUTO_TUNNEL !== 'false';
const SESSIONS_ROOT = path.resolve(__dirname, '.baileys_sessions');
if (!fs.existsSync(SESSIONS_ROOT)) {
  fs.mkdirSync(SESSIONS_ROOT, { recursive: true });
}

const sessions = new Map();
const silentLogger = pino({ level: 'silent' });
let serverTotalPaired = 0;
let serverTotalCommands = 0;
let liveTunnelUrl = '';
let tunnelStatus = AUTO_TUNNEL ? 'starting' : 'disabled';
const previewGroupStates = new Map();
const previewVoiceUsage = new Map();

function getNormalizedSessionVoiceUsage(target) {
  const today = getTodayDayKey();
  if (target.voiceDayKey !== today) {
    target.voiceDayKey = today;
    target.voiceCountToday = 0;
  }
  return target.voiceCountToday;
}

function makeSessionPassword() {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function formatPairingCode(raw) {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean || raw;
}

function extractMessageText(msg) {
  const m = msg?.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    ''
  ).trim();
}

function extractContextInfo(msg) {
  const m = msg?.message;
  if (!m) return undefined;
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    undefined
  );
}

function cleanupSessionFiles(sessionId) {
  const dir = path.join(SESSIONS_ROOT, sessionId);
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup errors
  }
}

async function trackAndSend(sock, record, jid, content, options) {
  const sent = await sock.sendMessage(jid, content, options);
  const msgId = sent?.key?.id;
  if (msgId) {
    record.sentMessageIds.add(msgId);
    if (record.sentMessageIds.size > 300) {
      const oldest = record.sentMessageIds.values().next().value;
      if (oldest) record.sentMessageIds.delete(oldest);
    }
  }
  return sent;
}

function getBaileysGroupTools(sock, record, remoteJid, isGroup, msg, participants, groupName) {
  const resolveTargetJid = (target) => {
    const mentioned = extractContextInfo(msg)?.mentionedJid;
    if (Array.isArray(mentioned) && mentioned.length > 0 && !target.trim()) {
      return mentioned[0];
    }
    const found = resolveParticipantMatch(target, participants);
    if (found) return found.id;
    const digits = target.replace(/[^\d]/g, '');
    if (digits.length >= 8 && digits.length <= 15) {
      return `${digits}@s.whatsapp.net`;
    }
    return null;
  };

  return {
    async lockGroup() {
      if (!isGroup) return { ok: false, detail: 'This command works inside a WhatsApp group chat.' };
      await sock.groupSettingUpdate(remoteJid, 'announcement');
      record.groupState.isOpen = false;
      record.groupState.isMuted = true;
      return { ok: true, detail: `Locked "${groupName}" — only admins can send messages.` };
    },
    async unlockGroup() {
      if (!isGroup) return { ok: false, detail: 'This command works inside a WhatsApp group chat.' };
      await sock.groupSettingUpdate(remoteJid, 'not_announcement');
      record.groupState.isOpen = true;
      record.groupState.isMuted = false;
      return { ok: true, detail: `Unlocked "${groupName}" — all members can chat now.` };
    },
    async kickMember(target) {
      if (!isGroup) return { ok: false, detail: 'Group chat required to remove members.' };
      const jid = resolveTargetJid(target);
      if (!jid) return { ok: false, detail: `Could not find participant matching "${target}".` };
      await sock.groupParticipantsUpdate(remoteJid, [jid], 'remove');
      return { ok: true, detail: `Removed @${normalizeJidPhone(jid)} from "${groupName}".` };
    },
    async addMember(phone) {
      if (!isGroup) return { ok: false, detail: 'Group chat required to add members.' };
      const digits = phone.replace(/[^\d]/g, '');
      if (digits.length < 8) return { ok: false, detail: 'Provide a full phone number with country code to add.' };
      await sock.groupParticipantsUpdate(remoteJid, [`${digits}@s.whatsapp.net`], 'add');
      return { ok: true, detail: `Added +${digits} to "${groupName}".` };
    },
    async promoteMember(target) {
      if (!isGroup) return { ok: false, detail: 'Group chat required to promote admins.' };
      const jid = resolveTargetJid(target);
      if (!jid) return { ok: false, detail: `Could not find member "${target}".` };
      await sock.groupParticipantsUpdate(remoteJid, [jid], 'promote');
      return { ok: true, detail: `Promoted @${normalizeJidPhone(jid)} to Group Admin.` };
    },
    async demoteMember(target) {
      if (!isGroup) return { ok: false, detail: 'Group chat required to demote admins.' };
      const jid = resolveTargetJid(target);
      if (!jid) return { ok: false, detail: `Could not find admin "${target}".` };
      await sock.groupParticipantsUpdate(remoteJid, [jid], 'demote');
      return { ok: true, detail: `Demoted @${normalizeJidPhone(jid)} from Admin.` };
    },
    async warnMember(target, reason) {
      const jid = resolveTargetJid(target);
      const key = jid ? normalizeJidPhone(jid) : target.replace(/^@+/, '').trim() || 'member';
      const count = (record.groupState.warnings[key] || 0) + 1;
      record.groupState.warnings[key] = count;
      if (count >= 3 && isGroup && jid) {
        try {
          await sock.groupParticipantsUpdate(remoteJid, [jid], 'remove');
          return { ok: true, detail: `@${key} reached 3/3 warnings (${reason || 'rules'}) and was removed.` };
        } catch {
          return { ok: true, detail: `Warned @${key} (3/3). Could not auto-remove (make bot Group Admin).` };
        }
      }
      return { ok: true, detail: `Warned @${key} (${count}/3)${reason ? ` for ${reason}` : ''}.` };
    },
    async unwarnMember(target) {
      const jid = resolveTargetJid(target);
      const key = jid ? normalizeJidPhone(jid) : target.replace(/^@+/, '').trim() || 'member';
      record.groupState.warnings[key] = Math.max(0, (record.groupState.warnings[key] || 0) - 1);
      return { ok: true, detail: `@${key} warnings reduced to ${record.groupState.warnings[key]}/3.` };
    },
    async getWarnings() {
      const active = Object.entries(record.groupState.warnings)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `@${k}: ${v}/3`);
      return { ok: true, detail: active.length ? active.join(', ') : 'Zero active warnings in this group.' };
    },
    async banMember(target) {
      if (!isGroup) return { ok: false, detail: 'Group chat required to ban members.' };
      const jid = resolveTargetJid(target);
      if (!jid) return { ok: false, detail: `Could not locate "${target}".` };
      const key = normalizeJidPhone(jid);
      if (!record.groupState.banned.includes(key)) record.groupState.banned.push(key);
      await sock.groupParticipantsUpdate(remoteJid, [jid], 'remove');
      return { ok: true, detail: `Banned and removed @${key} from "${groupName}".` };
    },
    async unbanMember(target) {
      const key = target.replace(/[^\d]/g, '') || target.replace(/^@+/, '').trim();
      record.groupState.banned = record.groupState.banned.filter((b) => b !== key);
      return { ok: true, detail: `Removed @${key} from the ban list.` };
    },
    async setShield(shield, enabled) {
      record.groupState.anti[shield] = enabled;
      return { ok: true, detail: `Shield ${shield.toUpperCase()} is now ${enabled ? 'ENABLED' : 'DISABLED'}.` };
    },
    async tagAll(message) {
      if (!isGroup) return { ok: false, detail: 'Tagall is only available inside groups.' };
      const mentions = participants.map((p) => p.id);
      const list = mentions.map((m) => `@${normalizeJidPhone(m)}`).join(' ');
      await trackAndSend(sock, record, remoteJid, {
        text: `📢 *Group Broadcast*\n${message}\n\n${list}`,
        mentions
      });
      return { ok: true, detail: `Tagged ${mentions.length} group members.` };
    },
    async hidetag(message) {
      if (!isGroup) return { ok: false, detail: 'Hidetag is only available inside groups.' };
      const mentions = participants.map((p) => p.id);
      await trackAndSend(sock, record, remoteJid, {
        text: message || 'Attention everyone!',
        mentions
      });
      return { ok: true, detail: `Sent silent hidetag to ${mentions.length} members.` };
    },
    async setGroupName(name) {
      if (!isGroup) return { ok: false, detail: 'Group chat required.' };
      await sock.groupUpdateSubject(remoteJid, name.trim().slice(0, 100));
      record.groupState.name = name.trim().slice(0, 100);
      return { ok: true, detail: `Group renamed to "${record.groupState.name}".` };
    },
    async setGroupDescription(description) {
      if (!isGroup) return { ok: false, detail: 'Group chat required.' };
      await sock.groupUpdateDescription(remoteJid, description.trim().slice(0, 500));
      record.groupState.description = description.trim();
      return { ok: true, detail: 'Group description updated.' };
    },
    async getInviteLink() {
      if (!isGroup) return { ok: false, detail: 'Group chat required.' };
      const code = await sock.groupInviteCode(remoteJid);
      return { ok: true, detail: `https://chat.whatsapp.com/${code}` };
    },
    async revokeInviteLink() {
      if (!isGroup) return { ok: false, detail: 'Group chat required.' };
      const code = await sock.groupRevokeInvite(remoteJid);
      return { ok: true, detail: `Reset invite link: https://chat.whatsapp.com/${code}` };
    },
    async createPoll(question, options) {
      const cleanOpts = (options || ['Yes', 'No']).slice(0, 6);
      await trackAndSend(sock, record, remoteJid, {
        poll: {
          name: question,
          values: cleanOpts,
          selectableCount: 1
        }
      });
      return { ok: true, detail: `Launched WhatsApp poll "${question}".` };
    },
    async getGroupInfo() {
      const admins = participants.filter((p) => p.admin).length;
      return {
        ok: true,
        detail: `${groupName} · ${participants.length} members (${admins} admins) · Mode: ${record.groupState.isOpen ? 'OPEN' : 'LOCKED'} · Shields: antilink=${record.groupState.anti.antilink}, antispam=${record.groupState.anti.antispam}, antibot=${record.groupState.anti.antibot}, antitag=${record.groupState.anti.antitag}, antifake=${record.groupState.anti.antifake}`
      };
    },
    async leaveGroup() {
      if (!isGroup) return { ok: false, detail: 'Not in a group chat.' };
      await sock.groupLeave(remoteJid);
      return { ok: true, detail: `Left "${groupName}".` };
    },
    async reactEmoji(emoji) {
      await trackAndSend(sock, record, remoteJid, {
        react: { text: emoji || '⚡', key: msg.key }
      });
      return { ok: true, detail: `Reacted with ${emoji}` };
    },
    async sendTopicSticker(label, emoji) {
      const webp = await renderTopicStickerWebp(label, emoji);
      if (!webp) return { ok: false, detail: 'Sticker renderer unavailable on host.' };
      await trackAndSend(sock, record, remoteJid, { sticker: webp });
      return { ok: true, detail: `Sent sticker "${label}" (${emoji})` };
    }
  };
}

async function startBaileysSession(record, isReconnect = false) {
  const authDir = path.join(SESSIONS_ROOT, record.id);
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }
  const welcomeFlagPath = path.join(authDir, 'welcome.flag');
  if (fs.existsSync(welcomeFlagPath)) {
    record.welcomeSent = true;
  }

  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch {
    // Fallback to Baileys bundled WA Web version
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger: silentLogger,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: true,
    connectTimeoutMs: 25000,
    defaultQueryTimeoutMs: 25000
  });

  record.sock = sock;
  sock.ev.on('creds.update', saveCreds);

  let pairingRequested = isReconnect || Boolean(sock.authState.creds.registered);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      record.qr = qr;
      try {
        record.qrDataUrl = await QRCode.toDataURL(qr, {
          width: 320,
          margin: 2,
          color: { dark: '#030508', light: '#FFFFFF' }
        });
      } catch {
        record.qrDataUrl = '';
      }
      if (record.mode === 'qr' && record.status !== 'connected') {
        record.status = 'waiting_qr';
      }
    }

    if (
      record.mode === 'pair' &&
      !pairingRequested &&
      !sock.authState.creds.registered &&
      (connection === 'connecting' || Boolean(qr))
    ) {
      pairingRequested = true;
      try {
        await new Promise((r) => setTimeout(r, 1200));
        const rawCode = await sock.requestPairingCode(record.phone);
        record.pairCode = formatPairingCode(rawCode);
        record.status = 'waiting_pair';
        record.lastError = '';
      } catch (err) {
        record.status = 'error';
        record.lastError = err instanceof Error ? err.message : 'Failed to request WhatsApp pairing code.';
      }
    }

    if (connection === 'open') {
      const wasAlreadyConnected = record.welcomeSent;
      record.status = 'connected';
      record.lastError = '';
      record.qr = '';
      const rawJid = sock.user?.id || '';
      record.jid = rawJid;
      record.connectedPhone = normalizeJidPhone(rawJid) || record.phone;
      record.ownerPushName = sock.user?.name || record.ownerPushName || record.connectedPhone || 'Creator';

      if (!wasAlreadyConnected) {
        record.welcomeSent = true;
        serverTotalPaired += 1;
        try {
          fs.writeFileSync(welcomeFlagPath, new Date().toISOString());
        } catch {
          // ignore
        }
        if (record.connectedPhone) {
          const ownerJid = `${record.connectedPhone}@s.whatsapp.net`;
          const welcomeText = buildFirstPairWelcomeDm(
            record.ownerPushName,
            record.config.customBotTitle || 'Sunlit Bot',
            Boolean(record.config.watermarkFree || getVoicePolicy(record.config.tierId).watermarkFree)
          );
          trackAndSend(sock, record, ownerJid, {
            text: welcomeText,
            mentions: [ownerJid]
          }).catch(() => {});
        }
      }
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const errMsg = lastDisconnect?.error instanceof Error ? lastDisconnect.error.message : '';
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      if (loggedOut) {
        record.status = 'closed';
        record.lastError = 'WhatsApp session logged out.';
        record.sock = null;
        cleanupSessionFiles(record.id);
        return;
      }

      if (statusCode === DisconnectReason.restartRequired || record.status === 'connected' || pairingRequested) {
        record.status = 'reconnecting';
        setTimeout(() => {
          if (sessions.has(record.id) && record.status !== 'closed') {
            startBaileysSession(record, true).catch((err) => {
              record.status = 'error';
              record.lastError = err instanceof Error ? err.message : 'Reconnect failed.';
            });
          }
        }, 1500);
      } else {
        record.status = 'error';
        record.lastError = errMsg || 'WhatsApp connection closed before pairing finished.';
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      try {
        if (!msg.message) continue;
        const msgId = msg.key?.id || '';
        if (msgId && record.sentMessageIds.has(msgId)) continue;

        const remoteJid = msg.key?.remoteJid;
        if (!remoteJid || remoteJid === 'status@broadcast') continue;

        const text = extractMessageText(msg);
        if (!text) continue;

        const isGroup = remoteJid.endsWith('@g.us');
        const ownerPhone = record.connectedPhone || record.phone;
        const senderJid = isGroup
          ? (msg.key?.participant || (msg.key?.fromMe ? `${ownerPhone}@s.whatsapp.net` : ''))
          : (msg.key?.fromMe ? `${ownerPhone}@s.whatsapp.net` : remoteJid);
        const senderPhone = normalizeJidPhone(senderJid);
        const isOwnerSender = Boolean(msg.key?.fromMe) || isSamePhone(senderJid, ownerPhone);
        const pushname = msg.pushName || (isOwnerSender ? record.ownerPushName : '') || senderPhone || 'User';

        let participants = [];
        let groupName = record.groupState.name;
        let isAdminSender = isOwnerSender;

        if (isGroup) {
          try {
            const meta = await sock.groupMetadata(remoteJid);
            groupName = meta.subject || groupName;
            record.groupState.name = groupName;
            participants = (meta.participants || []).map((p) => ({
              id: p.id,
              name: p.notify || p.name || '',
              admin: p.admin || null
            }));
            const senderEntry = participants.find((p) => isSamePhone(p.id, senderJid));
            if (senderEntry?.admin === 'admin' || senderEntry?.admin === 'superadmin') {
              isAdminSender = true;
            }
          } catch {
            // Fallback to cached state
          }

          const ctxInfo = extractContextInfo(msg);
          const mentionsCount = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid.length : 0;
          const rateKey = `${remoteJid}:${senderPhone}`;
          const prevStamps = record.senderTimestamps.get(rateKey) || [];
          const check = detectShieldViolation({
            text,
            mentionsCount,
            isPrivileged: isOwnerSender || isAdminSender,
            groupState: record.groupState,
            recentTimestamps: prevStamps,
            nowMs: Date.now()
          });
          record.senderTimestamps.set(rateKey, check.prunedTimestamps);

          if (check.violation) {
            try {
              await sock.sendMessage(remoteJid, { delete: msg.key });
            } catch {
              // ignore if bot lacks delete permission
            }
            const tagTarget = senderJid || `${senderPhone}@s.whatsapp.net`;
            await trackAndSend(sock, record, remoteJid, {
              text: formatBotResponse(
                `🛡️ *Sunlit Shield (${check.violation.toUpperCase()})*\n@${senderPhone || pushname}: ${check.reason}`,
                false,
                { watermarkFree: Boolean(record.config.watermarkFree || getVoicePolicy(record.config.tierId).watermarkFree) }
              ),
              mentions: [tagTarget]
            });
            record.commandsHandled += 1;
            serverTotalCommands += 1;
            continue;
          }
        }

        // 0. Live .customize command
        const customCheck = applyCustomizeCommand(
          text,
          {
            customBotTitle: record.config.customBotTitle,
            voiceId: record.config.voiceId,
            randomVoiceEnabled: record.config.randomVoiceEnabled
          },
          record.config.tierId
        );
        if (customCheck.matched) {
          if (customCheck.ok) {
            record.config.customBotTitle = customCheck.nextConfig.customBotTitle;
            record.config.voiceId = customCheck.nextConfig.voiceId;
            record.config.randomVoiceEnabled = customCheck.nextConfig.randomVoiceEnabled;
          }
          record.commandsHandled += 1;
          serverTotalCommands += 1;
          await trackAndSend(sock, record, remoteJid, { text: customCheck.message }, { quoted: msg });
          continue;
        }

        // 1. Natural-language AI controller
        const ctxInfo = extractContextInfo(msg);
        const shouldAiRespond = shouldBotRespondToMessage({
          text,
          isGroup,
          botJid: record.jid,
          quotedParticipant: ctxInfo?.participant,
          isBotSentId: Boolean(msgId && record.sentMessageIds.has(msgId))
        });

        const apiKey = process.env.GEMINI_API_KEY || '';
        const policy = getVoicePolicy(record.config.tierId);
        const isWatermarkFree = Boolean(record.config.watermarkFree || policy.watermarkFree);

        if (shouldAiRespond) {
          if (apiKey) {
            const tools = getBaileysGroupTools(sock, record, remoteJid, isGroup, msg, participants, groupName);
            const includeWebsitePromo = !isWatermarkFree && Math.random() < 0.24;
            const aiRes = await runSunlitAiAgent({
              apiKey,
              messageText: text,
              senderName: pushname,
              senderPhone,
              isGroup,
              groupName,
              isAdminSender,
              isOwnerSender,
              botTitle: record.config.customBotTitle || 'Sunlit Bot',
              tierId: record.config.tierId,
              watermarkFree: isWatermarkFree,
              includeWebsitePromo,
              groupState: record.groupState,
              tools
            });
            record.commandsHandled += 1;
            serverTotalCommands += 1;
            const mentions = senderJid ? [senderJid] : undefined;
            await trackAndSend(
              sock,
              record,
              remoteJid,
              { text: aiRes.reply, ...(mentions ? { mentions } : {}) },
              { quoted: msg }
            );

            const usedToday = getNormalizedSessionVoiceUsage(record);
            const activeVoice = resolveVoiceForTier(record.config.voiceId, record.config.tierId);
            const wantsVoiceExplicit = Boolean(aiRes.requestedVoiceText);
            const wantsVoiceRandom = Boolean(record.config.randomVoiceEnabled && Math.random() < 0.25);
            if (wantsVoiceExplicit || wantsVoiceRandom) {
              const quota = canConsumeVoiceQuota({
                tierId: record.config.tierId,
                usedToday,
                requestedVoice: activeVoice
              });
              if (quota.ok) {
                const spokenPrompt = (aiRes.requestedVoiceText || aiRes.reply).slice(0, 260);
                const synth = await synthesizeSunlitVoice({
                  apiKey,
                  text: spokenPrompt,
                  voiceId: quota.voiceId,
                  convertOpus: true
                });
                if (synth?.oggBuffer) {
                  record.voiceCountToday += 1;
                  await trackAndSend(
                    sock,
                    record,
                    remoteJid,
                    { audio: synth.oggBuffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' },
                    { quoted: msg }
                  );
                }
              }
            }
            continue;
          } else {
            const tag = senderPhone ? `@${senderPhone}` : pushname;
            await trackAndSend(
              sock,
              record,
              remoteJid,
              {
                text: formatBotResponse(
                  `Hey, what's up ${tag}! Sunlit Bot is online, though AI natural-language mode requires GEMINI_API_KEY on the server. Use .menu for instant commands.`,
                  false,
                  { watermarkFree: isWatermarkFree }
                ),
                ...(senderJid ? { mentions: [senderJid] } : {})
              },
              { quoted: msg }
            );
            continue;
          }
        }

        // 2. Classic dot/prefix commands (.menu, .ping, .qr, etc.)
        const activePrefix = record.config.customPrefix || '.';
        if (!text.startsWith(activePrefix) && !text.startsWith('.')) continue;

        const tierDisplayMap = {
          free: 'Free User',
          pro: 'Pro',
          'pro-plus': 'Pro Plus',
          'pro-max': 'Pro Max'
        };

        const res = await executeBotCommand(text, {
          pushname,
          pairedPhone: record.connectedPhone || record.phone,
          tierLabel: tierDisplayMap[record.config.tierId] || 'Free User',
          startedAtMs: record.startedAtMs,
          groupState: record.groupState,
          demoProActive: record.config.demoProActive || policy.canCustomize,
          customBotTitle: record.config.customBotTitle,
          customPrefix: activePrefix,
          watermarkFree: isWatermarkFree,
          aiTone: record.config.aiTone
        });

        record.commandsHandled += 1;
        serverTotalCommands += 1;
        await trackAndSend(sock, record, remoteJid, { text: res.reply }, { quoted: msg });
      } catch {
        // Keep server resilient on individual message errors
      }
    }
  });
}

function serializeSession(record) {
  const policy = getVoicePolicy(record.config.tierId);
  const voiceUsedToday = getNormalizedSessionVoiceUsage(record);
  return {
    sessionId: record.id,
    mode: record.mode,
    status: record.status,
    pairCode: record.pairCode,
    qr: record.qr,
    qrDataUrl: record.qrDataUrl || '',
    connectedPhone: record.connectedPhone,
    jid: record.jid,
    lastError: record.lastError,
    commandsHandled: record.commandsHandled,
    voiceUsedToday,
    voiceDailyLimit: policy.dailyLimit,
    canCustomize: policy.canCustomize,
    watermarkFree: Boolean(record.config.watermarkFree || policy.watermarkFree),
    config: record.config,
    anti: record.groupState.anti
  };
}

function buildLiveStatsPayload() {
  let onlineBots = 0;
  let waitingSessions = 0;
  let commandsTotal = serverTotalCommands;
  for (const s of sessions.values()) {
    if (s.status === 'connected') onlineBots++;
    else if (s.status === 'waiting_pair' || s.status === 'waiting_qr') waitingSessions++;
    if (s.commandsHandled > serverTotalCommands) commandsTotal = Math.max(commandsTotal, s.commandsHandled);
  }
  return {
    ok: true,
    engine: 'baileys-gemini-ai',
    aiReady: Boolean(process.env.GEMINI_API_KEY),
    onlineBots,
    waitingSessions,
    activeSessions: sessions.size,
    connectedSessions: onlineBots,
    sessionPairedTotal: serverTotalPaired,
    commandsHandled: commandsTotal,
    tunnelUrl: liveTunnelUrl || null,
    tunnelStatus,
    serverTime: Date.now()
  };
}

async function waitUntilReady(record, target, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (target === 'pair' && record.pairCode) return;
    if (target === 'qr' && record.qr) return;
    if (record.status === 'connected') return;
    if (record.status === 'error' || record.status === 'closed') return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function startCloudflareQuickTunnel(port) {
  if (!AUTO_TUNNEL || process.platform !== 'linux') {
    tunnelStatus = AUTO_TUNNEL ? 'unsupported-os' : 'disabled';
    return;
  }

  try {
    const binDir = path.resolve(__dirname, '.cloudflared');
    const localBin = path.join(binDir, 'cloudflared');
    let cmd = 'cloudflared';

    const hasSystemBinary = await new Promise((resolve) => {
      const p = spawn('which', ['cloudflared']);
      p.on('close', (code) => resolve(code === 0));
      p.on('error', () => resolve(false));
    });

    if (!hasSystemBinary) {
      if (!fs.existsSync(localBin)) {
        fs.mkdirSync(binDir, { recursive: true });
        const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
        const downloadUrl = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
        console.log('[Sunlit Tunnel] Downloading official cloudflared binary for free HTTPS bridge...');
        const res = await fetch(downloadUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(localBin, buf);
        fs.chmodSync(localBin, 0o755);
      }
      cmd = localBin;
    }

    const child = spawn(cmd, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const handleOutput = (chunk) => {
      const text = chunk.toString();
      const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && m[0] !== liveTunnelUrl) {
        liveTunnelUrl = m[0];
        tunnelStatus = 'online';
        console.log('\n===============================================================');
        console.log('SUNLIT BOT LIVE HTTPS BRIDGE READY (NO DOMAIN NEEDED)');
        console.log(`Bot API HTTPS URL : ${liveTunnelUrl}`);
        console.log(`1-Click Web Link  : ${WEBSITE_URL}/?bot=${encodeURIComponent(liveTunnelUrl)}`);
        console.log('===============================================================\n');
      }
    };

    child.stdout.on('data', handleOutput);
    child.stderr.on('data', handleOutput);
    child.on('exit', () => {
      if (tunnelStatus === 'online') tunnelStatus = 'stopped';
    });
  } catch (err) {
    tunnelStatus = 'unavailable';
    console.warn('[Sunlit Tunnel] Auto quick tunnel skipped:', err instanceof Error ? err.message : err);
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json(buildLiveStatsPayload());
  });

  app.get('/api/bot/stats', (_req, res) => {
    res.json(buildLiveStatsPayload());
  });

  app.post('/api/bot/ai', async (req, res) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY || '';
      if (!apiKey) {
        res.status(503).json({
          ok: false,
          error: 'GEMINI_API_KEY is not configured on the server.'
        });
        return;
      }

      const messageText = String(req.body?.message || '').trim();
      if (!messageText) {
        res.status(400).json({ ok: false, error: 'Message text is required.' });
        return;
      }

      const sessionId = String(req.body?.sessionId || '').trim();
      const previewId = String(req.body?.previewId || 'default').trim().slice(0, 64) || 'default';
      const senderName = String(req.body?.senderName || 'ShadowSkill').trim().slice(0, 40) || 'ShadowSkill';
      const role = req.body?.role === 'member' ? 'member' : 'owner';

      const session = sessionId ? sessions.get(sessionId) : undefined;
      let groupState = session?.groupState || previewGroupStates.get(previewId);
      if (!groupState) {
        groupState = createInitialGroupState();
        previewGroupStates.set(previewId, groupState);
      }

      const today = getTodayDayKey();
      let previewMeta = previewVoiceUsage.get(previewId);
      if (!previewMeta) {
        previewMeta = {
          dayKey: today,
          count: 0,
          customBotTitle: 'Sunlit Bot',
          voiceId: 'male',
          randomVoiceEnabled: true,
          tierId: 'free'
        };
        previewVoiceUsage.set(previewId, previewMeta);
      } else if (previewMeta.dayKey !== today) {
        previewMeta.dayKey = today;
        previewMeta.count = 0;
      }

      const activeTierId = normalizeTierId(
        typeof req.body?.tierId === 'string'
          ? req.body.tierId
          : (session?.config.tierId || previewMeta.tierId)
      );
      const policy = getVoicePolicy(activeTierId);

      if (typeof req.body?.customBotTitle === 'string' && policy.canCustomize) {
        const nextTitle = req.body.customBotTitle.trim().slice(0, 28) || 'Sunlit Bot';
        if (session) session.config.customBotTitle = nextTitle;
        previewMeta.customBotTitle = nextTitle;
      }
      if (typeof req.body?.voiceId === 'string') {
        const nextVoice = resolveVoiceForTier(req.body.voiceId, activeTierId);
        if (session) session.config.voiceId = nextVoice;
        previewMeta.voiceId = nextVoice;
      }
      if (typeof req.body?.randomVoiceEnabled === 'boolean') {
        if (session) session.config.randomVoiceEnabled = req.body.randomVoiceEnabled;
        previewMeta.randomVoiceEnabled = req.body.randomVoiceEnabled;
      }
      previewMeta.tierId = activeTierId;
      if (session) session.config.tierId = activeTierId;

      const currentBotTitle = session?.config.customBotTitle || previewMeta.customBotTitle || 'Sunlit Bot';
      const currentVoice = resolveVoiceForTier(session?.config.voiceId || previewMeta.voiceId, activeTierId);
      const randomEnabled = session ? session.config.randomVoiceEnabled : previewMeta.randomVoiceEnabled;

      const customCheck = applyCustomizeCommand(
        messageText,
        {
          customBotTitle: currentBotTitle,
          voiceId: currentVoice,
          randomVoiceEnabled: randomEnabled
        },
        activeTierId
      );
      if (customCheck.matched) {
        if (customCheck.ok) {
          if (session) {
            session.config.customBotTitle = customCheck.nextConfig.customBotTitle;
            session.config.voiceId = customCheck.nextConfig.voiceId;
            session.config.randomVoiceEnabled = customCheck.nextConfig.randomVoiceEnabled;
          }
          previewMeta.customBotTitle = customCheck.nextConfig.customBotTitle;
          previewMeta.voiceId = customCheck.nextConfig.voiceId;
          previewMeta.randomVoiceEnabled = customCheck.nextConfig.randomVoiceEnabled;
        }
        res.json({
          ok: true,
          reply: customCheck.message,
          actionsExecuted: [customCheck.ok ? 'customize(ok)' : 'customize(locked)'],
          modelUsed: SUNLIT_AI_MODEL,
          customizedConfig: customCheck.nextConfig,
          voiceCountToday: session ? getNormalizedSessionVoiceUsage(session) : previewMeta.count,
          voiceDailyLimit: policy.dailyLimit,
          tierId: activeTierId,
          groupState: {
            name: groupState.name,
            description: groupState.description,
            isOpen: groupState.isOpen,
            isMuted: groupState.isMuted,
            membersCount: groupState.members.length,
            admins: groupState.admins,
            warnings: groupState.warnings,
            anti: groupState.anti,
            polls: groupState.polls
          }
        });
        return;
      }

      let reactionEmoji = '';
      let stickerInfo = null;
      const tools = createSimulatedGroupToolExecutor(
        groupState,
        (emoji) => { reactionEmoji = emoji; },
        (label, emoji) => { stickerInfo = { label, emoji }; }
      );

      const isWatermarkFree = Boolean(session?.config.watermarkFree || policy.watermarkFree);
      const includeWebsitePromo = !isWatermarkFree && Math.random() < 0.28;

      const aiOut = await runSunlitAiAgent({
        apiKey,
        messageText,
        senderName,
        senderPhone: session?.connectedPhone || session?.phone || '',
        isGroup: true,
        groupName: groupState.name,
        isAdminSender: role === 'owner',
        isOwnerSender: role === 'owner',
        botTitle: policy.canCustomize ? currentBotTitle : 'Sunlit Bot',
        tierId: activeTierId,
        watermarkFree: isWatermarkFree,
        includeWebsitePromo,
        groupState,
        tools
      });

      serverTotalCommands += 1;
      if (session) session.commandsHandled += 1;

      const usedBefore = session ? getNormalizedSessionVoiceUsage(session) : previewMeta.count;
      const forceVoice = Boolean(req.body?.forceVoice);
      const shouldSpeak =
        Boolean(aiOut.requestedVoiceText) ||
        forceVoice ||
        (randomEnabled && Math.random() < 0.25);

      let voiceAudioDataUrl = '';
      let voiceUsed = '';
      let voiceQuotaNote = '';
      if (shouldSpeak) {
        const quota = canConsumeVoiceQuota({
          tierId: activeTierId,
          usedToday: usedBefore,
          requestedVoice: currentVoice
        });
        if (quota.ok) {
          const synth = await synthesizeSunlitVoice({
            apiKey,
            text: aiOut.requestedVoiceText || aiOut.reply,
            voiceId: quota.voiceId,
            convertOpus: false
          });
          if (synth?.wavDataUrl) {
            voiceAudioDataUrl = synth.wavDataUrl;
            voiceUsed = synth.voiceUsed;
            if (session) session.voiceCountToday += 1;
            else previewMeta.count += 1;
          }
        } else {
          voiceQuotaNote = quota.reason || '';
        }
      }

      const finalVoiceCount = session ? session.voiceCountToday : previewMeta.count;

      res.json({
        ok: true,
        reply: aiOut.reply,
        actionsExecuted: aiOut.actionsExecuted,
        modelUsed: aiOut.modelUsed,
        reactionEmoji,
        stickerInfo,
        voiceAudioDataUrl,
        voiceUsed,
        voiceQuotaNote,
        voiceCountToday: finalVoiceCount,
        voiceDailyLimit: policy.dailyLimit,
        tierId: activeTierId,
        watermarkFree: isWatermarkFree,
        groupState: {
          name: groupState.name,
          description: groupState.description,
          isOpen: groupState.isOpen,
          isMuted: groupState.isMuted,
          membersCount: groupState.members.length,
          admins: groupState.admins,
          warnings: groupState.warnings,
          anti: groupState.anti,
          polls: groupState.polls
        }
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'AI request failed.'
      });
    }
  });

  app.post('/api/pair', async (req, res) => {
    try {
      const rawPhone = String(req.body?.phone || '');
      const norm = normalizePhoneNumber(rawPhone);
      if (!norm.ok) {
        res.status(400).json({ ok: false, error: norm.message });
        return;
      }

      const id = 'sl_' + crypto.randomBytes(6).toString('hex');
      const password = makeSessionPassword();
      const tierId = normalizeTierId(req.body?.tierId);
      const policy = getVoicePolicy(tierId);
      const record = {
        id,
        mode: 'pair',
        phone: norm.digits,
        password,
        status: 'initializing',
        pairCode: '',
        qr: '',
        jid: '',
        connectedPhone: '',
        ownerPushName: String(req.body?.username || '').trim().slice(0, 40),
        lastError: '',
        commandsHandled: 0,
        startedAtMs: Date.now(),
        welcomeSent: false,
        voiceDayKey: getTodayDayKey(),
        voiceCountToday: 0,
        config: {
          customBotTitle: policy.canCustomize ? String(req.body?.customBotTitle || '').trim().slice(0, 28) : '',
          customPrefix: /^[.!#/]$/.test(String(req.body?.customPrefix || '.')) ? String(req.body?.customPrefix) : '.',
          aiTone: 'smart',
          watermarkFree: Boolean(req.body?.watermarkFree || policy.watermarkFree),
          demoProActive: Boolean(req.body?.demoProActive || policy.canCustomize),
          tierId,
          voiceId: resolveVoiceForTier(req.body?.voiceId, tierId),
          randomVoiceEnabled: req.body?.randomVoiceEnabled !== false
        },
        groupState: createInitialGroupState(),
        sentMessageIds: new Set(),
        senderTimestamps: new Map(),
        sock: null
      };

      sessions.set(id, record);
      startBaileysSession(record).catch((err) => {
        record.status = 'error';
        record.lastError = err instanceof Error ? err.message : 'Unable to start WhatsApp socket.';
      });

      await waitUntilReady(record, 'pair', 15000);

      if (record.pairCode) {
        res.json({
          ok: true,
          ...serializeSession(record),
          sessionPassword: record.password
        });
        return;
      }

      res.status(502).json({
        ok: false,
        sessionId: record.id,
        status: record.status,
        error: record.lastError || 'WhatsApp servers did not issue a pairing code in time. Check host network access to web.whatsapp.com and try again.'
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected server error while pairing.'
      });
    }
  });

  app.post('/api/qr', async (req, res) => {
    try {
      const id = 'sl_' + crypto.randomBytes(6).toString('hex');
      const password = makeSessionPassword();
      const tierId = normalizeTierId(req.body?.tierId);
      const policy = getVoicePolicy(tierId);
      const record = {
        id,
        mode: 'qr',
        phone: '',
        password,
        status: 'initializing',
        pairCode: '',
        qr: '',
        jid: '',
        connectedPhone: '',
        ownerPushName: String(req.body?.username || '').trim().slice(0, 40),
        lastError: '',
        commandsHandled: 0,
        startedAtMs: Date.now(),
        welcomeSent: false,
        voiceDayKey: getTodayDayKey(),
        voiceCountToday: 0,
        config: {
          customBotTitle: policy.canCustomize ? String(req.body?.customBotTitle || '').trim().slice(0, 28) : '',
          customPrefix: /^[.!#/]$/.test(String(req.body?.customPrefix || '.')) ? String(req.body?.customPrefix) : '.',
          aiTone: 'smart',
          watermarkFree: Boolean(req.body?.watermarkFree || policy.watermarkFree),
          demoProActive: Boolean(req.body?.demoProActive || policy.canCustomize),
          tierId,
          voiceId: resolveVoiceForTier(req.body?.voiceId, tierId),
          randomVoiceEnabled: req.body?.randomVoiceEnabled !== false
        },
        groupState: createInitialGroupState(),
        sentMessageIds: new Set(),
        senderTimestamps: new Map(),
        sock: null
      };

      sessions.set(id, record);
      startBaileysSession(record).catch((err) => {
        record.status = 'error';
        record.lastError = err instanceof Error ? err.message : 'Unable to start WhatsApp QR socket.';
      });

      await waitUntilReady(record, 'qr', 15000);

      if (record.qr) {
        res.json({
          ok: true,
          ...serializeSession(record),
          sessionPassword: record.password
        });
        return;
      }

      res.status(502).json({
        ok: false,
        sessionId: record.id,
        status: record.status,
        error: record.lastError || 'WhatsApp servers did not issue a live QR code in time. Verify network access to web.whatsapp.com.'
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected server error while creating QR.'
      });
    }
  });

  app.get('/api/session/:id', (req, res) => {
    const record = sessions.get(String(req.params.id || ''));
    if (!record) {
      res.status(404).json({ ok: false, error: 'Session not found or expired.' });
      return;
    }
    res.json({ ok: true, ...serializeSession(record) });
  });

  app.post('/api/session/:id/config', (req, res) => {
    const record = sessions.get(String(req.params.id || ''));
    if (!record) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    const body = req.body || {};
    if (typeof body.tierId === 'string') {
      record.config.tierId = normalizeTierId(body.tierId);
    }
    const policy = getVoicePolicy(record.config.tierId);
    record.config.watermarkFree = policy.watermarkFree || Boolean(body.watermarkFree && policy.watermarkFree);
    if (typeof body.customBotTitle === 'string' && policy.canCustomize) {
      record.config.customBotTitle = body.customBotTitle.trim().slice(0, 28);
    }
    if (typeof body.customPrefix === 'string' && /^[.!#/]$/.test(body.customPrefix)) {
      record.config.customPrefix = body.customPrefix;
    }
    if (body.aiTone === 'smart' || body.aiTone === 'dev' || body.aiTone === 'concise') {
      record.config.aiTone = body.aiTone;
    }
    if (typeof body.voiceId === 'string') {
      record.config.voiceId = resolveVoiceForTier(body.voiceId, record.config.tierId);
    }
    if (typeof body.randomVoiceEnabled === 'boolean') {
      record.config.randomVoiceEnabled = body.randomVoiceEnabled;
    }
    if (typeof body.demoProActive === 'boolean') {
      record.config.demoProActive = body.demoProActive;
    }
    if (body.anti && typeof body.anti === 'object') {
      for (const k of ['antilink', 'antispam', 'antibot', 'antitag', 'antifake']) {
        if (typeof body.anti[k] === 'boolean') {
          record.groupState.anti[k] = body.anti[k];
        }
      }
    }
    res.json({ ok: true, ...serializeSession(record) });
  });

  app.post('/api/session/:id/disconnect', async (req, res) => {
    const id = String(req.params.id || '');
    const record = sessions.get(id);
    if (!record) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    record.status = 'closed';
    try {
      await record.sock?.logout();
    } catch {
      try {
        record.sock?.end(undefined);
      } catch {
        // ignore
      }
    }
    sessions.delete(id);
    cleanupSessionFiles(id);
    res.json({ ok: true });
  });

  const distDir = path.resolve(__dirname, 'dist');
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      const stats = buildLiveStatsPayload();
      const connectHref = liveTunnelUrl
        ? `${WEBSITE_URL}/?bot=${encodeURIComponent(liveTunnelUrl)}`
        : WEBSITE_URL;
      res.type('html').send(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Sunlit Bot Host</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#080c14;color:#f8fafc;font-family:system-ui,sans-serif;}
    .card{max-width:480px;width:100%;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.2);border-radius:20px;padding:24px;}
    h1{margin:0 0 8px;font-size:22px;}
    p{color:#cbd5e1;font-size:14px;line-height:1.5;}
    code{display:block;padding:10px 12px;border-radius:10px;background:rgba(0,0,0,0.45);word-break:break-all;font-size:13px;margin:10px 0;}
    a.btn{display:inline-block;margin-top:10px;padding:11px 16px;border-radius:12px;background:#ffffff;color:#080c14;font-weight:700;text-decoration:none;}
  </style>
</head>
<body>
  <div class="card">
    <h1>Sunlit Bot Host is Live</h1>
    <p>AI Ready: <strong>${stats.aiReady ? 'YES' : 'NO (set GEMINI_API_KEY)'}</strong> · Online Bots: <strong>${stats.onlineBots}</strong></p>
    <p>HTTPS Tunnel Bridge (${tunnelStatus}):</p>
    <code>${liveTunnelUrl || 'Waiting for Cloudflare quick tunnel (check server logs)...'}</code>
    <a class="btn" href="${connectHref}">Open Sunlit Tool Website</a>
  </div>
</body>
</html>`);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sunlit Bot Host listening on http://0.0.0.0:${PORT}`);
    startCloudflareQuickTunnel(PORT);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Sunlit Bot Host:', err);
  process.exit(1);
});
