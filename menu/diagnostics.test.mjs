import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnostics} from './plugin/diagnostics.mjs';

test('private messages, identities, parameters and exceptions stay out of traces',async()=>{
  let now=100,build;
  const lines=[],api={logger:{info:s=>lines.push(s)},registerTool:f=>{build=f;}};
  const d=diagnostics(api,()=>now);
  const ctx={sessionKey:'private-session',agentId:'main',channelId:'openclaw-weixin'};
  const log=d.start(ctx,true);
  log('routed','private-order');
  log('private-secret','agent');
  d.registerTool(()=>({async execute(_id,args){
    now+=32;
    if(args.error)throw Error('private-error');
    return {content:[{text:'private-content'}]};
  }}),{name:'household_lookup'});
  const tool=build(ctx);
  await tool.execute('private-call',{topics:['private-ingredient']});
  await assert.rejects(tool.execute('',{error:true}));
  d.final({kind:'final',payload:{text:'private-message'}},ctx);
  d.start({...ctx,agentId:'family-01',sessionKey:'private-other'},false);
  assert.doesNotMatch(lines.join('\n'),/private-|family-01|main/);
  const rows=lines.map(line=>JSON.parse(line.slice('family.trace '.length)));
  assert.deepEqual(rows.map(x=>x.event),['inbound','routed','available','tool_start','tool_ok','tool_start','tool_error','agent_final','inbound']);
  assert.equal(rows[4].durationMs,32);
  assert.equal(rows[7].trace,rows[0].trace);
  assert.notEqual(rows.at(-1).trace,rows[0].trace);
});

test('rejected tool and final queue failure are distinguishable',async()=>{
  const lines=[],d=diagnostics({logger:{info:s=>lines.push(s)}});
  const ctx={sessionKey:'one',agentId:'family-01'};
  const log=d.start(ctx,false);
  d.registerTool(()=>({execute:async()=>({content:[{text:'仅限本人'}]})}),{name:'household_lookup'});
  await d.factories.get('household_lookup')(ctx).execute('read',{});
  log('suppressed');
  assert.match(lines.at(-2),/tool_denied/);
  assert.match(lines.at(-1),/suppressed/);
});

import {memberQuery} from './plugin/member-query.mjs';
import {registerWeather} from './plugin/weather-chat.mjs';
import {registerWeb} from './plugin/chat-web.mjs';
import {registerFamily} from './plugin/lookup.mjs';

test('isolated member read paths enforce origin and use local rendering',async()=>{
  const permissions=['household_lookup','household_weather','household_search','household_read'];
  const api={config:{agents:{entries:{'family-01':{tools:{allow:permissions}}}}},logger:{info(){}}};
  const d=diagnostics(api);
  const registration={registerTool:d.registerTool};
  registerFamily(registration,()=>'',()=>null);
  registerWeb(registration);
  registerWeather(registration);
  const ctx={channelId:'openclaw-weixin',sessionKey:'two',agentId:'family-01'};
  const query=memberQuery(api,d.factories,c=>c.sessionKey==='two');
  const calls=[];
  for(const name of permissions){
    const original=d.factories.get(name);
    d.factories.set(name,c=>({...original(c),async execute(){
      calls.push(name);
      const sample={household_lookup:JSON.stringify([{topic:'近期订单',data:JSON.stringify({订单:[[{name:'鸡蛋',amount:2,unit:'枚'}]]})}]),
        household_weather:'明天晴',household_search:'提示'+JSON.stringify({results:'搜索摘要'}),
        household_read:JSON.stringify({excerpt:'网页段落',source:'https://example.org'})};
      return {content:[{text:sample[name]}]};
    }}));
  }
  const submit=async(name,args,input,active=true)=>{
    const t={agent:ctx.agentId,flow:{current:()=>active},until:Date.now()+30000,input};
    const text='【家庭查询】'+JSON.stringify({name,args});
    return (await query({payload:{text}},ctx,t,()=>true)).payload.text;
  };
  assert.match(await submit(permissions[0],{topics:['近期订单']},'刚才买的菜'),/鸡蛋2枚/);
  assert.match(await submit(permissions[1],{when:'明天'},'明天天气'),/明天晴/);
  assert.match(await submit(permissions[2],{query:'花期'},'搜索花期'),/搜索摘要/);
  assert.match(await submit(permissions[3],{target:'latest'},'读一下链接'),/网页段落/);
  await submit(permissions[2],{query:'未授权关键词'},'搜索花期');
  await submit(permissions[1],{city:'上海'},'北京天气');
  await submit(permissions[0],{topics:['库存']},'库存',false);
  assert.deepEqual(calls,permissions);
});

test('host result diagnostics match only family tools and leave payloads untouched',()=>{
  let observe,scope;
  const lines=[];
  const api={logger:{info:s=>lines.push(s)},registerAgentToolResultMiddleware(fn,opts){observe=fn;scope=opts;}};
  const d=diagnostics(api);
  const ctx={agentId:'main',sessionKey:'private'};
  d.start(ctx,false);
  const event=Object.freeze({toolName:'household_lookup',isError:true,get result(){throw Error('must not read');}});
  assert.equal(scope.matcher.length,5);
  assert.equal(observe(event,ctx),undefined);
  assert.match(lines[1],/runtime_error/);
  observe({toolName:'household_weather'},ctx);
  assert.match(lines[2],/runtime_result/);
  observe({toolName:'unrelated'},ctx);
  observe(event,{sessionKey:'other'});
  assert.equal(lines.length,3);
});
