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
    '搜索: 北京':'web'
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
  const prompts=['昨天晚餐吃了鸡蛋','今天买了500克牛肉','明晚换成清蒸鱼','做了番茄炒蛋，两人份','今晚吃什么','今晚吃什么？我只有十分钟，想吃清淡点','那换个更简单的呢',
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
    let outgoing;
    const api={registerTool(f,o){tools[o.name]=f;},config:{agents:{entries:{
      'family-01':{tools:{allow:['household_lookup','household_draft']}}},defaults:{model:{primary:'openai/test'}}}},
      runtime:{mediaUnderstanding:{async describeImageFileWithModel(args){
        assert.equal(args.filePath,path);
        calls++;
        return {text:'[]'};
      }}},on(k,f){if(k==='reply_dispatch')run=f;if(k==='reply_payload_sending')outgoing=f;},logger:{info(){},warn(){}}};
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
    // A real dispatch and tool factory, using only this temporary member store.
    assert.equal(await post('今天早上我吃了两个包子','agent-meal'),undefined);
    // A separately loaded model registry must see the active gateway turn.
    const native={};
    const {default:runtime}=await import('./plugin/index.mjs?runtime='+agent);
    runtime.register({logger:api.logger,on(){},registerTool(f,o){native[o.name]=f;}});
    assert.deepEqual(Object.keys(native).sort(),['household_draft','household_lookup',
      'household_read','household_search','household_weather']);
    const beforeDuplicate=replies.length;
    const duplicate=await post('今天早上我吃了两个包子','agent-meal');
    assert.equal(duplicate.queuedFinal,false);
    assert.equal(replies.length,beforeDuplicate);
    const tool=native.household_draft({...ctx,requesterSenderId:user});
    const date=new Date(Date.now()+28800000).toISOString().slice(0,10);
    const args={kind:'记餐',date,slot:'早餐',dish:'包子两个'};
    const answer=(await tool.execute('one',args)).content[0].text;
    assert.match(answer,/早餐.*草稿/);
    const overview=async()=>JSON.parse(JSON.parse((await native.household_lookup(ctx).execute(
      'overview',{topics:['当前上下文']})).content[0].text)[0].data);
    assert.deepEqual((await overview()).待核对草稿数,{记餐:1});
    const payload=outgoing({sessionKey,kind:'final',payload:{text:'建议搭配牛奶。\\n【操作预览】'+answer}},
      {channelId:'openclaw-weixin'}).payload;
    assert.match(payload.text,/建议搭配牛奶/);
    assert.match(payload.text,/可以这样记录吗/);
    await post('算了','agent-cancel');
    assert.deepEqual((await overview()).待核对草稿数,{});
    assert.match(replies.at(-1),/已取消草稿/);
    if(agent==='family-01'){
      const query=async(name,args,extra={})=>outgoing({sessionKey,kind:'final',payload:{
        text:'【家庭查询】'+JSON.stringify({name,args})}},{channelId:'openclaw-weixin',accountId:account,...extra});
      await post('我的偏好是什么？','private-query');
      const args={topics:['我的偏好']};
      for(const bad of [await query('household_draft',args),await query('household_lookup',{...args,actor:'main'}),
        await query('household_lookup',args,{accountId:'one'}),await query('household_lookup',{topics:['其他人的偏好']})])
        assert.match(bad.payload.text,/没能核实/);
      const own=await query('household_lookup',args);
      assert.match(own.payload.text,/family-01/);
      assert.doesNotMatch(own.payload.text,/main/);
      assert.match((await query('household_lookup',args)).payload.text,/没能核实/);
    }
    // Thirteen rows exercise recognition without creating a real inventory draft.
    const produce=agent==='main'?'冬瓜':'南瓜';
    api.runtime.mediaUnderstanding.describeImageFileWithModel=async()=>({
      text:JSON.stringify({kind:'order',items:Array.from({length:13},()=>({name:produce,amount:500,unit:'克'}))})
    });
    await post('[图片]','order-native',[{kind:'image',path}]);
    const lookup=native.household_lookup(ctx);
    const recent=(await lookup.execute('test',{topics:['近期订单']})).content[0].text;
    assert.ok(recent.includes(produce));
    const view=await overview();
    assert.equal(view.近期订单张数,1);
    await Promise.all(['rapid-a','rapid-b','rapid-b'].map(id=>post('[图片]',id,[{kind:'image',path}])));
    assert.equal((await overview()).近期订单张数,3);
    assert.deepEqual(view.最近查询主题,['近期订单']);
    assert.ok(!JSON.stringify(view).includes(produce));
    assert.ok(!recent.includes(agent==='main'?'南瓜':'冬瓜'));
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
