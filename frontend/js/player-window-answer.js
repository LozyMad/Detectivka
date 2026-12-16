(() => {
  'use strict';
  const results=window.detektumResults;
  if(!results||typeof results.render!=='function')return;
  const render=results.render;
  results.render=function(result){
    const product=result?.run?.product_id;
    const grades=result?.scoring?.grades;
    if((product&&product!=='window-case')||!Array.isArray(grades))return render.call(this,result);
    const presentation=grades.map(grade=>{
      const question=String(grade.question_text||'').trim().toLocaleLowerCase('ru').replace(/[?!]+$/, '');
      if(question!=='кого марта видела в окне общежития'||typeof grade.correct_answer!=='string')return grade;
      return {...grade,correct_answer:grade.correct_answer.split(',',1)[0].trim().replace(/\.$/,'')};
    });
    return render.call(this,{...result,scoring:{...result.scoring,grades:presentation}});
  };
})();
