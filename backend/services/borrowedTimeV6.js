'use strict';
const LEGACY_VERSION='borrowed-time-2026-10-21-v5';
const VERSION='borrowed-time-2026-12-24-v6';
const DEFAULT_ROLLOUT_AT='2026-12-24T09:45:00Z';

function timestamp(value) {
  if(value instanceof Date)return value.getTime();
  if(typeof value!=='string'||!value.trim())return NaN;
  return Date.parse(value.trim().replace(/^(\d{4}-\d{2}-\d{2}) /,'$1T').replace(/^(\d{4}-\d{2}-\d{2}T[\d:.]+)$/,'$1Z'));
}
function versionForRoom(room,rollout=process.env.AI_BORROWED_TIME_V6_ROLLOUT_AT||DEFAULT_ROLLOUT_AT) {
  const cutoff=timestamp(rollout),created=timestamp(room?.created_at);
  return room&&Number.isFinite(cutoff)&&Number.isFinite(created)&&created>=cutoff?VERSION:LEGACY_VERSION;
}
function directPawnshopPlace(value) {
  const clean=String(value??'').toLocaleLowerCase('ru').replace(/ё/g,'е')
    .replace(/[«»„“”"']/gu,'').replace(/[‐‑‒–—−]/gu,'-').replace(/\s+/gu,' ').trim();
  const alias='(?:до зарплаты|золотой век|золотом веке|юв\\s*-?\\s*75)';
  const pattern=new RegExp('^(?:(?:часы(?: мровеца)?|ролекс(?:ы)?|rolex)\\s+)?(?:(?:сейчас|на данный момент|в настоящее время)\\s+)?(?:(?:в\\s+)?ломбарде\\s+|в\\s+|по адресу\\s+)?'+alias+'(?:\\s*[,(]\\s*(?:по адресу\\s+)?'+alias+'\\s*\\)?)?[.!]?$','u');
  return pattern.test(clean);
}
function exactPawnshopGrade(question,answer) {
  const rule=question?.ai_rule;
  if(rule?.version!==VERSION||!Array.isArray(rule.items)||rule.items.length!==3||!directPawnshopPlace(answer))return null;
  const items=new Map(rule.items.map(i=>[i.id,i.points]));
  if(items.get('pawnshop')!==1||items.get('place')!==3||items.get('current')!==1)return null;
  return {question_id:Number(question.id),matched:['pawnshop','place','current'],grade:5,comment:'Указан правильный ломбард по адресу ЮВ-75.',needs_review:false,review_reason:''};
}
function adaptRule(rule,index) {
  const result={...rule,version:VERSION,items:rule.items.map(item=>({...item}))};
  if(index===1) {
    result.items.find(item=>item.id==='loan').text='Взял заём и затем перестал справляться с платежами: просрочка, пропущенный платёж или прямо выраженная невозможность платить дальше. Один факт займа либо сами расходы недостаточны. В связном полном бланке оба факта могут подтверждаться другими полями, если собственный ответ уже объясняет цель расходов и долги/нехватку денег.';
    result.items.find(item=>item.id==='debt').text='Объясняет расходы до появления или при нехватке дохода либо покрытие выкупов с процентами новыми залогами. Предоплата аренды и закупка оборудования при открытии мастерской вместе с нехваткой доходов подтверждают эту причину; принимать эквивалентные формулировки и ясные самоисправления.';
    result.note+=' При v6 связный ответ о цели, ранних расходах и нехватке дохода засчитывает debt; если в других ответах прямо подтверждены заём Марека и пропущенный платёж по нему, засчитать loan. Не переносить ни один факт в пустое или нерелевантное поле. «Взял в долг, расходы раньше доходов, поэтому платить дальше оказалось нечем» подтверждает loan и debt.';
  }
  if(index===4) {
    result.answer='Rolex Мровеца сейчас в ломбарде по адресу ЮВ-75. В материалах дела — «Золотой Век», в адресной книге — «До зарплаты»; оба названия означают один и тот же правильный адрес. Часы в залоге у Марека.';
    result.items.find(item=>item.id==='place').text='Однозначно «Золотой Век», «До зарплаты» либо ЮВ-75; это один и тот же адрес. Перебор разных мест не определяет точное место: 0 за этот элемент.';
    result.note='«В Золотом Веке», «В До зарплаты», «В ломбарде До зарплаты», «ЮВ-75» = 5, равноценные названия. Не требовать объяснения расхождения, марки, даты, залогодателя или номера. Отрицание текущего нахождения не подтверждает current; прошедшее точное место без текущего нахождения оценивается по остальным критериям. Не превращать перебор разных мест в единственную разгадку.';
  }
  return result;
}

function normalizeEvidence(value){return String(value??'').toLocaleLowerCase('ru').replace(/ё/g,'е').trim()}
const uncertainEvidence=/(?<!\p{L})(?:возможно|наверное|вероятно|якобы|предполага\p{L}*|сомнева\p{L}*|неверно|неправда|ложь|не\s+факт|не\s+думаю|или|либо|нет\s*,)(?!\p{L})/u;
const positiveShortage=/(?<!\p{L})(?:доход(?:ов|а)|выручки|прибыли)\s+(?:(?:явно|всё\s+равно|все\s+равно)\s+)?(?:не\s+хватил[оаи]|не\s+хватал[оаи]|было\s+недостаточно)(?!\p{L})|(?<!\p{L})не\s+хватил[оаи]\s+(?:доход(?:ов|а)|выручки|прибыли)(?!\p{L})/u;
const denialDebt=/(?<!\p{L})(?:долг(?:ов|а)?\s+не\s+было|задолженности\s+не\s+было|просроч(?:ки|ек)\s+не\s+было|не\s+был\s+должен|не\s+занимал|не\s+брал\s+заем|не\s+просрочил|не\s+пропустил|платежи\s+не\s+пропускал|всегда\s+платил\s+вовремя|(?:все|каждый)\s+платеж(?:и)?\s+(?:внес|оплатил|погасил|выплатил)\s+вовремя|(?:погасил|вернул|выплатил)\s+(?:весь|все|полностью)?\s*(?:долг|заем|платежи|кредит)\s+(?:вовремя|в срок|без просрочек)|(?:но|однако|тем не менее)\s+(?:он\s+)?(?:платил|справлялся с платежами|внес|погасил|вернул|рассчитался|выплатил))(?!\p{L})/u;
const positiveMissedPayment=/(?<!\p{L})марек\s+(?:(?:пропустил|просрочил|не\s+внес|не\s+смог\s+внести)\s+)(?:(?:очередной|следующий|третий|свой)\s+)?(?:платеж|выплату|взнос)(?!\p{L})/u;
const lenderContext=/(?<!\p{L})(?:хованец|хованц[ауеом]|поршень|поршн[еяю]|кредитор\p{L}*|заем|займ\p{L}*|долг\p{L}*)(?!\p{L})/u;
const otherPaymentContext=/(?<!\p{L})(?:ломбард\p{L}*|аренд\p{L}*|мровец\p{L}*|варг\p{L}*)(?!\p{L})/u;
function safeEvidence(value){return value&&!value.includes('?')&&!uncertainEvidence.test(value)}
function isRule(question,requirements) {
  const available=new Map((question?.ai_rule?.items||[]).map(x=>[x.id,x.points]));
  return requirements.every(([id,points])=>available.get(id)===points);
}
// Narrow contextual evidence support, applied only after provider matches have
// been validated. The target must already confirm the three own opening/expense
// facts and directly state income shortage. No donor fills an empty field.
function supplementDebtContext(questions,answers,grades){
  if(questions.length!==7||questions.some(q=>q.ai_rule?.version!==VERSION))return grades;
  const target=questions.find(q=>isRule(q,[['goal',1],['rent',1],['equipment',1],['loan',1],['debt',1]]));
  const lender=questions.find(q=>isRule(q,[['lender',3],['guarantor',2]]));
  const visit=questions.find(q=>isRule(q,[['meeting',1],['threats',1],['repair_lie',1],['loan_lie',1]]));
  if(!target||!lender||!visit)return grades;
  const id=q=>Number(q.id);
  const answerById=new Map(answers.map(a=>[Number(a.question_id),normalizeEvidence(a.answer_text)]));
  const text=answerById.get(id(target)),entry=grades.find(g=>g.question_id===id(target));
  if(!safeEvidence(text)||!positiveShortage.test(text)||denialDebt.test(text)||!entry||!['goal','rent','equipment'].every(key=>entry.matched.includes(key)))return grades;
  const matched=new Set(entry.matched),notes=[];
  if(!matched.has('debt')){
    matched.add('debt');notes.push('Расходы на открытие при прямо названной нехватке доходов подтверждают финансовую причину долга.');
  }
  const lendGrade=grades.find(g=>g.question_id===id(lender)),visitGrade=grades.find(g=>g.question_id===id(visit)),lendText=answerById.get(id(lender)),visitText=answerById.get(id(visit));
  if(!matched.has('loan')&&lendGrade?.matched.includes('lender')&&visitGrade?.matched.includes('meeting')&&safeEvidence(lendText)&&safeEvidence(visitText)){
    const evidence=visitText.split(/[.!;\n]+/u).filter(s=>safeEvidence(s)&&positiveMissedPayment.test(s)&&lenderContext.test(s)&&!otherPaymentContext.test(s));
    if(evidence.length===1){
      matched.add('loan');notes.push('В ответах №'+(questions.indexOf(lender)+1)+' и №'+(questions.indexOf(visit)+1)+' подтверждены заём у кредитора и пропущенный платёж Марека по долгу.');
    }
  }
  if(matched.size===entry.matched.length)return grades;
  const pointsById=new Map(target.ai_rule.items.map(item=>[item.id,item.points]));
  const grade=[...matched].reduce((sum,key)=>sum+pointsById.get(key),0);
  const comment=['Засчитаны цель открытия мастерской, аренда и оборудование.',...notes];
  if(!matched.has('loan'))comment.push('Заём и проблема выплат по нему не подтверждены.');
  else if(entry.matched.includes('loan'))comment.push('Заём и проблема выплат также подтверждены.');
  return grades.map(g=>g===entry?{...g,matched:[...matched],grade,comment:comment.join(' '),needs_review:false,review_reason:''}:g);
}

function partialPawnshopAlternatives(question,answer,matched) {
  const rule=question?.ai_rule;
  if(rule?.version!==VERSION||!Array.isArray(rule.items)||!matched.includes('pawnshop'))return null;
  const items=new Map(rule.items.map(i=>[i.id,i.points]));
  if(items.size!==3||items.get('pawnshop')!==1||items.get('place')!==3||items.get('current')!==1)return null;
  const clean=String(answer??'').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[«»„“”"']/gu,'').replace(/[‐‑‒–—−]/gu,'-').replace(/\s+/gu,' ').trim();
  const known='(до зарплаты|золотой век|золотом веке|юв\\s*-?\\s*75|янтарь|янтаре|алмаз-инвест|алмазе-инвесте)';
  const alternatives=new RegExp('^(?:сейчас|на данный момент|в настоящее время)\\s+(?:в\\s+ломбарде\\s+|в\\s+)?(?:то\\s+ли\\s+)?'+known+'\\s*(?:[,;]\\s*)?(?:или|либо|то\\s+ли)\\s+(?:в\\s+)?'+known+'[.!]?$','u');
  const pair=clean.match(alternatives);
  if(!pair)return null;
  const place=s=>/^(?:до зарплаты|золот|юв)/u.test(s)?'se75':s.startsWith('янтар')?'amber':'almaz';
  if(place(pair[1])===place(pair[2]))return null;
  return {question_id:Number(question.id),matched:['pawnshop','current'],grade:2,comment:'Верно установлено, что часы сейчас в ломбарде, но конкретное место не определено.',needs_review:false,review_reason:''};
}
module.exports={VERSION,LEGACY_VERSION,DEFAULT_ROLLOUT_AT,versionForRoom,directPawnshopPlace,exactPawnshopGrade,adaptRule,supplementDebtContext,partialPawnshopAlternatives};
