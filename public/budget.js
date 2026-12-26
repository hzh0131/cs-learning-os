// Monday first. Minutes use Beijing time and half-open intervals.
const span=d=>d.end-d.start+(d.end<d.start?1440:0);
export function validWeek(days) {
  const minute=n=>Number.isInteger(n)&&n>=0&&n<=1440;
  const valid=d=>d&&minute(d.start)&&d.start<1440&&minute(d.end)&&span(d)>0;
  return Array.isArray(days)&&days.length===7&&days.every(d=>valid(d)&&
    minute(d.reserve)&&d.reserve<=span(d)&&Array.isArray(d.busy)&&d.busy.length<=40&&
    d.busy.every(b=>valid(b)&&typeof b.label==='string'&&b.label.length<=60&&
      (b.kind===undefined||['course','busy'].includes(b.kind))));
}

export function beijing(now) {
  const local=new Date(now.getTime()+28800000);
  return {index:(local.getUTCDay()+6)%7,minute:local.getUTCHours()*60+local.getUTCMinutes()};
}

// Project yesterday's spills and today's intervals onto one calendar day.
// Partitioning at every endpoint counts overlaps once, even for nested classes.
export function dayPlan(days,index,from=0) {
  const d=days?.[index]??{start:0,end:1440,reserve:0,busy:[]};
  const spans=[];
  function collect(day,offset){
    if(!day)return;
    for(const item of [day,...day.busy]){
      const start=Math.max(0,item.start+offset);
      const end=Math.min(1440,item.start+offset+span(item));
      if(start<end)spans.push({start,end,kind:item===day?'free':item.kind||'busy',label:item.label});
    }
  }
  collect(days?.[(index+6)%7],-1440);
  collect(d,0);
  const cuts=[...new Set([0,from,1440,...spans.flatMap(s=>[s.start,s.end])])].sort((a,b)=>a-b);
  const parts=[], totals={sleep:0,course:0,busy:0,free:0};
  for(let i=1;i<cuts.length;i++){
    const start=cuts[i-1],end=cuts[i];
    const active=spans.filter(s=>s.start<=start&&start<s.end);
    const awake=active.some(s=>s.kind==='free');
    const item=active.find(s=>s.kind==='course')||active.find(s=>s.kind==='busy');
    const kind=awake?(item?.kind||'free'):'sleep';
    parts.push({start,end,kind,label:awake?item?.label:null});
    if(start>=from)totals[kind]+=end-start;
  }
  const reserve=Math.min(totals.free,d.reserve);
  return {parts,totals,reserve,available:totals.free-reserve};
}

export function available(days,now){
  const {index,minute}=beijing(now);
  return dayPlan(days,index,minute).available;
}
// An exhausted estimate is unknown until the user re-estimates or completes.
export function workLeft(t) {
  const minutes = t.remaining ?? ((t.expected || 0) - (t.actual || 0));
  return minutes > 0 ? minutes : null;
}

export function pressure(needed, free) {
  const ratio = free ? needed/free : needed ? Infinity : 0;
  const level = ratio < .5 ? 0 : ratio < .8 ? 1 : ratio <= 1 ? 2 : 3;
  return {ratio, label:['宽松','正常','紧张','超负荷'][level],
    color:[[61,189,142],[91,155,240],[247,149,62],[222,72,89]][level]};
}
