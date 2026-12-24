'use strict';

const {createBorrowedAwareGrader}=require('./borrowedTimeProvider');
const {supplementGrade}=require('./fullCaseEvidence');
const normal=value=>String(value||'').toLocaleLowerCase('ru').replace(/ё/g,'е');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
function caseKind(title,count){
  if(normal(title)==='время взаймы'&&count===7)return 'borrowed';
  if(normal(title)==='ставка на молчание'&&[11,12].includes(count))return 'stavka';
  return null;
}
function createFullCaseCalibration({query,grader=createBorrowedAwareGrader(),candidateGrader,now=Date.now}){
  let started=[];
  return async function calibrate(roomId,sample){
    if(!Number.isSafeInteger(roomId)||roomId<1)fail(400,'Некорректный контрольный пример.');
    const {rows}=await query(`SELECT f.questions,s.name AS title FROM player_room_scoring f
       JOIN scenarios s ON s.id=f.scenario_id JOIN rooms r ON r.id=f.room_id
       WHERE f.room_id=$1 AND r.state='finished'`,[roomId]);
    const row=rows[0]; if(!row)fail(404,'Завершённая комната не найдена.');
    const qs=JSON.parse(row.questions),kind=caseKind(row.title,qs.length);
    if(!kind||!qs[0]?.ai_rule?.version||!qs.every(q=>q.ai_rule?.version===qs[0].ai_rule.version&&Array.isArray(q.ai_rule.items)))fail(409,'В комнате нет сохранённой рубрики ИИ для этого прогона.');
    if(typeof sample?.label!=='string'||sample.label.length>120||
      !Number.isInteger(sample.index)||sample.index<0||sample.index>=qs.length||
      !Number.isInteger(sample.expected)||sample.expected<0||sample.expected>5||
      !Array.isArray(sample.answers)||sample.answers.length!==qs.length||
      sample.answers.some(a=>typeof a!=='string'||a.length>2000)||!sample.answers.some(a=>a.trim()))
      fail(400,'Контрольный бланк должен соответствовать вопросам комнаты.');
    const answers=qs.map((q,i)=>({question_id:Number(q.id),answer_text:sample.answers[i]}));
    if(!grader.config.enabled)fail(409,'Модель Yandex AI Studio не включена.');
    const t=now();started=started.filter(time=>t-time<15*60*1000);
    if(started.length>=20)fail(429,'Лимит контрольных прогонов. Повторите через 15 минут.');
    started.push(t);
    const questionId=Number(qs[sample.index].id);
    const request={questions:qs,answers};
    const baseline=grader.grade(request);
    const candidate=candidateGrader?candidateGrader.grade(request):baseline;
    const run=async (promise,contextual)=>{
      try{
        const result=await promise;
        const raw=result.grades.find(g=>g.question_id===questionId);
        const entry=contextual?supplementGrade({questions:qs,answers:sample.answers,index:sample.index,entry:raw}):raw;
        return {points:entry.grade,review:entry.needs_review,matched:entry.matched,...(entry.evidence?{evidence:entry.evidence}:{})};
      }catch(error){return {error:/^AI_[A-Z0-9_]+$/.test(error.code||'')?error.code:'AI_INTERNAL_ERROR'};}
    };
    const [before,after]=await Promise.all([run(baseline,false),run(candidate,true)]);
    return {rubric:qs[0].ai_rule.version,questions:qs.length,label:sample.label,expected:sample.expected,before,after};
  };
}
module.exports={caseKind,createFullCaseCalibration};
