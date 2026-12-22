import {createConnection} from 'node:net';

export function stockCommand(input){
  const q=input.normalize('NFKC').replace(/\s+/g,'').replace(/[。?!]+$/,'');
  if(/^(?:改菜单:|(?:确认|取消|撤销)菜单[a-f0-9]{8}$)/.test(q))return true;
  if(/^(?:记餐|记早餐|记午餐|记晚餐|记加餐|我的饮食|我吃完了|我用完了)/.test(q))return false;
  if(/^(?:今天)?(?:多用了|多用掉了|补扣|扔掉了|扔了|丢掉了|丢了|又?买了).*\d/.test(q))return true;
  if(/^[\p{Script=Han}]{1,30}(?:吃完了|用完了|消耗记录|还剩\d.*)$/u.test(q))return true;
  return /库存|^(智能排餐|下周排餐|下周采购|采购清单|重新排餐|重新采购|排餐帮助|新增食材|添加食材|盘点|入库|出库|消耗|报损|在途|取消在途|预留|收货|做饭|用掉|用完)|^(家里还有|又买了|买了|收到).*\d|^(补货清单|补货|需要补货吗|家里还有什么|家里有什么|缺什么|需要买什么|下周需要买什么)$|(?:还有|还剩|剩|有)(?:多少|几)(?:克|个|枚|斤|公斤|毫升)?$|^(?:家里)?还有多少/.test(q);
}

export function inventory(actor,mid,text){
  if(!stockCommand(text))return;
  if(!mid)return '无法识别消息编号，请重新发送。';
  if(text.length>350)return '库存指令过长。';
  return new Promise(resolve=>{
    const socket=createConnection('/run/wechat-inventory/control');
    const fail=()=>{
      socket.destroy();
      resolve(text.includes('菜单')?'菜单结果未知，请核对 Notion 原表。':'暂时无法确认结果，请稍后查「库存流水」，不要重复入库。');
    };
    let result='';
    socket.setEncoding('utf8');
    socket.setTimeout(48000,fail);
    socket.on('error',fail);
    socket.on('connect',()=>socket.write(JSON.stringify({actor,mid:String(mid),text})+'\n'));
    socket.on('data',chunk=>{result+=chunk;if(result.length>64000)fail();});
    socket.on('end',()=>{
      try{resolve(JSON.parse(result));}catch{fail();}
    });
  });
}
