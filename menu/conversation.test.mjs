import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {direct} from './plugin/routing.mjs';
import {fingerprint,preference} from './plugin/members.mjs';

test('explicit operations still use the command handlers',()=>{
  for(const [text,route] of Object.entries({
    '/menu':'menu','确认记餐':'meal','取消库存 abc12345':'stock','入库鸡蛋2枚':'stock',
    '做饭 蛋炒饭 2人':'stock','确认菜谱 123':'recipe','记午餐 米饭':'meal',
    '昨天晚餐吃了鸡蛋':'meal','搜索: 北京':'web'
  }))assert.equal(direct(text),route,text);
  assert.equal(direct('',true),'photo');
});

test('conversation routing and owner-scoped lookups in a disposable home',async t=>{
  const home=mkdtempSync(join(tmpdir(),'family-test-'));
  const old=process.env.HOME;
  t.after(()=>{
    if(old===undefined)delete process.env.HOME;
    else process.env.HOME=old;
    rmSync(home,{recursive:true,force:true});
  });
  process.env.HOME=home;
  const root=join(home,'.openclaw');
  const accounts=join(root,'openclaw-weixin','accounts');
  mkdirSync(accounts,{recursive:true});
  const {default:plugin}=await import('./plugin/index.mjs');
  const tools={};
  let run;
  plugin.register({on(k,f){if(k==='reply_dispatch')run=f;},
    registerTool(f,o){tools[o.name]=f;},logger:{info(){},warn(){}}});
  const rows=[];
  const prompts=['今晚吃什么','今晚吃什么？我只有十分钟，想吃清淡点','那换个更简单的呢',
    '帮我把晚餐换成清淡一点的，有什么建议？','库存还有什么？结合天气推荐两道菜',
    '菜谱列表','今天饮食','我的饮食记录合理吗','鸡蛋还有多少','明天要带伞吗','家庭库存','我想吃点热乎的','家里还有什么'];
  for(const [agent,account,user] of [['main','one','alice'],['family-01','two','bob']]){
    rows.push({agent,account,owner:fingerprint(user),state:'active'});
    writeFileSync(join(accounts,account+'.json'),JSON.stringify({userId:user}));
    preference(root,agent,'记住偏好：'+agent);
  }
  const save=()=>writeFileSync(join(root,'family','members.json'),JSON.stringify(rows));
  save();
  for(const {agent,account} of rows){
    const user=agent==='main'?'alice':'bob';
    const sessionKey=['agent',agent,'openclaw-weixin',account,'direct',user].join(':');
    const ctx={agentId:agent,sessionKey,accountId:account};
    for(const RawBody of prompts){
      const msg={Provider:'openclaw-weixin',ChatType:'direct',AccountId:account,SenderId:user,SessionKey:sessionKey,RawBody};
      assert.equal(await run({ctx:msg},{}),undefined,RawBody);
    }
    async function ask(overrides={},topics=['我的偏好']){
      const tool=tools.household_lookup({...ctx,...overrides});
      return (await tool.execute('test',{topics})).content[0].text;
    }
    const result=JSON.parse(await ask({},['我的偏好','今日饮食','我的偏好']));
    assert.equal(result.length,2);
    assert.equal(result[0].data,agent);
    assert.ok(result[1].data);
    for(const change of [{backgroundRun:true},{accountId:'wrong'},{senderId:'wrong'},
      {agentId:agent==='main'?'family-01':'main'},{sessionKey:sessionKey.replace(':direct:',':group:')}]){
      assert.match(await ask(change),/仅限/);
    }
    assert.match(await ask({},['清除偏好']),/有效/);
    assert.equal(preference(root,agent,'我的偏好'),agent);
    const search=await tools.household_search(ctx).execute('test',{query:'example'});
    assert.match(search.content[0].text,/未联网/);
    const row=rows.find(r=>r.agent===agent);
    row.state='retired';save();
    assert.match(await ask(),/仅限/);
    row.state='active';save();
  }
});
