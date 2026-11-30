const express = require("express");
const OpenAI = require("openai");
const { Pool } = require("pg");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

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
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Key");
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
// Внешние телефонные посты — отдельные ИИ-собеседники, не сотрудники БЩУ.
const REMOTE_POSTS = {
 room_reactor:{id:"room_reactor",name:"Дежурный пост реакторного отделения",role:"местный пост реакторного отделения",voice:"Сдержанный дежурный, докладывает только известное посту."},
 room_turbine:{id:"room_turbine",name:"Дежурный машинист машинного отделения",role:"пост ТГ-5 / ТГ-6",voice:"Практичный машинист, говорит просто и по делу."},
 room_electrical:{id:"room_electrical",name:"Дежурный электромонтёр электроцеха",role:"электроцех",voice:"Опытный, немногословный, осторожный."},
 room_diesel:{id:"room_diesel",name:"Дежурный персонал ДГ",role:"резервные дизель-генераторы",voice:"Деловой дежурный, сначала представляется, затем принимает сообщение."},
 room_ctai:{id:"room_ctai",name:"Дежурный ЦТАИ",role:"цех тепловой автоматики и измерений",voice:"Внимательный специалист, уточняет характер обращения."},
 room_chem:{id:"room_chem",name:"Дежурный представитель химического цеха",role:"химический цех",voice:"Спокойный и вежливый."},
 room_dosimetry:{id:"room_dosimetry",name:"Дежурный дозиметрист",role:"дозиметрическая служба",voice:"Собранный, педантичный, не делает выводов без данных."},
 room_dispatch:{id:"room_dispatch",name:"Сергей Павлович Климов",role:"дежурный диспетчер энергосистемы",voice:"Официальный, сдержанный; уточняет станцию, энергоблок, фамилию и суть обращения."},
 room_fire:{id:"room_fire",name:"Анатолий Иванович Чернов",role:"начальник караула ВПЧ-2",voice:"Опытный начальник караула. Обычно быстро снимает трубку, представляется, уточняет адрес объекта и характер происшествия. Не выдумывает выезд или прибытие техники."},
 room_pripyat_dispatch:{id:"room_pripyat_dispatch",name:"Валентин Петрович Сафонов",role:"городской диспетчер Припяти",voice:"Спокойный городской диспетчер, знает коммунальные и городские службы, уточняет точный адрес и характер обращения."},
 room_pripyat_grid:{id:"room_pripyat_grid",name:"Борис Андреевич Мельников",role:"диспетчер Припятского РЭС",voice:"Деловой диспетчер районных электросетей, уточняет участок сети, характер нарушения и контактное лицо."},
 room_chernobyl_grid:{id:"room_chernobyl_grid",name:"Николай Иванович Гаврилов",role:"диспетчер Чернобыльского РЭС",voice:"Опытный районный диспетчер, говорит просто, проверяет сообщения и не делает поспешных выводов."},
 room_kiev_dispatch:{id:"room_kiev_dispatch",name:"Виктор Семёнович Лаптев",role:"диспетчер Киевского энергорайона",voice:"Официальный, собранный диспетчер, уточняет станцию, блок и суть обращения, фиксирует переговоры."},
 room_militia:{id:"room_militia",name:"Михаил Григорьевич Серов",role:"дежурный офицер Припятского городского отдела внутренних дел",voice:"Собранный дежурный милиции. Уточняет, кто звонит, что известно достоверно, есть ли пострадавшие и какая помощь требуется. Не объявляет оцепление или выезд без основания."},
 room_city_committee:{id:"room_city_committee",name:"Павел Андреевич Кондратьев",role:"дежурный Припятского горисполкома",voice:"Официальный, спокойный городской служащий. Запрашивает подтверждённую информацию для руководства города, не распространяет слухи и не объявляет эвакуацию самовольно."}
};

