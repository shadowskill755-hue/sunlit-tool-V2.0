import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOT_WATERMARK,
  ALL_BOT_COMMANDS,
  BOT_COMMANDS_DIRECTORY,
  getGreetingData,
  pickDynamicPrompt,
  HOME_DYNAMIC_PROMPTS,
  toMathBoldItalic,
  formatBotResponse,
  normalizePhoneNumber,
  generatePairCode,
  generateQrPairingPayload,
  maskPhoneNumber,
  evaluateMathExpression,
  generateQrMatrix,
  createInitialGroupState,
  buildBotMenuText,
  executeBotCommand
} from './botEngine.ts';

test('getGreetingData returns morning, afternoon, and evening greetings with username', () => {
  const m = getGreetingData('Shadow', new Date('2026-06-01T08:30:00'));
  assert.equal(m.kicker, 'Welcome back');
  assert.equal(m.headline, 'Good morning, Shadow');
  assert.equal(m.period, 'morning');

  const a = getGreetingData('Shadow', new Date('2026-06-01T14:15:00'));
  assert.equal(a.headline, 'Good afternoon, Shadow');
  assert.equal(a.period, 'afternoon');

  const e = getGreetingData('Shadow', new Date('2026-06-01T20:45:00'));
  assert.equal(e.headline, 'Good evening, Shadow');
  assert.equal(e.period, 'evening');

  assert.ok(HOME_DYNAMIC_PROMPTS.length >= 4);
  assert.notEqual(pickDynamicPrompt(0), pickDynamicPrompt(1));
});

test('toMathBoldItalic formats prose as 𝒂𝒃𝒄𝒅 𝑨𝑩𝑪𝑫 and preserves URLs and watermark', () => {
  const styled = toMathBoldItalic('abcd ABCD https://sunlit-tool.shadowskill755.workers.dev');
  assert.ok(styled.startsWith('𝒂𝒃𝒄𝒅 𝑨𝑩𝑪𝑫'));
  assert.ok(styled.includes('https://sunlit-tool.shadowskill755.workers.dev'));

  const msg = formatBotResponse('Hello world');
  assert.ok(msg.endsWith(BOT_WATERMARK));
  assert.ok(msg.includes('𝑯𝒆𝒍𝒍𝒐'));
});

