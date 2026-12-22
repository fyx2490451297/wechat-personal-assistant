import test from 'node:test';
import assert from 'node:assert/strict';
import {propose,batch,receiptFlow} from './plugin/actions.mjs';
import {stockCommand} from './plugin/inventory.mjs';

const send=text=>{assert.ok(stockCommand(text),text);return text;};
const now=Date.parse('2026-12-21T17:00Z');
const ask=(input,extra={})=>propose({input,now,send,...extra});
const egg={action:'入库',name:'鸡蛋',amount:10,unit:'个'};

test('natural purchase and usage become one preview, not an execution',async()=>{
  const items=[{action:'入库',name:'牛肉',amount:2,unit:'斤'},egg,{...egg,action:'消耗',amount:3}];
  const result=await ask('今天买了两斤牛肉，十个鸡蛋，晚上用了三个鸡蛋。',{complete:async()=>JSON.stringify(items)});
  assert.match(result,/库存组合:入库牛肉2斤;入库鸡蛋10个;消耗鸡蛋3个/);
  assert.equal(ask('请帮我撤销上次库存变更'),'撤销上次库存操作');
  assert.equal(ask('买了500克大米'),'买了500克大米');
  assert.equal(ask('做了蛋炒饭，两人份'),'做饭 蛋炒饭 2人');
  assert.equal(ask('做了番茄炒蛋，2人份，帮我扣库存'),'做饭 番茄炒蛋 2人');
});

test('photographs require an explicit request and can only propose additions',async()=>{
  assert.equal(ask('',{image:async()=>{throw Error();}}),undefined);
  assert.match(ask('拍照入库'),/单独发一张/);
  assert.match(await ask('拍照入库',{image:async()=>JSON.stringify([egg])}),/入库鸡蛋10个/);
  assert.match(await ask('小票入库',{image:async()=>JSON.stringify([{...egg,action:'消耗'}])}),/未生成/);
});

test('malformed or injected model responses do not reach the socket',async()=>{
  for(const item of [{...egg,name:'鸡蛋;确认库存'},{...egg,amount:-2},{...egg,unit:'箱'},{...egg,action:'确认库存'}])
    assert.throws(()=>batch([item]));
  for(const raw of ['确认库存 12345678','[]','{}','not JSON']){
    assert.match(await ask('用了两个鸡蛋',{complete:async()=>raw,send:()=>assert.fail()}),/没有生成/);
  }
});

test('menu previews are anchored in Shanghai and confirmation needs a code',()=>{
  assert.equal(ask('帮我把今晚的晚餐换成番茄炒蛋'),'改菜单:2026-12-22:晚餐:番茄炒蛋');
  assert.equal(ask('明晚换成清蒸鱼'),'改菜单:2026-12-23:晚餐:清蒸鱼');
  assert.equal(ask('下周一午饭改成面条'),'改菜单:2026-12-28:午餐:面条');
  assert.equal(ask('确认菜单 abcd1234'),'确认菜单 abcd1234');
  for(const s of ['今晚吃什么','帮我把晚餐换成清淡一点的，有什么建议？','确认菜单','如果买了三个鸡蛋','不要把明晚换成鱼','买了三个鸡蛋吗？'])
    assert.equal(ask(s),undefined);
});

test('receipt wait is scoped, one-shot and expires after two minutes',()=>{
  const flow=receiptFlow();
  const step=(input,extra={})=>flow({input,sessionKey:'a',mid:'msg',now,...extra});
  const photo={count:1};
  assert.match(step('拍照入库').reply,/2 分钟/);
  assert.equal(step('',{sessionKey:'b',photo}),undefined);
  assert.equal(step('[图片]',{photo,now:now+119999}).receipt,true);
  assert.equal(step('',{photo}),undefined);
  step('小票入库');
  assert.match(step('',{photo,now:now+120000}).reply,/超时/);
  step('识别入库');
  assert.match(step('取消入库').reply,/已取消/);
  assert.equal(step('',{photo}),undefined);
  step('拍照入库');
  assert.equal(step('今天天气'),undefined);
  assert.equal(step('',{photo}),undefined);
  assert.equal(step('拍照入库',{busy:()=>'先记餐'}).reply,'先记餐');
  assert.equal(step('',{photo}),undefined);
  step('拍照入库');
  assert.match(step('',{photo:{count:2}}).reply,/一次只支持/);
  assert.equal(step('',{photo}),undefined);
});
