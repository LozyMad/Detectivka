'use strict';
const form=document.getElementById('grading-control-form'), out=document.getElementById('grading-control-result');
const stamp=v=>v.error||String(v.points)+(v.review?' (спорно)':'');
form.addEventListener('submit',async e=>{
  e.preventDefault();
  const button=form.querySelector('button'),lines=[];
  button.disabled=true;out.textContent='Проверяю контрольные бланки…';
  try {
    const token=localStorage.getItem('token');
    if(!token)throw new Error('Войдите в панель организатора и вернитесь к прогону.');
    const room=Number(form.elements.room.value);
    const file=form.elements.samples.files[0];
    if(!Number.isSafeInteger(room)||room<1||!file||file.size>40000)throw new Error('Укажите комнату и выберите JSON с контрольными бланками.');
    const rows=JSON.parse(await file.text());
    if(!Array.isArray(rows)||!rows.length||rows.length>5)throw new Error('Нужно от одного до пяти контрольных бланков.');
    for(const [index,sample] of rows.entries()){
      const response=await fetch('/api/player/admin/manage/scoring/reviews/'+room+'/control-grading',{
        method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify(sample),cache:'no-store',signal:AbortSignal.timeout(65000)});
      const v=await response.json();
      if(!response.ok)throw new Error(v.error||'Не удалось выполнить прогон.');
      if(!index)lines.push(v.rubric+' · '+v.questions+' вопросов');
      lines.push(v.label+': '+stamp(v.before)+' → '+stamp(v.after)+'; ожидаем '+v.expected);
      if(v.after.evidence)lines.push('  Ответ №'+v.after.evidence.answer_number+': «'+v.after.evidence.quote+'»');
      out.textContent=lines.join('\n');
    }
  }catch(error){out.textContent=[...lines,error.message].join('\n');}finally{button.disabled=false;}
});
