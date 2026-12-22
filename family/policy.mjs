import {join} from 'node:path';
import {channel,validAgent,validAccount,fingerprint} from '../menu/plugin/members.mjs';

export function validate(rows){
  const agents=new Set(), accounts=new Set(), owners=new Set();
  if(!Array.isArray(rows)||rows[0]?.agent!=='main'||rows[0].state!=='active') throw Error('Missing owner');
  for(const row of rows){
    if(!validAgent(row.agent)||agents.has(row.agent)) throw Error('Duplicate or invalid member');
    agents.add(row.agent);
    if(row.state==='pending'||row.state==='retired') continue;
    if(row.state!=='active'||!validAccount(row.account)||accounts.has(row.account)||
       !/^[a-f0-9]{64}$/.test(row.owner)||owners.has(row.owner)) throw Error('Duplicate or incomplete binding');
    accounts.add(row.account);owners.add(row.owner);
  }
  return rows;
}
export function enroll(rows,agent,account,user){
  if(!rows.some(r=>r.agent===agent&&r.state==='pending')) throw Error('Prepare an unused member first');
  return validate(rows.map(r=>r.agent===agent?{agent,account,owner:fingerprint(user),state:'active'}:r));
}
export function retire(rows,agent){
  if(agent==='main'||!rows.some(r=>r.agent===agent&&r.state==='active')) throw Error('Cannot unlink this member');
  return validate(rows.map(r=>r.agent===agent?{agent,state:'retired'}:r));
}
export function plan(cfg,rows,root){
  validate(rows);
  if(cfg.session?.identityLinks&&Object.keys(cfg.session.identityLinks).length) throw Error('Remove identity links first');
  const entries={};
  for(const {agent,state} of rows){
    if(agent==='main')continue;
    if(state==='retired'){entries[agent]=null;continue;}
    entries[agent]={workspace:join(root,'workspace-'+agent),agentDir:join(root,'agents',agent,'agent'),
      // Minimal filters plugin tools before allow is evaluated. Keep an explicit tool list.
      tools:agent==='family-01'&&state==='active'?
        {profile:'full',allow:['session_status','household_weather','household_search','household_read','household_lookup','household_draft']}:{profile:'minimal',allow:['session_status']}};
  }
  const bindings=(cfg.bindings||[]).filter(b=>b.match?.channel!==channel);
  for(const row of rows.filter(r=>r.state==='active')){
    bindings.push({agentId:row.agent,match:{channel,accountId:row.account}});
  }
  return {agents:{entries,defaults:{authInheritance:{agentId:'main'},systemAgent:{agentId:'main'}}},
    session:{dmScope:'per-account-channel-peer'},bindings,
    tools:{profile:'minimal',agentToAgent:{enabled:false},sessions:{visibility:'self'}},
    commands:{text:false},messages:{visibleReplies:'automatic'},
    plugins:{entries:{codex:{config:{appServer:{homeScope:'agent'},sessionCatalog:{enabled:false}}}}}};
}
