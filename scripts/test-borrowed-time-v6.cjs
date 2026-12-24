'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rules,VERSION,freezeRubric,LATEST_VERSION,versionForRoom}=require('../backend/services/borrowedTimeGrading');
const {directPawnshopPlace,exactPawnshopGrade}=require('../backend/services/borrowedTimeV6');
const {freezeScenarioRubric}=require('../backend/services/scenarioAiGrading');
const {validateGrades,buildInstructions,GradingError}=require('../backend/services/yandexGrading');
const {validateBorrowedV6Grades,instructionsForBorrowedV6}=require('../backend/services/borrowedTimeProvider');

const raw=rules.map((r,i)=>({id:i+1,question_text:r.aliases[0],criteria:''}));
const v5=freezeRubric(raw),v6=freezeRubric(raw,{version:LATEST_VERSION});
const entry=(q,matched=[],grade=0)=>({question_id:q.id,matched,grade,comment:'Оценка',needs_review:false,review_reason:''});
function score(qs,index,value,matched=[],grade=0){
  const q=qs[index];
  const validate=q.ai_rule.version===LATEST_VERSION?validateBorrowedV6Grades:validateGrades;
  return validate({grades:[entry(q,matched,grade)]},[q],[{question_id:q.id,answer_text:value}])[0];
}
test('v5 remains default and both versions retain 7 x 5 weights, independent copies',()=>{
  assert.equal(v5.length,7);assert.equal(v6.length,7);
  for(let i=0;i<7;i++){
    assert.equal(v5[i].ai_rule.version,VERSION);assert.equal(v6[i].ai_rule.version,LATEST_VERSION);
    assert.deepEqual(v5[i].ai_rule.items.map(x=>[x.id,x.points]),v6[i].ai_rule.items.map(x=>[x.id,x.points]));
    assert.equal(v6[i].ai_rule.items.reduce((s,x)=>s+x.points,0),5);
  }
  assert.doesNotMatch(v5[4].ai_rule.answer,/До зарплаты/);
  assert.doesNotMatch(v6[4].ai_rule.answer,/До зарплаты/);
  assert.match(v6[4].ai_rule.answer,/Золотой Век/);
  assert.match(v6[4].ai_rule.answer,/ЮВ-75/);
  assert.match(v6[4].ai_rule.items.find(x=>x.id==='place').text,/До зарплаты/);
  assert.match(v6[4].ai_rule.note,/До зарплаты/);
  assert.match(instructionsForBorrowedV6(v6),/До зарплаты/);
  assert.doesNotMatch(instructionsForBorrowedV6(v6),/в адресной книге — «До зарплаты»/);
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
  const old=buildInstructions(v5),modern=instructionsForBorrowedV6(v6);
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
    const validate=qs[0].ai_rule.version===LATEST_VERSION?validateBorrowedV6Grades:validateGrades;
    const graded=validate({grades:rows},qs,answers);
    // Revalidation must not duplicate or alter awards.
    assert.deepEqual(validate({grades:graded},qs,answers),graded);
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

test('provider wrapper dispatches only frozen v6 and keeps legacy/provider configuration',async()=>{
  const {createBorrowedAwareGrader}=require('../backend/services/borrowedTimeProvider');
  const config={enabled:true,apiKey:'synthetic-key',folder:'test-folder',modelUri:'gpt://example/test-model'};
  let legacyCalls=0,networkCalls=0;
  const ordinary={config,grade:async()=>{legacyCalls++;return {legacy:true}}};
  const answers=v6.map(q=>({question_id:q.id,answer_text:q.id===5?'В ломбарде «До зарплаты».':''}));
  const wrapped=createBorrowedAwareGrader({ordinary,fetchImpl:async(_url,request)=>{
    networkCalls++;
    const sent=JSON.parse(request.body);
    assert.equal(sent.model,config.modelUri);
    assert.match(sent.instructions,/правило контекста v6/i);
    assert.match(sent.instructions,/До зарплаты/);
    const raw={grades:v6.map(q=>entry(q,[],0))};
    const payload={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(raw)}]}]};
    return new Response(JSON.stringify(payload),{status:200,headers:{'Content-Type':'application/json'}});
  }});
  assert.equal(wrapped.config,config);
  assert.deepEqual(await wrapped.grade({questions:v5,answers}),{legacy:true});
  assert.deepEqual(await wrapped.grade({questions:v5.slice(0,5),answers}),{legacy:true});
  const result=await wrapped.grade({questions:v6,answers});
  assert.equal(result.grades.find(g=>g.question_id===5).grade,5);
  assert.equal(result.grades.filter(g=>g.grade===0).length,6);
  assert.equal(legacyCalls,2);
  assert.equal(networkCalls,1);
});
test('wrapper keeps invalid provider criterion errors and fixes valid matched sum for frozen v6 only',async()=>{
  const {createBorrowedAwareGrader}=require('../backend/services/borrowedTimeProvider');
  const config={enabled:true,apiKey:'synthetic-key',folder:'test-folder',modelUri:'gpt://example/test-model'};
  const answers=v6.map(q=>({question_id:q.id,answer_text:q.id===3?'Хованец дал, Томаш поручился':''}));
  function provider(invalid){return createBorrowedAwareGrader({config,fetchImpl:async()=>{
    const raw={grades:v6.map(q=>q.id===3?entry(q,invalid?['bad']:['lender','guarantor'],3):entry(q,[],0))};
    return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(raw)}]}]}),{status:200});
  }})}
  assert.equal((await provider(false).grade({questions:v6,answers})).grades.find(g=>g.question_id===3).grade,5);
  await assert.rejects(provider(true).grade({questions:v6,answers}),{code:'AI_INVALID_CRITERION'});
});

