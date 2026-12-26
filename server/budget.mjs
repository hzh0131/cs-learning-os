import {body,fail,one,json} from './common.mjs';
import {validWeek} from '../public/budget.js';

export async function budget(req,db,who) {
  if (who.kind !== 'session' || who.scope !== 'admin') fail(403,'请使用管理员会话。');
  let row;
  if (req.method === 'GET') {
    row = await one(db,'SELECT version,days FROM time_budget WHERE id=1');
  } else {
    const {version,days} = await body(req);
    if (!Number.isSafeInteger(version) || !validWeek(days)) fail(422,'请检查时间段、机动分钟和每周作息。');
    const clean = days.map(({start,end,reserve,busy}) => ({start,end,reserve,
      busy:busy.map(({start,end,label,kind}) => ({start,end,label,kind}))}));
    row = await one(db,'UPDATE time_budget SET days=?,version=version+1 WHERE id=1 AND version=? RETURNING version,days',JSON.stringify(clean),version);
    if (!row) fail(409,'作息已在其他设备更新，请刷新后再编辑。');
  }
  return json({version:row.version,days:JSON.parse(row.days)});
}
