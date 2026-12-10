const MODEL = "@cf/baai/bge-m3";
function cosine(a,b){let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s}
function normalize(s){return String(s||"").normalize("NFKC").replace(/[ًٌٍَُِّْـٰ]/g,"").replace(/[أإآ]/g,"ا").replace(/ى/g,"ي").replace(/\s+/g," ").trim().toLowerCase()}
export async function onRequestPost({request,env}){
  try{
    const body=await request.json(); const word=normalize(body.word);
    if(!word || word.length>40) return Response.json({error:"اكتب كلمة صحيحة."},{status:400});
    const rows=await env.DB.prepare("SELECT word, vector FROM words").all();
    if(!rows.results?.length) return Response.json({error:"قاعدة الكلمات غير مجهزة. نفّذ خطوة التهيئة أولاً."},{status:503});
    const embedded=await env.AI.run(MODEL,{text:[word]});
    const vector=embedded.data?.[0]; if(!vector) throw new Error("لم نتمكن من تحليل الكلمة.");
    // اختيار كلمة اليوم ثابت لكل اللاعبين في توقيت الرياض.
    const day=Number(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Riyadh",day:"2-digit"}).format(new Date()));
    const targetRow=rows.results[day % rows.results.length];
    const targetVector=JSON.parse(targetRow.vector);
    const similarity=cosine(vector,targetVector);
    const ranked=rows.results.map(r=>({word:r.word,score:cosine(JSON.parse(r.vector),targetVector)})).sort((a,b)=>b.score-a.score);
    const exact=ranked.findIndex(x=>normalize(x.word)===word);
    const rank=exact>=0?exact+1:ranked.filter(x=>x.score>similarity).length+1;
    const score=Math.max(0,Math.min(99,Math.round((similarity+1)*49.5)));
    const won=word===normalize(targetRow.word);
    return Response.json({word,rank,score,won});
  }catch(e){return Response.json({error:e.message||"حدث خطأ."},{status:500})}
}