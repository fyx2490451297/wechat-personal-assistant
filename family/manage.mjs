import {readFileSync,existsSync,mkdirSync,writeFileSync,chmodSync,readdirSync,copyFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {plan,retire,enroll,validate} from './policy.mjs';
import {channel,fingerprint,readJson,save,validAgent,validAccount,identify} from '../menu/plugin/members.mjs';

process.umask(0o077);
const root=join(homedir(),'.openclaw'), dir=join(root,'family'), file=join(dir,'members.json');
const config=join(root,'openclaw.json');
const [command,agent]=process.argv.slice(2);
const check=(condition,message)=>{if(!condition)throw Error(message);};
function execute(program,args,input){
  const r=spawnSync(program,args,{input,encoding:'utf8',timeout:150000,maxBuffer:4*1024*1024});
  check(r.status===0,program+' '+args.slice(0,2).join(' ')+' failed. Check the local service.');
  return r.stdout;
}
function restart(){
  execute('systemctl',['--user','restart','openclaw-gateway']);
  console.log('Gateway restarting. Allow 60 seconds before checking status.');
}
function runtime(){
  const base=join(root,'npm/projects');
  const candidates=readdirSync(base).map(x=>join(base,x,'node_modules/@tencent-weixin/openclaw-weixin'))
    .filter(x=>existsSync(join(x,'package.json'))&&readJson(join(x,'package.json')).version==='2.4.10');
  check(candidates.length===1,'Expected one pinned Tencent plugin installation.');
  const req=createRequire(join(candidates[0],'package.json'));
  return {wx:req('./dist/src/auth/accounts.js'),login:req('./dist/src/auth/login-qr.js'),
    normalize:req('openclaw/plugin-sdk/account-id').normalizeAccountId,
    route:req('openclaw/plugin-sdk/routing').resolveAgentRoute};
}
function checkRoutes(cfg,rows,route){
  check(cfg.session.dmScope==='per-account-channel-peer'&&!cfg.tools.agentToAgent.enabled&&
    cfg.tools.sessions.visibility==='self'&&cfg.commands.text===false&&
    cfg.plugins.entries.codex.config.appServer.homeScope==='agent'&&
    cfg.messages.visibleReplies==='automatic','Unsafe family settings');
  const paths=new Set();
  for(const row of rows.filter(x=>x.state!=='retired')){
    const a=cfg.agents.entries[row.agent];
    check(a?.workspace&&a.agentDir,'Missing dedicated workspace');
    for(const p of [a.workspace,a.agentDir]){
      const full=existsSync(p)?realpathSync(p):p;
      check(!paths.has(full),'Shared agent storage');paths.add(full);
    }
    if(row.state!=='active')continue;
    const r=route({cfg,channel,accountId:row.account,peer:{kind:'direct',id:'probe'}});
    check(r.agentId===row.agent&&r.matchedBy==='binding.account','Account route mismatch');
  }
}
function apply(rows,route){
  const cfg=readJson(config);
  const patch=plan(cfg,rows,root);
  const before=join(dir,'previous-config.json');
  copyFileSync(config,before);chmodSync(before,0o600);
  execute('openclaw',['config','patch','--stdin'],JSON.stringify(patch));
  checkRoutes(readJson(config),rows,route);
  save(file,rows);
}
async function main(){
  check(process.getuid()!==0&&!process.env.OPENCLAW_STATE_DIR&&!process.env.CLAWDBOT_STATE_DIR&&
    !process.env.OPENCLAW_CONFIG_PATH&&!process.env.OPENCLAW_PROFILE,'Run as the dedicated service user');
  const {wx,login,route,normalize}=runtime();
  const cfg=readJson(config);
  const ids=wx.listIndexedWeixinAccountIds();
  mkdirSync(dir,{mode:0o700,recursive:true});
  let rows=existsSync(file)?validate(readJson(file)):null;
  if(command==='prepare'){
    check(validAgent(agent)&&agent!=='main','Use family-02 or a new family- alias');
    if(!rows){
      check(ids.length===1&&validAccount(ids[0])&&Object.keys(cfg.agents.entries).join()==='main'&&
        !cfg.bindings?.some(b=>b.match.channel===channel),'First setup needs a single unbound main agent');
      const user=wx.loadWeixinAccount(ids[0]);
      check(user?.token&&user.userId,'Missing primary credentials');
      rows=[{agent:'main',account:ids[0],owner:fingerprint(user.userId),state:'active'}];
    }
    const old=rows.find(r=>r.agent===agent);
    check(!old||old.state==='pending','Never reuse an active or retired member alias');
    const ws=join(root,'workspace-'+agent),state=join(root,'agents',agent,'agent');
    if(!old){
      check(!cfg.agents.entries[agent]&&!existsSync(ws)&&!existsSync(dirname(state)),'Alias already in use');
      rows.push({agent,state:'pending'});
    }
    check(rows.filter(r=>r.state==='active').length===ids.length&&ids.every(id=>rows.some(r=>r.account===id&&r.owner===fingerprint(wx.loadWeixinAccount(id)?.userId))),'Unexpected accounts');
    apply(rows,route);
    for(const path of [ws,state]) mkdirSync(path,{recursive:true,mode:0o700});
    const instructions=join(ws,'AGENTS.md');
    if(!existsSync(instructions))writeFileSync(instructions,'这是独立家庭成员的私人会话。只使用当前会话和本人授权查询的信息，不推断其他成员的个人记录。家庭数据由授权只读工具提供，未查到时不要猜测；不执行账本写入、文件读取或服务器操作。\n'+
      readFileSync(new URL('./assistant.md',import.meta.url),'utf8'));
    console.log(agent+' prepared. No QR login started.');return;
  }
  check(rows,'Run prepare first');
  if(command==='remove'){
    const next=retire(rows,agent);
    const id=rows.find(r=>r.agent===agent).account;
    save(file,next);
    wx.unregisterWeixinAccountId(id);
    restart();
    wx.clearWeixinAccount(id);
    apply(next,route);
    console.log('Local binding removed. Private history retained; alias retired.');return;
  }
  if(command==='repair'){
    for(const row of rows.filter(r=>r.state==='active')){
      const acc=wx.loadWeixinAccount(row.account);
      check(acc?.token&&fingerprint(acc.userId)===row.owner,'Missing or changed credentials');
    }
    apply(rows,route);
    for(const row of rows.filter(r=>r.state==='active'))wx.registerWeixinAccountId(row.account);
    restart();return;
  }
  checkRoutes(cfg,rows,route);
  const active=rows.filter(r=>r.state==='active');
  check(ids.length===active.length&&active.every(r=>ids.includes(r.account)),'Account index mismatch');
  for(const r of active){
    const a=wx.loadWeixinAccount(r.account);
    check(a?.token&&fingerprint(a.userId)===r.owner,'Account owner mismatch');
    const resolved=route({cfg,channel,accountId:r.account,peer:{kind:'direct',id:a.userId}});
    check(identify(root,{Provider:channel,ChatType:'direct',AccountId:r.account,From:a.userId},resolved.sessionKey)===r.agent,'Unexpected real session routing');
  }
  if(command==='status'){
    for(const r of rows)console.log(r.agent+' '+r.state);
    return;
  }
  check(command==='pair'&&rows.some(r=>r.agent===agent&&r.state==='pending'),'Prepare an unused member before pairing');
  check(process.stdin.isTTY&&process.stdout.isTTY,'Use an interactive SSH terminal');
  const opts={apiBaseUrl:wx.DEFAULT_BASE_URL,botType:login.DEFAULT_ILINK_BOT_TYPE,verbose:false};
  const start=await login.startWeixinLoginWithQr(opts);
  check(start.qrcodeUrl,'QR unavailable');
  console.log('Only the intended new member should scan this private QR code.');
  await login.displayQRCode(start.qrcodeUrl);
  const result=await login.waitForWeixinLogin({...opts,sessionKey:start.sessionKey,timeoutMs:480000});
  check(result.connected&&result.botToken&&result.accountId&&result.userId,'Login cancelled, duplicate or incomplete');
  const account=normalize(result.accountId);
  const next=enroll(rows,agent,account,result.userId);
  check(!wx.loadWeixinAccount(account)?.token,'Existing credential would be overwritten');
  const prompt=createInterface({input:process.stdin,output:process.stdout});
  let answer;
  try{answer=await prompt.question('Confirm the intended person scanned. Type '+agent+' to activate: ');}
  finally{prompt.close();}
  check(answer.trim()===agent,'Cancelled');
  check(JSON.stringify(ids)===JSON.stringify(wx.listIndexedWeixinAccountIds()),'Account index changed');
  wx.saveWeixinAccount(account,{token:result.botToken,userId:result.userId,baseUrl:result.baseUrl});
  try{apply(next,route);}catch(e){wx.clearWeixinAccount(account);throw e;}
  wx.registerWeixinAccountId(account);
  restart();
}
main().catch(e=>{console.error('Family setup stopped:',e.message.replace(/\S+@\S+/g,'[private]').slice(0,160));process.exitCode=1;});
