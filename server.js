// Convites Jéssica Faria — servidor
const express = require("express");
const multer = require("multer");
const compression = require("compression");
const crypto = require("crypto");
const fs = require("fs");
const { execFile } = require("child_process");
const path = require("path");

const DATA = process.env.DATA_DIR || "/data";
const UP = path.join(DATA, "uploads");
const DB = path.join(DATA, "convites.json");
const AUTH = path.join(DATA, "auth.json");
const PORT = process.env.PORT || 3000;
fs.mkdirSync(UP, { recursive: true });

// ---------- dados ----------
const load = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const save = (f, v) => { const t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, f); };
let convites = load(DB, {});
const RSVP = path.join(DATA, "presencas.json");
let presencas = load(RSVP, {});
const saveRsvp = () => { const { demo, ...resto } = presencas; save(RSVP, resto); };
const token = () => crypto.randomBytes(9).toString("base64url");
let mud = false; for (const c of Object.values(convites)) if (!c.segredo) { c.segredo = token(); mud = true; } if (mud) save(DB, convites);
setImmediate(() => { let m = false; for (const [id, c] of Object.entries(convites)) if (!c.endereco) { let s = slugify((c.titulo || "").replace(/^(aniversario|aniversário|batizado|casamento|festa)\s+(d[aeo]s?\s+)?/i, "")) || id; let n = 2, b = s; while (!slugLivre(s, id)) s = b + "-" + n++; c.endereco = s; m = true; } if (m) save(DB, convites); });
let auth = load(AUTH, { hash: "", salt: "", sessions: [] });
const saveDb = () => save(DB, convites);

