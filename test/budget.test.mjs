import test from 'node:test';
import assert from 'node:assert/strict';
import {available,pressure,workLeft,validWeek} from '../public/budget.js';
import {capacity} from '../public/agenda.js';

const days=Array.from({length:7},()=>({start:480,end:1320,reserve:30,busy:[]}));
days[0].busy=[{start:780,end:900,label:'课'},{start:720,end:810,label:'午休'}];
const at=h=>new Date('2026-12-07T'+h+':00+08:00');

test('Shanghai weekday, overlap, reserve, past and upcoming hours',()=>{
 assert.ok(validWeek(days));
 assert.equal(available(days,at('07:00')),630);
 assert.equal(available(days,at('12:30')),390);
 assert.equal(available(days,at('16:00')),330);
 assert.equal(available(days,at('23:10')),0);
 assert.equal(available(days,new Date('2026-12-07T16:00Z')),810);
 assert.equal(available(null,at('23:50')),10);
});
test('unfinished tasks and pressure thresholds',()=>{
 assert.equal(workLeft({actual:90,expected:60}),null);
 assert.equal(workLeft({actual:90,expected:60,remaining:25}),25);
 assert.deepEqual([0,50,80,100,101].map(n=>pressure(n,100).label),['宽松','正常','紧张','紧张','超负荷']);
 assert.equal(pressure(0,0).ratio,0);
 assert.equal(pressure(10,0).label,'超负荷');
});
test('split only outstanding minutes over remaining dates',()=>{
 const t={kind:'task',start:'2026-12-06',due:'2026-12-08',expected:180,actual:100};
 const p=capacity([t,{...t,actual:200}],at('16:00'),days);
 assert.equal(p.needed,40);
 assert.equal(p.remaining,330);
 assert.equal(p.unknown,1);
});

import {dayPlan} from '../public/budget.js';
import {timeline} from '../public/timeline.js';

test('Sunday overnight hours and class spill into Monday without double counting',()=>{
 const week=structuredClone(days);
 week[6]={start:540,end:90,reserve:0,busy:[{start:1410,end:30,label:'<lab>',kind:'course'}]};
 assert.ok(validWeek(week));
 const monday=dayPlan(week,0);
 assert.deepEqual(monday.totals,{sleep:510,free:720,busy:180,course:30});
 assert.equal(monday.available,690);
 assert.equal(dayPlan(week,0,60).available,660);
 assert.equal(dayPlan(week,6).totals.course,30);
 assert.match(timeline(week,0),/&lt;lab&gt;/);
 assert.equal(monday.parts.reduce((sum,p)=>sum+p.end-p.start,0),1440);
});
test('fixed blocks only deduct awake time and course takes precedence',()=>{
 const week=structuredClone(days);
 week[0].busy.push({start:600,end:810,label:'lecture',kind:'course'});
 const plan=dayPlan(week,0,720);
 assert.equal(plan.totals.course,90);
 assert.equal(plan.totals.busy,90);
 assert.equal(plan.available,390);
 week[0].start=week[0].end;
 assert.equal(validWeek(week),false);
});
