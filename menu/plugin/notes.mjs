import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {validAgent,readJson,save,fingerprint} from './members.mjs';

const day=86400000;
const styles=['自然','简洁','详细'];
function store(root,actor,shared,now){
  if(!validAgent(actor))throw Error('Bad agent');
  const dir=shared?join(root,'family'):join(root,'family','private',actor);
  const path=join(dir,shared?'shared-notes.json':'notes.json');
  let data;
  try{data=readJson(path);}
  catch(e){
    if(e.code!=='ENOENT')throw e;
    data={version:1,next:1,items:[],seen:[],style:'自然'};
  }
  if(data.version!==1||!Array.isArray(data.items)||!Array.isArray(data.seen)||
     !Number.isSafeInteger(data.next)||!styles.includes(data.style))throw Error('Bad notes');
  data.items=data.items.filter(x=>x.until===null||x.until>now);
  return {data,write(key){
    if(key)data.seen=[...data.seen.slice(-63),key];
    mkdirSync(dir,{recursive:true,mode:0o700});
    save(path,data);
  }};
}

export function readNotes(root,actor,topic,now=Date.now()){
  const shared=topic==='家庭备忘';
  const {data}=store(root,actor,shared,now);
  if(topic==='回复风格')return data.style;
  const items=data.items.filter(x=>topic==='对话摘要'?x.summary:!x.summary);
  return items.map(x=>'#'+x.id+' '+x.text+
    (x.until?'（剩余约'+Math.ceil((x.until-now)/day)+'天）':'')+
    (shared&&x.author===actor?' [我发布]':'')).join('\n')||'暂无'+topic+'。';
}

export function notes(root,actor,input,mid,now=Date.now()){
  const q=input.trim();
  if(['家庭备忘','个人备忘','对话摘要','回复风格'].includes(q))return readNotes(root,actor,q,now);
  const style=q.match(/^回复风格[：: ]+(简洁|详细|自然)$/);
  const add=q.match(/^(个人备忘|家庭备忘|保存摘要)(?:[（(](\d{1,3})天[)）])?[：: ]+(.+)$/u);
  const del=q.match(/^删除(个人备忘|家庭备忘|摘要)\s*#?(\d+)$/);
  const confirm=q.match(/^确认共享\s+([a-f0-9]{8})$/);
  if(!style&&!add&&!del&&!confirm&&q!=='取消共享')return;
  if(!mid)return '没有消息编号，请重新发送。';
  const key=fingerprint(actor+':'+mid);
  const priv=store(root,actor,false,now);
  if(priv.data.seen.includes(key))return '已经处理过这条消息。';
  if(style){
    priv.data.style=style[1];priv.write(key);
    return '回复风格已设为'+style[1]+'。';
  }
  if(q==='取消共享'){
    delete priv.data.pending;priv.write(key);
    return '已取消待共享的备忘。';
  }
  const shared=!!confirm||(add||del)[1]==='家庭备忘';
  const target=shared?store(root,actor,true,now):priv;
  if(target.data.seen.includes(key))return '已经处理过这条消息。';
  if(del){
    const row=target.data.items.find(x=>x.id===Number(del[2])&&x.author===actor&&x.summary===(del[1]==='摘要'));
    if(!row)return '未找到你自己发布的这条记录。';
    target.data.items.splice(target.data.items.indexOf(row),1);target.write(key);
    return '已删除'+del[1]+' #'+row.id+'。';
  }
  let item;
  if(confirm){
    const draft=priv.data.pending;
    if(!draft||draft.deadline<=now||draft.code!==confirm[1])return '共享确认码无效或已过期。';
    item=draft.item;
    delete priv.data.pending;
  }else{
    const text=add[3].trim();
    const days=Number(add[2]??(add[1]==='保存摘要'?30:0));
    if(!text||text.length>200||days>365||(add[2]&&!days))return '请用 1 至 200 字，指定有效期时限 1 至 365 天。';
    if(/密码|验证码|密钥|令牌|身份证|银行卡|https?:\/\/|[\u0000-\u001f]/iu.test(text))return '未保存，请勿包含敏感信息或链接。';
    item={text,author:actor,summary:add[1]==='保存摘要',until:days?now+days*day:null};
  }
  if(target.data.items.some(x=>x.author===actor&&x.text===item.text&&x.summary===item.summary))return '这条记录已存在。';
  if(target.data.items.length>=12)return '记录已满，请先删除旧条目。';
  if(shared&&!confirm){
    const code=key.slice(0,8);
    priv.data.pending={code,item,deadline:now+300000};priv.write(key);
    return '所有已授权家庭成员都能查看「'+item.text+'」。5 分钟内发「确认共享 '+code+'」或「取消共享」。';
  }
  item.id=target.data.next++;
  target.data.items.push(item);
  target.write(key);
  if(shared)priv.write(key);
  return '已保存'+(shared?'家庭备忘':item.summary?'对话摘要':'个人备忘')+' #'+item.id+'。';
}