test('phone normalization, masking, and 8-char WhatsApp pair code generation work cleanly', () => {
  assert.equal(normalizePhoneNumber('123').ok, false);
  const ok = normalizePhoneNumber('+234 808 849 7159');
  assert.equal(ok.ok, true);
  assert.equal(ok.digits, '2348088497159');
  assert.equal(maskPhoneNumber(ok.digits), '+234••••7159');

  const code = generatePairCode(ok.digits, 1760000000000);
  assert.match(code, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
});

test('safe math expression evaluator computes expressions without eval', () => {
  assert.equal(evaluateMathExpression('(45 * 12) + sqrt(144)').value, 552);
  assert.equal(evaluateMathExpression('2 ^ 5').value, 32);
  assert.equal(evaluateMathExpression('10 / 0').ok, false);
});

test('QR code matrix encoder builds valid square finder patterns', () => {
  const mat = generateQrMatrix('https://sunlit-tool.shadowskill755.workers.dev');
  assert.ok(mat.length >= 21);
  assert.equal(mat.length, mat[0].length);
  // Top-left 7x7 finder outer border must be dark
  for (let i = 0; i < 7; i++) {
    assert.equal(mat[0][i], true);
    assert.equal(mat[i][0], true);
  }
});

test('buildBotMenuText contains requested menu framing, pushname, and watermark', () => {
  const menu = buildBotMenuText('ShadowSkill');
  assert.ok(menu.includes('╭━━〔 𝑺𝑼𝑵𝑳𝑰𝑻 𝑻𝑶𝑶𝑳 〕━━╮'));
  assert.ok(menu.includes('Welcome, ShadowSkill'));
  assert.ok(menu.includes('> 𝑯𝒆𝒙 𝒕𝒆𝒄𝒉'));
  assert.ok(menu.includes('https://sunlit-tool.shadowskill755.workers.dev'));
  assert.ok(menu.endsWith(BOT_WATERMARK));
});

test('all 46+ Sunlit-Bot commands execute cleanly with watermark and group state mutations', async () => {
  const groupState = createInitialGroupState();
  const sampleArgs: Record<string, string> = {
    '.help': '.qr',
    '.ai': 'how do I deploy?',
    '.gpt': 'summarize node.js',
    '.imagine': 'neon sunset mountains',
    '.vision': 'describe photo',
    '.translate': 'fr Hello',
    '.sticker': 'Sunlit',
    '.take': 'MyPack | Shadow',
    '.playmusic': 'Night Drive',
    '.shorturl': 'https://sunlit-tool.shadowskill755.workers.dev',
    '.qr': 'https://sunlit-tool.shadowskill755.workers.dev',
    '.weather': 'Lagos',
    '.calculate': '25 * 4 + 10',
    '.kick': 'Kemi',
    '.add': 'Tunde',
    '.promote': 'Chinedu',
    '.demote': 'Chinedu',
    '.warn': 'Tunde',
    '.unwarn': 'Tunde',
    '.ban': 'BadActor',
    '.unban': 'BadActor',
    '.antilink': 'on',
    '.setname': 'Sunlit VIP Lounge',
    '.setdesc': 'Top builders',
    '.poll': 'Best Tool? | File Maker | ZIP Studio | Bot'
  };

  assert.ok(ALL_BOT_COMMANDS.length >= 46);

  for (const cmd of ALL_BOT_COMMANDS) {
    const input = sampleArgs[cmd] ? `${cmd} ${sampleArgs[cmd]}` : cmd;
    const res = await executeBotCommand(input, {
      pushname: 'ShadowSkill',
      pairedPhone: '2348088497159',
      tierLabel: 'Pro Max',
      groupState,
      attachedImageName: cmd === '.vision' ? 'sample.jpg' : undefined
    });
    assert.ok(res.reply.endsWith(BOT_WATERMARK), `${cmd} reply must end with watermark`);
    assert.ok(res.reply.length > BOT_WATERMARK.length + 10, `${cmd} must produce content`);
  }

  assert.equal(groupState.name, 'Sunlit VIP Lounge');
  assert.equal(groupState.stickerMeta.pack, 'MyPack');
  assert.equal(groupState.polls.length, 1);

  // Conversational AI message without dot prefix also gets stylized reply + watermark
  const chatRes = await executeBotCommand('Can you tell me a joke?', {
    pushname: 'ShadowSkill',
    groupState
  });
  assert.equal(chatRes.commandUsed, '.ai');
  assert.ok(chatRes.reply.includes('𝒂𝒓𝒓𝒂𝒚𝒔'));
  assert.ok(chatRes.reply.endsWith(BOT_WATERMARK));
});

test('BOT_COMMANDS_DIRECTORY covers all 51 commands including .customize and generateQrPairingPayload encodes pairing links', () => {
  assert.equal(ALL_BOT_COMMANDS.length, 51);
  assert.equal(BOT_COMMANDS_DIRECTORY.length, 51);
  assert.ok(ALL_BOT_COMMANDS.includes('.customize'));
  const cmdSet = new Set(BOT_COMMANDS_DIRECTORY.map((c) => c.cmd));
  for (const cmd of ALL_BOT_COMMANDS) {
    assert.ok(cmdSet.has(cmd), `Missing ${cmd} from BOT_COMMANDS_DIRECTORY`);
  }

  const qrUrl = generateQrPairingPayload('2348088497159', 1760000000000);
  assert.ok(qrUrl.startsWith('https://sunlit-tool.shadowskill755.workers.dev/#pair='));
  assert.ok(qrUrl.includes('%2B234'));

  const qrStudio = generateQrPairingPayload('studio', 1760000000000);
  assert.ok(qrStudio.includes('studio-session'));
});

test('Demo Pro options support custom prefixes, custom header, watermark toggle, and AI tones', async () => {
  const groupState = createInitialGroupState();

  const menuRes = await executeBotCommand('!menu', {
    pushname: 'ShadowSkill',
    groupState,
    demoProActive: true,
    customPrefix: '!',
    customBotTitle: 'SHADOW VIP',
    watermarkFree: true
  });
  assert.equal(menuRes.commandUsed, '.menu');
  assert.ok(menuRes.reply.includes('╭━━〔 SHADOW VIP 〕━━╮'));
  assert.ok(!menuRes.reply.includes(BOT_WATERMARK));
  assert.ok(menuRes.reply.endsWith('> SHADOW VIP · Pro'));

  const devAi = await executeBotCommand('#ai optimize workflow', {
    pushname: 'ShadowSkill',
    groupState,
    demoProActive: true,
    customPrefix: '#',
    aiTone: 'dev'
  });
  assert.equal(devAi.commandUsed, '.ai');
  assert.ok(devAi.reply.includes('𝑫𝒆𝒗𝒆𝒍𝒐𝒑𝒆𝒓'));

  const conciseAi = await executeBotCommand('/ai deploy checklist', {
    pushname: 'ShadowSkill',
    groupState,
    demoProActive: true,
    customPrefix: '/',
    aiTone: 'concise'
  });
  assert.equal(conciseAi.commandUsed, '.ai');
  assert.ok(conciseAi.reply.includes('𝑫𝒐𝒏𝒆'));
});
