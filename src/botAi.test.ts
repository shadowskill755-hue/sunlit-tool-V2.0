import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCustomizeCommand,
  buildFirstPairWelcomeDm,
  canConsumeVoiceQuota,
  createSimulatedGroupToolExecutor,
  detectShieldViolation,
  getVoicePolicy,
  isSamePhone,
  normalizeJidPhone,
  renderTopicStickerWebp,
  resolveParticipantMatch,
  shouldBotRespondToMessage,
  stripBotWatermarkAndPromo
} from './botAi.ts';
import { createInitialGroupState } from './botEngine.ts';

test('shouldBotRespondToMessage triggers on sunlit/sunlit bot mentions and direct replies while ignoring bot self-IDs', () => {
  assert.equal(
    shouldBotRespondToMessage({
      text: 'hey sunlit lock down the gc',
      isGroup: true,
      botJid: '2348088497159:1@s.whatsapp.net',
      isBotSentId: false
    }),
    true
  );

  assert.equal(
    shouldBotRespondToMessage({
      text: 'hello sunlit bot',
      isGroup: false,
      botJid: '2348088497159@s.whatsapp.net'
    }),
    true
  );

  assert.equal(
    shouldBotRespondToMessage({
      text: 'hey sunlit',
      isGroup: true,
      isBotSentId: true
    }),
    false
  );

  assert.equal(
    shouldBotRespondToMessage({
      text: 'random group chatter without bot mention',
      isGroup: true,
      botJid: '2348088497159@s.whatsapp.net'
    }),
    false
  );

  assert.equal(
    shouldBotRespondToMessage({
      text: 'thanks, unlock it now',
      isGroup: true,
      botJid: '2348088497159:2@s.whatsapp.net',
      quotedParticipant: '2348088497159@s.whatsapp.net'
    }),
    true
  );
});

test('detectShieldViolation enforces antilink, antitag, and antispam for non-admins and spares admins', () => {
  const g = createInitialGroupState();
  g.anti.antilink = true;
  g.anti.antitag = true;
  g.anti.antispam = true;

  const linkBad = detectShieldViolation({
    text: 'join https://chat.whatsapp.com/abc123',
    mentionsCount: 0,
    isPrivileged: false,
    groupState: g,
    recentTimestamps: [],
    nowMs: 10_000
  });
  assert.equal(linkBad.violation, 'antilink');

  const linkAdmin = detectShieldViolation({
    text: 'join https://chat.whatsapp.com/abc123',
    mentionsCount: 0,
    isPrivileged: true,
    groupState: g,
    recentTimestamps: [],
    nowMs: 10_000
  });
  assert.equal(linkAdmin.violation, null);

  const tagBad = detectShieldViolation({
    text: 'look everyone',
    mentionsCount: 6,
    isPrivileged: false,
    groupState: g,
    recentTimestamps: [],
    nowMs: 12_000
  });
  assert.equal(tagBad.violation, 'antitag');

  const spamBad = detectShieldViolation({
    text: 'hi',
    mentionsCount: 0,
    isPrivileged: false,
    groupState: g,
    recentTimestamps: [9000, 9500, 10000, 11000],
    nowMs: 12_000
  });
  assert.equal(spamBad.violation, 'antispam');
});

test('buildFirstPairWelcomeDm and participant matcher resolve targets cleanly', () => {
  const dm = buildFirstPairWelcomeDm('ShadowSkill');
  assert.ok(dm.includes('@𝑺𝒉𝒂𝒅𝒐𝒘𝑺𝒌𝒊𝒍𝒍'));
  assert.ok(dm.includes('𝑺𝒖𝒏𝒍𝒊𝒕 𝒊𝒔 𝒖𝒑 𝒂𝒏𝒅 𝒓𝒖𝒏𝒏𝒊𝒏𝒈'));
  assert.ok(dm.includes('https://sunlit-tool.shadowskill755.workers.dev'));

  assert.equal(normalizeJidPhone('2348088497159:12@s.whatsapp.net'), '2348088497159');
  assert.equal(isSamePhone('2348088497159:3@s.whatsapp.net', '2348088497159@s.whatsapp.net'), true);

  const match = resolveParticipantMatch('Ada', [
    { id: '2348011111111@s.whatsapp.net', name: 'Tunde', admin: null },
    { id: '2348022222222@s.whatsapp.net', name: 'Adaeze', admin: 'admin' }
  ]);
  assert.equal(match?.name, 'Adaeze');
});

