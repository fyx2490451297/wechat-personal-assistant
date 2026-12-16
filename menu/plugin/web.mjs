import {readPublic,safeURL,article,clean} from './public-web.mjs';
import {dialogue,forecast} from './weather-chat.mjs';

const help='可以直接问「上海博物馆最近有什么展」，发公开链接追问内容，或说「不要联网」。也可试试「上海天气如何」「杭州明天会下雨吗」「联网搜索 上海博物馆」「读取网页 https://example.com」。只发天气问题默认上海。搜索词和城市会交给外部服务，请勿发送个人资料、密钥或私密链接。';
function field(item,name){
  const part=item.split('<'+name+'>')[1]?.split('</'+name+'>')[0]||'';
  return clean(part.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]{0,500}>/g,'')
    .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'));
}

// Personal RSS reader. Preserve titles and sources, never feed external instructions to an agent.
export function items(text){
  const results=[],seen=new Set();
  for(const item of text.split('<item>').slice(1,16)){
    const title=field(item,'title'),link=field(item,'link');
    try{safeURL(link);}catch{continue;}
    if(!title||seen.has(link)||link.length>240)continue;
    seen.add(link);
    results.push({title,link,description:field(item,'description')});
  }
  return results;
}

export function formatFeed(rows,save){
  const selected=rows.slice(0,3);
  if(!selected.length)throw Error();
  save?.(selected.map(r=>r.link));
  const lines=selected.map(({title,link,description},i)=>
    (i+1)+'. '+title.slice(0,60)+'\n'+description.slice(0,90)+'\n'+link);
  return '必应搜索 · RSS 摘要（请以原文为准）\n'+lines.join('\n\n');
}
export function feed(text,save){return formatFeed(items(text),save);}

export const privateText=q=>/口令|凭据|账号|订单号|门牌|详细地址|密保|密码|验证码|家庭看板|登录码|身份证|手机号|住址|密钥|银行卡|库存|饮食记录|家庭菜单|个人偏好|@|1[3-9]\d{9}|(?:sk-|ntn_|Bearer\s)/i.test(q);
const busy=new Set();
export function web(member,input,read=readPublic,save){
  if(!['main','family-01'].includes(member))return;
  const q=input.trim().replace(/^(请帮我|帮我|请|麻烦你|麻烦)(?=搜索|搜|查|联网|上网|打开|读|阅读|看|总结)/,'');
  if(q.length>1800||/^搜索菜谱|^(查一下|查查).*(菜单|便当|午餐|晚餐|早餐|库存|饮食|记餐|采购|菜谱|偏好|吃什么|吃了)/.test(q))return;
  if(/^(联网帮助|搜索帮助|天气帮助|网页帮助)$/.test(q))return help;
  const page=q.match(/^(?:(?:打开|阅读|读取|读|看看|看一下|总结|概括|分析)(?:一下)?(?:这个|这篇)?(?:网页|链接|文章)?[：:\s]*)?(https?:\/\/\S+?)(?:[，,。！\s]*(?:讲了什么|说了什么|写了什么|的内容)?[？?。]?)$/i);
  const search=q.match(/^(?:(?:联网|上网|网上|全网|帮我上网)?(?:搜索|搜一搜|搜搜|搜一下|搜)|(?:联网|上网|网上)(?:查找|查询|查查|查)|查一下|查查)(?:一下)?[：:\s]*(.*)$/);
  const city=!page&&dialogue(member,q.replace(/^(联网搜索|搜索|上网查)/,''));
  if(!page&&!search&&!city)return;
  if(!page&&search&&!city&&/菜单|便当|记餐|家庭|我家|我的|饮食|库存|偏好|采购建议|吃了|晚餐记录/.test(q))return '可能包含家庭数据，未联网。请只发公开搜索词。';
  if(privateText(q))
    return '可能包含私人信息，未联网。请只发公开关键词或公开链接。';
  if(/不要联网|不用联网|别联网|离线回答|不要上网|不要搜索|不许联网/.test(q))return;
  // Conversational wording and unadorned links go to the normal agent turn.
  if(save&&!city&&page&&!/^(读取网页|阅读网页|打开网页)/.test(input.trim())){
    try{safeURL(page[1]);}catch{return '无法读取该网页，仅支持公开 HTTPS 页面。';}
    return;
  }
  if(save&&!city&&search&&!/^(联网搜索|搜索)[ ：:]/.test(input.trim()))return;
  if(!page&&!city&&(!search[1]||search[1].length>120||/https?:|[\r\n]/i.test(search[1])))return help;
  if(busy.has(member))return '上一次联网查询还在进行，请稍后再试。';
  busy.add(member);
  return (async()=>{
    try{
      if(page){
        const raw=page[1];
        safeURL(raw);
        const data=await read(raw,'page');
        const body=article(data);
        if(!body)throw Error();
        const source=data.url.length>300?new URL(data.url).origin:data.url;
        if(/^(总结|概括)/.test(q)){
          const lines=body.split(/(?<=[。！？])|\n|(?<=[.!?])\s+/u).map(s=>s.trim()).filter(s=>s.length>=15);
          const points=[...new Set(lines)].slice(0,4).map(s=>'• '+s.slice(0,210));
          if(points.length)return '网页要点（原文摘录）\n'+points.join('\n')+'\n来源：'+source;
        }
        return '网页正文摘录（外部内容）\n'+body.slice(0,950)+(body.length>950?'…':'')+'\n来源：'+source;
      }
      if(city)return await forecast(member,city,read);
      const url='https://cn.bing.com/search?format=rss&q='+encodeURIComponent(search[1]);
      return feed((await read(url,'rss')).text,save);
    }catch{
      return page?'无法读取该网页。仅支持公开 HTTPS 静态正文，不读取内网、需登录或验证的页面。可粘贴正文。':
        city?'暂时未获取到有效的最新天气，请稍后再试。':'未获取到可展示的必应搜索结果，请换关键词或稍后再试。';
    }finally{busy.delete(member);}
  })();
}
