import {writeFile} from "node:fs/promises";
const key=process.env.GOOGLE_TTS_API_KEY;
const L={count:"양 한 마리… 양 두 마리… 양 세 마리…",night:"올해, 잠 못 든 밤 많으셨지요?",thanks:"정말 수고 많으셨어요.",year:"2027년은, 양의 해래요.",bok:"복 하나! 복 둘! 복 셋!",hny:"새해 복 많이 받으세요."};
for(const v of ["Sulafat","Achernar","Leda"])for(const[k,text]of Object.entries(L)){
 const r=await fetch("https://texttospeech.googleapis.com/v1/text:synthesize",{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":key},body:JSON.stringify({input:{text},voice:{languageCode:"ko-KR",name:`ko-KR-Chirp3-HD-${v}`},audioConfig:{audioEncoding:"LINEAR16",sampleRateHertz:44100,speakingRate:0.92}})});
 const d=await r.json();if(!d.audioContent){console.log("fail",v,k,r.status,d.error?.message);continue}
 await writeFile(`tmp-voice/${v}_${k}.wav`,Buffer.from(d.audioContent,"base64"));console.log("ok",v,k)}