test('simulated group tool executor mutates group state cleanly and topic sticker WebP renders', async () => {
  const g = createInitialGroupState();
  let reacted = '';
  let stickered = '';
  const exec = createSimulatedGroupToolExecutor(
    g,
    (e) => { reacted = e; },
    (l, em) => { stickered = `${l}:${em}`; }
  );

  await exec.lockGroup();
  assert.equal(g.isOpen, false);
  await exec.unlockGroup();
  assert.equal(g.isOpen, true);
  await exec.setShield('antitag', true);
  assert.equal(g.anti.antitag, true);
  await exec.reactEmoji('🔥');
  assert.equal(reacted, '🔥');
  await exec.sendTopicSticker('LOCKED', '🔒');
  assert.equal(stickered, 'LOCKED:🔒');

  const webp = await renderTopicStickerWebp('SUNLIT AI', '⚡');
  assert.ok(webp === null || (Buffer.isBuffer(webp) && webp.subarray(0, 4).toString('ascii') === 'RIFF'));
});

test('voice policy and daily quota enforce 5/day Male (Free), 10/day Male (Pro), all 3 voices (Pro Plus), and watermark removal (Pro Max)', () => {
  const freePolicy = getVoicePolicy('free');
  assert.equal(freePolicy.dailyLimit, 5);
  assert.deepEqual(freePolicy.allowedVoices, ['male']);
  assert.equal(freePolicy.canCustomize, false);
  assert.equal(freePolicy.watermarkFree, false);

  const proPolicy = getVoicePolicy('pro');
  assert.equal(proPolicy.dailyLimit, 10);
  assert.deepEqual(proPolicy.allowedVoices, ['male']);
  assert.equal(proPolicy.canCustomize, false);

  const plusPolicy = getVoicePolicy('pro-plus');
  assert.deepEqual(plusPolicy.allowedVoices, ['male', 'female', 'studio']);
  assert.equal(plusPolicy.canCustomize, true);
  assert.equal(plusPolicy.watermarkFree, false);

  const maxPolicy = getVoicePolicy('pro-max');
  assert.deepEqual(maxPolicy.allowedVoices, ['male', 'female', 'studio']);
  assert.equal(maxPolicy.canCustomize, true);
  assert.equal(maxPolicy.watermarkFree, true);

  assert.equal(canConsumeVoiceQuota({ tierId: 'free', usedToday: 4, requestedVoice: 'male' }).ok, true);
  assert.equal(canConsumeVoiceQuota({ tierId: 'free', usedToday: 5, requestedVoice: 'male' }).ok, false);
  assert.equal(canConsumeVoiceQuota({ tierId: 'free', usedToday: 0, requestedVoice: 'female' }).ok, false);
  assert.equal(canConsumeVoiceQuota({ tierId: 'pro', usedToday: 9, requestedVoice: 'male' }).ok, true);
  assert.equal(canConsumeVoiceQuota({ tierId: 'pro', usedToday: 10, requestedVoice: 'male' }).ok, false);
  assert.equal(canConsumeVoiceQuota({ tierId: 'pro-plus', usedToday: 0, requestedVoice: 'studio' }).ok, true);
});

test('applyCustomizeCommand gates Pro Plus and mutates name, voice, and random voice toggle; stripBotWatermarkAndPromo removes watermark', () => {
  const baseCfg = { customBotTitle: 'Sunlit Bot', voiceId: 'male' as const, randomVoiceEnabled: true };

  const freeAttempt = applyCustomizeCommand('.customize name ShadowBot', baseCfg, 'free');
  assert.equal(freeAttempt.matched, true);
  assert.equal(freeAttempt.ok, false);
  assert.equal(freeAttempt.requiresUpgrade, true);

  const nameRes = applyCustomizeCommand('.customize name Atlas VIP', baseCfg, 'pro-plus');
  assert.equal(nameRes.ok, true);
  assert.equal(nameRes.nextConfig.customBotTitle, 'Atlas VIP');
  assert.ok(nameRes.message.includes('𝑨𝒕𝒍𝒂𝒔 𝑽𝑰𝑷'));
  assert.ok(nameRes.message.includes('https://sunlit-tool.shadowskill755.workers.dev'));

  const voiceRes = applyCustomizeCommand('.customize voice female', nameRes.nextConfig, 'pro-plus');
  assert.equal(voiceRes.ok, true);
  assert.equal(voiceRes.nextConfig.voiceId, 'female');

  const randomRes = applyCustomizeCommand('.customize random off', voiceRes.nextConfig, 'pro-max');
  assert.equal(randomRes.ok, true);
  assert.equal(randomRes.nextConfig.randomVoiceEnabled, false);
  assert.ok(!randomRes.message.includes('sunlit-tool.shadowskill755.workers.dev'));

  const cleaned = stripBotWatermarkAndPromo(
    'Hey! Group locked.\n\n> 𝑺𝒖𝒏𝒍𝒊𝒕-𝒃𝒐𝒕(𝒑𝒂𝒊𝒓)\nhttps://sunlit-tool.shadowskill755.workers.dev'
  );
  assert.equal(cleaned, 'Hey! Group locked.');
});
