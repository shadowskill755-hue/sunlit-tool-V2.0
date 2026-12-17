import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const htmlPath = path.resolve(process.cwd(), 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

function createHarness() {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'index.html must contain an inline <script>');

  const elements = new Map<string, any>();
  const makeEl = (id: string) => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    href: '',
    checked: id !== 'optDarkMode',
    style: {},
    classList: {
      set: new Set<string>(),
      add(c: string) { this.set.add(c); },
      remove(c: string) { this.set.delete(c); },
      toggle(c: string, force?: boolean) {
        if (force === undefined) {
          if (this.set.has(c)) this.set.delete(c);
          else this.set.add(c);
        } else if (force) this.set.add(c);
        else this.set.delete(c);
      },
      contains(c: string) { return this.set.has(c); }
    },
    setAttribute(k: string, v: string) { (this as any).attributes[k] = v; },
    attributes: {} as Record<string, string>,
    click() {},
    remove() {}
  });

  const getEl = (id: string) => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };

  const context: any = {
    document: {
      hidden: false,
      documentElement: makeEl('html'),
      getElementById: getEl,
      querySelector: () => makeEl('meta'),
      querySelectorAll: () => [],
      createElement: () => makeEl('created'),
      addEventListener() {},
      removeEventListener() {},
      body: { appendChild() {} }
    },
    navigator: { userAgent: 'Mozilla/5.0' },
    window: {},
    TextEncoder,
    Uint8Array,
    DataView,
    Blob,
    URL: { createObjectURL: () => 'blob:mock' },
    btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: () => 0,
    alert: () => {},
    prompt: () => '',
    console
  };

  vm.runInNewContext(scriptMatch[1], context);
  return { context, getEl };
}

test('forced light mode meta and CSS rules are present in index.html', () => {
  assert.match(html, /<meta\s+name="color-scheme"\s+content="light only"\s*\/?>/i);
  assert.match(html, /color-scheme:\s*light only;/);
  assert.match(html, /@media\s*\(prefers-color-scheme:\s*dark\)/);
});

test('Sunlit Tool Gemini-style animated logo emerges to the RIGHT of the icon inside left .brand', () => {
  assert.match(html, /<div class="brand">\s*<div class="sunlit-brand" aria-label="Sunlit Tool">\s*<span class="sunlit-logo-icon"/);
  assert.match(html, /<span class="sunlit-text-clip">\s*<span class="sunlit-text">Sunlit Tool<\/span>/);
  assert.match(html, /id="sunlitGeminiGrad"/);
  assert.match(html, /transform:\s*translateX\(-105%\)/);
  assert.match(html, /margin-left:\s*7px/);
});

test('Pro tiers define honest features, durations (5 days, 2 weeks, 3 weeks), and NGN prices 200, 500, 1000', () => {
  const { context, getEl } = createHarness();
  const tiersHtml = getEl('proTierBoxes').innerHTML;

  assert.match(tiersHtml, /₦200/);
  assert.match(tiersHtml, /₦500/);
  assert.match(tiersHtml, /₦1,000/);
  assert.match(tiersHtml, /5 days/);
  assert.match(tiersHtml, /2 weeks/);
  assert.match(tiersHtml, /3 weeks/);

  // Ensure unimplemented fake features are not present
  assert.doesNotMatch(tiersHtml, /Search web/i);
  assert.doesNotMatch(tiersHtml, /Read docs/i);

  // Default selected tier is pro-max
  assert.match(tiersHtml, /class="tier-box selected"\s+data-tier-id="pro-max"/);

  // Tapping Pro moves blue select border to Pro
  context.selectProTier('pro');
  const afterPro = getEl('proTierBoxes').innerHTML;
  assert.match(afterPro, /class="tier-box selected"\s+data-tier-id="pro"/);
  assert.doesNotMatch(afterPro, /class="tier-box selected"\s+data-tier-id="pro-max"/);

  // Tapping Pro Plus moves blue select border to Pro Plus
  context.selectProTier('pro-plus');
  const afterPlus = getEl('proTierBoxes').innerHTML;
  assert.match(afterPlus, /class="tier-box selected"\s+data-tier-id="pro-plus"/);
});

