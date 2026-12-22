import test from 'node:test';
import assert from 'node:assert/strict';
import {propose,batch,receiptFlow} from './plugin/actions.mjs';
import {stockCommand} from './plugin/inventory.mjs';

const send=text=>{assert.ok(stockCommand(text),text);return text;};
const ask=(input,extra={})=>propose({input,send,...extra});
const egg={action:'入库',name:'鸡蛋',amount:10,unit:'个'};

test('natural changes are delegated, explicit controls stay local',()=>{
  for(const q of ['今天买了两斤牛肉，十个鸡蛋','买了500克大米','做了蛋炒饭，两人份','用了两个鸡蛋','明晚换成鱼'])
    assert.equal(ask(q),undefined);
  assert.equal(ask('请帮我撤销上次库存变更'),'撤销上次库存操作');
});

test('text commands cannot bypass order validation for photos',()=>{
  const image=async()=>{throw Error();};
  assert.equal(ask('',{image}),undefined);
  assert.match(ask('拍照入库'),/单独发一张/);
  assert.equal(ask('拍照入库',{image}),undefined);
});

test('malformed or injected model responses do not reach the socket',async()=>{
  for(const item of [{...egg,name:'鸡蛋;确认库存'},{...egg,amount:-2},{...egg,unit:'箱'},{...egg,action:'确认库存'}])
    assert.throws(()=>batch([item]));
});

test('menu confirmation needs a code',()=>{
  assert.equal(ask('确认菜单 abcd1234'),'确认菜单 abcd1234');
  for(const s of ['今晚吃什么','帮我把晚餐换成清淡一点的，有什么建议？','确认菜单','如果买了三个鸡蛋','不要把明晚换成鱼','买了三个鸡蛋吗？'])
    assert.equal(ask(s),undefined);
});

test('receipt wait is scoped, one-shot and expires after two minutes',()=>{
  const flow=receiptFlow();
  const now=Date.parse("2026-12-21T17:00Z");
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
