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
