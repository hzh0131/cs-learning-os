import test from 'node:test';
import assert from 'node:assert/strict';
import {preview,commit,snapshot} from '../server/data.mjs';
import {connect} from '../server/sqlite.mjs';
import {state} from '../public/client.js';
import {liveTask,timerBar} from '../public/timer.js';
import {home} from '../public/agenda.js';

async function rig(t){
 const db=connect(':memory:'),admin={signing:'test'},who={id:'user',kind:'session'};
 t.after(()=>db.close());
 const plan=async ops=>{
   const s=await snapshot(db);
   return preview(db,admin,who,s,{revision:s.revision,ops});
 };
 const save=p=>commit(db,admin,who,{preview:p},async()=>{});
 const act=async ops=>save(await plan(ops));
 const start=id=>[{action:'update',id,timer:'start',record:{status:'进行中'}}];
 const stop=status=>[{action:'update',id:'a',record:{status}}];
 await act(['a','b'].map(id=>({action:'create',record:{id,title:'Lab <'+id+'>',kind:'task',
   week:'2026-12-07',start:'2026-12-07',expected:120,remaining:80,actual:10}})));
 return {db,plan,save,act,start,stop};
}

test('only one start wins across browsers and replay is harmless',async t=>{
 const {db,plan,save,start}=await rig(t);
 const [a,b]=await Promise.all([plan(start('a')),plan(start('b'))]);
 await save(a);
 await assert.rejects(save(b),{status:409});
 assert.equal((await save(a)).replayed,true);
 await assert.rejects(plan(start('b')),{status:409});
 await assert.rejects(plan([{action:'delete',id:'a'}]),{status:409});
 assert.equal((await snapshot(db)).timer.task,'a');
});

test('pause, resume, fractional minutes, manual remaining, no time during pause',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-07T15:59:30Z')});
 const {db,act,plan,save,start,stop}=await rig(t);
 await act(start('a'));
 t.mock.timers.tick(95000);
 const pause=await plan(stop('暂停'));
 await save(pause);
 assert.equal((await save(pause)).replayed,true);
 const paused=await snapshot(db);
 assert.equal(paused.timer,null);
 assert.equal(paused.records[0].actual,11);
 t.mock.timers.tick(3600000);
 await act(start('a'));
 t.mock.timers.tick(25000);
 await act(stop('已完成'));
 const r=await snapshot(db);
 assert.equal(r.records[0].actual,12);
 assert.equal(r.records[0].remaining,78);
 assert.equal(r.timer,null);
 assert.equal(db.prepare('SELECT count(*) n FROM study_sessions WHERE ended IS NOT NULL').first().n,2);
});
test('defer consumes live time before creating the next day',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const {db,act,start,stop}=await rig(t);
 await act(start('a'));
 t.mock.timers.tick(600000);
 await act(stop('顺延'));
 const s=await snapshot(db);
 assert.equal(s.timer,null);
 assert.equal(s.records.find(r=>r.start==='2026-12-08').expected,70);
});
test('reloaded UI renders clock, pause buttons and live time without editing stored minutes',async t=>{
 const old={...state};
 t.after(()=>Object.assign(state,old));
 const {db,act,start}=await rig(t);
 await act(start('a'));
 Object.assign(state,await snapshot(db),{week:'2026-12-07',focusDay:'2026-12-07',clockOffset:120000});
 assert.match(timerBar(),/Lab &lt;a&gt;/);
 assert.match(home(),/data-a="pause-clock"/);
 assert.equal(liveTask(state.records[0]).actual,12);
 assert.equal(state.records[0].actual,10);
});

for(const [title,minutes,display] of [
 ['correct down',25,'00:25:01'],['zero',0,'00:00:01'],
 ['same minute resets seconds',30,'00:30:01'],['no correction preserves seconds',null,'00:30:21']
])test('resume with cumulative time: '+title,async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const old={...state};
 t.after(()=>Object.assign(state,old));
 const {db,act,start,stop}=await rig(t);
 // The fixture has 10 minutes. Add a session of 20 minutes and 20 seconds.
 await act(start('a'));
 t.mock.timers.tick(1220000);
 await act(stop('暂停'));
 assert.equal((await snapshot(db)).records[0].actual,30);
 if(minutes!==null)await act([{action:'update',id:'a',timer:'correct',record:{actual:minutes}}]);
 t.mock.timers.tick(600000);
 await act(start('a'));
 t.mock.timers.tick(1000);
 Object.assign(state,await snapshot(db),{clockOffset:0});
 assert.ok(timerBar().includes(display),timerBar());
 t.mock.timers.tick(59000);
 await act(stop('暂停'));
 const task=(await snapshot(db)).records[0];
 assert.equal(task.actual,(minutes??30)+1);
 assert.equal(task.remaining,90-task.actual);
});
