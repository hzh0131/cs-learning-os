import test from 'node:test';
import assert from 'node:assert/strict';
import {plan,windows} from '../public/planner.js';
import {capacity} from '../public/agenda.js';
import {connect} from '../server/sqlite.mjs';
import {preview,commit,snapshot} from '../server/data.mjs';

const date='2026-12-21', opts={date,from:540};
const task=(id,fields={})=>({id,title:id,kind:'task',week:date,start:date,expected:50,...fields});
const week=()=>Array.from({length:7},()=>({start:480,end:720,reserve:20,busy:[]}));

test('Sunday spill, overlapping classes, current minute and floating reserve',()=>{
  const days=week();
  days[6]={start:1200,end:100,reserve:0,busy:[{start:1430,end:45}]};
  days[0].busy=[{start:510,end:600},{start:540,end:610}];
  assert.deepEqual(windows(days,date,30),{free:[{start:45,end:100},{start:480,end:510},{start:610,end:720}],available:175,reserve:20});
});
test('locked starts, deadlines, remaining work and deterministic scoring',()=>{
  const records=[task('a',{priority:'低',actual:20}),task('b',{deadline:date+'T10:00'}),task('c',{fixed:date+'T10:45',remaining:15})];
  const input={...opts,pins:[{id:'a',start:600}]};
  const result=plan(records,week(),input);
  assert.deepEqual(result.blocks.map(b=>[b.t.id,b.at,b.end]),[['b',540,590],['a',600,630],['c',645,660]]);
  assert.deepEqual(plan(records.reverse(),week(),input).blocks,result.blocks);
  assert.equal(result.used,95);
});
test('split avoids tiny tails, preserves gaps for other tasks and honors reserve',()=>{
  const {blocks,used}=plan([task('a',{priority:'高',split:'允许',minBlock:20,maxBlock:35}),task('b',{expected:5}),task('c',{expected:200,split:'允许'})],week(),opts);
  assert.deepEqual(blocks.map(b=>[b.at,b.end]),[[540,570],[570,575],[575,595],[595,700]]);
  assert.equal(used,160);
});
test('blocked tasks, expired deadlines, conflicts and unknown estimates remain visible',()=>{
  const records=[task('a',{requires:['b']}),task('b',{expected:0}),task('c',{deadline:date+'T08:00'}),task('d',{status:'已完成'}),task('e',{fixed:date+'T09:00'}),task('f',{fixed:date+'T09:10'})];
  const r=plan(records,week(),opts);
  assert.equal(r.blocks.length,1);
  assert.deepEqual(r.issues.map(x=>x.id).sort(),['a','b','c','f']);
});
test('pressure stops spreading work at the hard deadline',()=>{
  assert.equal(capacity([task('a',{due:'2026-12-27',deadline:date+'T15:00'})],new Date(date+'T01:00Z')).needed,50);
});
test('signed planner preview rejects tampering and changed budget, supports undo and defer',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(date+'T09:00:00+08:00')});
  const db=connect(':memory:'),admin={signing:'test'},who={id:'test',kind:'session'};
  t.after(()=>db.close());
  const check=async body=>{const state=await snapshot(db);return preview(db,admin,who,state,{revision:state.revision,...body})};
  const save=p=>commit(db,admin,who,{preview:p},async()=>{});
  const record=task('a',{deadline:date+'T11:30',actual:15,fixed:date+'T10:00'});
  const create=record=>check({ops:[{action:'create',record}]});
  for(const fields of [{minBlock:45,maxBlock:30},{deadline:'2026-02-30T12:00'},{fixed:date+'T14:00'}])
    await assert.rejects(create({...record,...fields}));
  await save(await create(record));
  const planner={...opts,pins:[],version:0};
  const {ops}=plan([record],null,planner);
  await assert.rejects(check({ops}));
  await assert.rejects(check({ops:[{...ops[0],record:{title:'bad'}}],planner}));
  const p=await check({ops,planner});
  assert.equal((await snapshot(db)).records[0].schedule,undefined);
  await db.prepare('UPDATE time_budget SET version=1').run();
  await assert.rejects(save(p),/作息/);
  planner.version=1;
  await save(await check({ops,planner}));
  assert.deepEqual((await snapshot(db)).records[0].schedule.slots,[[600,635]]);
  await save(await check({mode:'undo',target:2}));
  assert.equal((await snapshot(db)).records[0].schedule,undefined);
  await save(await check({ops:[{action:'update',id:'a',record:{status:'顺延'}}]}));
  const copy=(await snapshot(db)).records.find(r=>r.id!=='a');
  assert.equal(copy.deferrals,1);
  assert.equal(copy.deadline,record.deadline);
  assert.equal(copy.expected,35);
  assert.equal(copy.fixed,undefined);
});
test('resume a split task after a second fixed appointment',()=>{
  const records=[task('a',{fixed:date+'T09:00',split:'允许'}),task('b',{fixed:date+'T09:20',expected:30})];
  const r=plan(records,week(),opts);
  assert.deepEqual(r.blocks.map(b=>[b.t.id,b.at,b.end]),[['a',540,560],['b',560,590],['a',590,620]]);
  assert.deepEqual(r.issues,[]);
});
