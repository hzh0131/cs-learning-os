import {state as s,byId,api} from './client.js';
import {action,esc,dialog} from './ui.js';
import {workLeft} from './budget.js';

const elapsed=()=>s.timer?Math.max(0,Date.now()+(s.clockOffset||0)-s.timer.started):0;
export const active=t=>!!s.timer && s.timer.task===t.id;
export const pendingMinutes=()=>Math.floor((elapsed()+(s.timer?.carry||0))/60000);
export function liveTask(t){
  if(!active(t))return t;
  const extra=pendingMinutes();
  return {...t,actual:(t.actual||0)+extra,remaining:t.remaining==null?undefined:Math.max(0,t.remaining-extra)};
}
export function metrics(t){
  const current=liveTask(t);
  const left=workLeft(current);
  return '已记 '+(current.actual||0)+' 分'+(['已完成','跳过','顺延','已归档'].includes(t.status)?'':left?' · 剩余 '+left+' 分':' · 待估时');
}
export function timerButton(t,cls){
  return active(t)?action('pause-clock','暂停',t.id,cls):
    action('begin',t.status==='未开始'?'开始':'继续',t.id,cls);
}
function format(ms){
  const seconds=Math.floor(ms/1000);
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function cumulative(t){
  return format((t.actual||0)*60000+s.timer.carry+elapsed());
}
export function timerBar(){
  const t=s.timer&&byId(s.timer.task);
  if(!t)return '';
  return '<section class="focus-bar" aria-label="当前任务累计用时"><span class="pulse-dot"></span>'+
    '<strong>'+esc(t.title)+'</strong><time data-elapsed>累计 '+cumulative(t)+'</time>'+
    action('pause-clock','暂停',t.id,'button')+action('done','完成',t.id,'primary')+'</section>';
}
export function tick(root){
  const current=s.timer&&byId(s.timer.task);
  if(!current)return;
  for(const node of root.querySelectorAll('[data-elapsed]'))node.textContent='累计 '+cumulative(current);
  for(const node of root.querySelectorAll('[data-live-task]')){
    if(node.dataset.liveTask!==s.timer.task)continue;
    const t=byId(node.dataset.liveTask);
    if(t)node.textContent=metrics(t);
  }
}
export async function sessions(id){
  const {entries}=await api('sessions?task='+encodeURIComponent(id));
  const date=n=>new Date(n+28800000).toISOString().slice(5,19).replace('T',' ');
  dialog('计时记录',entries.length?'<p class="muted">最近 30 段 · 北京时间 · 不足一分钟累计至下次</p>'+
    entries.map(r=>'<p>'+date(r.started)+' → '+(r.ended?date(r.ended)+' · 计入 '+r.credited+' 分':'计时中')+'</p>').join(''):'<p>暂无自动计时记录。</p>');
}
