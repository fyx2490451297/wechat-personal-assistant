import {readPublic,clean} from './public-web.mjs';

const periods=['今天','明天','后天','大后天'];
export function place(input,fallback="上海"){
  const q=input.trim().replace(/[，,。？?！!、\s]/g,'');
  if(q.length>45||!/天气|下雨|下雪|气温|多少度|带伞|冷不冷|热不热/.test(q))return;
  const city=q.replace(/^(请问|请帮我|帮我|麻烦|请)?(联网)?(查询一下|查一下|查查|查询|查|看看|告诉我)?/,'')
    .replace(/大后天|后天|今天|今日|明天|明日|现在|实时|当前|这周末|本周末|周末|未来[一二三四五六七1-7]天|最近|一周|七天|7天|今晚|明晚|早上|下午|晚上/g,'')
    .replace(/(的)?天气(预报|情况)?|会不会下[雨雪]|会下[雨雪]|下[雨雪]|要不要带伞|需要带伞|要带伞|带伞|气温|多少度|冷不冷|热不热/g,'')
    .replace(/如何|怎么样|怎样|是多少|多少|需要|适合出门|出门|吗|呢|的|我想知道/g,'');
  if(!city)return fallback;
  if(/我|你|他|她|帮|想|要|去|住|查|请|到|在|公司|吃|饭|本周|以后|是否|看看|穿|适合|记录|搜/.test(city))return;
  if(/^[\p{Script=Han}]{2,20}市?$/u.test(city)&&!/菜单|吃|家|库存|菜谱|记录|晚餐|地址|电话|密码|我的|小区|穿|以前|昨天|下周|上周/.test(city))
    return city.replace(/市$/,'');
}

const label=c=>({0:'晴',1:'大致晴朗',2:'局部多云',3:'阴',45:'雾',48:'雾凇',
  51:'轻微毛毛雨',53:'毛毛雨',55:'强毛毛雨',56:'冻毛毛雨',57:'冻毛毛雨',61:'小雨',63:'中雨',65:'大雨',
  66:'冻雨',67:'冻雨',71:'小雪',73:'中雪',75:'大雪',77:'雪粒',80:'小阵雨',81:'阵雨',82:'强阵雨',
  85:'阵雪',86:'强阵雪',95:'雷雨',96:'雷雨伴冰雹',99:'强雷雨伴冰雹'}[c]||'天气现象未知');

export async function weather(city,q,read=readPublic,now=Date.now(),resolved){
  const signal=AbortSignal.timeout(14500);
  const json=async url=>JSON.parse((await read(url,'json',signal)).text);
  let geo=resolved||{name:'上海',latitude:31.23,longitude:121.47};
  if(!resolved&&city!=='上海'){
    const {results=[]}=await json('https://geocoding-api.open-meteo.com/v1/search?language=zh&count=10&name='+encodeURIComponent(city));
    const hits=results.filter(r=>r.name?.replace(/市$/,'')===city);
    geo=hits.find(r=>r.country_code==='CN'&&r.feature_code?.startsWith('PPL'))||hits[0];
    if(!geo)return '没能定位这个城市。请发「天气 上海」或换用城市全名。';
  }
  const {latitude,longitude}=geo;
  if(![latitude,longitude].every(Number.isFinite))throw Error();
  const url='https://api.open-meteo.com/v1/forecast?latitude='+latitude+'&longitude='+longitude+
    '&timezone=auto&forecast_days=8&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m'+
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max';
  const {daily:d,current:c,utc_offset_seconds:offset}=await json(url);
  const local=new Date(now+offset*1000);
  const age=local.getTime()-Date.parse(c.time+'Z');
  if(!Number.isFinite(age)||age>5400000||age< -900000||local.toISOString().slice(0,10)!==d.time[0]||
     ![c.temperature_2m,c.apparent_temperature,c.weather_code,c.relative_humidity_2m].every(Number.isFinite))throw Error();
  const out=[clean([geo.country,geo.admin1===geo.name?'':geo.admin1,geo.name].filter(Boolean).join(' '))+' · 当地 '+c.time.replace('T',' '),
    '当前 '+label(c.weather_code)+' '+c.temperature_2m+'℃，体感 '+c.apparent_temperature+'℃，湿度 '+c.relative_humidity_2m+'%'];
  const sat=(6-local.getUTCDay()+7)%7;
  const span=q.match(/未来([一二三四五六七1-7])天/);
  const length=span?(Number(span[1])||' 一二三四五六七'.indexOf(span[1])):7;
  const days=/周末/.test(q)?(local.getUTCDay()===0?[0]:[sat,sat+1]):
    /未来|一周|七天|7天|最近/.test(q)?Array.from({length},(_,i)=>i):/大后天/.test(q)?[3]:/后天/.test(q)?[2]:/明天|明日|明晚/.test(q)?[1]:[0,1];
  for(const i of days){
    const min=d.temperature_2m_min[i],max=d.temperature_2m_max[i],p=d.precipitation_probability_max[i];
    if(![min,max,d.weather_code[i]].every(Number.isFinite))throw Error();
    out.push((periods[i]||'')+d.time[i].slice(5)+' '+label(d.weather_code[i])+' '+min+'～'+max+'℃'+
      (Number.isFinite(p)?'，最高降水概率 '+p+'%'+(p>=50?'，建议带伞':''):''));
  }
  return out.join('\n')+'\n来源：Open-Meteo 模型估算与预报 https://open-meteo.com/';
}
