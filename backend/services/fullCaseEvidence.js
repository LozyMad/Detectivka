'use strict';

const text=value=>String(value??'').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const EVIDENCE_ROLLOUT_AT=Date.parse('2026-12-19T11:17:17Z');
const {VERSION,LATEST_VERSION}=require('./borrowedTimeGrading');
const borrowedVersions=new Set([VERSION,LATEST_VERSION]);
const stavkaQuestions=new Map([
 ['stavka-na-molchanie-2026-11-09-v2',0],
 ['stavka-na-molchanie-2026-11-18-v3',10]
]);
const shortPlace=/^(?:по словам [\p{L}-]+\s*[,—–-]\s*)?в ломбарде[.!]?$/u;
const referToVisit=/(?:визит|посещен)[^.!?]{0,80}(?:в (?:нашем )?(?:ответе|поле)|описан[^.!?]{0,50}(?:выше|ниже))/u;
const wig=/(?:была|пришла|вошла|появилась)\s+(?:именно\s+)?в\s+светлом\s+парике(?=$|[^\p{L}])/u;
const uncertain=/(?<!\p{L})(?:не|возможно|наверное|вероятно|якобы|предполож\p{L}*|если|без|или)(?!\p{L})/u;
const quoted=value=>new Set([...text(value).matchAll(/«([^»]+)»/gu)].map(match=>match[1]));
const hasSharedPlace=(target,quote)=>[...quoted(quote)].some(place=>quoted(target).has(place));
const sameVisit=(target,quote)=>/(?<!\p{L})(?:тот|того|том|тому|тем)\s+визит/u.test(text(quote))||hasSharedPlace(target,quote);
const matchesRubricSubject=(quote,answer)=>{
  const s=text(quote);
  const properWords=String(answer??'').match(/[А-ЯЁ][а-яё]{3,}/gu)||[];
  return properWords.some(word=>s.includes(text(word)+' была')||s.includes(text(word)+' пришла'));
};
const visitWord=/(?<!\p{L})(?:визит\p{L}*|пришла|вошла|появилась)(?!\p{L})/u;

function supplementGrade({questions,answers,index,entry}) {
  const rule=questions[index]?.ai_rule;
  const own=text(answers[index]);
  if(!own||!entry||!Array.isArray(entry.matched)||!Array.isArray(rule?.items)) return entry;
  const items=new Map(rule.items.map(item=>[item.id,item]));
  let ids=[], evidence, comment;
  if(borrowedVersions.has(rule.version)&&index===4&&
      items.get('pawnshop')?.points===1&&items.get('current')?.points===1&&shortPlace.test(own)){
    // The question asks where the object is *now*. The short locative answers
    // both of these elements, but does not assert the name of the pawnshop.
    ids=['pawnshop','current'];
    evidence={answer_number:index+1,quote:answers[index].trim()};
    comment='Краткий ответ указывает текущее место: ломбард. Какой именно ломбард, не уточнено.';
  } else if(stavkaQuestions.get(rule.version)===index&&referToVisit.test(own)&&
      !uncertain.test(own)&&entry.grade>=2&&!entry.needs_review){
    const mask=[...items.values()].filter(item=>item.points===1&&/парик|маскировк/.test(text(item.text)));
    if(mask.length!==1||entry.matched.includes(mask[0].id))return entry;
    // Do not infer identity or transfer an unsupported detail. Match one
    // clearly linked visit, with a direct affirmative statement about disguise.
    if(answers.some(value=>String(value).split(/[.!?\n]+/).some(s=>/парик/.test(text(s))&&uncertain.test(text(s)))))return entry;
    const matches=answers.flatMap((answer,i)=>i===index?[]:String(answer).split(/(?<=[.!?])\s+|\n+/).map(quote=>({answer_number:i+1,quote:quote.trim()})).filter(e=>e.quote.length<=350&&wig.test(text(e.quote))&&visitWord.test(text(e.quote))&&matchesRubricSubject(e.quote,rule.answer)&&sameVisit(own,e.quote)));
    if(matches.length!==1)return entry;
    ids=[mask[0].id]; evidence=matches[0];
    comment='Прямо связанное описание того же визита в другом ответе подтверждает маскировку.';
  }
  if(!ids.length)return entry;
  const matched=[...new Set([...entry.matched,...ids])];
  if(matched.length===entry.matched.length||matched.some(id=>!items.has(id)))return entry;
  const grade=matched.reduce((n,id)=>n+items.get(id).points,0);
  if(!Number.isInteger(grade)||grade>5||grade<=entry.grade)return entry;
  return {...entry,matched,grade,evidence,comment:borrowedVersions.has(rule.version)?comment:[entry.comment,comment].filter(Boolean).join(' ').slice(0,1000)};
}
function eligible(questions) {
  const version=questions[0]?.ai_rule?.version;
  const count=borrowedVersions.has(version)?7:stavkaQuestions.get(version)===0?11:stavkaQuestions.has(version)?12:0;
  return count>0&&questions.length===count&&questions.every(q=>q.ai_rule?.version===version&&Array.isArray(q.ai_rule.items));
}
function freezeRoomEvidence(room,questions,preserveLegacy) {
  if(preserveLegacy||room.state==='finished'||!eligible(questions))return questions;
  const created=room.created_at;
  const timestamp=created instanceof Date?created.getTime():typeof created==='string'&&created.trim()
    ?Date.parse(created.trim().replace(/^(\d{4}-\d{2}-\d{2}) /,'$1T').replace(/^(\d{4}-\d{2}-\d{2}T[\d:.]+)$/,'$1Z')):NaN;
  if(!Number.isFinite(timestamp)||timestamp<EVIDENCE_ROLLOUT_AT)return questions;
  return questions.map(question=>({...question,evidence_revision:1}));
}
function supplementRoomGrades(questions,answers,grades) {
  if(!eligible(questions)||!questions.every(q=>q.evidence_revision===1))return grades;
  const answerById=new Map(answers.map(a=>[Number(a.question_id),a.answer_text]));
  const questionIndex=new Map(questions.map((q,i)=>[Number(q.id),i]));
  const texts=questions.map(q=>answerById.get(Number(q.id))||'');
  return grades.map(g=>{
    const supplemented=supplementGrade({questions,answers:texts,index:questionIndex.get(Number(g.question_id)),entry:g});
    if(supplemented===g)return g;
    // The precise quote is for the comparison tool, not for the published grade.
    const {evidence,...grade}=supplemented;
    return grade;
  });
}
module.exports={supplementGrade,freezeRoomEvidence,supplementRoomGrades};
