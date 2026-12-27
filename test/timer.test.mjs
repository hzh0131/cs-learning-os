import test from 'node:test';
import assert from 'node:assert/strict';
import {preview,commit,snapshot} from '../server/data.mjs';
import {connect} from '../server/sqlite.mjs';
import {state} from '../public/client.js';
import {liveTask,timerBar,longSession} from '../public/timer.js';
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

test('four-hour alert uses uninterrupted time, excluding prior minutes and carry',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const old={...state};
 t.after(()=>Object.assign(state,old));
 const {db,act,plan,start,stop}=await rig(t);
 await act(start('a'));
 t.mock.timers.tick(59000);
 await act(stop('暂停'));
 await act(start('a'));
 Object.assign(state,await snapshot(db),{clockOffset:0});
 t.mock.timers.tick(14400000-1);
 assert.match(timerBar(),/data-long-session hidden/);
 assert.equal(longSession((await plan(stop('暂停'))).data.clock.durationMs),false);
 t.mock.timers.tick(1);
 assert.doesNotMatch(timerBar(),/data-long-session hidden/);
 const p=await plan(stop('已完成'));
 assert.equal(longSession(p.data.clock.durationMs),true);
 // Cancelled preview cannot write to either table.
 assert.ok((await snapshot(db)).timer);
 assert.equal((await snapshot(db)).records[0].actual,10);
});

test('overnight correction on completion replaces the total once, preserving the interval',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-07T15:30Z')});
 const {db,act,plan,save,start}=await rig(t);
 await act(start('a'));
 const duration=829*60000+35000;
 t.mock.timers.tick(duration);
 const p=await plan([{id:'a',action:'update',timer:'correct',record:{status:'已完成',actual:75}}]);
 await save(p);
 assert.equal((await save(p)).replayed,true);
 const s=await snapshot(db);
 assert.equal(s.timer,null);
 assert.equal(s.records[0].actual,75);
 assert.equal(s.records[0].status,'已完成');
 const entry=db.prepare('SELECT * FROM study_sessions').first();
 assert.equal(entry.ended-entry.started,duration);
 assert.equal(entry.carry,0);
 assert.equal(entry.credited,65);
});

test('edit a completed total including zero without changing completion date or retaining carry',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const {db,act,start,stop,plan}=await rig(t);
 const correct=actual=>[{action:'update',id:'a',timer:'correct',record:{actual}}];
 await act(start('a'));
 await assert.rejects(plan(correct(1)),{status:422});
 t.mock.timers.tick(829*60000+58000);
 await act(stop('已完成'));
 const original=(await snapshot(db)).records[0];
 assert.equal(original.actual,839);
 for(const invalid of [-1,2.5,null,10000001])await assert.rejects(plan(correct(invalid)),{status:422});
 for(const minutes of [25,0]){
   t.mock.timers.tick(5000);
   await act(correct(minutes));
   const r=(await snapshot(db)).records[0];
   assert.equal(r.actual,minutes);
   assert.equal(r.completed,original.completed);
   assert.equal(r.status,'已完成');
 }
 await act(stop('进行中'));
 await act(start('a'));
 t.mock.timers.tick(3000);
 await act(stop('暂停'));
 assert.equal((await snapshot(db)).records[0].actual,0);
});
