import {state,api} from './client.js';
import {dialog,close,esc,notify} from './ui.js';
import {validWeek} from './budget.js';

const names = [...'一二三四五六日'].map(n=>'周'+n);
const clock = n => [Math.floor(n/60)%24,n%60].map(x=>String(x).padStart(2,'0')).join(':');
const time = (title,key,n) => '<label class="field">'+title+
  '<input required type="time" name="'+key+'" value="'+clock(n)+'"></label>';
function busyRow(b) {
  return '<div class="busy-row"><label class="field">课程或占用<input name="label" maxlength="60" value="'+
    esc(b.label)+'" placeholder="如高数"></label>'+time('开始','start',b.start)+time('结束','end',b.end)+
    '<button type="button" data-remove>移除</button></div>';
}
function readDay(form) {
  function minutes(root,name) {
    const [h,m]=root.querySelector('[name="'+name+'"]').value.split(':').map(Number);
    return h*60+m;
  }
  const span=root=>({start:minutes(root,'start'),end:minutes(root,'end')||1440});
  return {...span(form),reserve:form.elements.reserve.valueAsNumber,
    busy:[...form.querySelectorAll('.busy-row')].map(row=>({...span(row),label:row.querySelector('input').value.trim()}))};
}

export function openBudget(show) {
  const {version,days}=state.budget;
  const week=structuredClone(days??names.map(()=>({start:450,end:1410,reserve:0,busy:[]})));
  function render(i) {
    const d=week[i];
    const modal=dialog('每周作息','<form id="weekly-budget">'+
      '<p class="muted">北京时间 · 每周重复。结束填 00:00 表示当天午夜。重叠占用只扣一次。</p>'+
      '<div class="actions">'+names.map((n,k)=>'<button type="button" data-day="'+k+'" aria-pressed="'+(k===i)+'" class="'+(k===i?'primary':'ghost')+'">'+n+'</button>').join('')+'</div>'+
      '<div class="formgrid">'+time('起床','start',d.start)+time('就寝','end',d.end)+
      '<label class="field">预留机动分钟<input name="reserve" type="number" required min="0" max="1440" value="'+d.reserve+'"></label>'+
      '<label class="field">复制到<select name="target">'+names.map((n,k)=>k===i?'':'<option value="'+k+'">'+n+'</option>').join('')+'</select></label></div>'+
      '<div class="actions"><button type="button" data-copy>复制并覆盖目标日</button><button type="button" data-add>＋ 课程或占用</button></div>'+
      '<div class="busy-list">'+d.busy.map(busyRow).join('')+'</div>'+
      '<p role="status"></p><div class="actions"><button class="primary">保存整周</button><button type="button" data-a="close">取消</button></div></form>');
    const form=modal.querySelector('form'), message=form.querySelector('[role=status]');
    function capture(){
      if(!form.reportValidity())return false;
      week[i]=readDay(form);
      if(validWeek(week))return true;
      message.textContent='请检查起止顺序、预留分钟和占用数量（每天最多 40 段）。';
      return false;
    }
    form.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.hasAttribute('data-remove'))b.closest('.busy-row').remove();
      if(b.hasAttribute('data-add'))form.querySelector('.busy-list').insertAdjacentHTML('beforeend',busyRow({start:720,end:780,label:''}));
      if(b.hasAttribute('data-day')&&capture())render(Number(b.dataset.day));
      if(b.hasAttribute('data-copy')&&capture()){
        const k=Number(form.elements.target.value);
        week[k]=structuredClone(week[i]);
        message.textContent='已复制到'+names[k]+'，保存整周后生效。';
      }
    };
    form.onsubmit=async e=>{
      e.preventDefault();e.stopPropagation();
      if(!capture())return;
      form.inert=true;
      try{
        state.budget=await api('budget',{version,days:week});
        if(form.isConnected)close();
        await show();notify('每周作息已保存');
      }catch(err){message.textContent=err.message}
      finally{form.inert=false}
    };
  }
  render(0);
}
