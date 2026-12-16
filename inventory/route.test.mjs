import test from 'node:test';
import assert from 'node:assert/strict';
import {stockCommand} from '../menu/plugin/inventory.mjs';

test('route family inventory without intercepting personal meal and menu shortcuts',()=>{
  for(const q of ['家庭库存','鸡蛋还有多少','白米还剩多少克','盘点大米1公斤','入库鸡蛋1枚','在途鸡蛋1枚','收货鸡蛋1枚','消耗大米20克','做饭 晚餐 大米100克','做饭 蛋饭 3人','做饭 便当 12345678','做饭帮助','排餐帮助','智能排餐','下周采购','重新排餐｜偏好 少盐','补货清单','确认库存 aabb1122','取消库存 aabb1122','库存流水','报损鸡蛋1枚'])
    assert.ok(stockCommand(q),q);
  for(const q of ['我的饮食','我的偏好','记午餐 米饭一碗','22日便当','记餐帮助','确认记餐','你好','我今天吃了什么','晚餐按菜单','收到，谢谢'])
    assert.equal(stockCommand(q),false,q);
});

test('stock adjustments, audit and personal meal separation',()=>{
  for(const q of ['鸡蛋还剩8个','牛肉还剩350克','今天多用了2个鸡蛋','买了500克猪肉','西红柿吃完了','扔掉了200克青菜','撤销上次库存操作','盘点冰箱','查看鸡蛋消耗记录'])
    assert.ok(stockCommand(q),q);
  for(const q of ['记午餐 鸡蛋吃完了','记餐 鸡蛋还剩2个','今天吃什么','我吃完了','吃完了'])
    assert.equal(stockCommand(q),false,q);
});
