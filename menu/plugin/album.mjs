// Only an explicit, bounded request can hold the first preview.
export function expectedPages(text){
  const n=text.match(/^(?:我|我会|我想)?(?:接下来|等下)?(?:发给你|给你发|发|有)([二两三23])张(?:手机)?订单(?:截图)?(?:,?(?:请|帮我)?(?:一起|合并|统一)(?:入库|处理|识别))?$/)?.[1];
  return n&&('三3'.includes(n)?3:2);
}

// Keep the highest multiplicity on any one page. Matching weights in
// separate orders may be genuine purchases, so surface overlaps for review.
export function combinePages(pages){
  const result={count:pages.length,order:true,items:[],missing:[],ignored:0,overlap:0};
  const seen=new Map();
  for(const page of pages){
    result.missing.push(...page.missing);
    result.ignored+=page.ignored;
    const occurrence=new Map();
    for(const x of page.items){
      const key=x.name+':'+x.amount+x.unit;
      const index=occurrence.get(key)??0;
      occurrence.set(key,index+1);
      const matches=seen.get(key)??[];
      if(matches[index]){
        matches[index].approx||=x.approx;
        result.overlap++;
      }else{
        const row={...x};
        result.items.push(row);
        matches.push(row);
        seen.set(key,matches);
      }
    }
  }
  return result;
}
