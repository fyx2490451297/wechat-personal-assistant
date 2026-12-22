// The model may propose line items only. Never dispatch model-generated commands.
const actions=['入库','消耗','报损','盘点'];
const unit=/^(公斤|千克|斤|克|毫升|升|枚|个)$/u;
export function batch(items,photo=false){
  if(!Array.isArray(items)||!items.length||items.length>6)throw Error('items');
  return '库存组合:'+items.map(x=>{
    if(!x||!actions.includes(x.action)||(photo&&x.action!=='入库')||
       typeof x.name!=='string'||!/^[\p{Script=Han}]{1,24}$/u.test(x.name)||
       typeof x.amount!=='number'||!Number.isFinite(x.amount)||x.amount>100000||
       x.amount<0||(!x.amount&&x.action!=='盘点')||typeof x.unit!=='string'||!unit.test(x.unit)||
       !/^\d+(\.\d{1,3})?$/.test(String(x.amount)))throw Error('invalid item');
    return x.action+x.name+x.amount+x.unit;
  }).join(';');
}

const receiptCommand=/^(拍照入库|小票入库|识别入库)$/;
const instructions='请在 2 分钟内单独发一张小票照片，先遮住个人信息。发「取消入库」或其他文字会结束等待。';

// Only retain a verified session key and a deadline. Consume before async OCR.
export function receiptFlow(){
  const pending=new Map();
  return ({sessionKey,input,photo,mid,busy,now=Date.now()})=>{
    const key=sessionKey.toLowerCase();
    const q=input.normalize('NFKC').trim().replace(/[。!]$/,'');
    const until=pending.get(key);
    pending.delete(key);
    for(const [k,end] of pending)if(end<=now)pending.delete(k);
    if(/^(取消入库|取消拍照入库|取消小票入库)$/.test(q)||(until&&q==='取消'))
      return until>now?{reply:'已取消等待小票。'}:undefined;
    const start=receiptCommand.test(q);
    if(!start&&!(until&&photo))return;
    if(!mid)return {reply:'缺少消息编号，请重新发送「拍照入库」。'};
    if(!start&&until<=now)return {reply:'等待已超时，未识别图片。请重新发送「拍照入库」。'};
    const conflict=busy?.();
    if(conflict)return {reply:conflict};
    if(!photo){
      pending.set(key,now+120000);
      return {reply:instructions};
    }
    if(photo.count!==1)return {reply:'一次只支持一张图，请重新发「拍照入库」再发一张照片。'};
    return {receipt:true};
  };
}

export function propose({input,image,send}){
  const q=input.normalize('NFKC').trim().replace(/[。!]$/,'');
  if(/^(确认|撤销|取消)菜单\s*[a-f0-9]{8}$/.test(q))return send(q);
  if(/^(?:请|帮我|请帮我)?撤销(?:我)?(?:上次|上一次)(?:的)?库存(?:操作|变更)?$/.test(q))return send('撤销上次库存操作');
  if(receiptCommand.test(q))return image?undefined:instructions;
}
