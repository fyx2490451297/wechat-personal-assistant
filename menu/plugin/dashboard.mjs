import {createConnection} from 'node:net';

export function dashboard(member,input){
  const q=input.trim();
  if(!/^(?:家庭看板|打开家庭看板|看板登录|退出家庭看板|dashboard)$/i.test(q))return;
  if(!['main','family-01'].includes(member))return '未开通家庭看板。';
  return new Promise(resolve=>{
    const socket=createConnection('/run/home-ai-login.sock');
    let output='';
    const fail=()=>{
      socket.destroy();
      resolve('看板暂时无法连接，请稍后重试。');
    };
    socket.setTimeout(4000,fail);
    socket.setEncoding('utf8');
    socket.on('connect',()=>socket.write((q==='退出家庭看板'?'logout':'login')+' '+member+'\n'));
    socket.on('error',fail);
    socket.on('data',s=>{output+=s;});
    socket.on('end',()=>resolve(output||'看板暂不可用。'));
  });
}
