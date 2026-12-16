import {readFileSync} from 'node:fs';
import {createConnection} from 'node:net';

export function dashboard(member,input){
  const q=input.trim();
  const weekly=q.match(/^(周五菜单|周五采购|采购建议|家庭周计划)(?:\s*第?(\d{1,2})页?)?$/);
  if(weekly){
    if(!['main','family-01'].includes(member))return '未开通家庭周计划。';
    const plans=[];
    for(const file of ['latest','preview']){
      try{plans.push(JSON.parse(readFileSync('/var/lib/home-ai-weekly/'+file+'.json','utf8')));}catch{}
    }
    const plan=plans.sort((a,b)=>b.start.localeCompare(a.start))[0];
    if(!plan)return '暂无周计划。每周五中午12点生成下周菜单。';
    const shopping=/采购/.test(weekly[1]);
    const pages=[''];
    for(const line of shopping?plan.shopping:plan.menu){
      if(pages.at(-1).length+line.length>950)pages.push('');
      pages[pages.length-1]+=line+'\n';
    }
    const index=Number(weekly[2]||1)-1;
    if(!pages[index])return '页码无效，共'+pages.length+'页。';
    return [plan.start+' 至 '+plan.end+' · '+(plan.preview?'提前预览':'周五草稿'),plan.mode,
      pages[index].trim(),index+1<pages.length?'发「'+weekly[1]+' 第'+(index+2)+'页」继续。':
        shopping?'未自动购买或扣库存。':'发「采购建议」查看采购缺口。'].join('\n');
  }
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
