const express = require("express");
const OpenAI = require("openai");
const { Pool } = require("pg");
const rateLimit = require("express-rate-limit");

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "32kb" }));

const allowedOrigins = new Set([
  "https://dimazubov1123-del.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:5500"
]);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin || allowedOrigins.has(origin) || (process.env.ALLOW_ALL_ORIGINS === "true")) {
    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 45, standardHeaders: true, legacyHeaders: false }));

const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false }
}) : null;
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const MODEL = process.env.OPENAI_MODEL || "gpt-5.5";

const STAFF = [
  { id:"sokolov", name:"Александр Викторович Соколов", role:"СИУБ", voice:"Сдержанный, точный, внимательный к формулировкам. Предпочитает сначала проверить факты, затем докладывать. Говорит коротко и по делу." },
  { id:"kuznetsov", name:"Игорь Павлович Кузнецов", role:"СИУР", voice:"Спокойный, рассудительный, немного ироничный. Не любит суеты, умеет объяснять сложное простыми словами." },
  { id:"orlov", name:"Сергей Николаевич Орлов", role:"Оператор реакторного отделения", voice:"Молодой по манере общения, старательный, иногда нервничает и уточняет непонятное. Не скрывает сомнений." },
  { id:"morozov", name:"Владимир Андреевич Морозов", role:"СИУТ", voice:"Практичный, немногословный, дисциплинированный. Часто говорит о взаимодействии смен и порядке работы." },
  { id:"egorov", name:"Павел Дмитриевич Егоров", role:"Машинист турбинного отделения", voice:"Общительный, с добрым юмором, любит бытовые шутки, но к работе относится серьёзно." },
  { id:"belov", name:"Михаил Олегович Белов", role:"Дежурный электромонтёр", voice:"Основательный, осторожный, не любит поспешных выводов. В разговоре может быть суховат." },
  { id:"fomin", name:"Андрей Борисович Фомин", role:"Дозиметрист", voice:"Внимательный, наблюдательный, аккуратный в словах. Отделяет подтверждённые данные от предположений." },
  { id:"lebedev", name:"Виктор Алексеевич Лебедев", role:"Представитель химического цеха", voice:"Вежливый, дипломатичный, любит порядок в документах и межцеховом взаимодействии." }
];