test('selecting a currency updates all 3 tier prices cleanly (200, 500, 1000 NGN base)', () => {
  const { context, getEl } = createHarness();

  context.selectCurrency('USD');
  const usdHtml = getEl('proTierBoxes').innerHTML;
  assert.match(usdHtml, /\$0\.13/);
  assert.match(usdHtml, /\$0\.32/);
  assert.match(usdHtml, /\$0\.65/);
  assert.match(usdHtml, />USD</);

  context.selectCurrency('GBP');
  const gbpHtml = getEl('proTierBoxes').innerHTML;
  assert.match(gbpHtml, /£0\.10/);
  assert.match(gbpHtml, /£0\.25/);
  assert.match(gbpHtml, /£0\.51/);
  assert.match(gbpHtml, />GBP</);
});

test('Pay modal renders bank icons, avoids raw custom URL schemes, and builds WhatsApp evidence link', () => {
  const { context, getEl } = createHarness();

  context.openPayModal('pro-plus');
  assert.equal(getEl('payAccountNumber').textContent, '8088497159');
  assert.equal(getEl('payBankName').textContent, 'PalmPay');
  assert.equal(getEl('payPresetAmount').textContent, '₦500');
  assert.equal(getEl('payModalBackdrop').classList.contains('open'), true);
  assert.match(getEl('payBankGrid').innerHTML, /PalmPay/);
  assert.match(getEl('payBankGrid').innerHTML, /OPay/);

  const bankUrls = context.buildBankLaunchUrls('palmpay', context.getTierById('pro-plus'));
  assert.ok(bankUrls.webUrl.startsWith('https://'));
  assert.ok(!bankUrls.appUrl.startsWith('palmpay://'));
  assert.match(bankUrls.webUrl, /account=8088497159/);
  assert.match(bankUrls.webUrl, /bank=PalmPay/);
  assert.match(bankUrls.webUrl, /amount=500/);

  const waUrl = context.buildWhatsAppEvidenceUrl({
    tier: context.getTierById('pro-plus'),
    currency: context.getActiveCurrency(),
    username: 'Adaeze Chukwu',
    bankUsed: 'OPay',
    screenshotName: 'receipt.png'
  });
  assert.ok(waUrl.startsWith('https://wa.me/2349018841424?text='));
  const decoded = decodeURIComponent(waUrl.split('?text=')[1]);
  assert.match(decoded, /Pro Plus/);
  assert.match(decoded, /₦500/);
  assert.match(decoded, /8088497159 \(PalmPay\)/);
});

