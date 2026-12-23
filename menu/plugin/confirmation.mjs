const yes=/^(确认|确认吧|可以|就这样|确认入库|确认保存|确认记录)$/;
export const no=/^(取消|不用了|算了|放弃|取消入库)$/;
const stale='当前没有唯一可确认的草稿。请按原提示操作，或说「再给我看看刚才的草稿」。';

const targets=new Map([['确认入库','库存'],['取消入库','库存'],['确认记录','记餐'],['确认保存','菜谱']]);

// Only verified inbound text reaches this policy. Tool proposals never execute it.
export function decide(q,{drafts,last,supplement}){
  const explicit=q.match(/^(确认|取消)(库存|菜单|菜谱|记餐)(?:\s*([a-f0-9]{8}))?$/);
  if(explicit){
    // The service verifies the owner, code, expiry and idempotency.
    return {forward:true,forget:drafts.find(d=>d.type===explicit[2]&&d.code===explicit[3])};
  }
  if(!last&&!drafts.length)return;
  const approve=yes.test(q)||q==='可以入库';
  if(!approve&&!no.test(q))return;
  if(!last||drafts.length!==1||last!==drafts[0]||approve&&supplement||
     q==='可以入库'&&last.photoMode!=='入库'||
     targets.has(q)&&targets.get(q)!==last.type)return {reply:stale};
  return {forget:last,approve};
}
