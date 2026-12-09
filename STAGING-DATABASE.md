# Supabase exclusivo para staging

O processo `npm run staging` só usa Postgres quando recebe a variável
`STAGING_SUPABASE_DATABASE_URL`. Ela pode ser fornecida pelo ambiente do
processo ou pelo arquivo local `.staging-db.env`, ignorado pelo Git. As
variáveis `SUPABASE_DATABASE_URL` e `DATABASE_URL` da produção são descartadas
pelo inicializador do staging.

## Preparação manual

1. No Supabase, crie um projeto separado para staging. Não use o projeto de
   produção nem uma cópia que contenha dados reais de usuários.
2. No painel desse projeto, abra **Connect** e copie a URI de **Session pooler**.
   O Node roda como servidor persistente; o Session pooler também é a opção
   adequada quando a rede local usa IPv4.
3. Copie `.staging-db.env.example` para `.staging-db.env` nesta pasta e coloque
   a URI em `STAGING_SUPABASE_DATABASE_URL`. Edite o arquivo localmente e não
   envie a URI, a senha ou capturas contendo credenciais.
4. Execute `npm run staging`. O terminal deve informar que Supabase/Postgres
   está configurado para staging e, depois, que o banco principal é
   `Supabase/Postgres`. Se a conexão falhar, o servidor avisa e recua para o
   JSON isolado em `.staging-data`.

Ao conectar pela primeira vez, o servidor pode inicializar a linha `main` com
os dados locais de teste de `.staging-data/gamer-data.json`. O estado JSON
continua como compatibilidade. A migração relacional inicial cria as tabelas
`lc_*`, e o primeiro domínio ativo é usuários e perfis (`lc_users`,
`lc_user_profiles` e `lc_user_platforms`). Publicações, comentários e curtidas
do feed também estão ativos em `lc_posts`, `lc_post_comments` e
`lc_post_reactions`. As relações sociais também estão ativas: amizades
(`lc_friendships`), seguidores (`lc_follows`), bloqueios (`lc_user_blocks`) e
solicitações de amizade (`lc_friend_requests`). Conversas privadas e em grupo
também estão ativas em `lc_conversations`, `lc_conversation_members`,
`lc_messages`, `lc_message_receipts` e `lc_message_reactions`. As notificações
agora usam `lc_notifications`. Comunidades e fórum também usam tabelas
relacionais: `lc_communities`, `lc_community_members`, `lc_community_posts`,
`lc_community_comments`, `lc_forum_topics` e `lc_forum_comments`.

## Validar usuários e perfis no staging

1. Reinicie o processo de staging para carregar o código atual (`Ctrl+C` no
   terminal e depois `npm run staging` na raiz do projeto).
2. Acesse `https://staging.lobbychat.com.br` e entre com uma conta de teste.
3. Edite um campo simples do perfil, como a bio ou os jogos favoritos, e salve.
   Crie também uma publicação de teste e, se possível, curta ou comente nela.
4. No projeto Supabase separado de staging, abra **Table Editor** e confira a
   linha correspondente em `lc_user_profiles`. A publicação aparece em
   `lc_posts`, comentários em `lc_post_comments` e curtidas em
   `lc_post_reactions`.
5. Reinicie o staging e recarregue o perfil e o feed para confirmar que as
   alterações continuam lá.

## Validar relações sociais no staging

1. Reinicie o processo de staging para carregar o código atual (`Ctrl+C` no
   terminal e depois `npm run staging` na raiz do projeto).
2. Confirme no terminal a mensagem `Relações sociais: tabelas relacionais
   ativadas.`
3. Entre com uma conta de teste, siga outro perfil e confira que o estado do
   botão muda imediatamente. Atualize a página para confirmar que continua
   seguindo; depois deixe de seguir para restaurar o estado anterior.
4. No Table Editor do Supabase de staging, confira a relação em `lc_follows`.
   Amizades, bloqueios e solicitações usam as tabelas listadas acima.

## Validar conversas e mensagens no staging

1. Reinicie o processo (`Ctrl+C` e `npm run staging`). Confirme no terminal
   `Conversas/mensagens: tabelas relacionais ativadas.`
2. Abra uma conversa de teste, envie uma mensagem e confira que ela aparece
   imediatamente. Se houver outro usuário de teste, responda por ele e valide
   o recibo de leitura e uma reação.
3. Atualize a página ou reinicie o staging. Confirme que a conversa, as mensagens
   e as reações continuam visíveis. As tabelas correspondentes são
   `lc_conversations`, `lc_conversation_members`, `lc_messages`,
   `lc_message_receipts` e `lc_message_reactions`.

## Validar notificações no staging

1. Reinicie o processo (`Ctrl+C` e `npm run staging`). Confirme no terminal
   `Notificações: tabelas relacionais ativadas.`
2. Gere uma notificação numa conta de teste, marque-a como lida e exclua outra.
   Confira que a interface atualiza após cada ação.
3. Atualize a página ou reinicie o staging e confirme que o estado lido e a
   exclusão foram mantidos. As notificações ficam em `lc_notifications`.

## Validar comunidades e fórum no staging

1. Reinicie o processo (`Ctrl+C` e `npm run staging`). Confirme no terminal
   `Comunidades/fórum: tabelas relacionais ativadas.`
2. Abra uma comunidade de teste e valide membros, publicações e comentários.
   Se o fórum estiver habilitado, crie um tópico e um comentário de teste.
3. Atualize a página ou reinicie o staging para confirmar que as alterações
   continuam lá. Confira as tabelas relacionais listadas acima no Table Editor.

Esse fluxo só usa staging. Não clique em **Publicar** durante a validação; a
publicação para usuários continua dependendo da ação explícita no painel.