test('100 encrypted activation key hashes unlock matching tiers once, stay dead for life, and leak zero plaintext keys in source', async () => {
  const crypto = await import('node:crypto');
  const { context, getEl } = createHarness();
  const vault = context.ENCRYPTED_KEY_VAULT;

  assert.equal(vault.length, 100);
  const uniqueHashes = new Set(vault.map((v: any) => v.h));
  assert.equal(uniqueHashes.size, 100);
  for (const item of vault) {
    assert.match(item.h, /^[a-f0-9]{64}$/);
  }
  assert.equal(vault.filter((v: any) => v.tierId === 'pro').length, 34);
  assert.equal(vault.filter((v: any) => v.tierId === 'pro-plus').length, 33);
  assert.equal(vault.filter((v: any) => v.tierId === 'pro-max').length, 33);

  // Source code must NOT expose plaintext keys or deterministic generator formula
  assert.doesNotMatch(html, /pro_[2-9A-HJ-NP-Z]{6,}/);
  assert.doesNotMatch(html, /pro plus_[2-9A-HJ-NP-Z]{6,}/);
  assert.doesNotMatch(html, /pro max_[2-9A-HJ-NP-Z]{6,}/);
  assert.doesNotMatch(html, /makeToken\(/);

  // Built-in pure-JS SHA-256 matches Node crypto bit-for-bit
  const sampleKey = 'pro plus_TESTUNIT99';
  const expectedDigest = crypto
    .createHash('sha256')
    .update('SUNLIT_KEY_ENC_V2::' + sampleKey.toLowerCase(), 'utf8')
    .digest('hex');
  assert.equal(context.hashActivationKey(sampleKey), expectedDigest);

  // Test redeeming a synthetic encrypted vault entry once and verifying reuse fails
  vault.push({ h: expectedDigest, tierId: 'pro-plus', label: 'Pro Plus', duration: '2 weeks' });
  const res1 = context.redeemActivationKey(sampleKey);
  assert.equal(res1.ok, true);
  assert.equal(getEl('drawerProfileTierText').textContent, 'Pro Plus · 2 weeks');

  const reuse = context.redeemActivationKey(sampleKey);
  assert.equal(reuse.ok, false);
  assert.match(reuse.message, /already been used/i);

  const bad = context.redeemActivationKey('pro_INVALID00');
  assert.equal(bad.ok, false);
});

test('Settings Turn on Dark Mode toggle switches theme cleanly while defaulting to Light Mode', () => {
  const { context, getEl } = createHarness();
  assert.equal(getEl('optDarkMode').checked, false);

  context.toggleDarkMode(true);
  assert.equal(getEl('optDarkMode').checked, true);
  assert.equal(context.document.documentElement.attributes['data-theme'], 'dark');

  context.toggleDarkMode(false);
  assert.equal(getEl('optDarkMode').checked, false);
  assert.equal(context.document.documentElement.attributes['data-theme'], 'light');
  assert.match(html, /Turn on Dark Mode/);
  assert.match(html, /prompt:\s*"select_account"/);
});

test('onboarding screens, WhatsApp channel, and separate Terms/Privacy screens are present', () => {
  assert.match(html, /https:\/\/whatsapp\.com\/channel\/0029VbDMj671yT21Oy4JuZ1i/);
  assert.match(html, /welcome to sunlit tool all in one toolkits/);
  assert.match(html, /id="legalTermsScreen"/);
  assert.match(html, /id="legalPrivacyScreen"/);
  assert.match(html, /id="stageBlackSetup"/);
  assert.match(html, /Setting up account\.\.\./);
  assert.match(html, /id="avatarCropBackdrop"/);
});

test('existing dotfile sanitization and ZIP builder remain intact', () => {
  const { context } = createHarness();
  assert.equal(context.sanitizeExactPath('_.env'), '.env');
  assert.equal(context.hasValidExtension('.env'), true);
  assert.equal(context.hasValidExtension('README'), false);

  const zipBytes = context.createPureZip([
    { path: '.env', bytes: new TextEncoder().encode('KEY=123'), isDir: false }
  ]);
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
});

test('Pro, Pro Plus, and Pro Max activation turns tier button into live countdown and reverts when expired', async () => {
  const crypto = await import('node:crypto');
  const { context, getEl } = createHarness();
  const baseNow = 1_760_000_000_000;

  // Helper to mint synthetic vault key inside test harness only
  const mintTestKey = (tierId: string, label: string, duration: string, suffix: string) => {
    const raw = (tierId === 'pro-plus' ? 'pro plus_' : tierId === 'pro-max' ? 'pro max_' : 'pro_') + suffix;
    const h = crypto.createHash('sha256').update('SUNLIT_KEY_ENC_V2::' + raw.toLowerCase(), 'utf8').digest('hex');
    context.ENCRYPTED_KEY_VAULT.push({ h, tierId, label, duration });
    return raw;
  };

  assert.equal(context.formatCountdown(5 * 86400000), '5d 00h 00m 00s');
  assert.equal(context.formatCountdown(5 * 86400000 - 1500), '4d 23h 59m 59s');
  assert.equal(context.formatCountdown(65000), '00h 01m 05s');

  // Activate Pro (5 days)
  const proKey = mintTestKey('pro', 'Pro', '5 days', 'CNTDN11');
  const rPro = context.redeemActivationKey(proKey, baseNow);
  assert.equal(rPro.ok, true);
  let htmlPro = getEl('proTierBoxes').innerHTML;
  assert.match(htmlPro, /data-active-countdown="pro"/);
  assert.match(htmlPro, /5d 00h 00m 00s/);
  assert.match(htmlPro, /₦500/); // Pro Plus remains buyable
  assert.match(htmlPro, /₦1,000/); // Pro Max remains buyable

  // Fast-forward 2 days into Pro countdown
  context.renderProTierBoxes(baseNow + 2 * 86400000);
  assert.match(getEl('proTierBoxes').innerHTML, /3d 00h 00m 00s/);

  // Expire Pro after 5 days -> button cleanly reverts back to ₦200 Pay button
  context.renderProTierBoxes(baseNow + 5 * 86400000);
  const afterExpire = getEl('proTierBoxes').innerHTML;
  assert.doesNotMatch(afterExpire, /data-active-countdown="pro"/);
  assert.match(afterExpire, /₦200/);
  assert.equal(getEl('drawerProfileTierText').textContent, 'Free User');

  // Activate Pro Plus (2 weeks = 14 days)
  const plusKey = mintTestKey('pro-plus', 'Pro Plus', '2 weeks', 'CNTDN22');
  context.redeemActivationKey(plusKey, baseNow);
  assert.match(getEl('proTierBoxes').innerHTML, /data-active-countdown="pro-plus"/);
  assert.match(getEl('proTierBoxes').innerHTML, /14d 00h 00m 00s/);

  // Activate Pro Max (3 weeks = 21 days)
  const maxKey = mintTestKey('pro-max', 'Pro Max', '3 weeks', 'CNTDN33');
  context.redeemActivationKey(maxKey, baseNow);
  assert.match(getEl('proTierBoxes').innerHTML, /data-active-countdown="pro-max"/);
  assert.match(getEl('proTierBoxes').innerHTML, /21d 00h 00m 00s/);
});

test('GitHub update.json comparison notifies user when newer release notes exist and degrades silently offline', async () => {
  const { context, getEl } = createHarness();
  assert.equal(context.compareVersions('1.2.0', '1.0.0'), 1);
  assert.equal(context.compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(context.compareVersions('0.9.5', '1.0.0'), -1);

  // Mock fetch returning a newer GitHub update.json release
  context.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      version: '1.3.0',
      title: 'Sunlit Tool v1.3.0',
      notes: ['Faster offline ZIP engine', 'Added new Pro countdown widget'],
      downloadUrl: 'https://github.com/example/sunlit-tool/releases/latest'
    })
  });

  const res = await context.checkForAppUpdate({ manual: true, customUrl: 'https://raw.githubusercontent.com/example/sunlit-tool/main/update.json' });
  assert.equal(res.ok, true);
  assert.equal(res.hasUpdate, true);
  assert.equal(getEl('updateBanner').classList.contains('show'), true);
  assert.equal(getEl('updateModalBackdrop').classList.contains('open'), true);
  assert.match(getEl('updateNotesList').innerHTML, /Faster offline ZIP engine/);
  assert.equal(getEl('updateDownloadBtn').href, 'https://github.com/example/sunlit-tool/releases/latest');

  // Offline check never throws
  context.navigator.onLine = false;
  const offRes = await context.checkForAppUpdate({ manual: false });
  assert.equal(offRes.ok, false);
  assert.equal(offRes.offline, true);
});

