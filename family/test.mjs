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
  assert.deepEqual(cfg.agents.entries['family-01'].tools.allow,['session_status','household_weather','household_search','household_read','household_lookup']);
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
