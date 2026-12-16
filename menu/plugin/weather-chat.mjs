import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {place,weather} from './weather.mjs';

const short=s=>s.replace(/(?:特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区|自治州|地区|[省市县区])$/,'');
export function locations(rows){
  const index=new Map();
  for(const [province,prefecture,city,latitude,longitude] of rows){
    const p=short(province),m=short(prefecture),c=short(city);
    const name=[...new Set([province,prefecture])].join('')+(c===m?'':city);
    const entry={name,latitude,longitude};
    for(const key of new Set([c,m+c,p+c,p+m+c])){
      if(key.length<2)continue;
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(entry);
    }
  }
  return index;
}
let table;
function lookup(city){
  if(!table){
    try{table=locations(JSON.parse(readFileSync(join(homedir(),'.openclaw/family/weather-places.json'),'utf8')));}
    catch{table=new Map();}
  }
  const key=city.replace(/(?:特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区|自治州|地区|省|市|县|区)/g,'');
  return table.get(key)||[];
}

const memory=new Map();
const period=/未来[一二三四五六七1-7]天|大后天|后天|明天|明日|今天|今日|现在|明晚|今晚|周末|一周|最近/;
const topic=/天气|气温|下雨|下雪|带伞|多少度|冷不冷|热不热/;
export function dialogue(member,q,now=Date.now()){
  const last=memory.get(member);
  const prev=last&&now-last.at<600000&&last.day===new Date(now+28800000).toISOString().slice(0,10)?last:null;
  const text=q.replace(/[，,。？?！!、\s]/g,'').replace(/^(那|那么|换成|换到)/,'').replace(/呢$/,'');
  const yes=/^(是的|对|对的|是|嗯|没错|确定|好)$/.test(text);
  if(yes)return prev?.confirm?{city:prev.city,when:prev.when}:undefined;
  const when=text.match(period)?.[0];
  const rest=text.replace(period,'');
  const simple=place(text);
  const bare=prev&&rest.length>=2&&rest.length<=20&&lookup(rest).length;
  if(simple&&simple!=='上海'&&!lookup(simple).length&&/出行|适合|好不好|怎么|几度|适不适合|穿|温度|大不大|冷吗|热吗|雨吗/.test(simple))return;
  if(!simple&&!bare&&!(prev&&when&&!rest)){
    if(!topic.test(text)&&!/穿|伞|出门|雨|雪|冷|热/.test(text))memory.delete(member);
    return;
  }
  const noCity=simple==='上海'&&place(text,'')==='';
  const city=bare?rest:!simple||noCity?prev?.city||'上海':simple;
  return {city,when:when||prev?.when||'今天',bare:!!bare};
}

export async function forecast(member,request,read,now=Date.now()){
  const {city,when}=request;
  const hits=lookup(city);
  const state={city,when,confirm:request.bare,at:now,day:new Date(now+28800000).toISOString().slice(0,10)};
  if(hits.length>1){
    memory.set(member,state);
    return '你问的是哪个地方？'+hits.slice(0,5).map(r=>r.name).join('、')+'。直接回复省市和地名就行。';
  }
  memory.set(member,state);
  const result=await weather(city,when,read,now,city==='上海'?undefined:hits[0]);
  if(result.startsWith('没能定位')){
    state.confirm=false;
    return '没找到这个地方。可以直接补充省、市或区县名，我会接着查'+when+'的天气。';
  }
  return result;
}

export function registerWeather(api){
  api.registerTool?.(ctx=>{
    if(!['main','family-01'].includes(ctx.agentId))return null;
    return {
      name:'household_weather',label:'公开城市天气',
      description:'查询中国城市或区县实时天气与预报。天气、穿衣、出行、带伞等自然对话或追问请主动调用。城市可写安徽省宣城市旌德县。没有地点时留空沿用最近天气地点，默认上海。只传公开地名，勿传地址。根据工具实测结果简短回答，说明来源和时间。',
      parameters:{type:'object',properties:{city:{type:'string',maxLength:24},when:{type:'string',enum:['今天','明天','后天','大后天','周末','未来七天']}},additionalProperties:false},
      async execute(_id,args){
        const member=ctx.agentId;
        const city=args.city||dialogue(member,'明天呢')?.city||'上海';
        let text='地名不明确，请提供省市区县。';
        if(lookup(city).length||city==='上海'){
          try{text=await forecast(member,{city,when:args.when||'今天'});}
          catch{text='天气服务暂不可用，不要推测天气。';}
        }
        return {content:[{type:'text',text}],details:{}};
      }
    };
  },{name:'household_weather',optional:true});
}
