<div align="center">
  <img src="assets/lobbychat-mascot.png" width="112" alt="Mascote do LobbyChat">
  <h1>LobbyChat</h1>
  <p><strong>Uma comunidade social feita para quem joga.</strong></p>
  <p>Encontre sua party, compartilhe momentos, converse com amigos e participe de comunidades gamer.</p>
  <p><a href="https://www.lobbychat.com.br">Acessar o LobbyChat</a></p>
  <p>
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white">
    <img alt="Express" src="https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white">
    <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-Supabase-3FCF8E?logo=supabase&logoColor=white">
    <img alt="Socket.IO" src="https://img.shields.io/badge/Realtime-Socket.IO-010101?logo=socketdotio&logoColor=white">
  </p>
</div>

## Sobre o projeto

O **LobbyChat** é uma rede social gamer criada por **Lucas Tavares** com apoio de ferramentas de inteligência artificial e desenvolvimento iterativo no estilo **vibe coding**. A concepção do produto, as decisões e a validação das funcionalidades são conduzidas durante o desenvolvimento.

A plataforma reúne recursos sociais e experiências de jogo em um só lugar, com foco em aproximar jogadores e comunidades.

## O que a plataforma oferece

- **Feed gamer:** publicações, comentários, curtidas, mídia e posts salvos.
- **Perfis e relações sociais:** amizades, seguidores, jogos favoritos e plataformas conectadas.
- **Mensagens em tempo real:** conversas diretas e em grupo.
- **Comunidades e fóruns:** espaços por jogo, tópicos e conversas entre membros.
- **Lobby Party:** busca de jogadores para encontrar companhia para a próxima partida.
- **LobbyArcade:** Quiz Gamer, Adivinhe a Capa e Termo Gamer.
- **Loja virtual:** LobbyPoints, itens cosméticos, emojis e badges.
- **Moderação:** denúncias, reports de bugs, bloqueios e ferramentas administrativas.
- **Anúncios:** criação e gerenciamento de campanhas com fluxo de pagamento integrado.

## Tecnologias e APIs

| Área | Tecnologia / serviço | Uso no LobbyChat |
| --- | --- | --- |
| Aplicação | Node.js, Express, HTML, CSS e JavaScript | Servidor e interface web |
| Dados | PostgreSQL no Supabase (`pg`) | Persistência relacional, com modo local em JSON |
| Tempo real | Socket.IO | Mensagens e eventos ao vivo |
| Login | Google Identity | Login e vínculo de conta Google |
| Login | Discord OAuth2 | Login e vínculo de conta Discord |
| Conta gamer | Steam OpenID | Vincular conta Steam |
| Pagamentos | PagBank Checkout e webhooks | Pagamentos das campanhas de anúncios |
| Arquivos | Cloudflare R2 (API compatível com S3) | Armazenamento de mídia opcional |
| E-mail | Nodemailer e SMTP | E-mails transacionais |
| Imagens | Sharp | Processamento de mídia enviada |

> **Firebase:** não está integrado atualmente. O banco usado pelo projeto é PostgreSQL/Supabase; existe também um modo local baseado em arquivo JSON.

## Executar localmente

Requisitos: Node.js 18 ou superior e npm.

```bash
npm install
```

Crie seu arquivo de ambiente a partir do exemplo e configure um `JWT_SECRET` aleatório e forte antes de iniciar:

```powershell
Copy-Item .env.example .env
```

Inicie o servidor local:

```bash
npm start
```

O servidor local usa a porta `3334`. Para iniciar o ambiente de staging isolado na porta `3335`:

```bash
npm run staging
```

As integrações externas são opcionais e dependem de credenciais próprias. Nunca coloque credenciais reais no código ou no GitHub.

## Configuração

Consulte [`.env.example`](.env.example) para ver as variáveis reconhecidas. Entre as principais:

- `JWT_SECRET`: segredo forte para assinar sessões;
- `SUPABASE_DATABASE_URL`: conexão PostgreSQL/Supabase;
- credenciais de Google Identity e Discord OAuth2;
- credenciais Cloudflare R2 para arquivos;
- token PagBank para pagamentos;
- credenciais SMTP para e-mails.

Sem uma conexão PostgreSQL configurada, o modo local usa o arquivo `gamer-data.json`. Dados locais, uploads, chaves e backups não devem ser enviados ao repositório.

## Estrutura

- `server.js`, `script.js`, `index.html`, `style.css`: servidor e interface principal.
- `*-service.js`: serviços e integrações da aplicação.
- `arcade.js`, `quiz.js`, `word-game.js`, `cover-guess.js`: jogos do LobbyArcade.
- `supabase/migrations/`: migrações do banco relacional.
- `assets/`: identidade visual e recursos da interface.
- `tests/`: testes automatizados com Node.js.

## Como o projeto é desenvolvido

O LobbyChat é construído de forma iterativa, com uso de ferramentas de IA como apoio para implementação, investigação de problemas e documentação — uma abordagem de **vibe coding**. O código e as integrações são revisados e validados ao longo do desenvolvimento.