test('GitHub update settings panel is hidden for regular users and shown only for verified admin shadowskill755@gmail.com', () => {
  const { context, getEl } = createHarness();

  // Default guest user -> hidden
  assert.equal(context.isAdminAccount(), false);
  assert.equal(getEl('adminGithubSettingsBlock').style.display, 'none');

  // Unverified local Create Account impersonating admin email -> still hidden
  getEl('authEmailInput').value = 'shadowskill755@gmail.com';
  getEl('authPasswordInput').value = '123456';
  context.chooseSignInMethod('account');
  context.syncAdminUI();
  assert.equal(context.isAdminAccount(), false);
  assert.equal(getEl('adminGithubSettingsBlock').style.display, 'none');

  // Different verified Google user -> hidden
  context.window.__sunlitFirebase = {
    getAuthUser: () => ({ uid: 'u-other', email: 'someone@gmail.com', emailVerified: true })
  };
  context.syncAdminUI();
  assert.equal(context.isAdminAccount(), false);
  assert.equal(getEl('adminGithubSettingsBlock').style.display, 'none');

  // Verified Google admin shadowskill755@gmail.com -> shown
  context.window.__sunlitFirebase = {
    getAuthUser: () => ({ uid: 'u-admin', email: 'shadowskill755@gmail.com', emailVerified: true })
  };
  context.syncAdminUI();
  assert.equal(context.isAdminAccount(), true);
  assert.equal(getEl('adminGithubSettingsBlock').style.display, '');
});

