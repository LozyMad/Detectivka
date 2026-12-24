'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rules,VERSION,freezeRubric,LATEST_VERSION,versionForRoom}=require('../backend/services/borrowedTimeGrading');
const {directPawnshopPlace,exactPawnshopGrade}=require('../backend/services/borrowedTimeV6');
const {freezeScenarioRubric}=require('../backend/services/scenarioAiGrading');
const {validateGrades,buildInstructions,GradingError}=require('../backend/services/yandexGrading');

const raw=rules.map((r,i)=>({id:i+1,question_text:r.aliases[0],criteria:''}));
const v5=freezeRubric(raw),v6=freezeRubric(raw,{version:LATEST_VERSION});
const entry=(q,matched=[],grade=0)=>({question_id:q.id,matched,grade,comment:'Оценка',needs_review:false,review_reason:''});
function score(qs,index,value,matched=[],grade=0){
  const q=qs[index];
  return validateGrades({grades:[entry(q,matched,grade)]},[q],[{question_id:q.id,answer_text:value}])[0];
}
test('v5 remains default and both versions retain 7 x 5 weights, independent copies',()=>{
  assert.equal(v5.length,7);assert.equal(v6.length,7);
  for(let i=0;i<7;i++){
    assert.equal(v5[i].ai_rule.version,VERSION);assert.equal(v6[i].ai_rule.version,LATEST_VERSION);
    assert.deepEqual(v5[i].ai_rule.items.map(x=>[x.id,x.points]),v6[i].ai_rule.items.map(x=>[x.id,x.points]));
    assert.equal(v6[i].ai_rule.items.reduce((s,x)=>s+x.points,0),5);
  }
  assert.doesNotMatch(v5[4].ai_rule.answer,/До зарплаты/);
  assert.match(v6[4].ai_rule.answer,/До зарплаты/);
  assert.equal(freezeRubric(raw,{version:'not-a-version'}),null);
});
test('rollout timestamp defaults to scheduled UTC and is not applied to historical or missing rooms',()=>{
  const cutoff='2026-12-24T10:00:00Z';
  assert.equal(versionForRoom(null,cutoff),VERSION);
  assert.equal(versionForRoom({created_at:'2026-12-24T09:59:59Z',state:'pending'},cutoff),VERSION);
  assert.equal(versionForRoom({created_at:'2026-12-24 10:00:00',state:'pending'},cutoff),LATEST_VERSION);
  assert.equal(versionForRoom({created_at:'2026-12-24T10:00:00Z',state:'finished'},cutoff),LATEST_VERSION);
  assert.equal(versionForRoom({created_at:'2026-12-24T10:00:00Z',state:'pending'},'invalid'),VERSION);
  const old=process.env.AI_BORROWED_TIME_V6_ROLLOUT_AT;
  try{
    process.env.AI_BORROWED_TIME_V6_ROLLOUT_AT=cutoff;
    assert.equal(freezeScenarioRubric(1,raw,'borrowed-time')[0].ai_rule.version,VERSION);
    assert.equal(freezeScenarioRubric(1,raw,'borrowed-time',{created_at:cutoff,state:'pending'})[0].ai_rule.version,LATEST_VERSION);
  }finally{if(old===undefined)delete process.env.AI_BORROWED_TIME_V6_ROLLOUT_AT;else process.env.AI_BORROWED_TIME_V6_ROLLOUT_AT=old}
});
test('both aliases and exact address receive 5 even if provider awards 0 or 1',()=>{
  for(const answer of ['Сейчас в ломбарде «До зарплаты», ЮВ-75.','В ломбарде «До зарплаты».','В Золотом Веке','В ломбарде "Золотой Век"','ЮВ-75','ЮВ75','часы Мровеца сейчас в ломбарде «До зарплаты» (ЮВ–75).']){
    assert.equal(directPawnshopPlace(answer),true,answer);
    assert.equal(score(v6,4,answer,['pawnshop'],1).grade,5,answer);
    assert.deepEqual(score(v6,4,answer).matched,['pawnshop','place','current']);
    assert.equal(exactPawnshopGrade(v5[4],answer),null);
    assert.equal(score(v5,4,answer,['pawnshop'],1).grade,1);
  }
});
test('no exact award for negatives, past statements, alternatives, guesses or unrelated questions',()=>{
  for(const answer of ['Не в ломбарде До зарплаты','Раньше в ломбарде До зарплаты','Возможно, в До зарплаты','В Янтаре или в До зарплаты','В ломбарде До зарплаты или Золотом Веке','В ломбарде Янтарь, ЮВ-75','В ломбарде До зарплаты, но часы уже проданы','Не знаю','ЮВ-750','В До зарплаты?','']){
    assert.equal(directPawnshopPlace(answer),false,answer);
    assert.equal(exactPawnshopGrade(v6[4],answer),null,answer);
    assert.equal(score(v6,4,answer).grade,0,answer);
  }
  assert.equal(exactPawnshopGrade(v6[0],'ЮВ-75'),null);
});
test('v6 enables linked context and preserves older rubric and narrow/broad Q6',()=>{
  const old=buildInstructions(v5),modern=buildInstructions(v6);
  assert.match(old,/Не переноси факты между ответами разных вопросов/);
  assert.doesNotMatch(modern,/Не переноси факты между ответами разных вопросов/);
  assert.match(modern,/Нерелевантный, пустой, прямо противоречивый/);
  assert.match(modern,/Расходы наступили раньше доходов/);
  assert.match(modern,/в других полях явно подтверждены заём Марека и пропущенный платёж/);
  assert.match(modern,/Начальник Томаша дал денег/);
  assert.match(modern,/Хованец из-за долга = 0/);
  const narrow=raw.map((q,i)=>i===5?{...q,question_text:rules[5].aliases[1]}:q);
  const narrowV6=freezeRubric(narrow,{version:LATEST_VERSION});
  assert.equal(narrowV6[5].ai_rule.items.some(x=>x.id==='defense'),true);
  assert.equal(v6[5].ai_rule.items.some(x=>x.id==='watch_lie'),true);
});
test('sum unique weight locally only in v6; malformed criterion still rejected, blanks 0',()=>{
  assert.equal(score(v6,2,'Хованец дал, Томаш поручился',['lender','guarantor'],3).grade,5);
  assert.throws(()=>score(v5,2,'Хованец дал, Томаш поручился',['lender','guarantor'],3),{code:'AI_GRADE_SUM_MISMATCH'});
  assert.throws(()=>score(v6,2,'Хованец',['unknown'],1),{code:'AI_INVALID_CRITERION'});
  assert.equal(score(v6,2,'',['lender','guarantor'],5).grade,0);
});