test('v6 wrapper can publish validated grades through both queues and calibration without changing legacy transport',async t=>{
  const sqlite3=require('../backend/node_modules/sqlite3');
  const {createAiReviewJobs}=require('../backend/services/aiReviewJobs');
  const {createFullCaseCalibration}=require('../backend/services/fullCaseCalibration');
  const {createBorrowedAwareGrader}=require('../backend/services/borrowedTimeProvider');
  const db=new sqlite3.Database(':memory:');
  t.after(()=>db.close());
  const query=(sql,params=[])=>new Promise((resolve,reject)=>db.all(sql,params,(err,rows)=>err?reject(err):resolve({rows})));
  const transaction=async work=>{await query('BEGIN');try{const result=await work(query);await query('COMMIT');return result;}catch(e){await query('ROLLBACK');throw e}};
  await query('CREATE TABLE rooms (id INTEGER PRIMARY KEY,name TEXT)');
  await query("INSERT INTO rooms VALUES (1,'QA shared'),(2,'QA individual')");
  await query('CREATE TABLE player_room_scoring (room_id INTEGER PRIMARY KEY,revision INTEGER,review_status TEXT)');
  await query("INSERT INTO player_room_scoring VALUES (1,0,'pending_review')");
  await query('CREATE TABLE player_individual_ai_checks (id INTEGER PRIMARY KEY,room_id INTEGER,revision INTEGER,review_status TEXT)');
  await query("INSERT INTO player_individual_ai_checks VALUES (11,2,0,'pending_review')");
  const config={enabled:true,apiKey:'synthetic-key',folder:'test-folder',modelUri:'gpt://example/test-model'};
  const answers=v6.map(q=>({question_id:q.id,answer_text:q.id===5?'До зарплаты':''}));
  const gradeMock=createBorrowedAwareGrader({config,fetchImpl:async()=>{
    return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({grades:v6.map(q=>entry(q,[],0))})}]}]}),{status:200});
  }});
  for(const [individual,key] of [[false,1],[true,11]]){
    const jobs=createAiReviewJobs({query,transaction,individual,grader:gradeMock,applyResult:async(_q,job,result)=>{
      const payload=JSON.parse(job.payload);
      const grades=validateGrades(result,payload.questions,payload.answers);
      assert.equal(grades.find(g=>g.question_id===5).grade,5);
      assert.equal(grades.reduce((sum,g)=>sum+g.grade,0),5);
      return 'completed';
    }});
    await jobs.init();await jobs.enqueue(query,key,0,v6,answers);await jobs.tick();
    const row=(await query('SELECT status,result FROM '+(individual?'player_individual_ai_jobs':'player_ai_reviews'))).rows[0];
    assert.equal(row.status,'completed');
    assert.equal(JSON.parse(row.result).grades.find(x=>x.question_id===5).grade,5);
  }
  const calibrate=createFullCaseCalibration({query:async()=>({rows:[{questions:JSON.stringify(v6),title:'Время взаймы'}]}),grader:gradeMock});
  const result=await calibrate(123,{label:'Синтетика',index:4,expected:5,answers:answers.map(a=>a.answer_text)});
  assert.equal(result.before.points,5);assert.equal(result.after.points,5);assert.equal(result.rubric,LATEST_VERSION);
});

test('current pawnshop alternatives preserve only two independent facts, not exact place',()=>{
  const q=v6[4];
  for(const answer of ['Сейчас в ломбарде Янтарь или Золотой Век.','На данный момент в Янтаре либо До зарплаты.','Сейчас то ли Янтарь, то ли ЮВ-75.']){
    assert.equal(score(v6,4,answer,['pawnshop'],1).grade,2,answer);
    assert.deepEqual(score(v6,4,answer,['pawnshop','place','current'],5).matched,['pawnshop','current']);
    assert.equal(score(v5,4,answer,['pawnshop'],1).grade,1,answer);
  }
  for(const answer of ['Раньше в ломбарде Янтарь или Золотой Век.','Сейчас не в Янтаре или Золотом Веке.','Сейчас в Янтаре или Золотом Веке, но там их нет.','В Янтаре или Золотом Веке.','Сейчас в Янтаре или в неизвестной квартире.']){
    assert.equal(score(v6,4,answer,['pawnshop'],1).grade,1,answer);
  }
  assert.equal(score(v6,4,'Сейчас Янтарь или Золотой Век.',[],0).grade,0);
});
