'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {freezeRubric,rules}=require('../backend/services/borrowedTimeGrading');
const {buildInstructions}=require('../backend/services/yandexGrading');
const {withContext}=require('../backend/services/fullCaseContext');
const {createFullCaseCalibration}=require('../backend/services/fullCaseCalibration');
const qs=freezeRubric(rules.map((r,i)=>({id:i+1,question_text:r.aliases[0]})));
test('candidate is opt-in and does not change question weights or defaults',()=>{
 const old=buildInstructions(qs),candidate=withContext(old);
 assert.match(old,/Не переноси факты между ответами разных вопросов/);
 assert.match(candidate,/Пустое или нерелевантное поле не дополняй/);
 assert.equal(old.split('РУБРИКА:\n')[1],candidate.split('РУБРИКА:\n')[1].split('\n\nПРАВИЛО КОНТЕКСТА:')[0]);
 assert.equal(old,buildInstructions(qs));
});
test('A/B calibration performs a single read and uses synthetic answers only',async()=>{
 const calls=[];let reads=0;
 const run=createFullCaseCalibration({query:async(sql,params)=>{
  reads++;assert.match(sql,/^SELECT f\.questions,s\.name AS title/);assert.deepEqual(params,[8]);
  return {rows:[{questions:JSON.stringify(qs),title:'Время Взаймы'}]};
 },grader:{config:{enabled:true},grade:async req=>{
  calls.push(req);
  return {grades:[{question_id:2,grade:2,matched:[],needs_review:false}]};
 }},candidateGrader:{grade:async req=>{calls.push(req);return {grades:[{question_id:2,grade:4,matched:[],needs_review:false}]};}}});
 const synthetic={label:'Контрольный образец',answers:['','Искусственный пример','','','','',''],index:1,expected:4};
 const result=await run(8,synthetic);
 assert.equal(reads,1);assert.equal(calls.length,2);
 assert.deepEqual(calls[0].answers.map(x=>x.answer_text),synthetic.answers);
 assert.equal(result.before.points,2);assert.equal(result.after.points,4);
 await assert.rejects(run(8,{...synthetic,answers:['wrong shape']}),{status:400});assert.equal(calls.length,2);
});
const {supplementGrade}=require('../backend/services/fullCaseEvidence');
test('short present location awards exactly two points: not a named place',()=>{
 const entry={grade:0,matched:[],needs_review:false};
 for(const value of ['В ломбарде','По словам Марка — в ломбарде.','По словам свидетеля, в ломбарде.']){
  const actual=supplementGrade({questions:qs,answers:['','','','',value],index:4,entry});
  assert.equal(actual.grade,2);assert.deepEqual(actual.matched,['pawnshop','current']);
 }
 for(const value of ['', 'Не в ломбарде.', 'Раньше в ломбарде.', 'В ломбарде или у клиента.', 'В ломбарде «Пример»']){
  assert.equal(supplementGrade({questions:qs,answers:['','','','',value],index:4,entry}),entry);
 }
});
for(const [version,index,count] of [['stavka-na-molchanie-2026-11-09-v2',0,11],['stavka-na-molchanie-2026-11-18-v3',10,12]]){
 test('award one linked disguise criterion only: '+version,()=>{
  const questions=Array.from({length:count},()=>({ai_rule:{version,answer:'Героиня Агата пришла на встречу.',items:[{id:'one',points:2},{id:'mask',points:1,text:'Светлый парик.'},{id:'two',points:2}]}}));
  const entry={grade:2,matched:['one'],needs_review:false};
  const answers=Array(count).fill('');answers[index]='Это визит, описанный в ответе про виновного.';answers[count-1]='В тот визит Агата была в светлом парике.';
  const evaluate=()=>supplementGrade({questions,answers,index,entry});
  assert.equal(evaluate().grade,3);assert.equal(evaluate().evidence.answer_number,count);
  answers[count-1]='Агата, возможно, была в светлом парике во время того визита.';assert.equal(evaluate(),entry);
  answers[count-1]='В тот визит Агата не была в светлом парике.';assert.equal(evaluate(),entry);
  answers[count-1]='Другой человек был в светлом парике.';assert.equal(evaluate(),entry);
  answers[count-1]='В тот визит Агата была в светлом парике.';answers[index]='';assert.equal(evaluate(),entry);
  answers[index]='Она пришла по делу.';assert.equal(evaluate(),entry);
 });
}
test('candidate uses the same provider result and exposes supporting evidence without saving',async()=>{
 let runs=0;
 const run=createFullCaseCalibration({query:async()=>({rows:[{questions:JSON.stringify(qs),title:'Время взаймы'}]}),
  grader:{config:{enabled:true},grade:async()=>{runs++;return {grades:[{question_id:5,grade:0,matched:[],needs_review:false}]};}}});
 const result=await run(1,{label:'Короткое место',answers:['','','','','В ломбарде.','',''],index:4,expected:2});
 assert.equal(runs,1);assert.equal(result.before.points,0);assert.equal(result.after.points,2);
 assert.deepEqual(result.after.evidence,{answer_number:5,quote:'В ломбарде.'});
});
test('live wrapper honors the frozen Stavka marker and does not publish an evidence quote',()=>{
 const {freezeRoomEvidence,supplementRoomGrades}=require('../backend/services/fullCaseEvidence');
 const version='stavka-na-molchanie-2026-11-18-v3';
 const questions=Array.from({length:12},(_,i)=>({id:i+101,ai_rule:{version,answer:'Героиня Агата пришла на встречу.',
  items:[{id:'one',points:2},{id:'mask',points:1,text:'Светлый парик.'},{id:'two',points:2}]}}));
 const answers=[{question_id:111,answer_text:'Это визит, описанный в ответе про виновного.'},
 {question_id:112,answer_text:'В тот визит Агата была в светлом парике.'}];
 const grades=[{question_id:111,grade:2,matched:['one'],needs_review:false,comment:'Верный визит.'}];
 const active=freezeRoomEvidence({created_at:new Date('2026-12-19T11:17:18Z'),state:'pending'},questions,false);
 assert.equal(supplementRoomGrades(active,answers,grades)[0].grade,3);
 assert.equal(supplementRoomGrades(active,answers,grades)[0].evidence,undefined);
 assert.equal(supplementRoomGrades(questions,answers,grades),grades);
 assert.equal(freezeRoomEvidence({created_at:'2026-12-19T11:17:19Z',state:'finished'},questions,false),questions);
 assert.equal(freezeRoomEvidence({created_at:null,state:'pending'},questions,false),questions);
 const demo=questions.map(q=>({...q,ai_rule:{...q.ai_rule,version:'demo'}}));
 assert.equal(freezeRoomEvidence({created_at:'2026-12-19T11:17:19Z',state:'pending'},demo,false),demo);
});
