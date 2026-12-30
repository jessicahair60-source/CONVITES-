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

  // ---------- API oficial (Meta / WhatsApp Cloud API) ----------
  const GRAPH = process.env.WA_GRAPH || "https://graph.facebook.com/v21.0";
  const oficial = () => (cfg.provedor || "oficial") === "oficial";
  if (!cfg.verify) { cfg.verify = crypto.randomBytes(12).toString("hex"); save(CFG, cfg); }
  async function meta(metodo, caminho, corpo, cru) {
    if (!cfg.pnid || !cfg.metaToken) throw new Error("Conecte o WhatsApp primeiro");
    const r = await fetch(caminho.startsWith("http") ? caminho : GRAPH + caminho, { method: metodo, headers: { Authorization: "Bearer " + cfg.metaToken, ...(corpo ? { "Content-Type": "application/json" } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(25000) });
    if (cru && r.ok) return r;
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
    if (!r.ok) { const er = j.error || {}; const cod = er.code; let m = er.error_user_msg || er.message || t.slice(0, 200);
      if (cod === 131047 || /re-engagement|24 hours/i.test(m)) m = "Passaram mais de 24 horas desde a última mensagem da cliente. O WhatsApp oficial só deixa mandar um modelo de mensagem aprovado (ou espere ela escrever de novo).";
      else if (cod === 190) m = "O token da Meta venceu ou está errado. Gere um token permanente e cole de novo em Conexão.";
      const e = new Error(m); e.status = r.status; throw e; }
    return j;
  }
  async function enviarTexto(c, texto) {
    if (oficial()) { const j = await meta("POST", `/${cfg.pnid}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: c.numero, type: "text", text: { preview_url: true, body: texto } }); return { id: j.messages?.[0]?.id, waId: j.contacts?.[0]?.wa_id }; }
    const r = await evo("POST", `/message/sendText/${inst()}`, { number: c.numero, text: texto }); return { id: r?.key?.id };
  }
  function marcarLido(c, id) {
    if (oficial()) return meta("POST", `/${cfg.pnid}/messages`, { messaging_product: "whatsapp", status: "read", message_id: id });
    return evo("POST", `/chat/markMessageAsRead/${inst()}`, { readMessages: [{ remoteJid: c.jid, fromMe: false, id }] });
  }
  async function baixarMidia(c, m) {
    if (oficial()) {
      if (!m.mediaId) throw new Error("Mídia indisponível");
      const info = await meta("GET", `/${m.mediaId}`);
      const r = await meta("GET", info.url, null, true);
      return { mime: info.mime_type || r.headers.get("content-type") || "application/octet-stream", buf: Buffer.from(await r.arrayBuffer()) };
    }
    const r = await evo("POST", `/chat/getBase64FromMediaMessage/${inst()}`, { message: { key: { id: m.id, remoteJid: c.jid, fromMe: m.de === "eu" } } });
    return { mime: r.mimetype || "application/octet-stream", buf: Buffer.from(r.base64 || "", "base64") };
  }
  const conectado = () => oficial() ? !!(cfg.pnid && cfg.metaToken) : !!(cfg.url && cfg.apikey);

  // ---------- helpers ----------
  const numeroDe = jid => String(jid || "").split("@")[0].split(":")[0];
  const chatPublico = c => { const { msgs, ...r } = c; const ud = r.ultimaDela || [...msgs].reverse().find(m => m.de === "ela")?.em || 0; return { ...r, ultimaMsg: msgs.length ? msgs[msgs.length - 1] : null, janela: oficial() ? ud && Date.now() - ud < 864e5 - 60000 : true }; };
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

  // ---------- webhook da Meta (API oficial) ----------
  app.get("/api/wa/meta/:tk", (req, res) => {
    if (req.params.tk === cfg.token && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === cfg.verify) return res.type("text").send(String(req.query["hub.challenge"] || ""));
    res.sendStatus(403);
  });
  app.post("/api/wa/meta/:tk", express.json({ limit: "5mb", verify: (req, res, buf) => { req.cru = buf; } }), (req, res) => {
    if (req.params.tk !== cfg.token) return res.sendStatus(403);
    if (cfg.appSecret) {
      const sig = String(req.headers["x-hub-signature-256"] || ""), esp = "sha256=" + crypto.createHmac("sha256", cfg.appSecret).update(req.cru || "").digest("hex");
      if (sig.length !== esp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esp))) return res.sendStatus(403);
    }
    res.sendStatus(200);
    try {
      for (const en of [].concat(req.body?.entry || [])) for (const ch of [].concat(en.changes || [])) {
        const v = ch.value || {};
        if (v.metadata?.display_phone_number && cfg.numero !== v.metadata.display_phone_number) { cfg.numero = v.metadata.display_phone_number; saveCfg(); }
        const nomes = Object.fromEntries([].concat(v.contacts || []).map(k => [k.wa_id, k.profile?.name || ""]));
        for (const st of [].concat(v.statuses || [])) { const c = db.chats[st.recipient_id + "@s.whatsapp.net"]; const m = c?.msgs.find(x => x.id === st.id); if (m) { m.status = st.status === "read" ? "lida" : st.status === "delivered" ? "entregue" : st.status === "failed" ? "falhou" : st.status; if (st.status === "failed") m.erro = st.errors?.[0]?.title || "Não entregue"; saveDb(); } }
        for (const mg of [].concat(v.messages || [])) {
          const c = chatDe(mg.from + "@s.whatsapp.net", nomes[mg.from]);
          const t = mg.type; const o = mg[t] || {};
          if (t === "reaction") { const alvo = c.msgs.find(x => x.id === o.message_id); if (alvo) { alvo.reacao = o.emoji || ""; saveDb(); } continue; }
          const tipos = { image: "imagem", video: "video", audio: "audio", document: "documento", sticker: "figurinha", location: "local", contacts: "contato" };
          let texto = t === "text" ? o.body : t === "button" ? o.text : t === "interactive" ? (o.button_reply?.title || o.list_reply?.title || "") : (o.caption || "");
          if (t === "location") texto = `Localização: https://maps.google.com/?q=${o.latitude},${o.longitude}`;
          if (t === "contacts") texto = [].concat(mg.contacts || []).map(k => (k.name?.formatted_name || "") + " " + (k.phones?.[0]?.phone || "")).join(", ");
          if (t === "unsupported" || t === "unknown") texto = "(mensagem que o WhatsApp não mostra aqui)";
          const nova = { id: mg.id, de: "ela", em: (Number(mg.timestamp) || Date.now() / 1000) * 1000, tipo: tipos[t] || "texto", texto: texto || "" };
          if (o.id && tipos[t]) { nova.mediaId = o.id; if (o.mime_type) nova.mime = o.mime_type; }
          if (t === "document") nova.arquivo = o.filename || "";
          if (guardaMsg(c, nova)) { c.naoLidas = (c.naoLidas || 0) + 1; c.ultimaDela = nova.em; temaDoCatalogo(c, nova.texto); saveDb(); }
        }
      }
    } catch (e) { console.error("webhook meta:", e.message); }
  });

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
          if (!fromMe) { c.naoLidas = (c.naoLidas || 0) + 1; c.ultimaDela = nova.em; temaDoCatalogo(c, ct.texto); }
          saveDb();
        }
      }
    } catch (e) { console.error("webhook wa:", e.message); }
  });

  // ---------- configuração e conexão ----------
  const webhookMeta = req => `https://${String(req.headers["x-forwarded-host"] || req.headers.host).split(",")[0].trim()}/api/wa/meta/${cfg.token}`;
  app.get("/api/wa/config", need, (req, res) => res.json({ provedor: cfg.provedor || "oficial", conectado: conectado(), url: cfg.url || "", instancia: inst(), temChave: !!cfg.apikey, pnid: cfg.pnid || "", temToken: !!cfg.metaToken, temSecret: !!cfg.appSecret, webhook: webhookMeta(req), verify: cfg.verify, estado: cfg.estado || "", respostas: cfg.respostas, etapas: ETAPAS, numero: cfg.numero || "" }));
  app.put("/api/wa/config", need, express.json(), (req, res) => {
    const b = req.body || {};
    if (b.url !== undefined) { const u = String(b.url).trim().replace(/\/+$/, ""); if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return res.status(400).json({ erro: "Endereço do Evolution inválido" }); cfg.url = u; }
    if (b.apikey) cfg.apikey = String(b.apikey).trim().slice(0, 200);
    if (b.provedor === "oficial" || b.provedor === "evolution") cfg.provedor = b.provedor;
    if (b.pnid !== undefined) cfg.pnid = String(b.pnid).replace(/\D/g, "").slice(0, 30);
    if (b.metaToken) cfg.metaToken = String(b.metaToken).trim().slice(0, 600);
    if (b.appSecret) cfg.appSecret = String(b.appSecret).trim().slice(0, 100);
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
    if (oficial()) {
      try { const j = await meta("GET", `/${cfg.pnid}?fields=display_phone_number,verified_name,quality_rating`); cfg.estado = "open"; cfg.numero = j.display_phone_number || cfg.numero; cfg.nomeVerificado = j.verified_name || ""; saveCfg(); return res.json({ estado: "open", numero: cfg.numero, nome: cfg.nomeVerificado }); }
      catch (e) { cfg.estado = "close"; saveCfg(); return res.status(502).json({ erro: "A Meta recusou: " + e.message }); }
    }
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
    if (oficial()) return res.json({ estado: cfg.estado || "" });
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
    if (ult && conectado()) marcarLido(c, ult.id).catch(() => {});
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
      const { id, waId } = await enviarTexto(c, texto);
      // o WhatsApp pode devolver o número em outro formato (ex.: sem o 9): junta tudo na conversa certa
      let alvo = c;
      if (waId && waId !== c.numero) {
        const jid2 = waId + "@s.whatsapp.net", ex = db.chats[jid2];
        if (ex) { for (const mm of c.msgs) guardaMsg(ex, mm); for (const k of ["etapa", "tema", "dataFesta", "valor", "obs", "conviteId"]) if (!ex[k] && c[k]) ex[k] = c[k]; if (c.nomeEditado && !ex.nomeEditado) { ex.nome = c.nome; ex.nomeEditado = true; } alvo = ex; }
        else { alvo = { ...c, jid: jid2, numero: waId }; db.chats[jid2] = alvo; }
        delete db.chats[c.jid];
      }
      const m = { id: id || crypto.randomUUID(), de: "eu", em: Date.now(), tipo: "texto", texto, status: "enviada" };
      guardaMsg(alvo, m); alvo.naoLidas = 0; saveDb(); res.json({ ...m, jid: alvo.jid });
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
      const r = await baixarMidia(c, m);
      const mt = String(r.mime || "application/octet-stream").split(";")[0];
      const ext = (mt.split("/")[1] || "bin").replace(/[^\w]/g, "").slice(0, 6);
      const nome = crypto.createHash("sha1").update(c.jid + m.id).digest("hex").slice(0, 20) + "." + ext;
      fs.writeFileSync(path.join(MID, nome), r.buf);
      m.midia = nome; m.mime = mt; saveDb();
      res.sendFile(path.join(MID, nome));
    } catch (e) { res.status(502).json({ erro: e.message }); }
  });

  return { ETAPAS };
};
