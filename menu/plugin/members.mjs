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
// A preference change must come from the verified incoming message.
// Stable IDs prevent a repeated deletion from targeting the next entry.
const maxItems=12;
function loadPreferences(path){
  let data;
  try{data=readJson(path);}
  catch(error){
    if(error.code==='ENOENT')return {next:1,items:[],seen:[]};
    throw error;
  }
  if(data.version===undefined&&typeof data.text==='string'){
    const items=data.text?[{id:1,text:data.text}]:[];
    return {next:items.length+1,items,seen:[]};
  }
  if(data.version!==2||!Number.isSafeInteger(data.next)||data.next<1||
     !Array.isArray(data.items)||data.items.length>maxItems||
     !Array.isArray(data.seen)||!data.seen.every(v=>typeof v==='string')||
     !data.items.every(({id,text})=>Number.isSafeInteger(id)&&id>0&&id<data.next&&typeof text==='string'&&text.trim())||
     new Set(data.items.map(x=>x.id)).size!==data.items.length)throw Error('Invalid preference data');
  return data;
}

function parsePreference(input){
  const q=input.trim().replace(/[。！!]$/u,'');
  if(/^(我的偏好|查看偏好|你记住了我哪些偏好[？?]?)$/u.test(q))return {op:'list'};
  if(q==='清除偏好')return {op:'clear'};
  if(/[?？\r\n]/u.test(q))return;
  const remove=q.match(/^(?:忘掉|忘记|删除)(?:我的)?偏好\s*#?(\d+)$/u);
  if(remove)return {op:'remove',id:Number(remove[1])};
  const change=q.match(/^(?:把)?偏好\s*#?(\d+)\s*改成\s*(.+)$/u);
  if(change)return {op:'change',id:Number(change[1]),text:change[2].trim()};
  const add=q.match(/^(?:请|帮我|请帮我)?记住(?:我的)?偏好[：: ]+(.+)$/u)||
    q.match(/^(?:请|帮我|请帮我)?记住[，,：: ]*(我(?:喜欢|不喜欢|爱吃|不吃|偏爱|忌口|对.{1,20}过敏).*)$/u);
  if(add)return {op:'add',text:add[1].trim()};
}

export function preference(root,agent,input,mid){
  if(!validAgent(agent))throw Error('Invalid member');
  const cmd=parsePreference(input);
  if(!cmd)return;
  const dir=join(root,'family','private',agent);
  const path=join(dir,'preference.json');
  const state=loadPreferences(path);
  const {items}=state;
  if(cmd.op==='list'){
    if(!items.length)return '尚未设置个人偏好。';
    if(items.length===1&&items[0].id===1)return items[0].text;
    return items.map(x=>'#'+x.id+' '+x.text).join('\n');
  }
  const key=mid?fingerprint(String(mid)):null;
  if(key&&state.seen.includes(key))return '这条偏好指令已经处理过了。';
  if(cmd.text!==undefined){
    if(!cmd.text||cmd.text.length>200)return '请填写 1 至 200 个字符。';
    if(/密码|验证码|密钥|令牌|身份证|银行卡|https?:\/\/|[\u0000-\u001f]/iu.test(cmd.text))
      return '未保存。请只发送偏好，不要包含敏感信息或链接。';
    const polarity=text=>text.match(/^我(不喜欢|喜欢|爱吃|不吃)(.+)$/u);
    const incoming=polarity(cmd.text);
    if(incoming){
      const conflict=items.find(x=>{
        const previous=polarity(x.text);
        return x.id!==cmd.id&&previous&&previous[2]===incoming[2]&&
          previous[1].startsWith('不')!==incoming[1].startsWith('不');
      });
      if(conflict)return '与偏好 #'+conflict.id+'「'+conflict.text+'」有冲突。未保存。要替换请发「把偏好 '+conflict.id+' 改成 '+cmd.text+'」。';
    }
    const same=items.find(x=>x.text===cmd.text);
    if(same)return '这条偏好已保存为 #'+same.id+'。';
  }
  let reply;
  if(cmd.op==='add'){
    if(items.length>=maxItems)return '最多保存 12 条，请先查看「我的偏好」并删除或修改。';
    const id=state.next++;
    items.push({id,text:cmd.text});
    reply='记住了，已保存为偏好 #'+id+'。';
  }else if(cmd.op==='clear'){
    items.length=0;
    reply='已清除你的偏好设置。';
  }else{
    const index=items.findIndex(x=>x.id===cmd.id);
    if(index<0)return '没有这条偏好，请先查看「我的偏好」。';
    if(cmd.op==='change')items[index].text=cmd.text;
    else items.splice(index,1);
    reply=(cmd.op==='change'?'已修改':'已删除')+'偏好 #'+cmd.id+'。';
  }
  if(key)state.seen=[...state.seen.slice(-63),key];
  mkdirSync(dir,{recursive:true,mode:0o700});
  save(path,{...state,version:2,text:items.map(x=>x.text).join('\n')});
  return reply;
}
