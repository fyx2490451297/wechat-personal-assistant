import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {channel,fingerprint,identify,preference,save} from '../menu/plugin/members.mjs';
import {enroll,retire,validate,plan} from './policy.mjs';

const start=[{agent:'main',state:'active',account:'one',owner:fingerprint('alice')},
  {agent:'family-01',state:'pending'}];
const both=enroll(start,'family-01','two','bob');
const session=(agent,id,user)=>['agent',agent,channel,id,'direct',user].join(':');
function fixture(t){
  const home=mkdtempSync(join(tmpdir(),'family-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const root=join(home,'.openclaw');
  mkdirSync(join(root,'family'),{recursive:true});
  mkdirSync(join(root,channel,'accounts'),{recursive:true});
  save(join(root,'family/members.json'),both);
  for(const [name,userId] of [['one','alice'],['two','bob']])
    save(join(root,channel,'accounts',name+'.json'),{userId});
  return {root,home};
}
test('reject invalid account IDs, existing owners, alias reuse and missing owners',()=>{
  for(const [account,user] of [['one','bob'],['two','alice'],['../x','bob'],['two','']])
    assert.throws(()=>enroll(start,'family-01',account,user));
  assert.throws(()=>enroll(both,'family-01','test','new'));
  assert.throws(()=>validate([...start,start[1]]));
  assert.throws(()=>retire(both,'main'));
  assert.throws(()=>enroll(retire(both,'family-01'),'family-01','other','new'));
});
test('separate direct routes and independent workspaces preserve unrelated bindings',()=>{
  const other={agentId:'other',match:{channel:'other'}};
  const cfg=plan({bindings:[other]},both,'/test');
  assert.deepEqual(cfg.bindings.map(b=>b.agentId),['other','main','family-01']);
  assert.equal(cfg.tools.sessions.visibility,'self');
  assert.equal(cfg.tools.agentToAgent.enabled,false);
  assert.equal(cfg.plugins.entries.codex.config.appServer.homeScope,'agent');
  assert.equal(cfg.agents.entries['family-01'].workspace,'/test/workspace-family-01');
  assert.equal(cfg.agents.entries.main,undefined);
  assert.deepEqual(cfg.agents.entries['family-01'].tools.allow,['session_status','household_weather','household_search','household_read','household_lookup','household_draft']);
  assert.deepEqual(plan({},start,'/test').agents.entries['family-01'].tools.allow,['session_status']);
  assert.equal(plan({},start,'/test').bindings.length,1);
  assert.throws(()=>plan({session:{identityLinks:{x:['abc']}}},both,'/test'));
});
test('reject crossed owner, account, route, groups and revoked members',t=>{
  const {root}=fixture(t);
  for(const [AccountId,From,agent] of [['one','alice','main'],['two','bob','family-01']]){
    const msg={Provider:channel,AccountId,From,ChatType:'direct'};
    const key=session(agent,AccountId,From);
    assert.equal(identify(root,msg,key),agent);
    for(const change of [{SenderId:'unknown'},{From:'unknown'},{ChatType:'group'},{Provider:'other'},{AccountId:'../x'}])
      assert.equal(identify(root,{...msg,...change},key),undefined);
    assert.equal(identify(root,msg,session('other',AccountId,From)),undefined);
  }
  save(join(root,'family/members.json'),retire(both,'family-01'));
  assert.equal(identify(root,{Provider:channel,AccountId:'two',From:'bob',ChatType:'direct'},session('family-01','two','bob')),undefined);
});
test('preferences persist separately and clear only the caller',t=>{
  const {root}=fixture(t);
  preference(root,'main','记住偏好：A');
  preference(root,'family-01','记住偏好：B');
  assert.equal(preference(root,'main','我的偏好'),'A');
  preference(root,'main','清除偏好');
  assert.equal(preference(root,'family-01','我的偏好'),'B');
  assert.match(preference(root,'main','我的偏好'),/尚未/);
  assert.throws(()=>preference(root,'../../x','我的偏好'));
});
test('channel health requires exact membership and every account online',t=>{
  const {home}=fixture(t);
  const health=accounts=>spawnSync(process.execPath,['scripts/check-status.cjs','channel'],{
    env:{...process.env,HOME:home},input:JSON.stringify({channelAccounts:{[channel]:accounts}})
  }).status;
  const [a,b]=['one','two'].map(accountId=>({accountId,running:true,configured:true,enabled:true}));
  assert.equal(health([b,a]),0);
  for(const rows of [[a],[a,a],[a,{...b,running:false}],[a,{...b,lastError:'test'}],[a,{...b,accountId:'other'}]])
    assert.notEqual(health(rows),0);
});

test('private preferences migrate on write and keep stable IDs on retries',t=>{
  const root=mkdtempSync(join(tmpdir(),'preferences-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'family','private','main');
  mkdirSync(dir,{recursive:true});
  const path=join(dir,'preference.json');
  save(path,{text:'少盐'});
  const ask=(s,mid)=>preference(root,'main',s,mid);
  assert.equal(ask('我的偏好'),'少盐');
  assert.match(ask('请记住，我不吃香菜。','a'),/#2/);
  assert.match(ask('记住我喜欢香菜'),/有冲突/);
  assert.match(ask('记住我不吃香菜'),/已保存为 #2/);
  assert.equal(ask('查看偏好'),'#1 少盐\n#2 我不吃香菜');
  assert.match(ask('把偏好 #1 改成 少油','b'),/已修改/);
  assert.match(ask('删除偏好 2','c'),/已删除/);
  assert.match(ask('请记住，我不吃香菜。','a'),/已经处理/);
  assert.match(ask('记住偏好：早餐喝茶'),/#3/);
  assert.match(ask('删除偏好 2'),/没有/);
  assert.equal(ask('我的偏好'),'#1 少油\n#3 早餐喝茶');
  assert.match(preference(root,'family-01','我的偏好'),/尚未/);
  ask('清除偏好','d');
  assert.match(ask('记住我喜欢清淡'),/#4/);
  ask('清除偏好','d');
  assert.equal(ask('我的偏好'),'#4 我喜欢清淡');
  save(path,{version:4,text:'future'});
  assert.throws(()=>ask('记住偏好：不可覆盖'),/Invalid/);
});

test('ordinary chat, question and sensitive content do not persist',t=>{
  const root=mkdtempSync(join(tmpdir(),'preferences-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const ask=s=>preference(root,'main',s);
  for(const s of ['我不吃香菜','记住我喜欢什么？','你记住我喜欢什么了吗','删除偏好 1？','记住偏好：一\n二'])
    assert.equal(ask(s),undefined);
  assert.match(ask('记住偏好：验证码'),/未保存/);
  assert.match(ask('记住偏好：'+'x'.repeat(201)),/200/);
  assert.match(ask('我的偏好'),/尚未/);
  for(let i=0;i<12;i++)ask('记住偏好：'+i);
  assert.match(ask('记住偏好：额外一项'),/最多/);
});
