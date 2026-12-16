import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';

export const channel='openclaw-weixin';
export const validAgent=id=>typeof id==='string' && /^(main|family-[a-z0-9]{2,24})$/.test(id);
export const validAccount=id=>typeof id==='string' && /^[a-z0-9][a-z0-9_-]{1,63}$/.test(id);
export function fingerprint(id){
  if(typeof id!=='string'||!id.trim()) throw Error('Missing account owner');
  return createHash('sha256').update(id).digest('hex');
}
export const readJson=path=>JSON.parse(readFileSync(path,'utf8'));
export function save(path,value){
  const tmp=path+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
  renameSync(tmp,path);
}
export function identify(root,msg,key){
  if(msg.Provider!==channel||msg.ChatType!=='direct'||!validAccount(msg.AccountId)) return;
  const id=msg.AccountId;
  const row=readJson(join(root,'family','members.json')).find(m=>m.account===id&&m.state==='active');
  if(!row||!validAgent(row.agent)) return;
  const user=readJson(join(root,channel,'accounts',id+'.json')).userId;
  if(!user||row.owner!==fingerprint(user)||user!==(msg.SenderId||msg.From)||
    (msg.From&&msg.From!==user)) return;
  const expected=('agent:'+row.agent+':'+channel+':'+id+':direct:'+user).toLowerCase();
  if(!key||key.toLowerCase()!==expected) return;
  return row.agent;
}
export function preference(root,agent,input){
  if(!validAgent(agent)) throw Error('Invalid member');
  const command=input.trim().match(/^(我的偏好|清除偏好|记住偏好[：: ]+(.+))$/u);
  if(!command) return;
  const dir=join(root,'family','private',agent);
  const path=join(dir,'preference.json');
  if(command[1]==='我的偏好'){
    try{return readJson(path).text||'尚未设置个人偏好。';}
    catch(err){if(err.code==='ENOENT') return '尚未设置个人偏好。';throw err;}
  }
  const text=command[2]?.trim()??'';
  if(text.length>200||(!text&&command[2])) return '请填写 1 至 200 个字符。';
  mkdirSync(dir,{recursive:true,mode:0o700});
  save(path,{text});
  return text?'已保存你的个人偏好。':'已清除你的偏好设置。';
}
