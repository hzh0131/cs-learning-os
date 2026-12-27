import {plan,clock,minute,eligible} from './planner.js';
import {day} from './model.js';
import {beijing} from './budget.js';
import {state as s} from './client.js';
import {dialog,esc,action,notify} from './ui.js';
import {saveOps} from './admin.js';
import {liveTask} from './timer.js';

const now=()=>new Date(Date.now()+(s.clockOffset||0));
const time=({at,end})=>clock(at)+'–'+clock(end);
function rail(blocks){
  return `<svg role="img" aria-label="今日任务时间轴" viewBox="0 0 1440 24" preserveAspectRatio="none" class="plan-rail">${blocks.map(b=>
    `<rect x="${b.at}" width="${b.end-b.at}" height="24" rx="3" fill="${b.t.priority==='高'?'#eb903f':'#5089e9'}"><title>${time(b)} · ${esc(b.t.title)}</title></rect>`).join('')}</svg>
    <div class="strip-scale"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`;
}
export function savedPlan(){
  const date=day(now());
  const blocks=s.records.filter(t=>t.schedule?.date===date&&eligible(t,date))
    .flatMap(t=>t.schedule.slots.map(([at,end])=>({t,at,end}))).sort((a,b)=>a.at-b.at);
  if(!blocks.length)return '';
  return `<section class="saved-plan"><strong>今日安排 · ${blocks.length} 段</strong>${rail(blocks)}
    <div class="plan-links">${blocks.map(b=>action('view',time(b)+'　'+esc(b.t.title),b.t.id,'ghost')).join('')}</div></section>`;
}

export function openPlanner(show){
  const revision=s.revision,date=day(now()),version=s.budget.version;
  const pins=new Map();
  for(const t of s.records)if(t.schedule?.date===date&&t.schedule.locked&&eligible(t,date)&&t.schedule.slots[0][0]>=beijing(now()).minute+2)
    pins.set(t.id,t.schedule.slots[0][0]);

  function render(){
    const from=Math.min(1440,beijing(now()).minute+2);
    const planner={date,from,version,pins:Array.from(pins,([id,start])=>({id,start}))};
    const {blocks,issues,available,reserve,used,ops,free}=plan(s.records.map(liveTask),s.budget.days,planner);
    const conflicts=planner.pins.filter(p=>!blocks.some(b=>b.t.id===p.id&&b.at===p.start));
    const seen=new Set();
    const rows=blocks.map(b=>{
      const {t,at,end,locked,fixed,score,reason}=b;
      const first=!seen.has(t.id);
      seen.add(t.id);
      const control=fixed!=null?'固定开始':`<input type="time" aria-label="调整开始时间" data-start="${t.id}" value="${clock(at)}">
        <button type="button" class="button" data-pin="${t.id}" aria-pressed="${locked}">${locked?'解锁':'锁定'}</button>`;
      return `<div class="plan-row"><div><strong>${time(b)} · ${end-at} 分</strong><div>${esc(t.title)}</div>
        ${first?`<small>${score} 分 · ${reason}</small>`:'<small>继续上一段任务</small>'}</div>
        ${first?`<div class="plan-tools">${control}</div>`:''}</div>`;
    }).join('');
    const panel=dialog('今日排程 · '+date,`<div id="planner">
      <p>已排 <strong>${used}</strong> / ${available} 分钟　·　预留 ${reserve} 分钟</p>
      <details><summary>查看空闲时段 · 北京时间</summary><p>${free.map(g=>clock(g.start)+'–'+clock(g.end)).join('　')||'今天已无空闲时段'}</p></details>
      ${rail(blocks)}
      <p class="muted">从 ${clock(from)} 起安排今天和本周待安排的任务。调整时间会锁定首段起点并重新计算。确认后替换今日安排，任务日期保持不变。</p>
      ${!s.budget.days?'<p>尚未设置作息，暂按全天空闲计算。</p>':''}
      ${s.timer?'<p>正在计时，仅供预览。请暂停后重新排程。</p>':''}
      ${rows||'<p>暂无可安排的任务。</p>'}
      ${issues.length?`<h3>未排完 · ${issues.length} 项</h3>` : ''}
      ${issues.map(x=>`<div class="plan-row"><div>${esc(x.title)}${x.left?' · 剩 '+x.left+' 分':''}<br><small>${esc(x.why)}</small></div>
        ${pins.has(x.id)?`<button type="button" class="button" data-pin="${x.id}">解锁</button>`:action('edit','编辑',x.id)}</div>`).join('')}
      <p role="alert" class="notice-error">${conflicts.length?'锁定时间冲突，请解锁后重试。':''}</p>
      <div class="actions">${action('close','取消','','ghost')}<button type="button" class="button" data-refresh>重新计算</button>
      <button type="button" class="primary" data-save ${!ops.length||conflicts.length||s.timer?'disabled':''}>${ops.length?'确认保存':'无变更'}</button></div></div>`).querySelector('#planner');
    panel.onchange=e=>{
      if(e.target.dataset.start&&e.target.value){
        pins.set(e.target.dataset.start,minute(e.target.value));render();
      }
    };
    panel.onclick=async e=>{
      const el=e.target.closest('button');
      if(!el)return;
      const id=el.dataset.pin;
      if(id){
        if(pins.has(id))pins.delete(id);
        else pins.set(id,blocks.find(b=>b.t.id===id).at);
        render();
      }else if(el.hasAttribute('data-refresh'))render();
      else if(el.hasAttribute('data-save')){
        el.disabled=true;
        try{await saveOps(ops,show,revision,planner)}
        catch(error){panel.querySelector('[role=alert]').textContent=error.message;notify(error.message);el.disabled=false}
      }
    };
  }
  render();
}
