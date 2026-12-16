import {createConnection} from 'node:net';

export function recipes(actor,mid,text,origins){
  text=text.trim();
  if(!/^(?:(?:创建|新建|新增|修改|更新|查询|查看|搜索|确认|取消|家庭)?菜谱|查食材|食材查询)/u.test(text))return;
  if(!mid||text.length>1800)return '请发送带消息编号、1800 字以内的菜谱指令。';
  return new Promise(resolve=>{
    const socket=createConnection('/run/familyhub-recipes/control');
    const fail=()=>{
      socket.destroy();
      resolve('菜谱服务暂不可用，请稍后查「菜谱列表」核对保存结果。');
    };
    let data='';
    socket.setEncoding('utf8');
    socket.setTimeout(8000,fail);
    socket.on('error',fail);
    socket.on('connect',()=>socket.write(JSON.stringify({actor,mid:String(mid),text,origins})+'\n'));
    socket.on('data',chunk=>{data+=chunk;if(data.length>64000)fail();});
    socket.on('end',()=>{
      try{resolve(JSON.parse(data));}catch{fail();}
    });
  });
}
