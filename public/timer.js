import {state as s,byId,api} from './client.js';
import {action,esc,dialog} from './ui.js';
import {workLeft} from './budget.js';

export const longSession=ms=>ms>=4*60*60*1000;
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
    action('pause-clock','暂停',t.id,'button')+action('done','完成',t.id,'primary')+
    '<small role="status" data-long-session '+(longSession(elapsed())?'':'hidden')+'>连续计时已满 4 小时，请核对用时。暂停或完成时可修正。</small></section>';
}
export function tick(root){
  const current=s.timer&&byId(s.timer.task);
  if(!current)return;
  for(const node of root.querySelectorAll('[data-long-session]'))node.hidden=!longSession(elapsed());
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
  dialog('计时记录',entries.length?'<p class="muted">当前累计 '+(byId(id)?.actual||0)+' 分钟 · 最近 30 段 · 北京时间。以下为原始区间，修正累计用时不会改写区间。</p>'+
    entries.map(r=>'<p>'+date(r.started)+' → '+(r.ended?date(r.ended)+' · 时长 '+format(r.ended-r.started):'计时中')+'</p>').join(''):'<p>暂无自动计时记录。</p>');
}

// Use a separate dialog so cancellation preserves the task editor and its draft.
export async function reviewTimer({clock,diff}){
  if(!longSession(clock?.durationMs))return {skip:true};
  const {before,after}=diff.find(d=>d.before?.id===clock.taskId);
  const modal=document.createElement('dialog');
  modal.setAttribute('aria-labelledby','timer-review-title');
  modal.id='timer-review';
  modal.innerHTML=`<h2 id="timer-review-title">连续计时已满 4 小时</h2>
    <p><strong>${esc(before.title)}</strong> 本次已连续计时 <b>${format(clock.durationMs)}</b>。</p>
    <p>此前累计 ${before.actual||0} 分钟，本次结束后将累计 <strong>${after.actual} 分钟</strong>。</p>
    <form>
      <label class="field">修正累计用时（分钟）<input name="minutes" type="number" min="0" max="10000000" step="1" placeholder="留空保留自动计时"></label>
      <p class="muted">如果忘记暂停，请填写整个任务的实际总分钟数。修正会清零零头秒数，保留原始起止时间。</p>
      <div class="actions"><button type="button" class="ghost">取消并继续计时</button>
      <button type="submit" class="primary">确认并保存</button></div>
    </form>`;
  document.body.append(modal);
  const form=modal.querySelector('form');
  let result=null;
  form.querySelector('.ghost').onclick=()=>modal.close();
  form.onsubmit=e=>{
    e.preventDefault();
    e.stopPropagation();
    const value=form.elements.minutes.value;
    result={id:before.id,actual:value===''?null:Number(value)};
    modal.close();
  };
  try{
    modal.showModal();
    await new Promise(resolve=>modal.addEventListener('close',resolve,{once:true}));
    return result;
  }finally{modal.remove()}
}