test('Q2 context correction requires own relevant matched facts AND verified roles and overdue meeting',()=>{
  const base={own:'Открывал свою мастерскую, оплачивал аренду заранее, покупал оборудование; доходов не хватило.',
    lender:'Занял у владельца Поршня, Томаш поручился.',
    visit:'В Поршне просили отсрочку, потому что Марек пропустил платёж.',
    ownMatched:['goal','rent','equipment'],lenderMatched:['lender','guarantor'],visitMatched:['meeting']};
  function grade(qs,override={}){
    const sample={...base,...override};
    const vectors=qs.map(q=>q.id===2?sample.ownMatched:q.id===3?sample.lenderMatched:q.id===6?sample.visitMatched:[]);
    const rows=qs.map((q,i)=>entry(q,vectors[i],vectors[i].reduce((n,k)=>n+q.ai_rule.items.find(x=>x.id===k).points,0)));
    const answers=qs.map(q=>({question_id:q.id,answer_text:q.id===2?sample.own:q.id===3?sample.lender:q.id===6?sample.visit:''}));
    const graded=validateGrades({grades:rows},qs,answers);
    // Revalidation must not duplicate or alter awards.
    assert.deepEqual(validateGrades({grades:graded},qs,answers),graded);
    return graded.find(g=>g.question_id===2);
  }
  assert.equal(grade(v5).grade,3);
  assert.equal(grade(v6).grade,5);
  assert.match(grade(v6).comment,/№3 и №6/);
  assert.equal(grade(v6,{own:''}).grade,0);
  assert.equal(grade(v6,{own:'Марек спал в машине',ownMatched:[]}).grade,0);
  assert.equal(grade(v6,{own:'Марек хотел открыть мастерскую и оплатил аренду, купил инструменты, доходов хватало.'}).grade,3);
  assert.equal(grade(v6,{own:'Открывал мастерскую, аренда, инструменты; возможно, доходов не хватило.'}).grade,3);
  assert.equal(grade(v6,{own:'Открывал мастерскую, аренда, инструменты; доходов не хватило, но долгов не было.'}).grade,3);
  for(const denial of ['но просрочки не было','но все платежи внес вовремя','но задолженности не было','но не пропустил платёж','но погасил весь долг вовремя']) assert.equal(grade(v6,{own:'Открывал мастерскую, аренда, инструменты; доходов не хватало, '+denial+'.'}).grade,3,denial);
  assert.equal(grade(v6,{ownMatched:['goal','rent']}).grade,2);
  assert.equal(grade(v6,{lender:'Томаш дал деньги, Хованец поручился',lenderMatched:[]}).grade,4);
  assert.equal(grade(v6,{visit:'В Поршне просили отсрочку, потому что Томаш пропустил платёж.'}).grade,4);
  assert.equal(grade(v6,{visit:'В Поршне Марек не пропустил платёж.'}).grade,4);
  assert.equal(grade(v6,{visit:'В Поршне просили отсрочку, потому что Марек пропустил платёж по аренде.'}).grade,4);
  assert.equal(grade(v6,{visit:'В Поршне Марек просрочил очередной платёж.',visitMatched:[]}).grade,4);
  assert.equal(grade(v6,{visit:'Хованец говорил, что Марек не внёс платёж по долгу.'}).grade,5);
});
