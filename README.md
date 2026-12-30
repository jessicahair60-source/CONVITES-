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

As conversas chegam pelo Evolution API (rodando na mesma VPS, pelo Dokploy).

1. No Dokploy: Create Service → Template → **Evolution API** → Create.
2. Em Environment, troque `AUTHENTICATION_API_KEY` por uma senha longa só sua.
3. Em Domains, coloque `evolution.convitedafesta.com.br` (porta 8080, HTTPS ligado) e faça Deploy.
4. No painel dos convites → aba **Atendimento**: endereço do Evolution, a chave e "Conectar". Leia o QR Code no WhatsApp do celular (Aparelhos conectados).

O webhook é configurado sozinho pelo painel. Dados ficam em `/data/wa.json` e `/data/wa-config.json`.
