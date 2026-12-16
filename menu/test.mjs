import test from 'node:test';
import assert from 'node:assert/strict';
import {query,authorized} from './plugin/index.mjs';
const menu={start:'2026-12-21',end:'2026-12-27',updated:'2026-12-16T09:00:00Z',
  meals:{早餐:Array(7).fill('面包'),午餐:['食堂','蒸菜','其他','鱼','面','外食','待定'],
   晚餐:['蒸菜','其他','鱼','面','汤','外食','待定']},lunch:'周二到周五午餐带前晚便当。周二至周五午餐另配水果。'};
const ask=q=>query(q,menu,Date.parse(menu.updated));
test('packed lunch comes from the previous evening only when explicitly listed',()=>{
  assert.match(ask('12月22日便当吃什么'),/蒸菜.*\n便当来自12月21日晚餐.*\n另配水果/);
  assert.match(ask('下周一晚餐'),/12月22日午餐便当/);
  assert.doesNotMatch(ask('12月26日午餐'),/同一锅/);
  assert.doesNotMatch(query('12月22日便当',{...menu,lunch:''}),/同一锅/);
});
test('Shanghai date, missing meals and invalid dates',()=>{
  assert.match(query('今天晚餐',menu,Date.parse('2026-12-20T16:10Z')),/12月21日/);
  assert.match(ask('下周日午餐'),/待定/);
  assert.match(ask('今天吃什么'),/未收录/);
  assert.match(ask('2月30日菜单'),/日期无效/);
  assert.equal(ask('下周菜单').match(/早餐 ·/g).length,7);
});
test('read-only and normal chat',()=>{
  assert.equal(ask('你好'),undefined);
  assert.match(ask('修改22日便当'),/未做任何修改/);
});
test('Weixin owner only',()=>{
  const ctx={channelId:'openclaw-weixin',senderId:'a'};
  assert.ok(authorized({},ctx,'a'));
  assert.ok(!authorized({},ctx,'b'));
  assert.ok(!authorized({isGroup:true},ctx,'a'));
  assert.ok(!authorized({},{...ctx,channelId:'email'},'a'));
  assert.ok(!authorized({},{channelId:ctx.channelId},undefined));
});

test('registered dispatcher routes the reply once and ignores non-Weixin',async()=>{
  const {default:plugin}=await import('./plugin/index.mjs');
  let run,count=0;
  plugin.register({logger:{info(){},warn(){}},on(name,fn){assert.equal(name,'reply_dispatch');run=fn;}});
  const d={dispatcher:{sendFinalReply({text}){count++;assert.match(text,/未通过验证/);return true;},getQueuedCounts(){return {final:count};}},markIdle(){},recordProcessed(){}};
  const ctx={Provider:'openclaw-weixin',ChatType:'direct',Body:'菜单'};
  assert.equal(run({ctx:{...ctx,Provider:'other'}},d),undefined);
  assert.equal(run({ctx:{...ctx,ChatType:'group'}},d),undefined);
  assert.equal(run({ctx},d).queuedFinal,true);
  assert.equal(count,1);
});