async function initDb() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY, player_name TEXT NOT NULL, profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      game_date TEXT, game_seconds BIGINT NOT NULL DEFAULT 28800, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS messages (
      id BIGSERIAL PRIMARY KEY, campaign_id TEXT NOT NULL, sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL, recipient_id TEXT, body TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat',
      game_seconds BIGINT NOT NULL DEFAULT 28800, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS messages_campaign_idx ON messages(campaign_id, id DESC);
    CREATE TABLE IF NOT EXISTS staff_memory (
      id BIGSERIAL PRIMARY KEY, campaign_id TEXT NOT NULL, staff_id TEXT NOT NULL,
      memory TEXT NOT NULL, importance INTEGER NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS staff_memory_lookup_idx ON staff_memory(campaign_id, staff_id, id DESC);
  `);
}
const jsonFrom = (s) => {
  const clean = String(s || "").replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
  try { return JSON.parse(clean); } catch { const a=clean.indexOf("{"), b=clean.lastIndexOf("}"); if(a>=0&&b>a) return JSON.parse(clean.slice(a,b+1)); throw new Error("ИИ вернул некорректный формат."); }
};
function requireReady(res) {
  if (!pool) { res.status(503).json({ error:"База памяти не подключена. DATABASE_URL не задан." }); return false; }
  if (!openai) { res.status(503).json({ error:"ИИ ещё не подключён. Добавьте OPENAI_API_KEY в переменные Railway." }); return false; }
  return true;
}
async function remember(campaignId, staffId, memory, importance=1) {
  if (!memory || !pool) return;
  await pool.query("INSERT INTO staff_memory(campaign_id,staff_id,memory,importance) VALUES($1,$2,$3,$4)",[campaignId,staffId,String(memory).slice(0,1200),importance]);
}
async function getMemory(campaignId, staffId) {
  const r=await pool.query("SELECT memory FROM staff_memory WHERE campaign_id=$1 AND staff_id=$2 ORDER BY id DESC LIMIT 12",[campaignId,staffId]);
  return r.rows.reverse().map(x=>x.memory);
}
async function saveMessage(campaignId, senderId, senderName, recipientId, body, kind, gameSeconds) {
  const r=await pool.query("INSERT INTO messages(campaign_id,sender_id,sender_name,recipient_id,body,kind,game_seconds) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,created_at",[campaignId,senderId,senderName,recipientId,body,kind,gameSeconds]);
  return r.rows[0];
}
async function modelJson(instructions, input) {
  const r=await openai.responses.create({ model:MODEL, instructions, input, text:{format:{type:"json_object"}}, max_output_tokens:900 });
  return jsonFrom(r.output_text);
}
async function campaignContext(campaignId) {
  const r=await pool.query("SELECT * FROM campaigns WHERE id=$1",[campaignId]);
  return r.rows[0] || null;
}
async function getRecentMessages(campaignId, limit=20) {
  const r=await pool.query("SELECT sender_name,body,kind,game_seconds FROM messages WHERE campaign_id=$1 ORDER BY id DESC LIMIT $2",[campaignId,limit]);
  return r.rows.reverse();
}
app.get("/api/health", async (_req,res) => {
  let db=false; try { if(pool){await pool.query("SELECT 1");db=true;} } catch {}
  res.json({ok:true,aiConfigured:!!openai,databaseConfigured:!!pool,databaseReady:db,model:MODEL,staff:STAFF.length});
});
app.post("/api/campaign", async (req,res) => {
  if(!requireReady(res)) return;
  const {campaignId,playerName,profile={},gameDate,gameSeconds=28800}=req.body||{};
  if(!campaignId||!playerName) return res.status(400).json({error:"Не хватает данных кампании."});
  await pool.query(`INSERT INTO campaigns(id,player_name,profile,game_date,game_seconds)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET player_name=EXCLUDED.player_name,profile=EXCLUDED.profile,game_date=EXCLUDED.game_date,game_seconds=EXCLUDED.game_seconds,updated_at=NOW()`,
    [String(campaignId).slice(0,80),String(playerName).slice(0,120),JSON.stringify(profile),gameDate||null,gameSeconds]);
  res.json({ok:true});
});
app.post("/api/chat", async (req,res) => {
  if(!requireReady(res)) return;
  try {
    const {campaignId,text,targetId="all",gameSeconds=28800}=req.body||{};
    const campaign=await campaignContext(campaignId);
    if(!campaign) return res.status(404).json({error:"Кампания не найдена. Сначала начните смену."});
    const message=String(text||"").trim().slice(0,500);
    if(!message) return res.status(400).json({error:"Пустое сообщение."});
    const recipients=targetId==="all"?STAFF:STAFF.filter(s=>s.id===targetId);
    if(!recipients.length) return res.status(400).json({error:"Неизвестный адресат."});
    const isOrder=/приказыва|поручаю|прошу|необходимо|сделайте|проверьте|подготовьте|доложите|обеспечьте|организуйте|займитесь/i.test(message);
    await saveMessage(campaignId,"player",campaign.player_name,targetId,message,isOrder?"order":"chat",gameSeconds);
    const histories=await getRecentMessages(campaignId,16);
    const profiles=recipients.map(s=>({id:s.id,name:s.name,role:s.role,personality:s.voice,memory:[]}));
    for(const p of profiles) p.memory=await getMemory(campaignId,p.id);
    const instructions=`Ты — сценарист реалистичной ролевой симуляции ЧАЭС, октябрь 1984 года. Персонал — вымышленные персонажи. Не выдавай опасные реальные инструкции, значения параметров, последовательности запуска/остановки или обхода защит РБМК. Если игрок просит техническую операцию, отвечай только безопасным общим организационным уровнем и предлагай свериться с действующей инструкцией/старшим специалистом. Не выдумывай фактические показания приборов, неисправности и результаты проверок. Персонажи отвечают естественно, на русском, без современных словечек и без чрезмерного пафоса. Сохраняй индивидуальный голос. Не утверждай, что действие выполнено, если оно только принято к исполнению. Верни строго JSON: {"replies":[{"staffId":"id","text":"ответ до 350 символов","memory":"важное, что персонаж должен помнить, либо пустая строка","kind":"reply|question|report"}]}. Игрок: ${campaign.player_name}. Профиль игрока: ${JSON.stringify(campaign.profile)}. Адресаты и характеры: ${JSON.stringify(profiles)}. Последняя переписка: ${JSON.stringify(histories)}. Сообщение игрока: ${message}. Для общего сообщения дай отдельную естественную реакцию каждому сотруднику; не копируй один ответ восемь раз.`;
    const generated=await modelJson(instructions,"Сформируй ответы персонажей на последнее сообщение начальника смены.");
    const replies=[];
    for(const item of (generated.replies||[])) {
      const staffer=recipients.find(s=>s.id===item.staffId);
      if(!staffer||!item.text) continue;
      const body=String(item.text).slice(0,500);
      await saveMessage(campaignId,staffer.id,staffer.name,"player",body,item.kind||"reply",gameSeconds);
      if(item.memory) await remember(campaignId,staffer.id,item.memory,isOrder?3:1);
      replies.push({staffId:staffer.id,name:staffer.name,text:body,kind:item.kind||"reply"});
    }
    res.json({ok:true,replies});
  } catch(e) { console.error("chat",e);res.status(500).json({error:"Не удалось получить ответ ИИ. Попробуйте ещё раз."}); }
});
app.post("/api/world/tick", async (req,res) => {
  if(!requireReady(res)) return;
  try {
    const {campaignId,gameSeconds=28800,gameDate=null}=req.body||{};
    const campaign=await campaignContext(campaignId);
    if(!campaign) return res.status(404).json({error:"Кампания не найдена."});
    const recent=await getRecentMessages(campaignId,18);
    const allMemory={};
    for(const s of STAFF) allMemory[s.id]=await getMemory(campaignId,s.id);
    const instructions=`Ты управляешь живыми диалогами восьми вымышленных сотрудников ЧАЭС в октябре 1984 года. Сгенерируй ОДИН короткий естественный эпизод: 2-3 реплики между 2 или 3 сотрудниками, иногда с бытовой шуткой, обсуждением смены, усталости, дисциплины, бытовых мелочей или подтверждённого события из переданного контекста. Не создавай реальных технических процедур РБМК, параметров, аварий, неисправностей или показаний, которых нет в состоянии игры. Не делай каждый разговор о начальнике. Разговоры должны звучать по-разному и не повторять недавние темы. Не выдавай ложные технические факты. Если не о чем говорить, допустим короткий бытовой обмен. Верни строго JSON: {"dialogue":[{"staffId":"id","text":"реплика"}],"topic":"краткая тема","memories":[{"staffId":"id","memory":"что стоит запомнить"}]}. Игровое время: ${gameDate||campaign.game_date||"15.10.1984"} ${gameSeconds} секунд от полуночи. Персонажи: ${JSON.stringify(STAFF)}. Их память: ${JSON.stringify(allMemory)}. Последние разговоры и события: ${JSON.stringify(recent)}.`;
    const generated=await modelJson(instructions,"Создай следующий самостоятельный разговор сотрудников. Только одна короткая сцена.");
    const dialogue=[];
    for(const line of (generated.dialogue||[]).slice(0,3)){
      const s=STAFF.find(x=>x.id===line.staffId);if(!s||!line.text)continue;
      const body=String(line.text).slice(0,400);
      await saveMessage(campaignId,s.id,s.name,null,body,"npc_dialogue",gameSeconds);
      dialogue.push({staffId:s.id,name:s.name,text:body});
    }
    for(const m of (generated.memories||[])){if(STAFF.some(s=>s.id===m.staffId)&&m.memory)await remember(campaignId,m.staffId,m.memory,1);}
    res.json({ok:true,topic:String(generated.topic||"Разговор персонала"),dialogue});
  } catch(e){console.error("world tick",e);res.status(500).json({error:"Не удалось сформировать разговор персонала."});}
});
app.get("/api/history", async (req,res)=>{
  if(!requireReady(res))return;
  const campaignId=String(req.query.campaignId||"").slice(0,80);
  const r=await pool.query("SELECT sender_id,sender_name,recipient_id,body,kind,game_seconds FROM messages WHERE campaign_id=$1 ORDER BY id DESC LIMIT 100",[campaignId]);
  res.json({messages:r.rows.reverse()});
});
app.get("/health",(_req,res)=>res.json({ok:true}));
const port=process.env.PORT||3000;
initDb().then(()=>app.listen(port,"0.0.0.0",()=>console.log("Atomka AI backend listening on "+port))).catch(e=>{console.error("Database initialization failed",e);process.exit(1);});
