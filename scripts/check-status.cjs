// Never echo CLI JSON: some versions include local account identifiers.
const data = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
function requireState(ok, message) {
  if (!ok) {
    console.error(message);
    process.exit(1);
  }
}
switch (process.argv[2]) {
  case 'model': {
    const model = data.resolvedDefault ?? data.defaultModel;
    requireState(/^openai\//.test(model) && Array.isArray(data.fallbacks)
      && data.fallbacks.length === 0 && !data.imageModel && !data.imageFallbacks?.length,
      'Select a single OpenAI model without fallback or separate image models.');
    const profiles = data.auth?.oauth?.profiles;
    requireState(Array.isArray(profiles) && profiles.some(p =>
      ['openai','openai-codex'].includes(p.provider) && p.type === 'oauth' && p.status === 'ok')
      && !data.auth?.providers?.some(p => p.profiles?.apiKey > 0),
      'Expected healthy OpenAI OAuth credentials without API key profiles.');
    console.log('OpenAI model and OAuth profile detected.');
    break;
  }
  case 'channel': {
    const accounts = data.channelAccounts?.['openclaw-weixin'];
    const fs = require('node:fs');
    const root = require('node:os').homedir() + '/.openclaw/family/members.json';
    const registered = fs.existsSync(root)
      ? JSON.parse(fs.readFileSync(root, 'utf8')).filter(r => r.state === 'active') : null;
    const ids = new Set(accounts?.map(a => a.accountId));
    requireState(Array.isArray(accounts) && accounts.length > 0 &&
      accounts.every(a => a.running === true && a.configured !== false &&
        a.enabled !== false && a.connected !== false && !a.lastError) &&
      (registered ? registered.length === accounts.length &&
        ids.size === accounts.length && registered.every(r => r.account && ids.has(r.account)) &&
        new Set(registered.map(r => r.agent)).size === accounts.length &&
        new Set(registered.map(r => r.account)).size === accounts.length
        : accounts.length === 1), 'Expected all enrolled Weixin accounts online.');
    console.log('Weixin accounts running: ' + accounts.length);
    break;
  }
  default: process.exit(2);
}
