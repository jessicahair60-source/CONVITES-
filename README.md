# Convites Jéssica Faria

Site de convites digitais: painel com senha (criada no primeiro acesso), upload do vídeo, cores dos botões, envio pelo WhatsApp, ativar/desativar e encerramento automático 24h após o evento.

## Dokploy
- Tipo: Application · Build: Dockerfile
- Porta do container: 3000
- Volume: montar em `/data` (guarda convites e vídeos — sem ele tudo some a cada deploy)
- Domínio do painel: convites.zapcatalago.com (HTTPS Let's Encrypt)
- Domínio das clientes: convitedafesta.com.br — cada convite tem um "nome no link" (slug) e abre em `https://<nome>.convitedafesta.com.br` (DNS curinga `*` apontando para a VPS + vhost curinga no nginx com certificado curinga). O link antigo `/c/<id>` continua funcionando.
- Painel: `/` · Convite: `/c/<id>` ou subdomínio · Controle de convidados: `/m/<id>/<código>`