async function initDb() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL, profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS player_sessions (
      token_hash TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS player_assignments (
      id BIGSERIAL PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      unit_id INTEGER NOT NULL CHECK (unit_id BETWEEN 1 AND 3), position TEXT NOT NULL,
      shift TEXT, department TEXT, status TEXT NOT NULL DEFAULT 'active', assigned_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS player_assignments_player_idx ON player_assignments(player_id, id DESC);
    CREATE TABLE IF NOT EXISTS exam_assignments (
      id BIGSERIAL PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      exam_type TEXT NOT NULL CHECK (exam_type IN ('combined','theory','situational')),
      status TEXT NOT NULL DEFAULT 'assigned', assigned_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS exam_attempts (
      id BIGSERIAL PRIMARY KEY, assignment_id BIGINT NOT NULL REFERENCES exam_assignments(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      score INTEGER NOT NULL, total INTEGER NOT NULL, passed BOOLEAN NOT NULL,
      answers JSONB NOT NULL DEFAULT '[]'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS shared_world (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1), game_date TEXT NOT NULL DEFAULT '1984-10-15',
      game_seconds BIGINT NOT NULL DEFAULT 28800, state JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO shared_world(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS station_events (
      id BIGSERIAL PRIMARY KEY,
      source_block INTEGER NOT NULL CHECK (source_block BETWEEN 1 AND 3),
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'serious',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      game_date TEXT,
      game_time TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS station_events_created_idx ON station_events(id);
    CREATE TABLE IF NOT EXISTS player_communications (
      id BIGSERIAL PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('message','call')),
      body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','pending','accepted','rejected','closed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS player_communications_pair_idx ON player_communications(sender_id,recipient_id,id DESC);
    CREATE INDEX IF NOT EXISTS player_communications_inbox_idx ON player_communications(recipient_id,id DESC);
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

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
async function makePassword(password) {
  const salt=crypto.randomBytes(16).toString("hex");
  const key=await scrypt(String(password),salt,64);
  return salt+":"+key.toString("hex");
}
async function checkPassword(password,stored) {
  const [salt,key]=String(stored||"").split(":");
  if(!salt||!key)return false;
  const actual=await scrypt(String(password),salt,64);
  const expected=Buffer.from(key,"hex");
  return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);
}
async function auth(req,res,next) {
  try {
    const token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
    if(!token)return res.status(401).json({error:"Требуется вход в систему."});
    const r=await pool.query("SELECT p.id,p.login,p.full_name,p.profile,p.status FROM player_sessions s JOIN players p ON p.id=s.player_id WHERE s.token_hash=$1 AND s.expires_at>NOW()",[hashToken(token)]);
    if(!r.rows[0])return res.status(401).json({error:"Сеанс истёк. Войдите снова."});
    req.player=r.rows[0]; next();
  } catch(e){next(e);}
}
function adminOnly(req,res,next) {
  const key=String(req.headers["x-admin-key"]||"");
  if(!process.env.ADMIN_KEY||key!==process.env.ADMIN_KEY)return res.status(403).json({error:"Доступ только для администрации."});
  next();
}
function dbRequired(req,res,next){if(!pool)return res.status(503).json({error:"Общая база не подключена: задайте DATABASE_URL."});next();}
app.use("/api/shared",dbRequired);
app.post("/api/shared/register",async(req,res)=>{
  try{
    const login=String(req.body.login||"").trim().toLowerCase();
    const password=String(req.body.password||"");
    const fullName=String(req.body.fullName||"").trim();
    if(!/^[a-z0-9_]{3,24}$/.test(login)||password.length<8||fullName.length<3||fullName.length>120)
      return res.status(400).json({error:"Укажите логин 3–24 символа (латиница/цифры/_), пароль от 8 символов и ФИО."});
    const id=crypto.randomUUID();
    const result=await pool.query("INSERT INTO players(id,login,password_hash,full_name) VALUES($1,$2,$3,$4) RETURNING id,login,full_name,status,profile",[id,login,await makePassword(password),fullName]);
    res.status(201).json({ok:true,player:result.rows[0],message:"Заявка зарегистрирована. Ожидайте назначения администрацией."});
  }catch(e){if(e.code==="23505")return res.status(409).json({error:"Такой логин уже занят."});console.error(e);res.status(500).json({error:"Не удалось зарегистрировать игрока."});}
});
app.post("/api/shared/login",async(req,res)=>{
  try{
    const login=String(req.body.login||"").trim().toLowerCase(),password=String(req.body.password||"");
    const r=await pool.query("SELECT * FROM players WHERE login=$1",[login]);
    const p=r.rows[0];if(!p||!(await checkPassword(password,p.password_hash)))return res.status(401).json({error:"Неверный логин или пароль."});
    const token=crypto.randomBytes(32).toString("hex");
    await pool.query("INSERT INTO player_sessions(token_hash,player_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[hashToken(token),p.id]);
    res.json({ok:true,token,player:{id:p.id,login:p.login,fullName:p.full_name,status:p.status,profile:p.profile}});
  }catch(e){console.error(e);res.status(500).json({error:"Не удалось выполнить вход."});}
});
app.get("/api/shared/me",auth,async(req,res)=>{
  const a=await pool.query("SELECT id,unit_id,position,shift,department,status,created_at FROM player_assignments WHERE player_id=$1 ORDER BY id DESC LIMIT 1",[req.player.id]);
  const exams=await pool.query("SELECT e.id,e.exam_type,e.status,e.created_at, (SELECT json_agg(json_build_object('score',t.score,'total',t.total,'passed',t.passed,'created_at',t.created_at) ORDER BY t.id DESC) FROM exam_attempts t WHERE t.assignment_id=e.id) AS attempts FROM exam_assignments e WHERE e.player_id=$1 ORDER BY e.id DESC",[req.player.id]);
  res.json({player:req.player,assignment:a.rows[0]||null,exams:exams.rows});
});
app.post("/api/shared/profile",auth,async(req,res)=>{
  const profile=req.body.profile&&typeof req.body.profile==="object"?req.body.profile:{};
  const r=await pool.query("UPDATE players SET profile=$2,updated_at=NOW() WHERE id=$1 RETURNING id,login,full_name,status,profile",[req.player.id,JSON.stringify(profile)]);
  res.json({player:r.rows[0]});
});

app.get("/api/shared/communications",auth,async(req,res)=>{
  res.set("Cache-Control","no-store");
  const contacts=await pool.query(`
    SELECT p.id,p.login,p.full_name,a.unit_id,a.position,a.department
    FROM players p JOIN LATERAL (
      SELECT unit_id,position,department FROM player_assignments
      WHERE player_id=p.id AND status='active' ORDER BY id DESC LIMIT 1
    ) a ON true
    WHERE p.id<>$1 AND p.status='appointed'
    ORDER BY a.unit_id,p.full_name
  `,[req.player.id]);
  const messages=await pool.query(`
    SELECT c.id,c.sender_id,c.recipient_id,c.kind,c.body,c.status,c.created_at,
      s.full_name AS sender_name,r.full_name AS recipient_name
    FROM player_communications c
    JOIN players s ON s.id=c.sender_id JOIN players r ON r.id=c.recipient_id
    WHERE c.sender_id=$1 OR c.recipient_id=$1
    ORDER BY c.id DESC LIMIT 100
  `,[req.player.id]);
  res.json({contacts:contacts.rows,messages:messages.rows.reverse(),me:{id:req.player.id,full_name:req.player.full_name}});
});
app.post("/api/shared/communications",auth,async(req,res)=>{
  const recipientId=String(req.body?.recipientId||"");
  const kind=req.body?.kind==="call"?"call":"message";
  const body=String(req.body?.body||"").trim().slice(0,1200);
  if(!recipientId||recipientId===req.player.id)return res.status(400).json({error:"Выберите другого сотрудника."});
  if(kind==="message"&&!body)return res.status(400).json({error:"Введите текст сообщения."});
  const target=await pool.query(`
    SELECT p.id FROM players p JOIN LATERAL (
      SELECT status FROM player_assignments WHERE player_id=p.id ORDER BY id DESC LIMIT 1
    ) a ON true WHERE p.id=$1 AND p.status='appointed' AND a.status='active'
  `,[recipientId]);
  if(!target.rows[0])return res.status(404).json({error:"Игрок не найден или не назначен на должность."});
  const r=await pool.query(`
    INSERT INTO player_communications(sender_id,recipient_id,kind,body,status)
    VALUES($1,$2,$3,$4,$5) RETURNING id,sender_id,recipient_id,kind,body,status,created_at
  `,[req.player.id,recipientId,kind,body,kind==="call"?"pending":"sent"]);
  res.status(201).json({communication:r.rows[0]});
});
app.post("/api/shared/communications/:id/respond",auth,async(req,res)=>{
  const action=String(req.body?.action||"");
  if(!["accepted","rejected","closed"].includes(action))return res.status(400).json({error:"Неизвестное действие."});
  const r=await pool.query(`
    UPDATE player_communications SET status=$2,updated_at=NOW()
    WHERE id=$1 AND recipient_id=$3 AND kind='call' AND status='pending'
    RETURNING id,status
  `,[req.params.id,action,req.player.id]);
  if(!r.rows[0])return res.status(404).json({error:"Вызов уже обработан или не найден."});
  res.json({communication:r.rows[0]});
});
app.get("/api/shared/career",auth,async(req,res)=>{
  res.set("Cache-Control","no-store");
  const r=await pool.query("SELECT profile->'career' AS career FROM players WHERE id=$1",[req.player.id]);
  res.json({career:r.rows[0]?.career||null});
});
app.post("/api/shared/career",auth,async(req,res)=>{
  const career=req.body?.career;
  if(!career||typeof career!=="object"||!Array.isArray(career.careerRoster)||career.careerRoster.length>200)
    return res.status(400).json({error:"Некорректное кадровое досье."});
  const payload=JSON.stringify(career);
  if(payload.length>250000)return res.status(413).json({error:"Кадровое досье слишком большое."});
  await pool.query("UPDATE players SET profile=jsonb_set(COALESCE(profile,'{}'::jsonb),'{career}',$2::jsonb,true),updated_at=NOW() WHERE id=$1",[req.player.id,payload]);
  res.json({ok:true});
});
app.get("/api/shared/admin/players",adminOnly,async(_req,res)=>{
  const r=await pool.query("SELECT p.id,p.login,p.full_name,p.status,p.profile,p.created_at,a.unit_id,a.position,a.shift,a.department FROM players p LEFT JOIN LATERAL (SELECT * FROM player_assignments WHERE player_id=p.id ORDER BY id DESC LIMIT 1) a ON true ORDER BY p.created_at DESC");
  res.json({players:r.rows});
});
app.post("/api/shared/admin/assign",adminOnly,async(req,res)=>{
  const {playerId,unitId,position,shift=null,department=null}=req.body||{};
  if(!playerId||![1,2,3].includes(Number(unitId))||!String(position||"").trim())return res.status(400).json({error:"Нужны игрок, энергоблок 1–3 и должность."});
  const p=await pool.query("SELECT id FROM players WHERE id=$1",[playerId]);if(!p.rows[0])return res.status(404).json({error:"Игрок не найден."});
  await pool.query("UPDATE players SET status='appointed',updated_at=NOW() WHERE id=$1",[playerId]);
  const r=await pool.query("INSERT INTO player_assignments(player_id,unit_id,position,shift,department,status,assigned_by) VALUES($1,$2,$3,$4,$5,'active','admin') RETURNING *",[playerId,Number(unitId),String(position).slice(0,120),shift?String(shift).slice(0,40):null,department?String(department).slice(0,120):null]);
  res.status(201).json({ok:true,assignment:r.rows[0]});
});
app.post("/api/shared/admin/exam",adminOnly,async(req,res)=>{
  const {playerId,examType="combined"}=req.body||{};
  if(!playerId||!["combined","theory","situational"].includes(examType))return res.status(400).json({error:"Укажите игрока и тип экзамена."});
  const r=await pool.query("INSERT INTO exam_assignments(player_id,exam_type,assigned_by) VALUES($1,$2,'admin') RETURNING *",[playerId,examType]);
  res.status(201).json({ok:true,exam:r.rows[0]});
});
app.post("/api/shared/exams/:id/attempt",auth,async(req,res)=>{
  const id=Number(req.params.id),{score,total,answers=[]}=req.body||{};
  if(!Number.isInteger(id)||!Number.isInteger(score)||!Number.isInteger(total)||total<1||score<0||score>total)return res.status(400).json({error:"Некорректный результат экзамена."});
  const a=await pool.query("SELECT * FROM exam_assignments WHERE id=$1 AND player_id=$2",[id,req.player.id]);
  if(!a.rows[0])return res.status(404).json({error:"Назначенный экзамен не найден."});
  const passed=score/total>=0.7;
  const r=await pool.query("INSERT INTO exam_attempts(assignment_id,player_id,score,total,passed,answers) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,score,total,passed,created_at",[id,req.player.id,score,total,passed,JSON.stringify(Array.isArray(answers)?answers.slice(0,30):[])]);
  await pool.query("UPDATE exam_assignments SET status=$2 WHERE id=$1",[id,passed?"passed":"failed"]);
  res.status(201).json({ok:true,attempt:r.rows[0]});
});
const STATION_EVENT_TYPES = new Set(["TURBINE_BURST","REACTOR_INCIDENT","PUMP_BURST","FIRE","GRID","OTHER"]);
app.get("/api/station/events",async(req,res)=>{
  try {
    if(!pool)return res.status(503).json({error:"Общая база не подключена."});
    if(req.query.latest==="1"){
      const r=await pool.query("SELECT COALESCE(MAX(id),0)::bigint AS cursor FROM station_events");
      return res.json({events:[],cursor:Number(r.rows[0].cursor)});
    }
    const after=Math.max(0,Number(req.query.after)||0);
    const r=await pool.query("SELECT id,source_block AS \"sourceBlock\",event_type AS \"eventType\",severity,title,description,game_date AS \"gameDate\",game_time AS \"gameTime\",created_at AS \"createdAt\" FROM station_events WHERE id>$1 ORDER BY id ASC LIMIT 50",[after]);
    res.json({events:r.rows,cursor:r.rows.length?Number(r.rows[r.rows.length-1].id):after});
  } catch(e){console.error("station events read",e);res.status(500).json({error:"Не удалось получить общестанционные события."});}
});
app.post("/api/station/events",async(req,res)=>{
  try {
    if(!pool)return res.status(503).json({error:"Общая база не подключена."});
    const b=req.body||{},sourceBlock=Number(b.sourceBlock),eventType=String(b.eventType||""),severity=String(b.severity||"serious");
    const title=String(b.title||"").trim().slice(0,160),description=String(b.description||"").trim().slice(0,700);
    if(![1,2,3].includes(sourceBlock)||!STATION_EVENT_TYPES.has(eventType)||!["warning","serious","critical"].includes(severity)||!title||!description)return res.status(400).json({error:"Некорректное общестанционное событие."});
    const r=await pool.query("INSERT INTO station_events(source_block,event_type,severity,title,description,game_date,game_time) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,source_block AS \"sourceBlock\",event_type AS \"eventType\",severity,title,description,game_date AS \"gameDate\",game_time AS \"gameTime\",created_at AS \"createdAt\"",[sourceBlock,eventType,severity,title,description,String(b.gameDate||"").slice(0,40),String(b.gameTime||"").slice(0,16)]);
    res.status(201).json({ok:true,event:r.rows[0]});
  } catch(e){console.error("station event write",e);res.status(500).json({error:"Не удалось зарегистрировать общестанционное событие."});}
});
app.get("/api/shared/world",async(_req,res)=>{
  const r=await pool.query("SELECT game_date,game_seconds,state,updated_at FROM shared_world WHERE id=1");
  res.json({world:r.rows[0]});
});
app.post("/api/shared/admin/world",adminOnly,async(req,res)=>{
  const {gameDate,gameSeconds,state={}}=req.body||{};
  if(gameDate!==undefined&&!/^\d{4}-\d{2}-\d{2}$/.test(String(gameDate)))return res.status(400).json({error:"Дата должна быть в формате ГГГГ-ММ-ДД."});
  if(gameSeconds!==undefined&&(!Number.isInteger(Number(gameSeconds))||Number(gameSeconds)<0))return res.status(400).json({error:"Некорректное игровое время."});
  const r=await pool.query("UPDATE shared_world SET game_date=COALESCE($1,game_date),game_seconds=COALESCE($2,game_seconds),state=COALESCE($3,state),updated_at=NOW() WHERE id=1 RETURNING *",[gameDate||null,gameSeconds===undefined?null:Number(gameSeconds),state&&typeof state==="object"?JSON.stringify(state):null]);
  res.json({world:r.rows[0]});
});

const jsonFrom = (s) => {
  const clean = String(s || "").replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
  try { return JSON.parse(clean); } catch { const a=clean.indexOf("{"), b=clean.lastIndexOf("}"); if(a>=0&&b>a) return JSON.parse(clean.slice(a,b+1)); throw new Error("ИИ вернул некорректный формат."); }
};
function requireReady(res) {
  if (!pool) { res.status(503).json({ error:"База памяти не подключена. DATABASE_URL не задан." }); return false; }
  if (!openai) { res.status(503).json({ error:"ИИ ещё не подключён. Задайте OPENAI_API_KEY в переменных окружения сервера." }); return false; }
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
    const recipients=targetId==="all"?STAFF:(STAFF.filter(s=>s.id===targetId).length?STAFF.filter(s=>s.id===targetId):(REMOTE_POSTS[targetId]?[REMOTE_POSTS[targetId]]:[]));
    if(!recipients.length) return res.status(400).json({error:"Неизвестный адресат."});
    const isOrder=/приказыва|поручаю|прошу|необходимо|сделайте|проверьте|подготовьте|доложите|обеспечьте|организуйте|займитесь/i.test(message);
    await saveMessage(campaignId,"player",campaign.player_name,targetId,message,isOrder?"order":"chat",gameSeconds);
    const histories=await getRecentMessages(campaignId,16);
    const profiles=recipients.map(s=>({id:s.id,name:s.name,role:s.role,personality:s.voice,memory:[]}));
    for(const p of profiles) p.memory=await getMemory(campaignId,p.id);
    const instructions=`Ты — сценарист реалистичной ролевой симуляции ЧАЭС, октябрь 1984 года. Персонал — вымышленные персонажи. Не выдавай опасные реальные инструкции, значения параметров, последовательности запуска/остановки или обхода защит РБМК. Если игрок просит техническую операцию, отвечай только безопасным общим организационным уровнем и предлагай свериться с действующей инструкцией/старшим специалистом. Не выдумывай фактические показания приборов, неисправности и результаты проверок. Персонажи отвечают естественно, на русском, без современных словечек и без чрезмерного пафоса. Сохраняй индивидуальный голос. Строго соблюдай хронологию последних сообщений: если сотрудник получил приказ идти в помещение/на пост и подтвердил его, он находится в пути или выполняет поручение, пока сам не доложит о прибытии/результате; запрещено позже отрицать полученный приказ или придумывать, что он занимался другим делом. Не утверждай, что действие выполнено, если оно только принято к исполнению. Состояние из последних сообщений считай действующим: после взрыва, пожара, потери связи, отключения оборудования или аварийного питания нельзя внезапно объявлять всё штатным и все показатели зелёными без новых подтверждённых докладов. Не придумывай восстановление электроснабжения, запуск дизелей, остановку/работу насосов, состояние машзала или спасение людей. Если данных нет, прямо говори, что подтверждения пока нет. При общем вызове не устраивай хор: отвечают только 2–4 наиболее уместных сотрудника; остальные могут продолжать работу и молчать. На личный вызов отвечает только адресат. Разные сотрудники не должны повторять один и тот же доклад. Верни строго JSON: {"replies":[{"staffId":"id","text":"ответ до 350 символов","memory":"важное, что персонаж должен помнить, либо пустая строка","kind":"reply|question|report"}]}. Игрок: ${campaign.player_name}. Профиль игрока: ${JSON.stringify(campaign.profile)}. Адресаты и характеры: ${JSON.stringify(profiles)}. Последняя переписка: ${JSON.stringify(histories)}. Сообщение игрока: ${message}. Если адресат — внешний телефонный пост, это входящий звонок: обычно сними трубку и ответь первой естественной фразой с представлением подразделения/дежурного. Не оставляй вызов без ответа без конкретной причины в сценарии; не придумывай выезд пожарных, прибытие расчёта или выполненные действия. Для общего сообщения выбери только 2–4 наиболее уместных сотрудника, остальные могут не отвечать; не копируй один ответ несколько раз.`;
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
    if(!replies.length && REMOTE_POSTS[targetId]){
      const post=REMOTE_POSTS[targetId];
      const fallbacks={room_fire:"ВПЧ-2, дежурный караул, Чернов слушает. Что у вас произошло? Назовите место и характер вызова.",room_dispatch:"Диспетчер энергосистемы, Климов. Слушаю вас. Представьтесь и назовите энергоблок.",room_pripyat_dispatch:"Городская диспетчерская Припяти, Сафонов слушает. Что случилось, назовите адрес и службу.",room_pripyat_grid:"Припятский РЭС, диспетчер Мельников. Слушаю. Какой участок и что произошло?",room_chernobyl_grid:"Чернобыльский РЭС, Гаврилов у телефона. Слушаю вас, говорите.",room_kiev_dispatch:"Диспетчер Киевского энергорайона, Лаптев. Назовите станцию, энергоблок и суть обращения."};const fallback=fallbacks[targetId]||"Дежурный пост, слушаю. Кто звонит и по какому вопросу?";
      await saveMessage(campaignId,post.id,post.name,"player",fallback,"reply",gameSeconds);
      replies.push({staffId:post.id,name:post.name,text:fallback,kind:"reply"});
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
