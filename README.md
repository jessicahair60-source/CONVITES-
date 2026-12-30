# Convites Jéssica Faria

Site de convites digitais: painel com senha (criada no primeiro acesso), upload do vídeo, cores dos botões, envio pelo WhatsApp, ativar/desativar e encerramento automático 24h após o evento.

## Dokploy
- Tipo: Application · Build: Dockerfile
- Porta do container: 3000
- Volume: montar em `/data` (guarda convites e vídeos — sem ele tudo some a cada deploy)
- Domínio do painel: o domínio principal (ex.: convitedafesta.com.br)
- Endereço de cada convite: subdomínio (ex.: maria-clara.convitedafesta.com.br) — no Dokploy, adicionar o domínio curinga *.seudominio com HTTPS
- Opcional: variável DOMINIO=convitedafesta.com.br
- ffmpeg já vem no Dockerfile: as capas da prévia do WhatsApp são feitas no servidor
- Painel: `/` · Convite: `/c/<id>` · Controle de convidados: `/m/<id>/<código>`

## Atendimento no WhatsApp (aba Atendimento)

Usa a API oficial do WhatsApp (Meta / WhatsApp Cloud API).

1. No painel da Meta (developers.facebook.com → seu app → WhatsApp): copie o **Phone number ID** e gere um **token permanente** (Usuário do sistema com permissão whatsapp_business_messaging e whatsapp_business_management).
2. No painel dos convites → aba **Atendimento** → Conexão: cole o ID, o token e, se quiser, o App Secret. Toque em "Salvar e conectar".
3. Na Meta, em WhatsApp → Configuração → Webhook, cole a URL de retorno e o token de verificação que o painel mostra, e assine o campo **messages**.

Regra da Meta: só dá pra responder com texto livre até 24 horas depois da última mensagem da cliente.
Dados ficam em `/data/wa.json` e `/data/wa-config.json`. (O módulo também aceita Evolution API, se um dia precisar.)