test('Log Out button sits below Activate Key in profile modal, signs out, preserves redeemed keys & theme, and returns to Sign In', async () => {
  const crypto = await import('node:crypto');
  const { context, getEl } = createHarness();

  // Verify Log Out button appears after Activate Key inside #activationModalBackdrop
  const modalSliceMatch = html.match(/id="activationModalBackdrop"[\s\S]*?id="updateModalBackdrop"/);
  assert.ok(modalSliceMatch);
  const activateIdx = modalSliceMatch[0].indexOf('Activate Key');
  const logoutIdx = modalSliceMatch[0].indexOf('id="btnLogoutAccount"');
  assert.ok(activateIdx > 0 && logoutIdx > activateIdx, 'Log Out button must be below Activate Key');

  // Set up signed-in admin + Dark Mode + redeemed lifetime key
  let signedOutCalled = false;
  let currentAuthUser: any = { uid: 'u-admin', email: 'shadowskill755@gmail.com', emailVerified: true };
  context.window.__sunlitFirebase = {
    getAuthUser: () => currentAuthUser,
    signOutAccount: async () => {
      signedOutCalled = true;
      currentAuthUser = null;
    }
  };
  context.toggleDarkMode(true);

  const sampleKey = 'pro_LOGOUT99';
  const digest = crypto.createHash('sha256').update('SUNLIT_KEY_ENC_V2::' + sampleKey.toLowerCase(), 'utf8').digest('hex');
  context.ENCRYPTED_KEY_VAULT.push({ h: digest, tierId: 'pro', label: 'Pro', duration: '5 days' });
  const redRes = context.redeemActivationKey(sampleKey);
  assert.equal(redRes.ok, true);

  // Simulate completing profile setup & opening activation modal
  getEl('setupUsernameInput').value = 'ShadowAdmin';
  context.finishProfileSetup();
  context.openActivationModal();
  context.syncProfileUI();
  assert.equal(getEl('adminGithubSettingsBlock').style.display, '');
  assert.equal(getEl('activationModalBackdrop').classList.contains('open'), true);

  // Trigger Log Out
  await context.handleLogoutAccount();

  assert.equal(signedOutCalled, true);
  assert.equal(getEl('activationModalBackdrop').classList.contains('open'), false);
  assert.equal(getEl('drawer').classList.contains('open'), false);
  assert.equal(getEl('drawerProfileName').textContent, 'Guest User');
  assert.equal(getEl('drawerProfileTierText').textContent, 'Free User');
  assert.equal(getEl('adminGithubSettingsBlock').style.display, 'none');
  assert.equal(getEl('onboardingLayer').classList.contains('open'), true);
  assert.equal(getEl('stageSignIn').classList.contains('active'), true);

  // Dark Mode preference must remain intact
  assert.equal(getEl('optDarkMode').checked, true);

  // Used lifetime key must stay permanently dead after logout
  const reuseAfterLogout = context.redeemActivationKey(sampleKey);
  assert.equal(reuseAfterLogout.ok, false);
  assert.match(reuseAfterLogout.message, /already been used/i);
});

test('installed PWA manifest, offline service worker, relative Vite base, and push notifications UI are present', () => {
  assert.match(html, /rel="manifest"\s+href="\.\/manifest\.webmanifest"/);
  assert.match(html, /navigator\.serviceWorker\.register\("\.\/sw\.js"\)/);
  assert.match(html, /id="pushNotifyBlock"/);
  assert.match(html, /onclick="enablePushNotifications\(\)"/);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public/manifest.webmanifest')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public/sw.js')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'scripts/send-push.mjs')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), '.github/workflows/pages.yml')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), '.github/workflows/push-notify.yml')), true);
  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /base:\s*'\.\/'/);
});

test('Home is the default landing view, Pair Bot sits below ZIP Studio, and switchView toggles bot-mode', () => {
  assert.match(html, /id="currentViewLabel">Home</);
  assert.match(html, /class="nav-item active" id="nav-home"/);
  assert.match(html, /class="view active" id="view-home"/);

  const drawerStart = html.indexOf('id="drawer"');
  const zipIdx = html.indexOf('id="nav-zip"', drawerStart);
  const botIdx = html.indexOf('id="nav-bot"', drawerStart);
  assert.ok(zipIdx > 0 && botIdx > zipIdx, 'Pair Bot must appear below ZIP Studio in drawer');

  const { context, getEl } = createHarness();
  context.document.body.classList = getEl('bodyClassList').classList;
  getEl('setupUsernameInput').value = 'ShadowBuilder';
  context.finishProfileSetup();
  assert.match(getEl('homeGreetingHeadline').textContent, /Good (morning|afternoon|evening), ShadowBuilder/);

  context.switchView('bot', 'Pair Bot');
  assert.equal(getEl('currentViewLabel').textContent, 'Pair Bot');
  assert.equal(context.document.body.classList.contains('bot-mode'), true);

  context.switchView('maker', 'File Maker');
  assert.equal(context.document.body.classList.contains('bot-mode'), false);
});

