import test from 'node:test';
import assert from 'node:assert/strict';
import {publicIP,safeURL,article} from './plugin/public-web.mjs';
import {place,weather} from './plugin/weather.mjs';
import {web,feed} from './plugin/web.mjs';

test('public HTTPS only, no local, reserved, credentials or nonstandard ports',()=>{
  for(const ip of ['10.0.0.1','172.20.1.1','127.0.0.1','169.254.169.254','192.168.0.1',
    '100.64.0.1','198.18.0.1','203.0.113.4','::1','::ffff:7f00:1','0.0.0.0','224.0.0.1'])
    assert.equal(publicIP(ip),false);
  assert.ok(publicIP('1.1.1.1'));
  for(const url of ['file:///test','http://example.com','https://user:password@example.com','https://localhost',
    'https://example.com:8000','https://127.1','https://[::1]','https://host.local','https://example.com/?token=abc',
    'https://example.com/login','https://a.cpolar.top','https://2130706433'])assert.throws(()=>safeURL(url));
  assert.equal(safeURL('https://example.com/#fragment').href,'https://example.com/');
});
test('private tasks stay offline and only two agents have access',async()=>{
  let requests=0;
  const offline=async()=>{requests++;throw Error();};
  for(const q of ['搜索菜谱 番茄炒蛋','查一下明天晚餐','导入菜谱 https://example.com','周五菜单','你好','家庭库存','今天午餐吃了什么'])
    assert.equal(web('main',q,offline),undefined);
  assert.equal(web('unknown','上海天气',offline),undefined);
  for(const q of ['搜索 我的饮食记录','搜索 密码','读取网页 https://example.com/?token=abc','读取网页 http://localhost'])
    assert.match(await web('main',q,offline),/未联网|无法读取/);
  assert.equal(requests,0);
});
test('both agents render RSS, static content and failures without model calls',async()=>{
  const rss='<item><title>示例</title><link>https://example.com/</link><description>示例说明</description></item>';
  assert.throws(()=>feed(rss.replace('example.com','localhost')));
  for(const actor of ['main','family-01']){
    assert.match(await web(actor,'帮我搜索一下上海博物馆',async url=>{
      assert.equal(new URL(url).searchParams.get('q'),'上海博物馆');return {text:rss};
    }),/示例说明/);
    assert.match(await web(actor,'阅读 https://example.com',async url=>({url,text:'一段正文',type:'text/plain'})),/一段正文/);
    assert.match(await web(actor,'上海天气',async()=>{throw Error();}),/未获取/);
  }
  assert.equal(article({text:'a\nb',type:'text/plain'}),'a b');
});
test('weather city, local day, missing values and stale replies',async()=>{
  for(const [q,c] of [['上海天气如何','上海'],['天气 北京','北京'],['杭州明天会下雨吗','杭州'],['今天需要带伞吗','上海'],['上海未来三天天气','上海']])
    assert.equal(place(q),c);
  const now=Date.parse('2026-01-01T16:05Z');
  const data={utc_offset_seconds:28800,current:{time:'2026-01-02T00:00',temperature_2m:0,apparent_temperature:-1,
    weather_code:0,relative_humidity_2m:80},daily:{time:['2026-01-02','2026-01-03'],weather_code:[1,61],
    temperature_2m_min:[0,1],temperature_2m_max:[4,5],precipitation_probability_max:[null,85]}};
  const read=async()=>({text:JSON.stringify(data)});
  const text=await weather('上海','上海明天天气',read,now);
  assert.match(text,/明天01-03 小雨.*85%.*带伞/);
  assert.doesNotMatch(text,/今天01/);
  await assert.rejects(weather('上海','天气',read,now+7200000));
  data.current.temperature_2m=null;
  await assert.rejects(weather('上海','天气',read,now));
});

import {locations,dialogue,forecast} from './plugin/weather-chat.mjs';
test('province and county aliases, ambiguous names and isolated follow-up',async()=>{
  const idx=locations([['安徽省','宣城市','旌德',30.2881,118.5431],['北京市','北京市','朝阳',40,116],['辽宁省','朝阳市','朝阳',41,120]]);
  assert.equal(idx.get('安徽旌德')[0].latitude,30.2881);
  assert.equal(idx.get('安徽宣城旌德')[0].longitude,118.5431);
  assert.equal(idx.get('朝阳').length,2);
  const t=Date.parse('2026-12-16T14:05Z');
  const req=dialogue('a','安徽省宣城市旌德县明天天气怎样',t);
  assert.equal(req.city,'安徽省宣城市旌德县');
  await assert.rejects(forecast('a',req,async()=>{throw Error('network');},t));
  assert.equal(dialogue('a','那后天呢',t+10).city,req.city);
  assert.equal(dialogue('a','要带伞吗',t+20).when,'明天');
  assert.equal(dialogue('b','后天呢',t+10),undefined);
  assert.equal(dialogue('a','后天呢',t+610000),undefined);
  assert.equal(dialogue('a','今天午餐吃什么',t+30),undefined);
  assert.equal(dialogue('a','后天呢',t+31),undefined);
});
