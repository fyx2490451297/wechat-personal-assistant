import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {conversations} from './plugin/conversation.mjs';
import {meals} from './plugin/meals.mjs';

const egg={name:'鸡蛋',action:'入库',amount:10,unit:'枚'};
const preview=code=>'库存草稿 '+code+'\n10分钟内发「确认库存 '+code+'」或「取消库存 '+code+'」。尚未执行。';
const card=code=>'10分钟内发送「确认菜谱 '+code+'」或「取消菜谱 '+code+'」。';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'picture-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  let now=Date.parse('2026-12-22T04:00Z'),seq=0,code=0;
  const begin=conversations(()=>now);
  const sent=[];
  const post=(input,extra={})=>{
    const mid=String(++seq);
    return begin({member:'main',root,input,sessionKey:'one',mid,
      stock:async text=>{
        sent.push(text);
        if(text.startsWith('取消'))return '已取消';
        if(text.startsWith('确认'))return '完成';
        return preview(String(++code).padStart(8,'0'));
      },
      complete:async()=>JSON.stringify([{...egg,amount:6}]),
      recipe:async text=>{sent.push(text);return '菜谱处理完成';},
      importCard:async()=>card('12345678'),
      meal:(q,image)=>meals({root,agent:'main',input:q,image,mid,now}),
      ...extra});
  };
  const say=(q,extra)=>post(q,extra).reply;
  const picture=(kind,extra={})=>say('[图片]',{photo:{count:1},
    image:async prompt=>prompt.includes("其他图片")?JSON.stringify({kind}):
      JSON.stringify(kind==='meal'?[{name:'米饭',min:100,max:200}]:[egg]),...extra});
  return {say,post,picture,sent,advance:ms=>now+=ms};
}

test('photo → edit → new preview → one exact confirmation',async t=>{
  const f=fixture(t);
  assert.match(await f.picture('receipt'),/直接回复/);
  assert.match(await f.say('鸡蛋改成6枚'),/00000002/);
  assert.deepEqual(f.sent,['库存图片:入库鸡蛋10枚','取消库存 00000001','库存图片:入库鸡蛋6枚']);
  assert.equal(await f.say('确认',{mid:'ok'}),'完成');
  await f.say('确认',{mid:'ok'});
  await f.say('确认');
  assert.deepEqual(f.sent.slice(3),['确认库存 00000002']);
});

test('meal photo uses existing draft, adjusts and requires confirmation',async t=>{
  const f=fixture(t);
  assert.match(await f.picture('meal'),/午餐/);
  assert.match(await f.say('米饭只吃了一半'),/50–100/);
  assert.match(await f.say('改成晚餐'),/晚餐/);
  assert.match(await f.say('就这样'),/已记录.*晚餐/);
  assert.deepEqual(f.sent,[]);
});

test('recipe confirmation and multi-card ambiguity',async t=>{
  const f=fixture(t);
  await f.picture('recipe');
  await f.say('可以');
  assert.deepEqual(f.sent,['确认菜谱 12345678']);
  await f.picture('recipe',{importCard:async()=>card('00000001')+'\n'+card('00000002')});
  assert.match(await f.say('确认'),/没有唯一/);
  assert.equal(f.sent.length,1);
});

test('ordinary picture falls through; follow-up is scoped and expires',async t=>{
  const f=fixture(t);
  assert.equal(await f.picture('other'),undefined);
  assert.equal(await f.say('入库',{sessionKey:'two',member:'family-01'}),undefined);
  assert.match(await f.say('帮我入库'),/直接回复/);
  assert.match(await f.say('算了'),/已取消/);
  assert.match(await f.picture('unclear'),/小票/);
  f.advance(1800000);
  assert.equal(await f.say('入库'),undefined);
  assert.equal(f.sent.length,2);
});

test('expired, interrupted, ambiguous or concurrent replies never commit',async t=>{
  const f=fixture(t);
  await f.picture('receipt');
  await f.say('明天天气');
  assert.match(await f.say('确认'),/没有唯一/);
  await f.picture('receipt');
  assert.match(await f.say('确认'),/没有唯一/);
  f.advance(600000);
  await f.say('确认');
  let finish;
  const pending=f.picture('receipt',{image:()=>new Promise(resolve=>{finish=resolve;})});
  await f.say('取消');
  finish('{"kind":"receipt"}');
  await pending;
  assert.equal(f.sent.length,2);
});

