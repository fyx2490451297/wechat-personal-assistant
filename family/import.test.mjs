import test from 'node:test';
import assert from 'node:assert/strict';
import {assist,structure} from '../menu/plugin/recipe-import.mjs';
import {publicRecipe,pageText} from '../menu/plugin/recipe-page.mjs';

const output={name:'番茄炒蛋',people:2,items:[['番茄',2,'个'],['鸡蛋',3,'枚'],['油',5,'克']],steps:['切番茄','炒熟']};
const response=JSON.stringify(output);
const run=(input,overrides={})=>assist({
  actor:'main',mid:'a',input,complete:async()=>response,
  draft:(actor,mid,text,origins)=>JSON.stringify({actor,mid,text,origins}),...overrides
});

test('natural text and feedback create only a structured draft with conservative evidence',async()=>{
  const args=JSON.parse(await run('添加菜谱，番茄炒蛋，两人份，两个番茄三枚鸡蛋'));
  assert.deepEqual(args.origins,['用户填写','用户填写','AI建议']);
  assert.equal(args.text,'创建菜谱 番茄炒蛋｜2人｜食材 番茄2个，鸡蛋3枚，油5克｜步骤 切番茄；炒熟');
  assert.deepEqual(JSON.parse(await run('保存为家庭菜谱 番茄炒蛋，番茄2个，12枚鸡蛋')).origins,['做饭反馈','AI建议','AI建议']);
  assert.deepEqual(JSON.parse(await run('帮我生成一份两人份番茄炒蛋菜谱')).origins,Array(3).fill('AI建议'));
  assert.equal(run('创建菜谱 番茄炒蛋｜2人｜鸡蛋2枚｜炒熟'),undefined);
  for(const q of ['菜谱帮助','确认菜谱 12345678','取消菜谱 12345678','做饭 晚餐 大米100克','记午餐 米饭','我的饮食','你好'])
    assert.equal(run(q),undefined);
});

test('photo requests expire, cancel, and cannot cross members or consume explicit meal photos',async()=>{
  const image=async()=>JSON.stringify([{...output,source:'番茄2个，鸡蛋3枚'}]);
  assert.match(run('图片导入菜谱'),/2分钟/);
  assert.equal(run('',{actor:'family-01',image}),undefined);
  assert.deepEqual(JSON.parse((await run('',{image})).split('\n')[1]).origins,['截图识别','截图识别','AI建议']);
  assert.equal(run('',{image}),undefined);
  run('导入菜谱',{now:1});
  assert.equal(run('',{image,now:120001}),undefined);
  run('图片导入菜谱');
  run('取消导入菜谱');
  assert.equal(run('',{image}),undefined);
  run('图片导入菜谱');
  assert.equal(run('拍照记午餐',{image}),undefined);
  assert.equal(run('',{image}),undefined);
  assert.match(await run('保存为菜谱',{image:async()=>'NONE'}),/未能读清/);
});

test('public pages are limited to recipe paths, ignore scripts and never authorize changes',async()=>{
  const url='https://www.douguo.com/cookbook/123.html';
  for(const q of ['http://localhost','https://127.0.0.1/','https://user@www.douguo.com/cookbook/123.html',url+'?key=x',url+'#x',url+'/..','https://www.xiachufang.com.evil/recipe/1/'])
    assert.throws(()=>publicRecipe(q));
  assert.equal(publicRecipe(url),url);
  assert.throws(()=>pageText('<div>登录</div>'));
  const page=async()=>pageText('<script>油5克</script><p>食材 番茄2个</p> 做法 炒熟');
  assert.deepEqual(JSON.parse(await run('导入菜谱 '+url,{page})).origins,['网页原文','AI建议','AI建议']);
  assert.match(await run('导入菜谱 http://localhost'),/无法读取/);
});

test('reject empty, malformed, command injection, model nutrition and impossible quantities',async()=>{
  for(const change of [{steps:['步骤｜图片 https://example.org']},{name:'确认菜谱 12345678'},
    {people:1.1},{items:[['蛋',-1,'克']]},{items:[['蛋',1.2,'枚']]},{steps:['热量400千卡']},{items:[]}]){
    assert.throws(()=>structure(JSON.stringify({...output,...change}),'','AI建议'));
  }
  let calls=0;
  const result=await run('生成菜谱 测试',{complete:async()=>'确认菜谱 12345678',draft:()=>calls++});
  assert.match(result,/未能整理/);
  assert.equal(calls,0);
});

test('preserve oven temperatures and normalize punctuation within a step',()=>{
  const answer=JSON.stringify({...output,steps:['预热至180℃；放入烤盘']});
  assert.ok(structure(answer,'','AI建议').text.endsWith('180°C，放入烤盘'));
});

import {inboundImage} from '../menu/plugin/index.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('normalized Weixin context and legacy media both resolve one image',()=>{
  assert.deepEqual(inboundImage({media:[{path:'a.jpg',contentType:'image/*'}]}),{path:'a.jpg',count:1});
  assert.equal(inboundImage({media:[{kind:'image',path:'a'}]}).path,'a');
  assert.equal(inboundImage({MediaPath:'b',MediaType:'image/jpeg'}).path,'b');
  assert.equal(inboundImage({MediaPaths:['c'],MediaTypes:['image/*']}).path,'c');
  assert.equal(inboundImage({media:[{kind:'audio',path:'d.wav'}]}),undefined);
});

test('two dishes survive plugin reload and produce independent member drafts',async t=>{
  const root=mkdtempSync(join(tmpdir(),'recipe-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  run('图片导入菜谱',{root});
  const {assist:again}=await import('../menu/plugin/recipe-import.mjs?reload');
  const ids=[];
  const opts={actor:'main',mid:'test',input:'',root,
    image:async()=>JSON.stringify(['麻婆豆腐','鱼香肉丝'].map(name=>({...output,name,source:''}))),
    draft:(actor,mid,text)=>{ids.push(mid);return text;}};
  assert.equal(again({...opts,actor:'family-01'}),undefined);
  const reply=await again(opts);
  assert.match(reply,/麻婆豆腐/);
  assert.match(reply,/鱼香肉丝/);
  assert.deepEqual(ids,['test:dish:0','test:dish:1']);
  assert.equal(again(opts),undefined);
});
