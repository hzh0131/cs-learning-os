import {timeline} from './timeline.js';
import {state,api} from './client.js';
import {dialog,close,esc,notify} from './ui.js';
import {validWeek,beijing} from './budget.js';

const names = [...'一二三四五六日'].map(n=>'周'+n);
const clock = n => [Math.floor(n/60)%24,n%60].map(x=>String(x).padStart(2,'0')).join(':');
const time = (title,key,n) => '<label class="field">'+title+
  '<input required type="time" name="'+key+'" value="'+clock(n)+'"></label>';
function busyRow(b) {
  return '<div class="busy-row"><label class="field">名称<input name="label" maxlength="60" value="'+
    esc(b.label)+'" placeholder="如高数"></label>'+
    '<label class="field">类别<select name="kind"><option value="busy">占用</option><option value="course" '+(b.kind==='course'?'selected':'')+'>课程</option></select></label>'+time('开始','start',b.start)+time('结束','end',b.end)+
    '<button type="button" data-remove>移除</button></div>';
}
function readDay(form) {
  function minutes(root,name) {
    const [h,m]=root.querySelector('[name="'+name+'"]').value.split(':').map(Number);
    return h*60+m;
  }
  const span=root=>({start:minutes(root,'start'),end:minutes(root,'end')||1440});
  return {...span(form),reserve:form.elements.reserve.valueAsNumber,
    busy:[...form.querySelectorAll('.busy-row')].map(row=>({...span(row),kind:row.querySelector("select").value,label:row.querySelector('input').value.trim()}))};
}

export function openBudget(show) {
  const {version,days}=state.budget;
  const week=structuredClone(days??names.map(()=>({start:450,end:1410,reserve:0,busy:[]})));
  const templates=[
    ['上课日',420,1380,30],['周末',510,1410,60],['假期',540,30,60]
  ];
  function render(i) {
    const d=week[i];
    const modal=dialog('每周作息','<form id="weekly-budget">'+
      '<p class="muted">北京时间 · 每周重复。结束早于开始视为次日。时间轴按自然日显示，重叠只扣一次。</p>'+
      '<div class="actions">'+names.map((n,k)=>'<button type="button" data-day="'+k+'" aria-pressed="'+(k===i)+'" class="'+(k===i?'primary':'ghost')+'">'+n+'</button>').join('')+'</div>'+
      '<div class="budget-preview"></div>'+
      '<div class="formgrid">'+time('起床','start',d.start)+time('就寝','end',d.end)+
      '<label class="field">预留机动分钟<input name="reserve" type="number" required min="0" max="1440" value="'+d.reserve+'"></label>'+
      '<label class="field">套用作息（保留课程）<select name="preset"><option value="">自定义</option>'+templates.map(([name],k)=>'<option value="'+k+'">'+name+'</option>').join('')+'</select></label></div>'+
      '<div class="actions"><button type="button" data-add>＋ 课程或占用</button></div>'+
      '<div class="busy-list">'+d.busy.map(busyRow).join('')+'</div>'+
      '<details><summary>批量复制本日作息与课程</summary><div class="actions">'+
      ['工作日','周末','全周'].map((v,k)=>'<button type="button" data-group="'+k+'">'+v+'</button>').join('')+'</div>'+
      '<div class="copy-days">'+names.map((n,k)=>k===i?'':'<label><input type="checkbox" value="'+k+'">'+n+'</label>').join('')+
      '</div><button type="button" data-copy>覆盖选中日期</button></details>'+
      '<p role="status"></p><div class="actions"><button class="primary">保存作息设置</button><button type="button" data-a="close">取消</button></div><small class="muted">当前设置每周重复生效，未修改的日期保持原样。</small></form>');
    const form=modal.querySelector('form'), message=form.querySelector('[role=status]');
    function preview(){
      const draft=week.slice();
      draft[i]=readDay(form);
      form.querySelector('.budget-preview').innerHTML=validWeek(draft)?timeline(draft,i):'请检查时间与预留分钟';
    }
    preview();
    form.oninput=preview;
    form.elements.preset.onchange=e=>{
      if(!e.target.value)return;
      const [,start,end,reserve]=templates[Number(e.target.value)];
      const el=form.querySelectorAll('input[type=time]');
      el[0].value=clock(start);
      el[1].value=clock(end);
      form.elements.reserve.value=reserve;
      preview();
    };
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
      const targets=[...form.querySelectorAll('.copy-days input')];
      if(b.hasAttribute('data-group')){
        const group=Number(b.dataset.group);
        for(const target of targets)target.checked=group===2||(group===0?target.value<5:target.value>=5);
      }
      if(b.hasAttribute('data-copy')&&capture()){
        const selected=targets.filter(t=>t.checked).map(t=>Number(t.value));
        for(const k of selected)week[k]=structuredClone(week[i]);
        message.textContent=selected.length?'已复制到 '+selected.map(k=>names[k]).join('、')+'，保存作息设置后生效。':'请先选择目标日期';
      }
      if(form.isConnected)preview();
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
  render(beijing(new Date()).index);
}
