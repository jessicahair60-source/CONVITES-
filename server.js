// Convites Jéssica Faria — servidor
const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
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
const saveRsvp = () => save(RSVP, presencas);
const token = () => crypto.randomBytes(9).toString("base64url");
let mud = false; for (const c of Object.values(convites)) if (!c.segredo) { c.segredo = token(); mud = true; } if (mud) save(DB, convites);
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
app.use(express.json({ limit: "1mb" }));
app.use("/media", express.static(UP, { maxAge: "30d", acceptRanges: true }));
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
app.get("/api/me", (req, res) => res.json({ logado: logged(req), temSenha: !!auth.hash }));
app.post("/api/logout", (req, res) => { res.setHeader("Set-Cookie", "sess=; Path=/; Max-Age=0"); res.json({ ok: true }); });

const CAMPOS = ["cliente", "telCliente", "tipo", "data", "titulo", "slug", "local", "mapa", "whats", "mensagem", "corConfirmar", "corLocal", "tema"];
const limpa = b => Object.fromEntries(CAMPOS.map(k => [k, String(b?.[k] ?? "").slice(0, 2000)]));
const isCor = c => /^#[0-9a-f]{6}$/i.test(c);

// ---------- subdomínio da cliente (ex.: helena.convitedafesta.com.br) ----------
const DOMINIO = (process.env.DOMINIO_CONVITES || "convitedafesta.com.br").toLowerCase();
const RESERVADOS = new Set(["www", "painel", "api", "admin", "app", "convite", "convites", "media", "static", "m", "c", "saude", "login", "mail", "email", "ftp", "ns1", "ns2"]);
const slugify = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const idDoSlug = slug => Object.keys(convites).find(id => convites[id].slug === slug);
app.use((req, res, next) => {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (!host.endsWith("." + DOMINIO)) return next();
  const sub = host.slice(0, -(DOMINIO.length + 1));
  if (!sub || sub.includes(".") || RESERVADOS.has(sub)) return next();
  // no subdomínio da cliente só existe o convite dela: nada de painel/login
  const id = idDoSlug(sub);
  const p = req.path;
  if (p === "/" || p === "/index.html") req.url = "/c/" + (id || "__nao__");
  else if (p === "/api/publico") req.url = "/api/publico/" + (id || "__nao__");
  else if (p === "/api/publico/presenca") req.url = "/api/publico/" + (id || "__nao__") + "/presenca";
  else if (p.startsWith("/media/") || p.startsWith("/static/") || p === "/saude") return next();
  else return res.status(404).type("html").send("<!doctype html><meta charset=utf-8><title>Convite</title><p style='font-family:sans-serif;text-align:center;margin-top:20vh'>Convite não encontrado.</p>");
  next();
});

const resumo = id => { const l = presencas[id] || []; return { confirmacoes: l.length, pessoas: l.reduce((a, p) => a + p.qtd, 0) }; };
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
  c.slug = slugify(c.slug);
  if (!c.slug) { // sem nome no link: sugere a partir do título (ex.: "Batizado da Helena" -> helena)
    const t = slugify(c.titulo).split("-").filter(w => !["batizado", "aniversario", "cha", "de", "da", "do", "das", "dos", "casamento", "noivado", "formatura", "bebe", "revelacao", "anos", "outro"].includes(w));
    c.slug = t.join("-") || slugify(String(c.cliente || "").split(" ")[0]);
  }
  if (c.slug && RESERVADOS.has(c.slug)) return res.status(400).json({ erro: "Esse nome no link não pode ser usado. Escolha outro." });
  if (c.slug) { const dono = idDoSlug(c.slug); if (dono && dono !== id) return res.status(400).json({ erro: `O nome "${c.slug}" no link já está em uso em outro convite. Escolha outro, ex.: ${c.slug}2.` }); }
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
  c.forcado = false;
  convites[id] = c; saveDb(); res.json({ id, ...c });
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
  const qtd = Math.round(Number(req.body?.qtd));
  if (nome.length < 2) return res.status(400).json({ erro: "Escreva seu nome." });
  if (!(qtd >= 1 && qtd <= 30)) return res.status(400).json({ erro: "Quantas pessoas vão? (de 1 a 30)" });
  const lista = presencas[id] || (presencas[id] = []);
  const chave = nome.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const ja = lista.find(p => p.chave === chave);
  const bonito = nome === nome.toLowerCase() || nome === nome.toUpperCase() ? nome.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, e, l) => e + l.toUpperCase()).replace(/ (Da|De|Do|Das|Dos|E) /g, m => m.toLowerCase()) : nome;
  if (ja) { ja.qtd = qtd; ja.em = Date.now(); } else lista.push({ nome: bonito, chave, qtd, em: Date.now() });
  saveRsvp(); res.json({ ok: true, atualizado: !!ja });
});

