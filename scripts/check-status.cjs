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
    requireState(Array.isArray(accounts) && accounts.length === 1 &&
      accounts[0].running === true && accounts[0].configured !== false &&
      accounts[0].enabled !== false && accounts[0].connected !== false &&
      !accounts[0].lastError, 'Expected one running Weixin account. Inspect channels status.');
    console.log('Weixin account running.');
    break;
  }
  default: process.exit(2);
}
