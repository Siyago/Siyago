const MODEL = "@cf/baai/bge-m3";
function cosine(a,b){
  if(a.length!==b.length) throw new Error("تعذر مقارنة متجهات الكلمات.");
  let dot=0,normA=0,normB=0;
  for(let i=0;i<a.length;i++){
    dot+=a[i]*b[i];
    normA+=a[i]*a[i];
    normB+=b[i]*b[i];
  }
  const magnitude=Math.sqrt(normA*normB);
  return magnitude===0?0:dot/magnitude;
}
function normalize(s){return String(s||"").normalize("NFKC").replace(/[ًٌٍَُِّْـٰ]/g,"").replace(/[أإآ]/g,"ا").replace(/ى/g,"ي").replace(/\s+/g," ").trim().toLowerCase()}
function getRiyadhDate(){
  const parts=new Intl.DateTimeFormat("en",{timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function hashDate(date){
  let hash=2166136261;
  for(let i=0;i<date.length;i++) hash=Math.imul(hash^date.charCodeAt(i),16777619);
  return hash>>>0;
}
export async function onRequestPost({request,env}){
  let body;
  try{
    body=await request.json();
  }catch{
    return Response.json({error:"أرسل طلبًا بصيغة JSON صحيحة."},{status:400});
  }
  try{
    if(typeof body?.word!=="string") return Response.json({error:"اكتب كلمة صحيحة."},{status:400});
    const word=normalize(body.word);
    if(!word || word.length>40) return Response.json({error:"اكتب كلمة صحيحة."},{status:400});
    const rows=await env.DB.prepare("SELECT word, vector FROM words ORDER BY word COLLATE NOCASE").all();
    if(!rows.results?.length) return Response.json({error:"قاعدة الكلمات غير مجهزة. نفّذ خطوة التهيئة أولاً."},{status:503});
    const embedded=await env.AI.run(MODEL,{text:[word]});
    const vector=embedded.data?.[0]; if(!vector) throw new Error("لم نتمكن من تحليل الكلمة.");
    const targetRow=rows.results[hashDate(getRiyadhDate()) % rows.results.length];
    const targetVector=JSON.parse(targetRow.vector);
    const similarity=cosine(vector,targetVector);
    const ranked=rows.results.map(r=>({word:r.word,score:cosine(JSON.parse(r.vector),targetVector)})).sort((a,b)=>b.score-a.score||a.word.localeCompare(b.word));
    const exact=ranked.findIndex(x=>normalize(x.word)===word);
    const rank=exact>=0?exact+1:ranked.filter(x=>x.score>similarity).length+1;
    const won=word===normalize(targetRow.word);
    const score=won?100:Math.max(0,Math.min(99,Math.round((similarity+1)*49.5)));
    return Response.json({word,rank,score,won});
  }catch(e){return Response.json({error:e.message||"حدث خطأ."},{status:500})}
}