import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {meals} from '../menu/plugin/meals.mjs';
const now=Date.parse('2026-06-01T16:03:00Z');
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'meal-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const menu=()=>({start:'2026-06-01',meals:{晚餐:['待定','青菜＋米饭']},updated:new Date(now).toISOString()});
  return {root,m:(input,options={})=>meals({root,agent:'main',now,menu,input,...options})};
}
test('separate confirmations and private files, no cross-member addressing',t=>{
  const {m,root}=fixture(t), other={agent:'family-01'};
  assert.match(m('记午餐 面条'),/新增草稿/);
  assert.match(m('确认记餐',other),/没有有效/);
  assert.match(m('我的饮食'),/暂无/);
  m('确认记餐');
  assert.match(m('我的饮食'),/面条/);
  assert.match(m('我的饮食',other),/暂无/);
  assert.match(m('查询家人的饮食记录'),/只能/);
  assert.match(m('帮老婆记午餐面条')||'',/只能/);
  assert.throws(()=>m('我的饮食',{agent:'../bad'}));
  assert.equal(statSync(join(root,'family/private/main/meals.json')).mode&0o777,0o600);
});
test('same menu, different portions, no implicit intake, unknown stays unknown',t=>{
  const {m}=fixture(t);
  for(const [agent,part] of [['main','半份'],['family-01','全份']]){
    assert.match(m('晚餐按菜单'+part,{agent}),/青菜/);
    m('确认记餐',{agent});
    assert.match(m('今天吃了什么',{agent}),/热量未知/);
  }
  assert.match(m('我的饮食'),/×0.5/);
  assert.doesNotMatch(m('我的饮食',{agent:'family-01'}),/×/);
  assert.match(m('昨天晚餐按菜单'),/没有可用/);
  assert.equal(m('22日便当'),undefined);
  assert.equal(m('晚餐吃什么'),undefined);
});
test('photo preview and rice correction do not duplicate a free lunch',async t=>{
  const {m}=fixture(t);
  assert.match(m('拍照记午餐'),/照片/);
  const image=async()=>JSON.stringify([{name:'米饭一碗',min:200,max:260,蛋白质:4},{name:'青菜',min:30,max:80,蛋白质:2}]);
  assert.match(await m('',{image}),/230–340/);
  m('确认记餐');
  assert.match(m('米饭只吃了一半'),/130–210/);
  m('确认记餐',{mid:'a'});
  assert.match(m('确认记餐',{mid:'a'}),/未重复/);
  assert.match(m('我的饮食'),/未记录：早餐、晚餐\n已记录小计（估算）：130–210 千卡，蛋白质4克/);
  assert.equal(m('我的饮食').match(/米饭/g).length,1);
  assert.equal(m('',{image}),undefined);
});
test('explicit append, replace, delete, expiry and calendar validation',t=>{
  const {m}=fixture(t);
  m('昨天早餐吃了鸡蛋70千卡');m('确认记餐');
  m('追加昨天早餐 牛奶100千卡');m('确认记餐');
  assert.match(m('昨天的饮食记录'),/170–170/);
  m('替换昨天早餐 香蕉');m('取消记餐');
  assert.match(m('6月1日饮食'),/鸡蛋/);
  m('删除昨天早餐');m('确认记餐');
  assert.match(m('昨天吃了什么'),/暂无/);
  assert.match(m('记录2月30日早餐 粥'),/有效日期/);
  assert.match(m('记明天早餐 粥'),/有效日期/);
  m('记早餐 粥');
  assert.match(m('确认记餐',{now:now+1800001}),/没有有效/);
});
test('reject late or malformed model output, preserving later draft',async t=>{
  const {m}=fixture(t);
  m('记午餐 米饭');
  const late=m('估算营养',{estimate:async()=>'[]'});
  m('记午餐 面条');
  assert.match(await late,/忽略/);
  assert.match(await m('估算营养',{estimate:async()=>'{"agent":"main"}'}),/未能/);
  assert.match(m('记餐草稿'),/面条/);
  assert.match(await m('估算营养',{estimate:async()=>'[{"name":"面条","min":100,"max":200}]'}),/100–200/);
});