test('per-member switch, no auto routing for explicit workflows or multi-image',async t=>{
  const f=fixture(t);
  assert.match(f.say('关闭自动识图'),/已关闭/);
  assert.equal(f.picture('receipt'),undefined);
  assert.match(await f.picture('unclear',{sessionKey:'two',member:'family-01'}),/小票/);
  assert.match(f.say('开启自动识图'),/已开启/);
  assert.equal(f.picture('receipt',{waiting:true}),undefined);
  assert.equal(f.picture('receipt',{photo:{count:2}}),undefined);
  assert.equal(f.sent.length,0);
});

test('a second receipt can be added before the final confirmation',async t=>{
  const f=fixture(t);
  await f.picture('receipt');
  assert.match(f.say('再加一张'),/合并/);
  assert.match(await f.picture('receipt'),/00000002/);
  assert.equal(f.sent[2],'库存图片:入库鸡蛋10枚;入库鸡蛋10枚');
  await f.say('确认');
  assert.equal(f.sent[3],'确认库存 00000002');
});

test('recipe edits only issue validated private previews',async t=>{
  const f=fixture(t);
  const base={name:'蛋羹',people:2,items:[['鸡蛋',2,'枚']],steps:['蒸熟']};
  await f.picture('recipe',{image:async p=>p.includes('"kind"')?'{"kind":"recipe"}':JSON.stringify([base]),
    importCard:async read=>{await read('菜谱');return card('12345678');}});
  const calls=[];
  const reply=await f.say('改成3人份',{complete:async()=>JSON.stringify({...base,people:3}),
    recipe:async text=>{calls.push(text);return calls.length===1?'已取消菜谱草稿。':card('23456789');}});
  assert.equal(calls[0],'取消菜谱 12345678');
  assert.match(calls[1],/^创建菜谱 蛋羹｜3人/);
  assert.match(reply,/直接回复/);
  await f.say('不用了');
  assert.deepEqual(f.sent,['取消菜谱 23456789']);
});

test('undelivered preview or non-exact consent cannot trigger a write',async t=>{
  const f=fixture(t);
  const turn=f.post('生成草稿');
  turn.track(preview('12345678'),'库存');
  turn.disarm();
  await f.say('确认');
  await f.say('可以吗？');
  assert.deepEqual(f.sent,[]);
});

test('mobile pending order: one vision call, partial lines and one confirmation',async t=>{
  const f=fixture(t);
  let calls=0;
  const reply=await f.picture('order',{image:async()=>{
    calls++;
    return JSON.stringify({kind:'order',status:'待分拣',items:[
      {name:'厨房保鲜袋',amount:20,unit:'个'},
      {name:'蒜头 约300g',count:2},
      {name:'香菜',amount:20,unit:'g',price:0},
      {name:'嫩豆腐',amount:1,unit:'盒'}
    ]});
  }});
  assert.equal(calls,1);
  assert.match(reply,/蒜头 约600克/);
  assert.match(reply,/香菜 20克/);
  assert.match(reply,/待核对.*嫩豆腐/);
  assert.doesNotMatch(reply,/保鲜袋/);
  assert.match(reply,/可以按草稿入库吗/);
  assert.doesNotMatch(reply,/在途|已到家|尚未送达/);
  assert.deepEqual(f.sent,['库存图片:入库蒜头600克;入库香菜20克']);
  await f.say('可以入库');
  assert.equal(f.sent[1],'确认库存 00000001');
});

test('order with a missing status, immediate preview and independent accounts',async t=>{
  const f=fixture(t);
  await f.picture('order',{image:async()=>JSON.stringify({kind:'order',items:[
    {name:'青菜',amount:'约1kg'},{name:'毛豆仁 250g/袋',count:2},{name:'冻鱼',amount:400,unit:'克'}
  ]})});
  await f.say('可以',{sessionKey:'two',member:'family-01'});
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0],'库存图片:入库青菜1000克;入库毛豆仁500克;入库冻鱼400克');
});

