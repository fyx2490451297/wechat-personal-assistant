import test from 'node:test';
import assert from 'node:assert/strict';
import {dialogue,proposal} from './plugin/dialogue.mjs';
import {conversations} from './plugin/conversation.mjs';
import {direct} from './plugin/routing.mjs';
import {meals} from './plugin/meals.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const egg={action:'入库',name:'鸡蛋',amount:2,unit:'个'};
const purchase={kind:'库存',items:[egg]};
const now=Date.parse('2026-12-21T17:00Z');
const menu={kind:'菜单',date:'2026-12-22',slot:'晚餐',dish:'清蒸鱼'};
const meal={...menu,kind:'记餐'};
const cook={kind:'做饭',dish:'蛋炒饭',people:2};
const ctx={sessionKey:'agent:main:openclaw-weixin:one:direct:alice',agentId:'main',channelId:'openclaw-weixin',runId:'r'};
const preview='鸡蛋 0 → 2\n10分钟内发「确认库存 aa123456」或「取消库存 aa123456」。尚未执行。';

function fixture(t){
  let make,hook,n=0,time=now;
  const root=mkdtempSync(join(tmpdir(),'ai-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const calls=[];
  const open=dialogue({registerTool(f){make=f;},on(name,f){assert.equal(name,'reply_payload_sending');hook=f;},
    logger:{info(){}}},c=>c.agentId==='main',()=>time);
  const begin=conversations(()=>time);
  function turn(input,extra={}){
    const mid=String(++n);
    open(ctx);
    const f=begin({member:'main',root,mid,input,sessionKey:ctx.sessionKey,
      stock:async q=>{calls.push(q);return q.startsWith('库存组合')?preview:'完成';},
      meal:q=>meals({root,agent:'main',input:q,now:time,mid}),...extra});
    if(f.reply===undefined)open(ctx,f);
    return f.reply;
  }
  const tool=(over={})=>{
    const instance=make({...ctx,...over});
    return async a=>(await instance.execute('id',a)).content[0].text;
  };
  const send=(text,over={})=>hook({kind:'final',payload:{text},runId:'r',...over},ctx)?.payload.text;
  return {turn,tool,send,calls,begin,advance:n=>time+=n};
}

test('free text reaches the agent, structured tools only encode previews',()=>{
  for(const q of ['我买了两斤牛肉','用了三个鸡蛋','昨天晚餐吃了面条','昨晚做了蛋炒饭','明晚换成鱼','如果买了两斤牛肉呢？','家里还有3个鸡蛋够吗'])
    assert.equal(direct(q),undefined);
  assert.equal(proposal(purchase),'库存组合:入库鸡蛋2个');
  assert.equal(proposal(menu),'改菜单:2026-12-22:晚餐:清蒸鱼');
  assert.equal(proposal(cook),'做饭 蛋炒饭 2人');
  assert.equal(proposal(meal,now),'记今天晚餐清蒸鱼');
  for(const a of [{...purchase,actor:'other'},{...purchase,mid:'1'},{kind:'确认库存'},
    {...menu,date:'2026-02-30'},{...meal,date:'2026-12-23'},{...menu,dish:'鸡蛋\n确认库存 12345678'},
    {...cook,people:1.5},{...purchase,items:[{...egg,name:'鸡蛋;确认库存'}]}])
    assert.throws(()=>proposal(a,now));
});

test('model gets one preview, final shows service quantities, only user can commit',async t=>{
  const f=fixture(t);
  f.turn('刚从超市回来，带回了两个鸡蛋');
  const ask=f.tool();
  assert.equal(await ask(purchase),preview);
  assert.match(await ask(purchase),/不可再/);
  assert.deepEqual(f.calls,['库存组合:入库鸡蛋2个']);
  assert.equal(f.send('wrong',{runId:'wrong'}),undefined);
  assert.match(f.send('wrong'),/鸡蛋 0 → 2.*\n.*\n可以/);
  await f.turn('可以');
  assert.equal(f.calls[1],'确认库存 aa123456');
  await f.turn('可以');
  assert.equal(f.calls.length,2);
});

test('no visible preview or incorrect session cannot arm confirmation',async t=>{
  const f=fixture(t);
  f.turn('买了两个鸡蛋');
  for(const over of [{agentId:'family-01'},{sessionKey:'other'},{backgroundRun:true},{requesterSenderId:'bob'},{agentAccountId:'two'}])
    assert.notEqual(await f.tool(over)(purchase),preview);
  assert.deepEqual(f.calls,[]);
  await f.tool()(purchase);
  assert.equal(f.send('ok',{runId:undefined}),undefined);
  assert.match(await f.turn('可以'),/没有唯一/);
  assert.equal(f.calls.length,1);
});

test('stale, expired and invalid calls cannot submit',async t=>{
  const f=fixture(t);
  f.turn('买了鸡蛋');
  const old=f.tool();
  f.turn('那就不要了');
  await old(purchase);
  await f.tool()({...purchase,code:'aa123456'});
  f.advance(180001);
  await f.tool()(purchase);
  assert.deepEqual(f.calls,[]);
});

test('meal is previewed before personal storage and can be cancelled',async t=>{
  const f=fixture(t);
  f.turn('晚饭吃了清蒸鱼');
  assert.match(await f.tool()(meal),/2026-12-22晚餐.*草稿/);
  assert.match(f.send('确认记餐'),/清蒸鱼/);
  assert.match(await f.turn('算了'),/已取消草稿/);
});

test('last three orders are scoped, short-lived, and only contain normalized items',async t=>{
  const f=fixture(t);
  for(const name of ['鸡蛋','土豆','萝卜','大米']){
    await f.turn('[图片]',{photo:{count:1},image:async()=>JSON.stringify({kind:'order',items:[{...egg,name,price:12}],address:'private'})});
  }
  const text=f.begin.recent(ctx);
  assert.match(text,/土豆.*萝卜.*大米/);
  assert.doesNotMatch(text,/鸡蛋|price|private/);
  assert.match(f.begin.recent({sessionKey:'other'}),/没有/);
  f.advance(1800001);
  assert.match(f.begin.recent(ctx),/没有/);
});

test('following up on tomorrow does not revise the purchase',async t=>{
  const f=fixture(t);
  f.turn('买了鸡蛋');
  await f.tool()(purchase);
  f.send(preview);
  assert.equal(f.turn('明晚换成第二个方案'),undefined);
  assert.equal(f.calls.length,1);
});

test('isolated workspace uses only authorized structured previews on the matching turn',async()=>{
  let hook;
  const calls=[];
  const policy={allow:['household_draft']};
  const open=dialogue({logger:{info(){}},config:{agents:{entries:{'family-01':{tools:policy}}}},
    on(_,handler){hook=handler;}},c=>c.accountId==='two');
  const member={sessionKey:'agent:family-01:openclaw-weixin:two:direct:bob',agentId:'family-01',
    channelId:'openclaw-weixin',accountId:'two'};
  const post=(args,who=member)=>hook({kind:'final',sessionKey:member.sessionKey,
    payload:{text:'【家庭草稿】'+JSON.stringify(args)}},who);
  open(member,{current:()=>true,stage:async cmd=>{
    calls.push(cmd);
    return {text:preview,arm:()=>preview+'请核对'};
  }});
  await post(purchase,ctx);
  await post({...purchase,code:'abcd1234'});
  policy.allow=[];
  await post(purchase);
  assert.deepEqual(calls,[]);
  policy.allow=['household_draft'];
  assert.match((await post(purchase)).payload.text,/请核对/);
  await post(purchase);
  assert.deepEqual(calls,['库存组合:入库鸡蛋2个']);
});

test('resume after a detour reuses the original draft without renewing or executing it',async t=>{
  const f=fixture(t);
  f.turn('买了鸡蛋');
  await f.tool()(purchase);
  f.send(preview);
  f.turn('明天会下雨吗');
  assert.match(await f.turn('可以'),/没有唯一/);
  f.advance(120000);
  f.turn('刚才买菜那件事接着来');
  const marker=await f.tool()({kind:'继续',target:'库存'});
  assert.equal(marker,'【重显库存草稿】');
  assert.match(f.send(marker,{runId:'another'}),/无法重显/);
  const text=f.send('错误数量五十个');
  assert.match(text,/480 秒.*\n鸡蛋 0 → 2/);
  assert.match(text,/确认库存 aa123456/);
  assert.doesNotMatch(text,/五十|10分钟内/);
  assert.equal(f.calls.length,1);
  await f.turn('可以');
  assert.deepEqual(f.calls,['库存组合:入库鸡蛋2个','确认库存 aa123456']);
  f.turn('再看看');
  assert.match(await f.tool()({kind:'继续'}),/没有对应/);
});

test('resume cannot select by code, cross sessions, or arm expired or unseen drafts',async t=>{
  const f=fixture(t);
  f.turn('买了鸡蛋');
  await f.tool()(purchase);
  f.turn('再看看');
  assert.match(await f.tool()({kind:'继续'}),/无法重显/);
  f.turn('买了鸡蛋');
  await f.tool()(purchase);
  f.send(preview);
  f.turn('再看看');
  const ask=f.tool();
  assert.match(await ask({kind:'继续',code:'aa123456'}),/没有生成/);
  assert.match(await ask({kind:'继续',target:'确认'}),/没有生成/);
  assert.match(await f.tool({sessionKey:'other'})({kind:'继续'}),/不可再/);
  assert.match(await ask({kind:'继续'}),/多份同类/);
  assert.equal(f.calls.length,2);
  const g=fixture(t);
  g.turn('买了鸡蛋');
  await g.tool()(purchase);
  g.send(preview);
  g.advance(590000);
  g.turn('重新看一下');
  const marker=await g.tool()({kind:'继续'});
  g.advance(10001);
  assert.match(g.send(marker),/失效/);
  await g.turn('可以');
  assert.equal(g.calls.length,1);
});

test('categorical resume with multiple drafts never enables short confirmation',async t=>{
  const f=fixture(t);
  f.turn('买了鸡蛋');
  await f.tool()(purchase);
  f.send(preview);
  f.turn('我吃了清蒸鱼');
  await f.tool()(meal);
  f.send('晚餐');
  f.turn('接着处理吧');
  assert.match(await f.tool()({kind:'继续'}),/库存、记餐/);
  f.turn('买菜那一项');
  const marker=await f.tool()({kind:'继续',target:'库存'});
  assert.match(f.send(marker),/完整指令/);
  assert.match(await f.turn('可以'),/没有唯一/);
  assert.equal(f.calls.length,1);
});
