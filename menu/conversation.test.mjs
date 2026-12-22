import {notes,readNotes} from './plugin/notes.mjs';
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
    const mediaDir=join(root,'media','inbound');
    mkdirSync(mediaDir,{recursive:true});
    const path=join(mediaDir,'sample.png');
    writeFileSync(path,'fixture');
    let replies=[],calls=0;
    const delivery={dispatcher:{sendFinalReply({text}){replies.push(text);return true;},
      getQueuedCounts(){return {};}},recordProcessed(){},markIdle(){}};
    const post=(RawBody,mid,media=[])=>run({ctx:{Provider:'openclaw-weixin',ChatType:'direct',
      AccountId:account,SenderId:user,SessionKey:sessionKey,RawBody,MessageSid:mid,media}},delivery);
    const api={config:{agents:{defaults:{model:{primary:'openai/test'}}}},
      runtime:{mediaUnderstanding:{async describeImageFileWithModel(args){
        assert.equal(args.filePath,path);
        calls++;
        return {text:'[]'};
      }}},on(k,f){if(k==='reply_dispatch')run=f;},logger:{info(){},warn(){}}};
    plugin.register(api);
    await post('拍照入库','start');
    assert.match(replies.at(-1),/单独发一张/);
    await post('[图片]','photo',[{kind:'image',path}]);
    assert.equal(calls,1);
    assert.match(replies.at(-1),/未生成草稿/);
    await post('拍照入库','again');
    await post('取消入库','cancel');
    assert.match(replies.at(-1),/已取消/);
    api.runtime.mediaUnderstanding.describeImageFileWithModel=async({prompt})=>({
      text:prompt.includes('"kind"')?'{"kind":"meal"}':'[{"name":"米饭","min":100,"max":200}]'
    });
    await post('[图片]','direct-photo',[{kind:'image',path}]);
    assert.match(replies.at(-1),/直接回复/);
    await post('米饭只吃了一半','half');
    assert.match(replies.at(-1),/50–100/);
    await post('算了','never-write');
    assert.match(replies.at(-1),/已取消草稿/);
    for(const RawBody of prompts){
      const msg={Provider:'openclaw-weixin',ChatType:'direct',AccountId:account,SenderId:user,SessionKey:sessionKey,RawBody};
      assert.equal(await run({ctx:msg},{}),undefined,RawBody);
    }
    async function ask(overrides={},topics=['我的偏好']){
      const tool=tools.household_lookup({...ctx,...overrides});
      return (await tool.execute('test',{topics})).content[0].text;
    }
    notes(root,agent,'个人备忘：'+agent,'note-'+agent);
    const notesResult=JSON.parse(await ask({},['个人备忘','回复风格','家庭备忘']));
    assert.equal(notesResult[0].data,'#1 '+agent);
    assert.equal(notesResult[1].data,'自然');
    assert.match(notesResult[2].data,/暂无/);
    assert.match(await ask({},['确认共享 00000000']),/有效/);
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

test('private notes, styles, summaries and expiry stay per member',t=>{
  const root=mkdtempSync(join(tmpdir(),'notes-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  let now=10000;
  const ask=(q,id)=>notes(root,'main',q,id,now);
  assert.equal(ask('可以帮我写个摘要吗'),undefined);
  assert.match(ask('个人备忘：买梨','1'),/已保存/);
  assert.match(ask('个人备忘：买梨','1'),/已经处理/);
  assert.match(ask('个人备忘(1天)：买菜','2'),/已保存/);
  assert.match(ask('保存摘要：测试摘要','3'),/已保存/);
  assert.doesNotMatch(ask('个人备忘'),/摘要/);
  assert.match(ask('对话摘要'),/测试摘要/);
  assert.match(ask('回复风格：简洁','4'),/简洁/);
  assert.equal(ask('回复风格'),'简洁');
  assert.equal(readNotes(root,'family-01','回复风格'),'自然');
  assert.doesNotMatch(readNotes(root,'family-01','个人备忘',now),/买梨/);
  now+=86400000;
  assert.doesNotMatch(ask('个人备忘'),/买菜/);
  assert.match(ask('删除个人备忘 1','5'),/已删除/);
  now+=30*86400000;
  assert.match(ask('对话摘要'),/暂无/);
  assert.match(ask('个人备忘：验证码','6'),/未保存/);
  assert.match(ask('个人备忘(0天)：测试','7'),/有效期/);
});

test('shared notes require explicit confirmation by author',t=>{
  const root=mkdtempSync(join(tmpdir(),'share-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const ask=(actor,text,id,now=100)=>notes(root,actor,text,id,now);
  const draft=id=>ask('main','家庭备忘：周末聚餐',id).match(/确认共享 [a-f0-9]+/)[0];
  const first=draft('1');
  assert.match(ask('family-01','家庭备忘'),/暂无/);
  assert.match(ask('family-01',first,'2'),/无效/);
  assert.match(ask('main',first,'3',300100),/过期/);
  const second=draft('4');
  ask('main','取消共享','5');
  assert.match(ask('main',second,'6'),/无效/);
  const third=draft('7');
  assert.match(ask('main',third,'8'),/已保存/);
  assert.match(ask('main',third,'8'),/已经处理/);
  assert.match(ask('family-01','家庭备忘'),/周末聚餐/);
  assert.match(ask('family-01','删除家庭备忘 1','9'),/未找到/);
  assert.match(ask('main','删除家庭备忘 1','10'),/已删除/);
  assert.match(ask('family-01','家庭备忘'),/暂无/);
});