test('all delivery states produce the same draft and can be cancelled',async t=>{
  for(const status of ['已取消','待付款','配送中','已送达','退款']){
    const f=fixture(t);
    const reply=await f.picture('order',{image:async()=>JSON.stringify({kind:'order',status,items:[egg]})});
    assert.match(reply,/可以按草稿入库吗/);
    await f.say('算了');
    assert.deepEqual(f.sent,['库存图片:入库鸡蛋10枚','取消库存 00000001']);
  }
});

test('unmatched orders never invite confirmation',async t=>{
  const f=fixture(t);
  const reply=await f.picture('order',{stock:async()=>'没有可匹配的库存项，未记账。'});
  assert.doesNotMatch(reply,/可以按草稿入库吗/);
  await f.say('可以');
  assert.deepEqual(f.sent,[]);
});

test('invalid output does not create a draft',async t=>{
  const f=fixture(t);
  assert.match(await f.picture('receipt',{image:async prompt=>prompt.includes('其他图片')?'{"kind":"receipt"}':'bad'}),/格式异常/);
  assert.deepEqual(f.sent,[]);
});

test('explicit photo mode ignores delivery and disallows suggested deductions',async t=>{
  const f=fixture(t);
  const explicit=items=>f.say('[图片]',{photo:{count:1},explicitReceipt:true,waiting:true,
    image:async()=>JSON.stringify(items)});
  assert.match(await explicit([{...egg,action:'消耗'}]),/未生成草稿/);
  assert.match(await explicit({kind:'order',status:'配送中',items:[egg]}),/可以按草稿入库吗/);
  assert.deepEqual(f.sent,['库存图片:入库鸡蛋10枚']);
  await f.say('可以');
  assert.equal(f.sent[1],'确认库存 00000001');
});

test('consecutive order pages replace only the active preview and highlight overlap',async t=>{
  const f=fixture(t);
  await f.picture('order');
  const reply=await f.picture('order',{image:async()=>JSON.stringify({kind:'order',items:[
    {...egg,approx:true},{name:'大米',amount:1,unit:'kg'}]})});
  assert.match(reply,/去重 1 项/);
  assert.match(reply,/约10枚/);
  assert.match(reply,/原草稿已作废/);
  assert.equal(f.sent[1],'库存图片:合并00000001:入库鸡蛋10枚;入库大米1000克');
  await f.say('可以');
  assert.equal(f.sent[2],'确认库存 00000002');
  await f.say('可以');
  assert.equal(f.sent.length,3);
});

test('announced album waits for all pages and keeps repeated lines within one page',async t=>{
  const f=fixture(t);
  assert.match(f.say('我发两张订单，一起入库'),/五分钟/);
  const first=await f.picture('order',{image:async()=>JSON.stringify({kind:'order',items:[egg,egg]})});
  assert.match(first,/1\/2/);
  assert.deepEqual(f.sent,[]);
  await f.picture('order',{image:async()=>JSON.stringify({kind:'order',items:[egg,...'鱼虾米葱姜蒜'.split('').map(name=>({name,amount:10,unit:'g'}))]})});
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0].split(';').length,8);
  await f.say('算了');
  assert.equal(f.sent[1],'取消库存 00000001');
});

test('album respects expiry, cancellation and account boundaries',async t=>{
  const f=fixture(t);
  f.say('发3张订单');
  await f.picture('order');
  await f.picture('order',{member:'family-01',sessionKey:'two'});
  assert.equal(f.sent.length,1);
  assert.match(f.say('算了'),/放弃/);
  await f.picture('order');
  f.advance(91000);
  await f.picture('order');
  assert.ok(f.sent.every(x=>!x.includes('合并')));
  assert.equal(f.sent.length,3);
});

test('announced pages survive unrelated pictures and empty scans but expire',async t=>{
  const f=fixture(t);
  f.say('我发两张订单');
  await f.picture('order');
  assert.match(await f.picture('meal'),/暂不计入/);
  await f.picture('order',{image:async()=>JSON.stringify({kind:'order',items:[]})});
  assert.equal(f.sent.length,0);
  assert.match(await f.picture('order'),/合并 2 张/);
  await f.say('算了');
  f.say('发3张订单');
  f.advance(300001);
  assert.match(await f.picture('order'),/可以按草稿/);
});
