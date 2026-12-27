import {workLeft} from '../public/budget.js';
import {plan} from '../public/planner.js';
import {beijing} from '../public/budget.js';
import {day,taskStates,kinds,fields,layout,monday,shift} from '../public/model.js';
import {all,one,query,fail,sign,equal,digest} from './common.mjs';
const metadata=['id','kind','title','version','created','updated','completed'];
const ordinary=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!['version','created','updated','completed'].includes(k)));
export async function snapshot(db){
 const [rows,head,active]=await db.batch([query(db,'SELECT * FROM records ORDER BY kind,id'),query(db,'SELECT coalesce(max(revision),0) AS revision FROM journal'),query(db,'SELECT * FROM study_sessions WHERE ended IS NULL')]);
 return {timer:active.results[0]??null,schema:1,revision:head.results[0].revision,records:rows.results.map(({value,...r})=>({...JSON.parse(value),...r}))};
}
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(id);
function validate(r){
 if(!validId(r.id)||!Object.hasOwn(kinds,r.kind)||typeof r.title!=='string'||!r.title.trim()||r.title.length>160)fail(422,'记录需要有效 ID、类型和 1–160 字的标题。');
 for(const [k,v] of Object.entries(r)){
  if(metadata.includes(k))continue;
  if(!layout[r.kind].includes(k))fail(422,'此记录不支持字段 '+k);
  const [label,type]=fields[k];let ok=true;
  if(Array.isArray(type))ok=(k==='status'&&r.kind==='task'?taskStates:type).includes(v);
  else if(type==='datetime-local')ok=typeof v==='string'&&/^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d$/.test(v)&&
    Number.isFinite(Date.parse(v+'Z'))&&new Date(v+'Z').toISOString().startsWith(v);
  else if(type==='schedule')ok=v&&typeof v.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(v.date)&&
    typeof v.locked==='boolean'&&Array.isArray(v.slots)&&v.slots.length>0&&v.slots.every((pair,i,a)=>
      Array.isArray(pair)&&pair.length===2&&pair.every(Number.isInteger)&&pair[0]>=(i?a[i-1][1]:0)&&pair[0]<pair[1]&&pair[1]<=1440);
  else if(type==='refs')ok=Array.isArray(v)&&v.length<=64&&new Set(v).size===v.length&&v.every(validId);
  else if(type==='number')ok=Number.isSafeInteger(v)&&v>=0&&v<=1e7;
  else if(['date','monday'].includes(type))ok=typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().startsWith(v)&&(type!=='monday'||monday(v)===v);
  else if(type==='url'){try{ok=typeof v==='string'&&v.length<=2048&&['https:','http:'].includes(new URL(v).protocol)}catch{ok=false}}
  else ok=typeof v==='string'&&v.length<=(type==='line'?240:12000);
  if(!ok)fail(422,'请检查「'+label+'」的格式或长度。');
 }
 if((r.minBlock??1)<1||(r.maxBlock??1440)>1440||(r.minBlock??1)>(r.maxBlock??1440))
   fail(422,'连续时间须为 1 至 1440 分钟，最短不能超过最长。');
 if(r.fixed&&r.deadline&&r.fixed>=r.deadline)fail(422,'固定开始必须早于硬截止。');
 if(r.start&&r.due&&r.start>r.due)fail(422,'截止日期早于开始日期。');
 if(r.kind==='task'&&!r.week||r.kind==='week'&&!r.week)fail(422,'任务和周计划必须归属某一周。');
 if(r.kind==='time'&&(!r.date||!Number.isInteger(r.actual)))fail(422,'时间记录需要日期和分钟数。');
 if(JSON.stringify(r).length>30000)fail(422,'单条记录过长，请拆分笔记。');
}
function graph(map){
 const weeks=new Set(),finished=new Set();
 function visit(id,chain){if(finished.has(id))return;if(chain.has(id))fail(422,'前置关系存在循环。');chain.add(id);for(const next of map.get(id)?.requires||[])visit(next,chain);chain.delete(id);finished.add(id)}
 for(const r of map.values()){
  for(const k of layout[r.kind])if(fields[k][1]==='refs')for(const id of r[k]||[]){
   if(id===r.id||!fields[k][2].includes(map.get(id)?.kind))fail(422,'「'+r.title+'」的关联 '+id+' 无效，请先解除或修正关联。');
  }
  if(r.kind==='week'){if(weeks.has(r.week))fail(422,'该周已有计划，请编辑已有周目标。');weeks.add(r.week)}
  visit(r.id,new Set());
 }
}
function ensureRevision(revision,state){if(!Number.isSafeInteger(revision)||revision!==state.revision)fail(409,'数据版本已变化。请刷新，重新生成预览。')}
export async function preview(db,admin,who,state,b){
 ensureRevision(b.revision,state);
 const mode=b.mode||'edit';if(!['edit','import','restore','undo'].includes(mode))fail(422,'未知操作类型。');
 if(who.kind==='token'&&mode==='restore')fail(403,'全量恢复需要网页登录。');
 const running=state.timer, now=Date.now();
 let clock=null;
 const resetCarry=[];
 if(running && mode==='restore')fail(409,'恢复前请先暂停计时。');
 const original=new Map(state.records.map(r=>[r.id,r])), next=new Map(original);let ops=b.ops;
 let scheduleGuard;
 if(b.planner){
   const {date,from,pins,version}=b.planner;
   const current=beijing(new Date(now)).minute;
   if(mode!=='edit'||who.kind!=='session'||running)fail(409,'请先暂停当前计时，再确认排程。');
   if(date!==day(new Date(now))||!Number.isInteger(from)||from<current||from>Math.min(1440,current+2)||
      !Array.isArray(pins)||pins.some(p=>!p||!original.has(p.id)||!Number.isInteger(p.start)||p.start<0||p.start>=1440))
     fail(409,'预览已过期或锁定时间无效，请重新排程。');
   const row=await one(db,'SELECT version,days FROM time_budget WHERE id=1');
   if(version!==row.version)fail(409,'作息已改变，请刷新后重新排程。');
   const result=plan(state.records,JSON.parse(row.days),b.planner);
   if(JSON.stringify(result.ops)!==JSON.stringify(ops)||pins.some(p=>!result.blocks.some(x=>x.t.id===p.id&&x.at===p.start)))
     fail(409,'日程或锁定时间冲突，请重新排程。');
   scheduleGuard={version,date,from};
 }
 if(mode==='restore'){
  if(b.backup?.schema!==1||b.backup?.partial!==false||!Array.isArray(b.backup.records)||b.backup.records.some(r=>!r||typeof r!=='object'||Array.isArray(r)))fail(422,'需要完整的版本 1 业务备份。');
  const restored=new Set(b.backup.records.map(r=>r?.id));
  ops=[...state.records.filter(r=>!restored.has(r.id)).map(r=>({action:'delete',id:r.id})),...b.backup.records.map(r=>({action:'replace',record:ordinary(r)}))];
 }
 if(mode==='undo'){
  const entry=await one(db,'SELECT diff,source FROM journal WHERE revision=?',Number(b.target)||-1);
  if(!entry)fail(404,'历史记录不存在或已过保留期。');
  if(entry.source.endsWith(' · timer'))fail(409,'计时操作不能回放，请在任务详情中修正实际分钟。');
  const history=JSON.parse(entry.diff);
  const later=history.some(d=>!d.after)?await all(db,'SELECT diff FROM journal WHERE revision>? ORDER BY revision',b.target):[];
  const changedSince=new Set(later.flatMap(r=>JSON.parse(r.diff).map(d=>(d.after||d.before).id)));
  ops=history.map(({before,after})=>{
   const id=(before||after).id,cur=original.get(id);if((cur?.version||0)!==(after?.version||0))fail(409,'该记录在此后发生过变化，无法直接撤销。');
   if(!after&&changedSince.has(id))fail(409,'该记录在此后再次创建或删除，无法直接撤销。');
   return before?{action:'replace',record:ordinary(before)}:{action:'delete',id};
  });
 }
 if(!Array.isArray(ops)||ops.length<1||ops.length>(mode==='restore'?5000:100))fail(422,'普通批量操作需要 1–100 项，恢复上限 5000 项。');
 const seen=new Set(),diff=[],stamp=new Date().toISOString();
 for(const op of ops){
  if(!op||typeof op!=='object')fail(422,'操作格式错误。');
  const rec=op.record,id=op.id??rec?.id,before=original.get(id)||null;
  if(!validId(id)||seen.has(id)||rec&&rec.id!==undefined&&rec.id!==id)fail(422,'记录 ID 缺失、重复或不一致。');seen.add(id);
  let after=null;
  if(op.action==='delete'){
   if(running?.task===id)fail(409,'删除前请先暂停计时。');
   if(!before)fail(404,'记录不存在。');if(who.kind!=='session')fail(403,'删除需由网页管理员确认。');next.delete(id);
  }else{
   if(!['create','update','replace'].includes(op.action)||op.action==='replace'&&!['restore','undo'].includes(mode))fail(422,'操作类型无效。');
   if(op.action==='create'&&before||op.action==='update'&&!before)fail(409,'记录已存在或已移除。');
   if(!rec||typeof rec!=='object'||Array.isArray(rec)||['version','created','updated','completed','__proto__','constructor','prototype'].some(k=>Object.hasOwn(rec,k)))fail(422,'记录字段无效。');
   after={...(op.action==='update'?ordinary(before):{status:'未开始'}),...rec,id};
   if(!scheduleGuard&&mode!=='restore'&&mode!=='undo'&&Object.hasOwn(rec,'schedule'))
     fail(422,'请通过今日排程修改日程。');
   if(mode==='edit'&&before?.schedule&&!scheduleGuard&&
      (['已完成','顺延','跳过','已归档'].includes(after.status)||
       ['start','due','week','deadline','fixed','split','minBlock','maxBlock','requires'].some(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]))))
     delete after.schedule;
   const correcting=op.timer==='correct';
   const closing=running?.task===id&&after.status!=='进行中';
   if(correcting && (mode!=='edit'||op.action!=='update'||before?.kind!=='task'||
       (!closing&&!['暂停','已完成'].includes(before.status))||!Number.isInteger(rec.actual)||who.kind!=='session'))
     fail(422,'请在暂停、完成或结束计时时填写累计分钟。');
   if(before?.kind==='task' && running?.task!==id && (correcting ||
      (before.actual??0)!==(after.actual??0)))resetCarry.push(id);
   if(op.timer==='start'){
    if(mode!=='edit'||who.kind!=='session'||op.action!=='update'||before.kind!=='task'||
       ['已完成','跳过','顺延','已归档'].includes(before.status)||after.status!=='进行中')
      fail(422,'只能为未完成的任务启动计时。');
    if(running||clock)fail(409,'已有任务正在计时，请先暂停。');
    const last=await one(db,'SELECT carry FROM study_sessions WHERE task=? ORDER BY rowid DESC LIMIT 1',id);
    clock={task:id,started:now,carry:last?.carry??0};
   }
   if(closing){
    if(mode==='undo')fail(409,'撤销前请先暂停计时。');
    const durationMs=Math.max(0,now-running.started);
    const elapsed=durationMs+running.carry;
    // A corrected value already includes the final session. Keep its raw interval.
    const credited=correcting?Math.max(0,rec.actual-(before.actual??0)):Math.floor(elapsed/60000);
    clock={id:running.id,taskId:id,durationMs,ended:Math.max(now,running.started),
      carry:correcting?0:elapsed%60000,credited};
    if(!correcting)after.actual=(after.actual??0)+credited;
   }
   // A manual estimate applies after this entry. Later sessions consume it.
   if(mode==='edit' && before?.kind==='task' && before.remaining != null &&
      !(correcting&&before.status==='已完成'&&after.status==='已完成') &&
      rec.remaining===undefined && after.actual!==undefined){
    const delta=(after.actual??0)-(before.actual??0);
    after.remaining=Math.min(1e7,Math.max(0,before.remaining-delta));
   }
   for(const k of Object.keys(after))if(after[k]===null)delete after[k];
   if(before&&after.kind!==before.kind)fail(422,'记录类型不可变更。');validate(after);
   const clean=ordinary(after);
   if(!correcting&&op.timer!=='start'&&before&&Object.keys({...ordinary(before),...clean}).every(k=>JSON.stringify(before[k])===JSON.stringify(clean[k])))continue;
   after={...clean,version:state.revision+2,created:before?.created||stamp,updated:stamp,...(after.status==='已完成'?{completed:before?.completed||stamp}:{})};
   next.set(id,after);
  }
  diff.push({before,after});
 }
 // Include both records in the same signed preview, transaction and undo entry.
 if(mode==='edit'){
  for(const {before,after} of diff.slice()){
   if(after?.kind!=='task'||after.status!=='顺延'||before?.status==='顺延')continue;
   const date=after.start||after.due;
   if(!date)fail(422,'请先给任务安排日期，再选择顺延。');
   const id='defer.'+await digest(after.id+':'+date);
   // Re-selecting the status must preserve any subsequent edits to the copy.
   if(next.has(id))continue;
   if(seen.has(id))fail(409,'不能同时顺延和删除次日任务。');
   const copy={...ordinary(after),id,status:'未开始',week:monday(shift(date,1))};
   const left=workLeft(after);
   if(left===null)delete copy.expected;
   else copy.expected=left;
   copy.deferrals=(after.deferrals||0)+1;
   delete copy.schedule;
   delete copy.fixed;
   delete copy.remaining;
   delete copy.actual;
   for(const key of ['start','due'])if(copy[key])copy[key]=shift(copy[key],1);
   validate(copy);
   const created={...copy,version:state.revision+2,created:stamp,updated:stamp};
   next.set(id,created);
   diff.push({before:null,after:created});
  }
 }
 graph(next);if(!diff.length)fail(422,'方案没有产生变化。');
 const data={...(scheduleGuard?{scheduleGuard}:{}),ticket:crypto.randomUUID(),who:who.id,revision:state.revision,expires:Date.now()+(clock?30000:600000),mode,diff,...(resetCarry.length?{resetCarry}:{}),...(clock?{clock}:{})};
 if(new TextEncoder().encode(JSON.stringify(data)).length>700000)fail(413,'变更预览超过 700 KB，请缩小修改范围。整库迁移请参考部署手册。');
 return {data,signature:await sign(admin.signing,data),counts:{create:diff.filter(x=>!x.before).length,update:diff.filter(x=>x.before&&x.after).length,move:diff.filter(x=>x.before&&x.after&&x.before.week!==x.after.week).length,delete:diff.filter(x=>!x.after).length}};
}
export async function commit(db,admin,who,b,reauth,receipt=null){
 const {data,signature}=b.preview||{};
 if(!data||data.who!==who.id||!equal(await sign(admin.signing,data),signature))fail(403,'预览签名无效，或与当前身份不匹配。');
 const replay=async()=>one(db,'SELECT revision FROM journal WHERE ticket=?',data.ticket);
 const old=await replay();if(old)return {...old,replayed:true};
 if(data.expires<Date.now())fail(410,'预览已过期，请重新预览。');
 if(data.scheduleGuard){
   const {version,date,from}=data.scheduleGuard;
   if(day()!==date||beijing(new Date()).minute>from||(await one(db,'SELECT version FROM time_budget WHERE id=1')).version!==version)
     fail(409,'作息或时间已变化，请重新排程。');
 }
 const {diff,revision}=data;
 if(data.mode==='restore'||diff.some(d=>!d.after)){if(who.kind!=='session')fail(403,'需要网页管理员。');await reauth()}
 const writes=diff.filter(d=>d.after).map(({after})=>{const {id,kind,title,created,updated,version,...fields}=after;return [id,kind,title,JSON.stringify(fields),version,created,updated]});
 const deletes=diff.filter(d=>!d.after).map(d=>d.before.id);
 const stamp=new Date().toISOString();
 const commands=[query(db,'INSERT INTO journal VALUES(?,?,?,?,?,?)',revision+1,data.ticket,who.id,(who.kind==='token'?'AI · '+who.label:'网页 · '+data.mode)+(data.clock?' · timer':''),stamp,JSON.stringify(diff))];
 // The journal revision guard and the partial unique index serialize competing starts.
 const clock=data.clock;
 if(clock?.task)commands.push(query(db,'INSERT INTO study_sessions(id,task,started,carry) VALUES(?,?,?,?)',data.ticket,clock.task,clock.started,clock.carry));
 if(clock?.id)commands.push(query(db,'UPDATE study_sessions SET ended=?,carry=?,credited=? WHERE id=? AND ended IS NULL',clock.ended,clock.carry,clock.credited,clock.id));
 // Reset only the carry used on resume, retaining recorded intervals and credits.
 if(data.resetCarry?.length)commands.push(query(db,`UPDATE study_sessions SET carry=0 WHERE rowid IN (
   SELECT max(rowid) FROM study_sessions WHERE task IN (SELECT value FROM json_each(?))
   AND ended IS NOT NULL GROUP BY task)`,JSON.stringify(data.resetCarry)));
 if(receipt)commands.push(receipt);
 if(writes.length)commands.push(query(db,`INSERT INTO records SELECT value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6 FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET title=excluded.title,value=excluded.value,version=excluded.version,updated=excluded.updated`,JSON.stringify(writes)));
 if(deletes.length)commands.push(query(db,'DELETE FROM records WHERE id IN (SELECT value FROM json_each(?))',JSON.stringify(deletes)));
 commands.push(query(db,'DELETE FROM journal WHERE revision<=?',revision-99));
 try{await db.batch(commands)}catch(e){const retried=await replay();if(retried)return {...retried,replayed:true};if(await one(db,'SELECT revision FROM journal WHERE revision>=? LIMIT 1',revision+1))fail(409,'预览后有其他修改，请刷新后重试。');throw e}
 return {revision:revision+1,changed:diff.length};
}