// ---------- senha ----------
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString("hex");
const cookie = req => Object.fromEntries((req.headers.cookie || "").split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf("="); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
const logged = req => { const t = cookie(req).sess; return !!t && auth.sessions.includes(crypto.createHash("sha256").update(t).digest("hex")); };
function newSession(res) {
  const t = crypto.randomBytes(32).toString("hex");
  auth.sessions = [...auth.sessions.slice(-19), crypto.createHash("sha256").update(t).digest("hex")];
  save(AUTH, auth);
  res.setHeader("Set-Cookie", `sess=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 180}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
}
const need = (req, res, next) => logged(req) ? next() : res.status(401).json({ erro: "Entre com sua senha" });

// ---------- app ----------
const app = express();
app.disable("x-powered-by");
app.use(compression({ filter: (req, res) => !/^\/media\//.test(req.path) && compression.filter(req, res) }));
// atendimento no WhatsApp (CRM) — antes do json global por causa do tamanho do webhook
require("./wa")({ app, DATA, UP, need, save, load, express });
app.use(express.json({ limit: "1mb" }));
app.use("/media", express.static(UP, { maxAge: "365d", immutable: true, acceptRanges: true }));
app.use("/static", express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

const tries = new Map();
app.post("/api/login", (req, res) => {
  const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress;
  const t = tries.get(ip) || { n: 0, at: 0 };
  if (t.n >= 8 && Date.now() - t.at < 15 * 60e3) return res.status(429).json({ erro: "Muitas tentativas. Espere 15 minutos." });
  const pw = String(req.body?.senha || "");
  if (!auth.hash) {
    if (pw.length < 6) return res.status(400).json({ erro: "A senha precisa ter pelo menos 6 caracteres." });
    auth.salt = crypto.randomBytes(16).toString("hex"); auth.hash = hashPw(pw, auth.salt); save(AUTH, auth);
    newSession(res); return res.json({ ok: true, criada: true });
  }
  const ok = crypto.timingSafeEqual(Buffer.from(hashPw(pw, auth.salt), "hex"), Buffer.from(auth.hash, "hex"));
  if (!ok) { tries.set(ip, { n: t.n + 1, at: Date.now() }); return res.status(401).json({ erro: "Senha errada." }); }
  tries.delete(ip); newSession(res); res.json({ ok: true });
});
app.get("/api/me", (req, res) => res.json({ logado: logged(req), temSenha: !!auth.hash, dominio: dominioDe(req) }));
app.post("/api/logout", (req, res) => { res.setHeader("Set-Cookie", "sess=; Path=/; Max-Age=0"); res.json({ ok: true }); });

const RESERVADOS = ["www", "painel", "admin", "api", "app", "mail", "convites", "catalogo", "evolution", "whatsapp", "zap"];
const slugify = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const slugLivre = (s, id) => s && !RESERVADOS.includes(s) && !Object.entries(convites).some(([k, c]) => k !== id && c.endereco === s);
const dominioDe = req => { if (process.env.DOMINIO) return process.env.DOMINIO.toLowerCase(); const h = String(req.headers.host || "").split(":")[0].toLowerCase(); const p = h.split("."); if (p.length >= 3 && (RESERVADOS.includes(p[0]) || bySlug(p[0]))) return p.slice(1).join("."); return h; };
const bySlug = s => Object.entries(convites).find(([, c]) => c.endereco === s);
const CAMPOS = ["endereco", "cliente", "telCliente", "tipo", "data", "titulo", "local", "mapa", "whats", "mensagem", "corConfirmar", "corLocal", "tema", "presentes"];
const limpa = b => Object.fromEntries(CAMPOS.map(k => [k, String(b?.[k] ?? "").slice(0, 2000)]));
const isCor = c => /^#[0-9a-f]{6}$/i.test(c);

const qtdDe = p => Math.max(p.qtd || 1, 1 + (p.acompanhantes || []).length);
const resumo = id => { const l = presencas[id] || []; return { confirmacoes: l.length, pessoas: l.reduce((a, p) => a + qtdDe(p), 0) }; };
app.get("/api/convites", need, (req, res) => res.json(Object.entries(convites).map(([id, c]) => ({ id, ...c, ...resumo(id) })).sort((a, b) => (b.criado || 0) - (a.criado || 0))));

const up = multer({
  storage: multer.diskStorage({ destination: UP, filename: (req, f, cb) => cb(null, crypto.randomBytes(10).toString("hex") + (path.extname(f.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "") || ".mp4")) }),
  limits: { fileSize: 300 * 1024 * 1024 },
  fileFilter: (req, f, cb) => cb(null, /^(video|image)\//.test(f.mimetype)),
});
function salvar(req, res) {
  const id = req.params.id || crypto.randomBytes(5).toString("hex");
  const old = convites[id];
  if (req.params.id && !old) return res.status(404).json({ erro: "Convite não encontrado" });
  const c = { ...(old || { criado: Date.now(), ativo: true, segredo: token() }), ...limpa(req.body) };
  if (!isCor(c.corConfirmar)) c.corConfirmar = "#c97893";
  if (!isCor(c.corLocal)) c.corLocal = "#b8913f";
  const arq = req.files?.arquivo?.[0], capa = req.files?.capa?.[0];
  if (arq) {
    if (old?.arquivo) fs.rm(path.join(UP, old.arquivo), () => {});
    c.arquivo = arq.filename; c.mime = arq.mimetype;
  }
  if (capa && /^image\//.test(capa.mimetype)) {
    if (old?.capa) fs.rm(path.join(UP, old.capa), () => {});
    c.capa = capa.filename;
  } else if (arq && /^image\//.test(arq.mimetype)) c.capa = "";
  if (!c.arquivo) return res.status(400).json({ erro: "Escolha o vídeo ou a imagem do convite." });
  let sl = slugify(c.endereco) || (old?.endereco) || slugify((c.titulo || "").replace(/^(aniversario|aniversário|batizado|cha de bebe|chá de bebê|cha revelacao|chá revelação|casamento|noivado|formatura|festa)\s+(d[aeo]s?\s+)?/i, "")) || slugify(c.cliente);
  if (sl && !slugLivre(sl, id)) { if (slugify(c.endereco)) return res.status(400).json({ erro: `O endereço "${sl}" já está em uso. Escolha outro.` }); let n = 2; while (!slugLivre(sl + "-" + n, id)) n++; sl = sl + "-" + n; }
  c.endereco = sl || id;
  c.forcado = false;
  convites[id] = c; saveDb(); res.json({ id, ...c });
  if (arq && /^video\//.test(c.mime || "")) otimizar("conv", id); else if (arq || c.capaV !== CAPA_V) gerarCapa(id);
}
const ups = up.fields([{name:"arquivo", maxCount:1}, {name:"capa", maxCount:1}]);
app.post("/api/convites", need, ups, salvar);
app.put("/api/convites/:id", need, ups, salvar);
app.patch("/api/convites/:id/ativo", need, (req, res) => {
  const c = convites[req.params.id]; if (!c) return res.status(404).json({ erro: "Não encontrado" });
  c.ativo = !!req.body?.ativo; c.forcado = c.ativo && passou(c); saveDb(); res.json({ id: req.params.id, ...c });
});
app.delete("/api/convites/:id", need, (req, res) => {
  const c = convites[req.params.id]; if (!c) return res.json({ ok: true });
  if (c.arquivo) fs.rm(path.join(UP, c.arquivo), () => {});
  if (c.capa) fs.rm(path.join(UP, c.capa), () => {});
  delete convites[req.params.id]; delete presencas[req.params.id]; saveDb(); saveRsvp(); res.json({ ok: true });
});

// ---------- catálogo (portfólio) ----------
const CAT = path.join(DATA, "catalogo.json");
let catalogo = load(CAT, { config: {}, itens: {} });
const saveCat = () => save(CAT, catalogo);
const CAT_CAMPOS = ["titulo", "categoria", "preco", "descricao"];
const catLista = (todos) => Object.entries(catalogo.itens).map(([id, c]) => ({ id, ...c })).filter(c => todos || c.ativo !== false).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || (b.criado || 0) - (a.criado || 0));
app.get("/api/catalogo", need, (req, res) => res.json({ config: { ...catalogo.config, categorias: catalogo.config.categorias || CATS_PADRAO }, itens: catLista(true) }));
app.put("/api/catalogo-config", need, (req, res) => {
  const b = req.body || {}; catalogo.config = { capas: catalogo.config.capas || {}, categorias: catalogo.config.categorias, sepMM: catalogo.config.sepMM, juntaMM: catalogo.config.juntaMM, whats: String(b.whats || "").slice(0, 30), titulo: String(b.titulo || "").slice(0, 80), subtitulo: String(b.subtitulo || "").slice(0, 200), insta: String(b.insta || "").replace(/^@/, "").slice(0, 40) };
  saveCat(); res.json({ ...catalogo.config, categorias: catalogo.config.categorias || CATS_PADRAO });
});
const CATS_PADRAO = ["Infantil", "Chás", "15 anos", "Casamento", "Adulto"];
// junta Menina / Menino de volta em Infantil (pedido da Jéssica, 29/12/2026)
function juntaInfantil(){
  if (catalogo.config.juntaMM) return;
  catalogo.config.sepMM = catalogo.config.sepMM || 1;
  for (const it of Object.values(catalogo.itens)) if (it.categoria === "Menina" || it.categoria === "Menino") it.categoria = "Infantil";
  let l = (catalogo.config.categorias || CATS_PADRAO).filter(c => c !== "Menina" && c !== "Menino");
  if (!l.includes("Infantil")) l.unshift("Infantil");
  catalogo.config.categorias = l;
  const cp = catalogo.config.capas || (catalogo.config.capas = {}); for (const c of ["Menina", "Menino"]) if (cp[c]) { if (!cp.Infantil) cp.Infantil = cp[c]; else fs.rm(path.join(UP, cp[c]), () => {}); delete cp[c]; }
  catalogo.config.juntaMM = 1; saveCat();
}
// separação única dos temas infantis em Menina / Menino (pedido da Jéssica, 29/12/2026)
(function separaMeninoMenina(){
  if (catalogo.config.sepMM) return;
  const MENINA = ["977c4c4cf8","fec30b2422","2ce8f71b99","3d43f2e6b1","caa94542bd","fa7034f3c0","5683ec2717"], MENINO = ["51351c5a6d","fd1869cca6","548f67db4e","cd905b619d"];
  let mudou = 0;
  for (const [ids, cat] of [[MENINA, "Menina"], [MENINO, "Menino"]]) for (const id of ids) { const it = catalogo.itens[id]; if (it && it.categoria === "Infantil") { it.categoria = cat; mudou++; } }
  const l = [...(catalogo.config.categorias || CATS_PADRAO)];
  for (const c of ["Menino", "Menina"]) if (!l.includes(c)) l.splice(Math.max(l.indexOf("Infantil"), 0), 0, c);
  catalogo.config.categorias = l; catalogo.config.sepMM = mudou || 1; saveCat();
})();
juntaInfantil();
app.put("/api/catalogo-categorias", need, (req, res) => {
  const l = Array.isArray(req.body?.categorias) ? req.body.categorias : null; if (!l) return res.status(400).json({ erro: "Lista inválida" });
  const vistos = new Set(), lista = [];
  for (const x of l) { const n = String(x || "").replace(/\s+/g, " ").trim().slice(0, 40); const k = n.toLowerCase(); if (n && !vistos.has(k)) { vistos.add(k); lista.push(n); } }
  if (lista.length > 30) return res.status(400).json({ erro: "Máximo de 30 categorias" });
  catalogo.config.categorias = lista; saveCat(); res.json({ categorias: lista });
});
function salvaItem(req, res) {
  const id = req.params.id || crypto.randomBytes(5).toString("hex"), old = catalogo.itens[id];
  if (req.params.id && !old) return res.status(404).json({ erro: "Não encontrado" });
  const it = { ...(old || { criado: Date.now(), ativo: true, ordem: -Date.now() }), ...Object.fromEntries(CAT_CAMPOS.map(k => [k, String(req.body?.[k] ?? "").slice(0, 1000)])) };
  const arq = req.files?.arquivo?.[0];
  if (arq) { if (old?.arquivo) fs.rm(path.join(UP, old.arquivo), () => {}); it.arquivo = arq.filename; it.mime = arq.mimetype; }
  if (!it.arquivo) return res.status(400).json({ erro: "Escolha o vídeo ou a imagem do tema." });
  if (!it.titulo.trim()) return res.status(400).json({ erro: "Dê um nome para o tema." });
  catalogo.itens[id] = it; saveCat(); res.json({ id, ...it });
  if (arq && /^video\//.test(it.mime || "")) otimizar("cat", id); else if (arq || !it.capa) capaCat(id);
}
async function capaCat(id) {
  const it = catalogo.itens[id]; if (!it?.arquivo) return;
  const nome = crypto.randomBytes(10).toString("hex") + ".jpg", out = path.join(UP, nome), src = path.join(UP, it.arquivo);
  const args = /^video\//.test(it.mime || "") ? ["-y", "-v", "error", "-ss", "2", "-i", src, "-vf", "scale=540:-2", "-frames:v", "1", "-q:v", "4", out] : ["-y", "-v", "error", "-i", src, "-vf", "scale='min(540,iw)':-2", "-frames:v", "1", "-q:v", "4", out];
  if (await run("ffmpeg", args) === null || !fs.existsSync(out)) return;
  if (catalogo.itens[id] !== it) return fs.rm(out, () => {});
  if (it.capa) fs.rm(path.join(UP, it.capa), () => {});
  it.capa = nome; saveCat();
}
app.post("/api/catalogo", need, (req, res, next) => ups(req, res, e => e ? next(e) : salvaItem(req, res)));
app.put("/api/catalogo/:id", need, (req, res, next) => ups(req, res, e => e ? next(e) : salvaItem(req, res)));
app.patch("/api/catalogo/:id", need, (req, res) => {
  const it = catalogo.itens[req.params.id]; if (!it) return res.status(404).json({ erro: "Não encontrado" });
  if ("ativo" in (req.body || {})) it.ativo = !!req.body.ativo;
  if ("ordem" in (req.body || {})) it.ordem = Number(req.body.ordem) || 0;
  saveCat(); res.json({ id: req.params.id, ...it });
});
app.delete("/api/catalogo/:id", need, (req, res) => {
  const it = catalogo.itens[req.params.id]; if (it?.arquivo) fs.rm(path.join(UP, it.arquivo), () => {}); if (it?.capa) fs.rm(path.join(UP, it.capa), () => {});
  delete catalogo.itens[req.params.id]; saveCat(); res.json({ ok: true });
});
app.post("/api/catalogo-categoria", need, (req, res, next) => ups(req, res, e => {
  if (e) return next(e);
  const cat = String(req.body?.categoria || "").slice(0, 40); if (!cat) return res.status(400).json({ erro: "Categoria inválida" });
  const capas = catalogo.config.capas || (catalogo.config.capas = {});
  const arq = req.files?.arquivo?.[0];
  if (capas[cat]) fs.rm(path.join(UP, capas[cat]), () => {});
  if (arq && /^image\//.test(arq.mimetype)) capas[cat] = arq.filename; else { if (arq) fs.rm(arq.path, () => {}); delete capas[cat]; }
  saveCat(); res.json({ capas });
}));
app.get("/api/publico-catalogo", (req, res) => res.json({ config: { titulo: catalogo.config.titulo, subtitulo: catalogo.config.subtitulo, whats: catalogo.config.whats, insta: catalogo.config.insta, capas: catalogo.config.capas || {}, categorias: catalogo.config.categorias || CATS_PADRAO }, itens: catLista(false).map(({ criado, ...c }) => c), demo: (() => { const g = Object.values(convites).find(c => c.endereco === "gael" && c.arquivo); return g ? { arquivo: g.arquivo, mime: g.mime, capa: g.capa } : null; })() }));
function paginaCatalogo(req, res) {
  const base = "https://" + String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  const html = fs.readFileSync(path.join(__dirname, "public", "catalogo.html"), "utf8").replace(/{{BASE}}/g, base).replace(/{{URL}}/g, base + (req.path === "/" ? "/" : req.path));
  res.set("Cache-Control", "no-cache").type("html").send(html);
}
app.get("/catalogo", paginaCatalogo);

const PAD = path.join(DATA, "padrao.json");
app.get("/api/padrao", need, (req, res) => res.json(load(PAD, {})));
app.put("/api/padrao", need, (req, res) => { const b = req.body || {}; const v = {tema: b.tema && typeof b.tema === "object" ? b.tema : {}, c1: String(b.c1 || ""), c2: String(b.c2 || "")}; save(PAD, v); res.json(v); });


// ---------- confirmação de presença ----------
const rsvpTries = new Map();
app.post("/api/publico/:id/presenca", (req, res) => {
  const id = req.params.id, c = convites[id];
  if (!c || status(c) !== "on") return res.status(404).json({ erro: "Este convite não está disponível." });
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",")[0];
  const k = id + ip, t = rsvpTries.get(k) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 3600e3) { t.n = 0; t.at = Date.now(); }
  if (++t.n > 20) return res.status(429).json({ erro: "Muitas confirmações seguidas. Tente mais tarde." });
  rsvpTries.set(k, t);
  const nome = String(req.body?.nome || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const limpaNome = n => { n = String(n || "").replace(/\s+/g, " ").trim().slice(0, 80); return n === n.toLowerCase() || n === n.toUpperCase() ? n.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, e, l) => e + l.toUpperCase()).replace(/ (Da|De|Do|Das|Dos|E) /g, m => m.toLowerCase()) : n; };
  const acomp = (Array.isArray(req.body?.acompanhantes) ? req.body.acompanhantes : []).slice(0, 29).map(limpaNome);
  if (nome.length < 2) return res.status(400).json({ erro: "Escreva seu nome." });
  if (acomp.some(n => n.length < 2)) return res.status(400).json({ erro: "Escreva o nome de cada pessoa que vai com você." });
  const qtd = 1 + acomp.length;
  const lista = presencas[id] || (presencas[id] = []);
  const chave = nome.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const ja = lista.find(p => p.chave === chave);
  const tipos = Array.from({length: qtd}, (_, i) => (Array.isArray(req.body?.tipos) ? req.body.tipos[i] : "") === "c" ? "c" : "a");
  if (ja) { ja.qtd = qtd; ja.acompanhantes = acomp; ja.tipos = tipos; ja.em = Date.now(); } else lista.push({ nome: limpaNome(nome), chave, qtd, acompanhantes: acomp, tipos, em: Date.now() });
  saveRsvp(); res.json({ ok: true, atualizado: !!ja });
});

// ---------- área da mamãe ----------
// demonstração do controle de convidados (dados de exemplo, só na memória, voltam ao normal sozinhos)
const DEMO_CONV = { id: "demo", segredo: "exemplo", titulo: "Aniversário do Gael", tipo: "Aniversário", data: "", local: "" };
function demoReset(){ const h = Date.now(), m = 60000; presencas.demo = [
  ["Mariana Souza", ["Pedro Souza", "Lívia Souza"], "aac", 3], ["Carla Mendes", ["Rafael Mendes"], "aa", 18], ["Juliana Rocha", ["Theo Rocha", "Alice Rocha"], "acc", 42],
  ["Fernanda Lima", [], "a", 95], ["Beatriz Alves", ["Lucas Alves", "Helena Alves"], "aac", 180], ["Patrícia Gomes", ["Bruno Gomes"], "aa", 1500], ["Renata Dias", ["Miguel Dias"], "ac", 2900]
].map(([nome, acompanhantes, t, min]) => ({ nome, chave: "demo-" + nome, qtd: 1 + acompanhantes.length, acompanhantes, tipos: t.split(""), em: h - min * m })); }
demoReset(); setInterval(demoReset, 30 * 60000);
const mae = (req, res, next) => { if (req.params.id === "demo" && req.params.seg === "exemplo") { if ((presencas.demo || []).length > 60) demoReset(); req.conv = DEMO_CONV; return next(); } const c = convites[req.params.id]; if (!c || !c.segredo || req.params.seg !== c.segredo) return res.status(404).json({ erro: "Link inválido." }); req.conv = c; next(); };
app.get("/api/mamae/:id/:seg", mae, (req, res) => {
  const c = req.conv, l = (presencas[req.params.id] || []).slice().sort((a, b) => b.em - a.em);
  res.json({ titulo: c.titulo || c.tipo, tituloConvite: tituloConvite(c), tipo: c.tipo, data: c.data, local: c.local, arquivo: c.arquivo, mime: c.mime, lista: l.map(({ chave, ...p }) => p), ...resumo(req.params.id) });
});
const tiposOk = (t, n) => Array.from({length: n}, (_, i) => (Array.isArray(t) ? t[i] : "") === "c" ? "c" : "a");
const nomeOk = n => String(n || "").replace(/\s+/g, " ").trim().slice(0, 80);
app.post("/api/mamae/:id/:seg", mae, (req, res) => {
  const nome = nomeOk(req.body?.nome); if (nome.length < 2) return res.status(400).json({ erro: "Escreva o nome." });
  const acomp = (Array.isArray(req.body?.acompanhantes) ? req.body.acompanhantes : []).map(nomeOk).filter(n => n.length >= 2).slice(0, 29);
  const l = presencas[req.params.id] || (presencas[req.params.id] = []);
  l.push({ nome, chave: nome.toLowerCase() + ":" + Date.now(), qtd: 1 + acomp.length, acompanhantes: acomp, tipos: tiposOk(req.body?.tipos, 1 + acomp.length), em: Date.now(), manual: true }); saveRsvp(); res.json({ ok: true });
});
app.patch("/api/mamae/:id/:seg/:em", mae, (req, res) => {
  const p = (presencas[req.params.id] || []).find(x => String(x.em) === req.params.em); if (!p) return res.status(404).json({ erro: "Não encontrado." });
  const acomp = (Array.isArray(req.body?.acompanhantes) ? req.body.acompanhantes : []).map(nomeOk).filter(n => n.length >= 2).slice(0, 29);
  p.acompanhantes = acomp; p.qtd = 1 + acomp.length; p.tipos = tiposOk(req.body?.tipos, p.qtd); saveRsvp(); res.json({ ok: true });
});
app.delete("/api/mamae/:id/:seg/:em", mae, (req, res) => {
  presencas[req.params.id] = (presencas[req.params.id] || []).filter(p => String(p.em) !== req.params.em); saveRsvp(); res.json({ ok: true });
});
app.get("/api/convites/:id/presencas", need, (req, res) => res.json((presencas[req.params.id] || []).map(({ chave, ...p }) => p)));
app.get("/m/:id/:seg", (req, res) => res.sendFile(path.join(__dirname, "public", "mamae.html")));

// ---------- capa da prévia do WhatsApp (feita no servidor, no tamanho original) ----------
const CAPA_V = 4;
const run = (cmd, args, ms = 60000) => new Promise(ok => execFile(cmd, args, { timeout: ms }, (e, out) => ok(e ? null : String(out))));
const fila = []; let rodando = false;
function gerarCapa(id) { fila.push(id); if (!rodando) proxima(); }
// ---------- vídeo leve: converte para MP4 próprio para celular (abre muito mais rápido) ----------
const filaV = []; let rodandoV = false;
function otimizar(tipo, id) { if (!filaV.some(x => x[0] === tipo && x[1] === id)) filaV.push([tipo, id]); if (!rodandoV) proximaV(); }
async function proximaV() {
  rodandoV = true;
  while (filaV.length) {
    const [tipo, id] = filaV.shift(), obj = tipo === "conv" ? convites[id] : catalogo.itens[id];
    if (!obj?.arquivo || !/^video\//.test(obj.mime || "")) continue;
    const orig = obj.arquivo, src = path.join(UP, orig), nome = crypto.randomBytes(10).toString("hex") + ".mp4", out = path.join(UP, nome);
    const ok = await run("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", "scale='min(720,iw)':-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out], 900000);
    const atual = tipo === "conv" ? convites[id] : catalogo.itens[id];
    if (ok === null || !fs.existsSync(out) || atual !== obj || obj.arquivo !== orig) { fs.rm(out, () => {}); if (atual === obj) { obj.leve = true; tipo === "conv" ? saveDb() : saveCat(); } continue; }
    const tamOut = fs.statSync(out).size, tamIn = fs.statSync(src).size;
    if (tamOut < tamIn) { obj.arquivo = nome; obj.mime = "video/mp4"; fs.rm(src, () => {}); } else fs.rm(out, () => {});
    obj.leve = true; tipo === "conv" ? saveDb() : saveCat();
    if (tipo === "conv") gerarCapa(id); else capaCat(id);
  }
  rodandoV = false;
}
async function proxima() {
  rodando = true;
  while (fila.length) {
    const id = fila.shift(), c = convites[id]; if (!c?.arquivo) continue;
    const src = path.join(UP, c.arquivo), nome = crypto.randomBytes(10).toString("hex") + ".jpg", out = path.join(UP, nome);
    const vid = /^video\//.test(c.mime || "");
    const args = vid
      ? ["-y", "-v", "error", "-ss", "3", "-i", src, "-i", path.join(__dirname, "public", "play.png"), "-filter_complex", "[0:v]scale=720:-2[v];[v][1:v]overlay=(W-w)/2:(H-h)/2", "-frames:v", "1", "-q:v", "4", out]
      : ["-y", "-v", "error", "-i", src, "-vf", "scale='min(900,iw)':-2", "-frames:v", "1", "-q:v", "4", out];
    if (await run("ffmpeg", args) === null || !fs.existsSync(out)) continue;
    const dim = (await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", out]) || "").trim().split(",");
    if (convites[id] !== c) { fs.rm(out, () => {}); continue; }
    if (c.capa && c.capa !== nome) fs.rm(path.join(UP, c.capa), () => {});
    c.capa = nome; c.capaW = +dim[0] || 720; c.capaH = +dim[1] || 1280; c.capaV = CAPA_V; saveDb();
  }
  rodando = false;
}
setTimeout(() => { Object.entries(convites).forEach(([id, c]) => { if (c.arquivo && /^video\//.test(c.mime || "") && !c.leve) otimizar("conv", id); else if (c.arquivo && c.capaV !== CAPA_V) gerarCapa(id); }); Object.entries(catalogo.itens).forEach(([id, it]) => { if (it.arquivo && /^video\//.test(it.mime || "") && !it.leve) otimizar("cat", id); else if (it.arquivo && !it.capa) capaCat(id); }); }, 2000);

// ---------- convidado ----------
const parseD = s => { const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(s || ""); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] + 3, +m[5]) : null; }; // horário de Brasília (UTC-3)
const passou = c => { const d = parseD(c.data); return !!d && Date.now() > d + 24 * 3600e3; };
const status = c => c.ativo === false ? "off" : (passou(c) && !c.forcado ? "fim" : "on");

app.get("/api/publico/:id", (req, res) => {
  const c = convites[req.params.id]; if (!c) return res.status(404).json({ erro: "nao" });
  const st = status(c);
  if (st !== "on") return res.json({ status: st });
  const { cliente, telCliente, criado, segredo, ...pub } = c;
  res.json({ status: st, ...pub });
});

const tituloConvite = c => {
  const t = (c.titulo || c.tipo || "").trim(); if (!t) return "Convite";
  if (/^convite/i.test(t)) return t;
  const p = t.split(" ")[0].toLowerCase();
  const fem = ["festa", "formatura", "comemoração", "celebração", "inauguração", "despedida", "confraternização", "primeira", "renovação"];
  const art = /^\d/.test(t) ? "de" : fem.includes(p) ? "da" : "do";
  return `Convite ${art} ${t[0].toLowerCase() === t[0] ? t : t[0] + t.slice(1)}`;
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const guestHtml = fs.readFileSync(path.join(__dirname, "public", "convite.html"), "utf8");
app.get("/c/:id", (req, res) => paginaConvite(req, res, req.params.id));
function paginaConvite(req, res, id) {
  const c = convites[id];
  const t = c && status(c) === "on" ? tituloConvite(c) : "Convite";
  const on = c && status(c) === "on";
  const base = (req.headers["x-forwarded-proto"] || req.protocol) + "://" + req.headers.host;
  const pic = on ? (c.capa || (/^image\//.test(c.mime || "") ? c.arquivo : "")) : "";
  const vid = on && /^video\//.test(c.mime || "") ? `<meta property="og:video" content="${esc(base + "/media/" + c.arquivo)}"><meta property="og:video:secure_url" content="${esc(base + "/media/" + c.arquivo)}"><meta property="og:video:type" content="${esc(c.mime)}"><meta property="og:video:width" content="720"><meta property="og:video:height" content="1280">` : "";
  const img = vid + (pic ? `<meta property="og:image" content="${esc(base + "/media/" + pic)}"><meta property="og:image:width" content="${c.capaW || 720}"><meta property="og:image:height" content="${c.capaH || 1280}"><meta property="og:image:type" content="image/jpeg"><meta name="twitter:card" content="summary_large_image">` : "");
  const desc = "Convite especial · Toque para abrir";
  res.type("html").send(guestHtml.replace(/{{TITULO}}/g, esc(t)).replace(/{{DESC}}/g, esc(desc)).replace("{{URL}}", esc(base + req.originalUrl)).replace("{{OGIMG}}", img).replace("{{ID}}", esc(id)));
}
app.get(["/", "/painel"], (req, res) => {
  const sub = String(req.headers.host || "").split(":")[0].toLowerCase().split(".")[0];
  const achou = req.path === "/" && sub && !RESERVADOS.includes(sub) && bySlug(sub);
  if (achou) return paginaConvite(req, res, achou[0]);
  if (req.path === "/" && sub === "catalogo") return paginaCatalogo(req, res);
  res.sendFile(path.join(__dirname, "public", "painel.html"));
});
app.get("/saude", (req, res) => res.send("ok"));
app.use((err, req, res, next) => {
  if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ erro: "Arquivo grande demais (máx. 300 MB)." });
  console.error(err); res.status(500).json({ erro: "Erro no servidor" });
});
app.listen(PORT, () => console.log("Convites no ar na porta " + PORT));