// ---------- área da mamãe ----------
const mae = (req, res, next) => { const c = convites[req.params.id]; if (!c || !c.segredo || req.params.seg !== c.segredo) return res.status(404).json({ erro: "Link inválido." }); req.conv = c; next(); };
app.get("/api/mamae/:id/:seg", mae, (req, res) => {
  const c = req.conv, l = (presencas[req.params.id] || []).slice().sort((a, b) => b.em - a.em);
  res.json({ titulo: c.titulo || c.tipo, tipo: c.tipo, data: c.data, local: c.local, lista: l.map(({ chave, ...p }) => p), ...resumo(req.params.id) });
});
app.delete("/api/mamae/:id/:seg/:em", mae, (req, res) => {
  presencas[req.params.id] = (presencas[req.params.id] || []).filter(p => String(p.em) !== req.params.em); saveRsvp(); res.json({ ok: true });
});
app.get("/api/convites/:id/presencas", need, (req, res) => res.json((presencas[req.params.id] || []).map(({ chave, ...p }) => p)));
app.get("/m/:id/:seg", (req, res) => res.sendFile(path.join(__dirname, "public", "mamae.html")));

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

const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const guestHtml = fs.readFileSync(path.join(__dirname, "public", "convite.html"), "utf8");
app.get("/c/:id", (req, res) => {
  const c = convites[req.params.id];
  const t = c && status(c) === "on" ? (c.titulo || c.tipo || "Convite") : "Convite";
  const on = c && status(c) === "on";
  const base = (req.headers["x-forwarded-proto"] || req.protocol) + "://" + req.headers.host;
  const pic = on ? (c.capa || (/^image\//.test(c.mime || "") ? c.arquivo : "")) : "";
  const img = pic ? `<meta property="og:image" content="${esc(base + "/media/" + pic)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">` : "";
  let desc = "Toque para abrir o seu convite";
  const d = on && /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(c.data || "");
  if (d) { const dt = new Date(Date.UTC(+d[1], d[2] - 1, +d[3], 12)); const dia = dt.toLocaleDateString("pt-BR", {weekday:"long", day:"numeric", month:"long", timeZone:"UTC"}); desc = `${dia[0].toUpperCase() + dia.slice(1)} às ${+d[4]}h${d[5] !== "00" ? d[5] : ""} · Toque para abrir o seu convite`; }
  res.type("html").send(guestHtml.replace(/{{TITULO}}/g, esc(t)).replace("{{DESC}}", esc(desc)).replace("{{URL}}", esc(base + req.originalUrl)).replace("{{OGIMG}}", img));
});
app.get(["/", "/painel"], (req, res) => res.sendFile(path.join(__dirname, "public", "painel.html")));
app.get("/saude", (req, res) => res.send("ok"));
app.use((err, req, res, next) => {
  if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ erro: "Arquivo grande demais (máx. 300 MB)." });
  console.error(err); res.status(500).json({ erro: "Erro no servidor" });
});
app.listen(PORT, () => console.log("Convites no ar na porta " + PORT));
