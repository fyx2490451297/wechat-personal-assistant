import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createContext} from './plugin/context.mjs';
import {decide} from './plugin/confirmation.mjs';
import {handleTurn,readMenu} from './plugin/orchestrator.mjs';
import {conversations} from './plugin/conversation.mjs';
import {receiptFlow} from './plugin/actions.mjs';

const owner={agentId:'main',sessionKey:'session-a'};
const other={agentId:'family-01',sessionKey:'session-b'};
const view=(c,ctx=owner)=>JSON.parse(c.overview(ctx));
const start=Date.parse('2026-12-23T16:15:00Z');
const minute=60000;

test('session facts expire independently, without tokens or original chat content',()=>{
  let now=start;
  const c=createContext(()=>now);
  const a=c.admit(owner,1);
  a.state.drafts.push({type:'库存',code:'1234ffff',until:now+minute});
  a.order([{name:'香菜',amount:5,unit:'克',note:'address'}]);
  c.capture(owner)(['库存','库存','菜单']);
  const summary=view(c);
  assert.match(summary.上海时间,/2026-12-24 00:15/);
  assert.deepEqual(summary.待核对草稿数,{库存:1});
  assert.deepEqual(summary.最近查询主题,['库存','菜单']);
  assert.doesNotMatch(c.overview(owner),/1234ffff|香菜|address|session-a/);
  assert.doesNotMatch(c.recent(owner),/address/);
  now+=minute;
  assert.deepEqual(view(c).待核对草稿数,{});
  now+=9*minute;
  assert.deepEqual(view(c).最近查询主题,[]);
  assert.equal(view(c).近期订单张数,1);
  now+=20*minute;
  assert.equal(view(c).近期订单张数,0);
  assert.equal(a.current(),false);
});

test('duplicate delivery keeps a pending turn, different owner and late updates are rejected',()=>{
  const c=createContext();
  const old=c.admit(owner,1);
  c.turns.set(owner.sessionKey,{active:true});
  const record=c.capture(owner);
  assert.equal(c.admit(owner,'1'),undefined);
  assert.ok(old.current());
  assert.ok(c.turns.has(owner.sessionKey));
  assert.throws(()=>c.admit({...owner,agentId:'family-01'},2));
  c.admit(other,1);
  assert.ok(old.current());
  c.admit(owner,2);
  record(['库存']);
  old.order([{name:'鸡蛋'}]);
  assert.deepEqual(view(c).最近查询主题,[]);
  assert.equal(view(c).近期订单张数,0);
  assert.ok(!c.turns.has(owner.sessionKey));
  c.capture(owner)(['我的偏好']);
  assert.deepEqual(view(c,other).最近查询主题,[]);
  assert.deepEqual(view(c,{...owner,agentId:'family-01'}).最近查询主题,[]);
});

test('only an unambiguous compatible shortcut can commit',()=>{
  const last={type:'库存',code:'12345678'};
  const state={last,drafts:[last]};
  assert.equal(decide('确认',state).approve,true);
  assert.equal(decide('算了',state).approve,false);
  assert.equal(decide('确认库存 12345678',state).forward,true);
  assert.equal(decide('可以吗？',state),undefined);
  for(const input of ['确认记录','确认保存','可以入库'])
    assert.match(decide(input,state).reply,/没有唯一/);
  assert.match(decide('可以',{...state,supplement:1}).reply,/没有唯一/);
  assert.match(decide('确认',{...state,drafts:[last,last]}).reply,/没有唯一/);
});

test('menu shortcut and menu-based meal read the injected menu, without a live backend',async t=>{
  const root=mkdtempSync(join(tmpdir(),'menu-context-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'week.json');
  writeFileSync(path,JSON.stringify({start:new Date(Date.now()+28800000).toISOString().slice(0,10),
    updated:new Date().toISOString(),meals:{午餐:['豆腐']}}));
  const context=createContext(),begin=conversations(Date.now,context);
  const run=input=>handleTurn({root,scope:owner,input,mid:input,admission:context.admit(owner,input),
    begin,receipt:receiptFlow(),log(){},open(){assert.fail('unexpected agent turn');},
    query:(_,data)=>data.meals.午餐[0],loadMenu:()=>readMenu(path)}).reply;
  assert.equal(await run('/menu'),'豆腐');
  assert.match(await run('记午餐按菜单'),/豆腐/);
});

test('query history is chronological, bounded and expires per query',()=>{
  let now=start;
  const c=createContext(()=>now);
  for(const topic of ['菜单','库存','近期订单','我的偏好']){
    c.admit(owner,topic);
    c.capture(owner)([topic]);
    now+=minute;
  }
  assert.deepEqual(view(c).最近查询顺序,[['库存'],['近期订单'],['我的偏好']]);
  assert.deepEqual(view(c,other).最近查询顺序,[]);
  now+=7*minute;
  assert.deepEqual(view(c).最近查询顺序,[['近期订单'],['我的偏好']]);
});