test('Home page includes white dotted/blob canvas, hero, 3 shortcut cards (no search bar), Go Pro shine, and Follow Us icons', () => {
  const homeMatch = html.match(/id="view-home"[\s\S]*?<!-- VIEW 1: FILE MAKER -->/);
  assert.ok(homeMatch, '#view-home section must exist');
  const homeHtml = homeMatch[0];

  assert.doesNotMatch(homeHtml, /<input[^>]+type=["']?search/i);
  assert.doesNotMatch(homeHtml, /placeholder=["']?search/i);

  assert.match(homeHtml, /home-bg-dots/);
  assert.match(homeHtml, /orb-top-right/);
  assert.match(homeHtml, /orb-left/);
  assert.match(homeHtml, /home-bg-sparkles/);

  assert.match(homeHtml, /id="homeCardSenci"[\s\S]*Senci Generator[\s\S]*Create smart content in seconds\./);
  assert.match(homeHtml, /id="homeCardBot"[\s\S]*Pair Sunlit Bot[\s\S]*Manage your WhatsApp groups with smart automation\./);
  assert.match(homeHtml, /id="homeCardPro"[\s\S]*Go Pro[\s\S]*Unlock advanced tools and more\./);

  assert.match(homeHtml, /Follow Us/);
  assert.match(homeHtml, /id="socialWhatsappLink"/);
  assert.match(homeHtml, /id="socialTiktokLink"/);
  assert.match(homeHtml, /id="socialYoutubeLink"/);

  assert.match(html, /@keyframes goProShineSweep/);
  assert.match(html, /animation:\s*goProShineSweep\s+3s\s+ease-out\s+infinite/);
});

test('Pair Bot includes Sunlit Bot title, live indicators, AI tester, feature images, Play Store ratings, Pizza Menu, and smooth transitions', () => {
  const botMatch = html.match(/id="view-bot"[\s\S]*?id="currencyModalBackdrop"/);
  assert.ok(botMatch, '#view-bot section must exist');
  const botHtml = botMatch[0];

  assert.match(botHtml, /<h1 class="bot-main-title">Sunlit Bot<\/h1>/);
  assert.match(botHtml, /id="botStatPaired"/);
  assert.match(botHtml, /id="botStatOnline"/);
  assert.match(botHtml, /id="botStatUsers"/);
  assert.match(botHtml, /id="botHeroPairBtn"[\s\S]*Pair Bot/);
  assert.match(botHtml, /sunlit_ai_gc_control_1797466777554\.jpg/);
  assert.match(botHtml, /sunlit_smart_stickers_ai_1797466775588\.jpg/);
  assert.match(botHtml, /sunlit_live_pairing_shield_1797466776347\.jpg/);
  assert.match(botHtml, /What Users Say/);
  assert.match(botHtml, /id="botBar5"/);
  assert.match(botHtml, /id="botPizzaFab"/);

  assert.match(html, /openPizzaPanel\('help'\)/);
  assert.match(html, /openPizzaPanel\('feedback'\)/);
  assert.match(html, /openPizzaPanel\('bug'\)/);
  assert.match(html, /openPizzaPanel\('announcement'\)/);
  assert.match(html, /openPizzaPanel\('about'\)/);
  assert.match(html, /@keyframes viewSwipeInNext/);
  assert.match(html, /@keyframes viewSwipeInPrev/);
});

test('Pro tiers include Sunlit Bot AI voice limits, Pro Plus customization/3 voices, and Pro Max watermark removal with Silver Glass UI', () => {
  const { context, getEl } = createHarness();
  const tiersHtml = getEl('proTierBoxes').innerHTML;

  assert.match(tiersHtml, /Up to 10 AI voice replies per day in Sunlit Bot/);
  assert.match(tiersHtml, /Unlock customization in Sunlit Bot & all 3 voices/);
  assert.match(tiersHtml, /Remove watermark in Sunlit Bot/);

  assert.match(html, /sunlit_ai_wallpaper_1797485581106\.jpg/);
  assert.match(html, /id="botCustomizeCard"/);
  assert.match(html, /id="botGoProUpsellBanner"/);
  assert.match(html, /\.star-pick-btn\s*\{[^}]*border:\s*none;[^}]*background:\s*transparent;/s);
  assert.match(html, /window\.syncBotTierConfigUI\s*=\s*function/);
});


