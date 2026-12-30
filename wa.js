// Atendimento no WhatsApp (CRM) — conversa pelo Evolution API
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ETAPAS = ["Novo", "Orçamento", "Pagamento", "Produção", "Entregue"];
const RESPOSTAS_PADRAO = [
  { titulo: "Boas-vindas", texto: "Olá! Que bom ter você aqui. Me conta: qual é a festa, o nome e a idade do aniversariante e a data?" },
  { titulo: "Dados da festa", texto: "Para montar o seu convite, me envie: nome, idade (se for aniversário), data, horário, endereço e uma observação, se tiver." },
  { titulo: "Pagamento", texto: "Assim que o pagamento for confirmado, eu já começo a produção do seu convite." },
  { titulo: "Convite pronto", texto: "Seu convite está pronto! Vou te mandar o link para enviar aos convidados e o link do controle de convidados." }
];
const MAX_MSGS = 400;

module.exports = function wa({ app, DATA, UP, need, save, load, express }) {
  const CFG = path.join(DATA, "wa-config.json");
  const DBF = path.join(DATA, "wa.json");
  const MID = path.join(UP, "wa");
  fs.mkdirSync(MID, { recursive: true });
  let cfg = load(CFG, {});
  if (!cfg.token) { cfg.token = crypto.randomBytes(18).toString("base64url"); save(CFG, cfg); }
  if (!cfg.respostas) cfg.respostas = RESPOSTAS_PADRAO;
  let db = load(DBF, { chats: {} });
  let versao = Date.now();
  let gravar = null;
  const saveDb = () => { versao = Date.now(); clearTimeout(gravar); gravar = setTimeout(() => save(DBF, db), 400); };
  const saveCfg = () => save(CFG, cfg);

  const base = () => String(cfg.url || "").replace(/\/+$/, "");
  const inst = () => cfg.instancia || "convites";
  async function evo(metodo, caminho, corpo) {
    if (!base() || !cfg.apikey) throw new Error("Conecte o WhatsApp primeiro");
    const r = await fetch(base() + caminho, { method: metodo, headers: { "Content-Type": "application/json", apikey: cfg.apikey }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(20000) });
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { j = { texto: t }; }
    if (!r.ok) { const m = j?.response?.message || j?.message || j?.error || t; const e = new Error(Array.isArray(m) ? m.join(" ") : String(m).slice(0, 200)); e.status = r.status; throw e; }
    return j;
  }

  // ---------- helpers ----------
  const numeroDe = jid => String(jid || "").split("@")[0].split(":")[0];
  const chatPublico = c => { const { msgs, ...r } = c; return { ...r, ultimaMsg: msgs.length ? msgs[msgs.length - 1] : null }; };
  function chatDe(jid, nome) {
    let c = db.chats[jid];
    if (!c) c = db.chats[jid] = { jid, numero: numeroDe(jid), nome: nome || "", etapa: "Novo", tema: "", dataFesta: "", valor: "", obs: "", naoLidas: 0, criado: Date.now(), atualizado: Date.now(), msgs: [] };
    if (nome && !c.nomeEditado) c.nome = nome;
    return c;
  }
  function conteudo(m) {
    const msg = m.message || {};
    const k = Object.keys(msg).find(x => !/^(messageContextInfo|senderKeyDistributionMessage)$/.test(x)) || m.messageType || "";
    const v = msg[k] || {};
    const txt = msg.conversation || msg.extendedTextMessage?.text || v.caption || v.text || "";
    const tipos = { imageMessage: "imagem", videoMessage: "video", audioMessage: "audio", documentMessage: "documento", documentWithCaptionMessage: "documento", stickerMessage: "figurinha", locationMessage: "local", contactMessage: "contato", reactionMessage: "reacao" };
    const tipo = tipos[k] || "texto";
    const extra = {};
    if (tipo === "documento") extra.arquivo = v.fileName || msg.documentWithCaptionMessage?.message?.documentMessage?.fileName || "";
    if (tipo === "reacao") return { tipo, texto: v.text || "", alvo: v.key?.id };
    if (tipo === "local") extra.texto = `Localização: https://maps.google.com/?q=${v.degreesLatitude},${v.degreesLongitude}`;
    return { tipo, texto: extra.texto || txt, ...extra };
  }
  function temaDoCatalogo(c, texto) {
    const m = /quero este modelo:\s*"([^"]+)"(?:\s*\(([^)]+)\))?/i.exec(texto || "");
    if (m && !c.tema) { c.tema = m[1] + (m[2] ? " · " + m[2] : ""); }
  }
  function guardaMsg(c, m) {
    if (c.msgs.some(x => x.id === m.id)) return false;
    c.msgs.push(m); if (c.msgs.length > MAX_MSGS) c.msgs.splice(0, c.msgs.length - MAX_MSGS);
    c.atualizado = Math.max(c.atualizado || 0, m.em);
    return true;
  }

  // ---------- webhook (o Evolution chama aqui) ----------
  app.post("/api/wa/webhook/:tk", express.json({ limit: "25mb" }), (req, res) => {
    res.json({ ok: true });
    if (req.params.tk !== cfg.token) return;
    const b = req.body || {}; const ev = String(b.event || "").toLowerCase().replace(/_/g, ".");
    try {
      if (ev === "connection.update") { cfg.estado = b.data?.state || cfg.estado; saveCfg(); versao = Date.now(); return; }
      if (ev === "messages.update") {
        for (const u of [].concat(b.data || [])) { const c = db.chats[u.remoteJid || u.key?.remoteJid]; const m = c?.msgs.find(x => x.id === (u.keyId || u.key?.id)); if (m && u.status) { m.status = String(u.status).toLowerCase(); saveDb(); } }
        return;
      }
      if (ev !== "messages.upsert" && ev !== "send.message") return;
      for (const m of [].concat(b.data || [])) {
        const jid = m.key?.remoteJid || "";
        if (!jid || /@g\.us$|@broadcast$|@newsletter$/.test(jid) || jid === "status@broadcast") continue;
        const fromMe = !!m.key?.fromMe;
        const c = chatDe(jid, fromMe ? "" : m.pushName);
        const ct = conteudo(m);
        if (ct.tipo === "reacao") { const alvo = c.msgs.find(x => x.id === ct.alvo); if (alvo) { alvo.reacao = ct.texto; saveDb(); } continue; }
        const em = (Number(m.messageTimestamp) || Date.now() / 1000) * (String(m.messageTimestamp || "").length > 11 ? 1 : 1000);
        const nova = { id: m.key?.id || crypto.randomUUID(), de: fromMe ? "eu" : "ela", em: Math.round(em), ...ct };
        if (guardaMsg(c, nova)) {
          if (!fromMe) { c.naoLidas = (c.naoLidas || 0) + 1; temaDoCatalogo(c, ct.texto); }
          saveDb();
        }
      }
    } catch (e) { console.error("webhook wa:", e.message); }
  });

  // ---------- configuração e conexão ----------
  app.get("/api/wa/config", need, (req, res) => res.json({ url: cfg.url || "", instancia: inst(), temChave: !!cfg.apikey, estado: cfg.estado || "", respostas: cfg.respostas, etapas: ETAPAS, numero: cfg.numero || "" }));
  app.put("/api/wa/config", need, express.json(), (req, res) => {
    const b = req.body || {};
    if (b.url !== undefined) { const u = String(b.url).trim().replace(/\/+$/, ""); if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return res.status(400).json({ erro: "Endereço do Evolution inválido" }); cfg.url = u; }
    if (b.apikey) cfg.apikey = String(b.apikey).trim().slice(0, 200);
    if (b.instancia) cfg.instancia = String(b.instancia).trim().replace(/[^\w-]/g, "").slice(0, 40) || "convites";
    if (Array.isArray(b.respostas)) cfg.respostas = b.respostas.map(r => ({ titulo: String(r.titulo || "").trim().slice(0, 40), texto: String(r.texto || "").trim().slice(0, 1500) })).filter(r => r.titulo && r.texto).slice(0, 30);
    saveCfg(); res.json({ ok: true });
  });
  const urlWebhook = req => `https://${String(req.headers["x-forwarded-host"] || req.headers.host).split(",")[0].trim()}/api/wa/webhook/${cfg.token}`;
  async function ligaWebhook(req) {
    const corpo = { enabled: true, url: urlWebhook(req), webhookByEvents: false, webhookBase64: false, events: ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "SEND_MESSAGE", "CONNECTION_UPDATE"] };
    try { await evo("POST", `/webhook/set/${inst()}`, { webhook: corpo }); } catch { await evo("POST", `/webhook/set/${inst()}`, corpo); }
  }
  app.post("/api/wa/conectar", need, async (req, res) => {
    try {
      let existe = false;
      try { const l = await evo("GET", `/instance/fetchInstances?instanceName=${encodeURIComponent(inst())}`); existe = [].concat(l || []).some(i => (i.name || i.instance?.instanceName || i.instanceName) === inst()); } catch {}
      if (!existe) {
        try { await evo("POST", "/instance/create", { instanceName: inst(), qrcode: true, integration: "WHATSAPP-BAILEYS" }); }
        catch (e) { if (!/already|in use|existe/i.test(e.message)) throw e; }
      }
      await ligaWebhook(req);
      const st = await evo("GET", `/instance/connectionState/${inst()}`).catch(() => ({}));
      const estado = st?.instance?.state || st?.state || "";
      cfg.estado = estado; saveCfg();
      if (estado === "open") return res.json({ estado });
      const q = await evo("GET", `/instance/connect/${inst()}`);
      res.json({ estado: estado || "connecting", qr: q.base64 || (q.qrcode && q.qrcode.base64) || "", codigo: q.pairingCode || "" });
    } catch (e) { res.status(502).json({ erro: "Não consegui falar com o Evolution: " + e.message }); }
  });
  app.get("/api/wa/estado", need, async (req, res) => {
    try { const st = await evo("GET", `/instance/connectionState/${inst()}`); cfg.estado = st?.instance?.state || st?.state || ""; saveCfg(); res.json({ estado: cfg.estado }); }
    catch (e) { res.json({ estado: cfg.estado || "", erro: e.message }); }
  });
  app.post("/api/wa/desconectar", need, async (req, res) => {
    try { await evo("DELETE", `/instance/logout/${inst()}`); } catch {}
    cfg.estado = "close"; saveCfg(); res.json({ ok: true });
  });

  // ---------- conversas ----------
  app.get("/api/wa/chats", need, (req, res) => {
    const desde = Number(req.query.desde) || 0;
    if (desde && desde >= versao) return res.json({ versao, mudou: false });
    const l = Object.values(db.chats).sort((a, b) => (b.atualizado || 0) - (a.atualizado || 0)).map(chatPublico);
    res.json({ versao, mudou: true, chats: l, estado: cfg.estado || "" });
  });
  app.get("/api/wa/chats/:jid", need, (req, res) => {
    const c = db.chats[req.params.jid]; if (!c) return res.status(404).json({ erro: "Conversa não encontrada" });
    res.json({ ...chatPublico(c), msgs: c.msgs, versao });
  });
  app.post("/api/wa/chats/:jid/lido", need, (req, res) => {
    const c = db.chats[req.params.jid]; if (!c) return res.status(404).json({ erro: "Conversa não encontrada" });
    if (c.naoLidas) { c.naoLidas = 0; saveDb(); }
    const ult = [...c.msgs].reverse().find(m => m.de === "ela");
    if (ult && cfg.apikey) evo("POST", `/chat/markMessageAsRead/${inst()}`, { readMessages: [{ remoteJid: c.jid, fromMe: false, id: ult.id }] }).catch(() => {});
    res.json({ ok: true });
  });
  app.patch("/api/wa/chats/:jid", need, express.json(), (req, res) => {
    const c = db.chats[req.params.jid]; if (!c) return res.status(404).json({ erro: "Conversa não encontrada" });
    const b = req.body || {};
    if (b.etapa !== undefined) { if (!ETAPAS.includes(b.etapa)) return res.status(400).json({ erro: "Etapa inválida" }); c.etapa = b.etapa; }
    if (b.nome !== undefined) { c.nome = String(b.nome).trim().slice(0, 80); c.nomeEditado = true; }
    for (const k of ["tema", "dataFesta", "valor", "obs"]) if (b[k] !== undefined) c[k] = String(b[k]).slice(0, k === "obs" ? 2000 : 120);
    if (b.conviteId !== undefined) c.conviteId = String(b.conviteId).slice(0, 40);
    saveDb(); res.json(chatPublico(c));
  });
  app.post("/api/wa/chats/:jid/enviar", need, express.json(), async (req, res) => {
    const c = db.chats[req.params.jid]; if (!c) return res.status(404).json({ erro: "Conversa não encontrada" });
    const texto = String(req.body?.texto || "").trim().slice(0, 4000); if (!texto) return res.status(400).json({ erro: "Escreva a mensagem" });
    try {
      const r = await evo("POST", `/message/sendText/${inst()}`, { number: c.numero, text: texto });
      const m = { id: r?.key?.id || crypto.randomUUID(), de: "eu", em: Date.now(), tipo: "texto", texto, status: "enviada" };
      guardaMsg(c, m); c.naoLidas = 0; saveDb(); res.json(m);
    } catch (e) { res.status(502).json({ erro: "Não foi enviada: " + e.message }); }
  });
  app.post("/api/wa/novo", need, express.json(), (req, res) => {
    let n = String(req.body?.numero || "").replace(/\D/g, ""); if (n.length === 10 || n.length === 11) n = "55" + n;
    if (n.length < 12 || n.length > 13) return res.status(400).json({ erro: "Número inválido. Use DDD + número." });
    const c = chatDe(n + "@s.whatsapp.net", String(req.body?.nome || "").trim().slice(0, 80));
    if (req.body?.nome) c.nomeEditado = true;
    saveDb(); res.json(chatPublico(c));
  });
  app.delete("/api/wa/chats/:jid", need, (req, res) => { delete db.chats[req.params.jid]; saveDb(); res.json({ ok: true }); });

  // mídia (imagem, áudio, vídeo, documento): baixa do Evolution só quando abrir
  app.get("/api/wa/midia/:jid/:id", need, async (req, res) => {
    const c = db.chats[req.params.jid]; const m = c?.msgs.find(x => x.id === req.params.id);
    if (!m) return res.status(404).end();
    if (m.midia && fs.existsSync(path.join(MID, m.midia))) return res.sendFile(path.join(MID, m.midia), { headers: { "Cache-Control": "private, max-age=31536000" } });
    try {
      const r = await evo("POST", `/chat/getBase64FromMediaMessage/${inst()}`, { message: { key: { id: m.id, remoteJid: c.jid, fromMe: m.de === "eu" } }, convertToMp4: m.tipo === "audio" ? false : undefined });
      const mt = String(r.mimetype || "application/octet-stream").split(";")[0];
      const ext = (mt.split("/")[1] || "bin").replace(/[^\w]/g, "").slice(0, 6);
      const nome = crypto.createHash("sha1").update(c.jid + m.id).digest("hex").slice(0, 20) + "." + ext;
      fs.writeFileSync(path.join(MID, nome), Buffer.from(r.base64 || "", "base64"));
      m.midia = nome; m.mime = mt; saveDb();
      res.sendFile(path.join(MID, nome));
    } catch (e) { res.status(502).json({ erro: e.message }); }
  });

  return { ETAPAS };
};
