const $ = s => document.querySelector(s);
const form = $("#guess-form"), input = $("#guess"), submit = $("#submit");
const results = $("#results"), message = $("#message");
let history = JSON.parse(localStorage.getItem("ctx-ar-history") || "[]");
const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Riyadh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
$("#date").textContent = new Intl.DateTimeFormat("ar-SA",{dateStyle:"full",timeZone:"Asia/Riyadh"}).format(new Date());
function render(){
  results.innerHTML = "";
  history.forEach(item=>{
    const tr=document.createElement("tr");
    const word=document.createElement("td"); word.textContent=item.word;
    const proximity=document.createElement("td");
    const label=document.createElement("span"); label.textContent=item.score+"%";
    const meter=document.createElement("div"); meter.className="meter";
    const fill=document.createElement("i"); fill.style.width=item.score+"%"; meter.append(fill);
    proximity.append(label,meter);
    const rank=document.createElement("td"); rank.className="rank"; rank.textContent="#"+item.rank;
    tr.append(word,proximity,rank); results.append(tr);
  });
  $("#count").textContent=history.length+" محاولة";
}
if(localStorage.getItem("ctx-ar-day")!==today){history=[];localStorage.setItem("ctx-ar-history","[]");localStorage.setItem("ctx-ar-day",today)}
render();
form.addEventListener("submit",async e=>{
  e.preventDefault(); const word=input.value.trim().replace(/\s+/g," ");
  if(!word)return;
  if(history.some(x=>x.word===word)){message.textContent="جرّبت هالكلمة من قبل.";return}
  submit.disabled=true; message.textContent="جاري حساب قرب الكلمة...";
  try{
    const res=await fetch("/api/guess",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({word})});
    const data=await res.json(); if(!res.ok)throw new Error(data.error||"تعذر تنفيذ التخمين");
    history.push({word,score:data.score,rank:data.rank});
    history.sort((a,b)=>a.rank-b.rank);
    localStorage.setItem("ctx-ar-history",JSON.stringify(history));
    render(); input.value="";
    message.textContent=data.won?"🎉 صح! اكتشفت كلمة اليوم.":"تم تسجيل تخمينك.";
    if(data.won)submit.disabled=true;
  }catch(err){message.textContent=err.message}
  finally{if(!history.some(x=>x.rank===1))submit.disabled=false}
});
$("#share").addEventListener("click",async()=>{
  const text=`كونتيكستو عربي ${today}\nعدد المحاولات: ${history.length}\nأفضل ترتيب: ${history.length?Math.min(...history.map(x=>x.rank)):"—"}\nجرّب حظك!`;
  if(navigator.share){try{await navigator.share({text})}catch{}}
  else{await navigator.clipboard.writeText(text);message.textContent="نسخت النتيجة."}
});