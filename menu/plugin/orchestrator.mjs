import {propose} from './actions.mjs';
import {notes} from './notes.mjs';
import {direct} from './routing.mjs';
import {web} from './web.mjs';
import {dashboard} from './dashboard.mjs';
import {assist,recipeWaiting} from './recipe-import.mjs';
import {recipes} from './recipes.mjs';
import {inventory} from './inventory.mjs';
import {meals,mealWaiting} from './meals.mjs';
import {preference,readJson} from './members.mjs';
import {remember} from './chat-web.mjs';

export const readMenu=(path='/var/lib/wechat-menu/week.json')=>readJson(path);

// OpenClaw remains the default handler when no explicit operation consumes a turn.
export function handleTurn({root,scope,mid,input,photo,image,admission,estimate,
  receipt,begin,open,query,deliverable,log,imageLog,loadMenu=readMenu}){
  const member=scope.agentId;
  const step=receipt({sessionKey:scope.sessionKey,input,photo,mid,busy:()=>{
    if(recipeWaiting(root,member))return '还在等待菜谱截图，请先发「取消导入菜谱」，再发「拍照入库」。';
    if(mealWaiting(root,member))return '还在等待记餐照片，请先发「取消记餐」，再发「拍照入库」。';
  }});
  const flow=begin({root,member,admission,sessionKey:scope.sessionKey,mid,input,image,photo,
    explicitReceipt:step?.receipt,log:imageLog,
    waiting:!!step||!!photo&&(recipeWaiting(root,member)||mealWaiting(root,member)),
    stock:text=>inventory(member,mid,text),
    recipe:(text,origins)=>recipes(member,mid,text,origins),
    meal:(text,getImage)=>meals({root,agent:member,input:text,image:getImage,estimate,mid}),
    importCard:getImage=>assist({root,actor:member,mid,input:'图片导入菜谱',image:getImage}),
    complete:text=>estimate(text,'inventory draft edit')});
  if(step?.reply&&flow.reply===undefined)return {flow,reply:step.reply};
  if(flow.reply!==undefined){
    log('routed',photo?'photo':'local');
    return {flow,reply:flow.reply,error:'未能完成图片或草稿处理，请核对记录后再试。'};
  }
  let reply;
  const route=direct(input,!!photo);
  if(route)log('routed',route);
  if(!step?.receipt)reply=dashboard(member,input)??preference(root,member,input,mid)??notes(root,member,input,mid);
  if(!reply&&mid){
    reply=propose({input:step?.receipt?'拍照入库':input,image,
      send:flow.stock});
  }
  if(reply&&!route)log('routed','local');
  if(!reply){
    switch(route){
      case 'menu':
        reply=query(input,loadMenu());
        break;
      case 'web':
        reply=web(member,input,undefined,links=>remember(scope,links));
        break;
      case 'stock':
        reply=flow.stock(input);
        break;
      case 'recipe':
      case 'photo':
      case 'meal':
        reply=assist({root,actor:member,mid,input,image,complete:content=>estimate(content,'family recipe preview')});
        if(!reply&&route==='recipe')reply=recipes(member,mid,input);
        if(reply)reply=Promise.resolve(reply).then(text=>flow.track(text,'菜谱'));
        if(!reply&&route!=='recipe')reply=Promise.resolve(meals({root,agent:member,input,image,estimate,mid,
          menu:()=>loadMenu()})).then(text=>flow.track(text,'记餐'));
        break;
    }
  }
  if(!reply){
    if(mid&&!photo&&!step&&flow.stage&&deliverable)
      open(scope,flow,input);
    log('routed','agent');
  }
  return {flow,reply,error:'操作结果未知，请核对原始记录，勿重复提交。'};
}
