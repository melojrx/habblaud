# Salas do OpenBot por conversa — design

Data: 2026-12-02 · Branch base: `local/antigravity-desktop` · Tamanho: mudança pequena (design curto) · Aprovado pelo titular em 2026-12-02

## Por quê

O Habblaud deve mostrar a organização de trabalho do titular, que passa a ser feita quase toda no OpenBot:
um agente "HAL · <projeto>" por projeto, um HAL Coordenador transversal e especialistas (Tech Lead, QA, DevOps)
chamados sob demanda nos canais. Hoje a sala segue o **agente** (`model/openbot-rooms.ts`): o agente vai para o
canal que lidera, ou para o único canal de que é membro. Resultado: a conversa direta com o HAL Coordenador aparece
na sala Homelab (ele lidera o canal), e um especialista nunca aparece no canal em que está trabalhando agora.

## Objetivo

A sala segue a **conversa** (thread do OpenBot), com o projeto como unidade de sala.

| Sessão | Sala |
|---|---|
| Thread de canal do OpenBot | sala do canal (1ª pasta anexada; sem pasta, pasta do líder) |
| Conversa direta com agente que lidera um canal ativo | sala desse canal |
| Conversa direta com agente que não lidera canal | sala própria (pasta do agente), com o **nome do agente** |
| Sessão que não está no banco do OpenBot (Claude/Codex/Antigravity desktop, ou ainda não gravada) | regra atual por agente (reserva); fora de pasta de agente, a pasta da sessão |

Não objetivos: mudar canais/agentes no OpenBot (o titular já excluiu o canal Homelab e o recria depois desta mudança,
com HAL · Homelab como líder e sem o HAL Coordenador); gerar o drop-in de fontes (`openbot-estado`, etapa seguinte); mover para outra
sala um agente que já está no escritório quando o banco muda (como hoje, vale na próxima sessão).

Anti-objetivos: escrever no banco do OpenBot (continua somente leitura); quebrar quem não usa o OpenBot
(`HABBLAUD_OPENBOT=0` ou banco ausente = comportamento de hoje, sem redirecionamento).

## Abordagens

1. **Por conversa via `projection_provider_sessions` (escolhida).** O banco liga `external_session_id` (o mesmo id
   de sessão que o Habblaud vê: conversa do Antigravity, thread do Codex, sessão do Claude) a `thread_id`.
   `projection_threads` dá agente e título; a conversa direta é o `threadId` do agente (`openbot-thread-<id do agente>`, e o id do agente já começa com `agent-`). Determinístico,
   cobre todos os provedores e as trocas de provedor no meio da conversa (cada sessão nova tem sua linha).
2. Só mudar canais no OpenBot, mantendo a regra por agente: troca qual agente cai na sala errada; especialista
   continua sem aparecer no canal em que trabalha. Descartada.
3. Inferir pelo conteúdo do transcript (instruções do canal no prompt): frágil e por provedor. Descartada.

## Como (decidido)

- `readOpenBotDb` lê também `projection_threads` (`thread_id`, `agent_id`, `title`) e `projection_provider_sessions`
  (`external_session_id`, `thread_id`). Linhas ilegíveis são puladas.
- Thread → canal: a thread igual ao `threadId` do agente é direta; as outras são de canal, casadas pelo par
  (agente membro do canal, título da thread = nome do canal, comparação aparada). Canal arquivado não conta.
  Sem casamento: a sessão cai na reserva.
- `buildOpenBotRoomMap` passa a produzir, além de `redirects` e `names`, `sessions: Map<externalSessionId, OpenBotRoom>`
  e o nome do agente para a pasta própria dele (`names` recebe `pathKey(workspacePath) → nome do agente` quando a
  pasta não é já sala de canal).
- `OpenBotRooms.redirect(cwd, sessionId?)`: primeiro `sessions.get(sessionId)`; se não achar e o banco mudou
  (mtime), relê na hora e tenta de novo (a conversa nova é gravada pelo OpenBot antes do provedor começar, mas o
  timer de 30 s pode não ter rodado); depois a regra por agente atual.
- `Office`: `roomRedirect(cwd, sessionId)` no único ponto que decide a sala (`addMain`).
- Comentários do cabeçalho de `openbot-rooms.ts`, README do servidor e CHANGELOG atualizados ("a sala segue a
  conversa").

## Fica com o construtor

- Confirmar nos testes/fixtures que o `sessionId` de cada fonte é o `external_session_id` do OpenBot (Antigravity:
  id da conversa; Codex: `threadId`; Claude: id da sessão).
- Nomes de função e formato exato dos testes (TDD em `openbot-rooms.test.ts` e `model.test.ts`).

## Verificação

`npm test` verde; build; restart do serviço `habblaud`; conversa direta com o HAL Coordenador aparece na sala "HAL";
turno do HAL Coordenador em canal aparece na sala do canal.
