import {monday,counted} from './model.js';
import {dayPlan,beijing,workLeft} from './budget.js';

export const clock=n=>[Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
export const minute=s=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
export const eligible=(t,date)=>t.kind==='task'&&counted(t)&&t.status!=='已完成'&&
  (t.start||t.due ? (t.start||t.due)<=date && date<=(t.due||t.start) : t.week===monday(date));

export function windows(days,date,from){
  const {index}=beijing(new Date(date+'T00:00:00+08:00'));
  const {parts,available,reserve}=dayPlan(days,index,from);
  const free=[];
  for(const {start,end,kind} of parts){
    if(kind!=='free'||start<from)continue;
    if(free.at(-1)?.end===start)free.at(-1).end=end;
    else free.push({start,end});
  }
  return {free,available,reserve};
}

const compare=(a,b)=>a<b?-1:a>b?1:0;

export function rank(t,date,from){
  const due=t.deadline?.slice(0,10)||t.due;
  const urgency=due===date?40:due&&Date.parse(due)-Date.parse(date)===86400000?15:0;
  const priority=t.priority==='高'?30:t.priority==='低'?0:15;
  const delay=Math.min(t.deferrals||0,5)*4;
  const tight=t.deadline?.startsWith(date)&&minute(t.deadline.slice(11))-from-(workLeft(t)||0)<60?30:0;
  const energy=t.energy==='高'?5:0;
  return {score:priority+urgency+delay+tight+energy,
    reason:`优先级 ${priority} · 交期 ${urgency+tight} · 顺延 ${delay} · 精力 ${energy}`};
}

// Rebuild from a frozen Beijing minute so the server can reproduce the preview.
export function plan(records,days,{date,from,pins=[]}){
  const byId=new Map(records.map(t=>[t.id,t]));
  const pinned=new Map(pins.map(({id,start})=>[id,start]));
  const {free,available,reserve}=windows(days,date,from);
  let budget=available, gaps=free.slice();
  const blocks=[],issues=[],ops=[];
  const tasks=records.filter(t=>eligible(t,date)).map(t=>{
    const fixed=t.fixed?.startsWith(date)?minute(t.fixed.slice(11)):undefined;
    return {t,fixed,start:fixed??pinned.get(t.id),...rank(t,date,from)};
  }).sort((a,b)=>(a.start??Infinity)-(b.start??Infinity)||b.score-a.score||
      compare(a.t.deadline||'~',b.t.deadline||'~')||compare(a.t.id,b.t.id));
  // Reserve the first block of each pinned task before placing continuations.
  const fixedRows=tasks.filter(r=>r.start!=null);
  const continuations=[];
  for(const row of fixedRows)allocate(row);
  for(const resume of continuations)resume();
  for(const row of tasks)if(row.start==null)allocate(row);
  function allocate(row){
    const {t,start}=row;
    const total=workLeft(t);
    const stop=t.deadline?t.deadline.slice(0,10)<date?0:t.deadline.startsWith(date)?minute(t.deadline.slice(11)):1440:1440;
    const deps=(t.requires||[]).map(id=>byId.get(id)).filter(r=>r?.kind==='task'&&r.status!=='已完成');
    const warn=(why,left=total)=>issues.push({id:t.id,title:t.title,why,left});
    if(deps.length){warn('先完成 '+deps.map(r=>r.title).join('、'));return}
    if(stop<=from){warn('硬截止时间已过，请核对交期');return}
    if(t.fixed&&row.fixed===undefined){warn('固定在 '+t.fixed.replace('T',' '));return}
    if(!total){warn('请补充剩余分钟');return}
    const split=t.split==='允许';
    const min=split?t.minBlock||1:total, max=split?t.maxBlock||1440:total;
    if((!split&&total>(t.maxBlock||1440))||total<(t.minBlock||1)){
      warn('请调整连续时长限制');return;
    }
    let left=total, first=true, earliest=from;
    function place(){
      for(let i=0;i<gaps.length&&left&&budget;i++){
        const gap=gaps[i],at=first&&start!=null?start:Math.max(earliest,gap.start);
        if(at<gap.start||at>=gap.end)continue;
        const nextStart=first&&start!=null&&split?fixedRows.find(r=>r.start>start)?.start:undefined;
        let size=Math.min((nextStart??1440)-at,gap.end-at,stop-at,budget,left,max);
        if(size<left&&left-size<min&&left>=2*min)size=left-min;
        if(size<min)continue;
        const end=at+size;
        blocks.push({...row,at,end,locked:pinned.has(t.id)});
        budget-=size;left-=size;first=false;
        // Keep a five-minute break between consecutive chunks of this task.
        const rest=[];
        if(gap.start<at)rest.push({start:gap.start,end:at});
        if(end<gap.end)rest.push({start:end,end:gap.end});
        gaps.splice(i,1,...rest);
        i+=rest.length-1;
        earliest=end+5;
        if(end<gap.end)i--;
        if(left<min)break;
        if(start!=null&&at===start){
          continuations.push(place);
          return;
        }
      }
      if(left)warn(first&&start!=null?'指定时间冲突或已过，请调整':stop<1440?'截止前空闲不足，请调整任务':'可用时间不足，建议拆分或顺延',left);
    }
    place();
  }
  blocks.sort((a,b)=>a.at-b.at);
  const grouped=new Map();
  for(const {t,at,end,locked} of blocks){
    if(!grouped.has(t.id))grouped.set(t.id,{date,locked,slots:[]});
    grouped.get(t.id).slots.push([at,end]);
  }
  for(const t of records){
    const schedule=grouped.get(t.id)??null;
    if(!schedule&&t.schedule?.date!==date)continue;
    if(JSON.stringify(schedule)!==JSON.stringify(t.schedule))
      ops.push({action:'update',id:t.id,record:{schedule}});
  }
  return {blocks,issues,available,reserve,used:available-budget,ops,free};
}
