import {dayPlan,beijing} from './budget.js';
import {esc} from './ui.js';

const legend={sleep:'睡眠',course:'课程',busy:'占用',free:'空闲'};
export const hm=n=>[Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
export const duration=n=>n>=60?Math.floor(n/60)+' 小时'+(n%60?' '+n%60+' 分':''):n+' 分';

export function timeline(days,index,live=false,now=new Date()){
  const minute=live?beijing(now).minute:0;
  const {parts,totals,reserve,available}=dayPlan(days,index,minute);
  const bars=parts.map(p=>{
    const title=hm(p.start)+'–'+hm(p.end)+' '+(p.label||legend[p.kind]);
    return `<rect x="${p.start}" width="${p.end-p.start}" height="32" class="band-${p.kind}"><title>${esc(title)}</title></rect>`;
  }).join('');
  const marker=live?`<rect width="${minute}" height="32" fill="#09132c" opacity=".52"/><rect x="${minute}" width="4" height="32" fill="currentColor"/>`:'';
  return `<div class="day-strip">
    <div class="strip-title"><strong>${live?'今日剩余':'全天可用'} · ${duration(available)}</strong><small>${live?'现在 '+hm(minute)+' · ':''}已预留 ${reserve} 分</small></div>
    <svg role="img" aria-label="24 小时作息分布" viewBox="0 0 1440 32" preserveAspectRatio="none">${bars}${marker}</svg>
    <div class="strip-scale">${['00','06','12','18','24'].map(n=>'<span>'+n+'</span>').join('')}</div>
    <div class="strip-key">${Object.entries(legend).map(([key,name])=>`<span><i class="band-${key}"></i>${name} ${duration(totals[key])}</span>`).join('')}</div>
    </div>`;
}
