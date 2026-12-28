# Convites Jéssica Faria

Site de convites digitais: painel com senha (criada no primeiro acesso), upload do vídeo, cores dos botões, envio pelo WhatsApp, ativar/desativar e encerramento automático 24h após o evento.

## Dokploy
- Tipo: Application · Build: Dockerfile
- Porta do container: 3000
- Volume: montar em `/data` (guarda convites e vídeos — sem ele tudo some a cada deploy)
- Domínio: convites.zapcatalago.com (HTTPS Let's Encrypt)
- Painel: `/` · Convite: `/c/<id>` · Controle de convidados: `/m/<id>/<código>`
