# Salas do OpenBot por conversa — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sala de um agente do OpenBot no Habblaud segue a conversa (thread do OpenBot), não o agente.

**Architecture:** `server/model/openbot-rooms.ts` passa a ler também `projection_threads` e
`projection_provider_sessions` e monta um mapa `id da sessão do provedor → sala`. `OpenBotRooms.redirect` consulta
esse mapa primeiro (relendo o banco na hora se ele mudou) e cai na regra por agente atual como reserva. O `Office`
passa o `sessionId` no único ponto que decide a sala (`addMain`).

**Tech Stack:** TypeScript (Node ≥ 22.13, `node:sqlite` somente leitura), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-openbot-sala-por-conversa-design.md`

## Global Constraints

- Banco do OpenBot só em leitura (`readOnly: true`); nunca escrever.
- `HABBLAUD_OPENBOT=0` ou banco ausente: comportamento de hoje (sem redirecionamento).
- Conversa direta = `thread_id` igual ao `threadId` do agente (`openbot-thread-<agentId>`; o id já começa com `agent-`). Corrigido na execução.
- Thread de canal casa com canal ativo pelo par (agente da thread é membro ou líder do canal, `title.trim()` = `name.trim()`).
- Sem casamento → regra por agente atual (reserva).
- Comentários, mensagens de log e docs em pt-BR, no estilo do arquivo.
- Branch: `feat/openbot-sala-por-conversa`, a partir de `local/antigravity-desktop`. Commit só com autorização do titular (pedir uma vez, valendo para os commits deste plano).

## Review Focus

1. Banco de OpenBot mais antigo sem `projection_threads`/`projection_provider_sessions` → não pode zerar as salas; lê o que existe e segue com a regra por agente. (teste na Task 1)
2. Sessão desconhecida chegando várias vezes com o banco parado → não reler o banco a cada `addMain`. (teste na Task 3)
3. Canal excluído ou renomeado depois da conversa (o titular acabou de excluir o Homelab) → threads antigas caem na reserva, sem erro. (teste na Task 2)
4. Thread ou sessão de agente que não existe mais → ignorada. (teste na Task 2)
5. Título com espaço sobrando ("Portal de Dados Abertos ") → casa após `trim`. (teste na Task 2)

---

### Task 1: Leitura do banco (agentes com nome, threads e sessões do provedor)

**Files:**
- Modify: `server/model/openbot-rooms.ts` (`OpenBotAgent`, `readOpenBotDb`)
- Test: `server/model/openbot-rooms.test.ts` (`describe('readOpenBotDb')`)

**Interfaces:**
- Produces:
  - `interface OpenBotAgent { id: string; workspacePath: string; name?: string }`
  - `interface OpenBotThread { id: string; agentId: string; title: string }`
  - `interface OpenBotProviderSession { externalId: string; threadId: string }`
  - `interface OpenBotData { agents: OpenBotAgent[]; channels: OpenBotChannel[]; threads: OpenBotThread[]; sessions: OpenBotProviderSession[] }`
  - `readOpenBotDb(file: string): OpenBotData`

- [ ] **Step 1: Atualizar o teste existente e escrever os novos**
  - `lê agentes e canais das projeções do OpenBot`: o agente esperado ganha `name: 'HAL'`; o resultado ganha `threads: []` e `sessions: []` (tabelas ausentes nesse banco — cobre o item 1 do Review Focus).
  - `lê threads e sessões do provedor`: cria `projection_threads(thread_id, agent_id, title)` com `('openbot-thread-agent-a-abr','a-abr','HAL')` e `('t-c1','a-abr','Abratens')`, e `projection_provider_sessions(id, thread_id, provider, external_session_id)` com `('ps1','t-c1','antigravity','conv-1')` e uma linha com `external_session_id` nulo. Espera `threads` com as duas e `sessions` igual a `[{ externalId: 'conv-1', threadId: 't-c1' }]`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run server/model/openbot-rooms.test.ts -t readOpenBotDb`
Expected: FAIL (falta `name`, `threads`, `sessions`).

- [ ] **Step 3: Implementar**
  `name` vem de `agent_json.name` quando string. Cada tabela nova é lida num `try` próprio: tabela ausente (`no such table`) vira lista vazia; linha sem `thread_id`/`agent_id`/`external_session_id` string é pulada.

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run server/model/openbot-rooms.test.ts`
Expected: PASS (os testes de `buildOpenBotRoomMap`/`OpenBotRooms` ainda passam; `read` dos testes devolve `threads: [], sessions: []` onde o tipo exigir).

- [ ] **Step 5: Commit** — `feat(server): ler threads e sessões do provedor do OpenBot`

---

### Task 2: Mapa de salas por sessão

**Files:**
- Modify: `server/model/openbot-rooms.ts` (`OpenBotRoomMap`, `buildOpenBotRoomMap`, cabeçalho do arquivo)
- Test: `server/model/openbot-rooms.test.ts` (`describe('buildOpenBotRoomMap')`)

**Interfaces:**
- Consumes: `OpenBotData` (Task 1).
- Produces:
  - `interface OpenBotRoomMap { redirects: Map<string, OpenBotRoom>; names: Map<string, string>; sessions: Map<string, OpenBotRoom> }` — `sessions` é chaveado pelo id da sessão do provedor, sem normalizar.
  - `buildOpenBotRoomMap(data: OpenBotData): OpenBotRoomMap` (assinatura muda de dois parâmetros para um objeto; atualizar chamadas e testes).

Regras para cada sessão (`sessions`), na ordem:
1. Thread desconhecida ou de agente desconhecido → sem entrada.
2. Thread direta (`threadId` do agente): se o agente lidera canal ativo com sala → sala desse canal (o primeiro por nome, como hoje); senão → `{ path: workspacePath, name: agente.name ?? id }`.
3. Thread de canal: primeiro canal ativo (ordem por nome) em que o agente é líder ou membro e `name.trim() === title.trim()` → sala do canal; nenhum → sem entrada.

`names` ganha `pathKey(workspacePath) → agente.name` para todo agente com nome cuja pasta ainda não é nome de sala de canal.

- [ ] **Step 1: Escrever os testes** (fixture atual + `threads`/`sessions` abaixo; manter os testes da regra por agente)
  - Threads: `openbot-thread-agent-a-hal` (a-hal, 'HAL'), `openbot-thread-agent-a-tl` (a-tl, 'Tech Lead'), `openbot-thread-agent-a-abr` (a-abr, 'HAL · Abratens'), `t-abr-tl` (a-tl, 'Abratens'), `t-home-hal` (a-hal, 'Homelab'), `t-velho` (a-hal, 'Canal Excluído'), `t-portal` (a-portal, 'Portal Dados Abertos ').
  - Agentes com nome: a-hal 'HAL', a-tl 'Tech Lead', a-abr 'HAL · Abratens'.
  - Sessões: uma por thread, `{ externalId: sid(threadId), threadId }`, com o helper `const sid = (t: string) => \`s:${t}\``; mais `{ externalId: 's:x', threadId: 'nao-existe' }` e uma thread `t-fantasma` do agente inexistente `a-fantasma`.
  - `especialista em canal vai para a sala do canal`: sessão de `t-abr-tl` → `{ path: '/home/u/Projetos/Abratens', name: 'Abratens' }`.
  - `conversa direta com quem lidera canal vai para o canal`: sessão de `openbot-thread-agent-a-abr` → sala Abratens.
  - `conversa direta com quem não lidera canal fica na sala própria com o nome do agente`: sessão de `openbot-thread-agent-a-tl` → `{ path: WS('a-tl'), name: 'Tech Lead' }` e `names.get(WS('a-tl').toLowerCase()) === 'Tech Lead'`.
  - `thread de canal excluído ou renomeado não tem entrada`: sessão de `t-velho` → `sessions.has(...) === false` (Review Focus 3).
  - `sessão de thread ou agente desconhecido é ignorada`: sessão com `threadId: 'nao-existe'` e thread de agente `a-fantasma` → sem entrada (Review Focus 4).
  - `título com espaço sobrando casa com o canal`: sessão de `t-portal` → sala 'Portal Dados Abertos' (Review Focus 5).
  - `sala de canal mantém o nome do canal mesmo com agente de mesmo workspace`: `names.get(WS('a-portal').toLowerCase()) === 'Portal Dados Abertos'`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run server/model/openbot-rooms.test.ts -t buildOpenBotRoomMap`
Expected: FAIL (`sessions` indefinido).

- [ ] **Step 3: Implementar** as regras acima em `buildOpenBotRoomMap`, reaproveitando `roomOf` e a escolha de canal liderado que já existem. Atualizar o comentário de cabeçalho: "a sala segue a conversa; a regra por agente fica como reserva".

- [ ] **Step 4: Rodar e ver passar**

Run: `npx vitest run server/model/openbot-rooms.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** — `feat(server): sala do OpenBot por conversa`

---

### Task 3: `redirect` por sessão e ligação no `Office`

**Files:**
- Modify: `server/model/openbot-rooms.ts` (`OpenBotRooms`)
- Modify: `server/model/office.ts:63` (`roomRedirect`) e `server/model/office.ts:330` (`addMain`)
- Modify: `server/index.ts:133` (passa `sessionId`)
- Test: `server/model/openbot-rooms.test.ts` (`describe('OpenBotRooms')`), `server/model/model.test.ts` (teste de `roomRedirect`, linha ~811)

**Interfaces:**
- Consumes: `OpenBotRoomMap.sessions` (Task 2).
- Produces:
  - `OpenBotRooms.redirect(cwd: string, sessionId?: string): string | undefined`
  - `OfficeDeps.roomRedirect?: (cwd: string, sessionId: string) => string | undefined`

Ordem em `redirect`: `sessions.get(sessionId)` → se não achou e há `sessionId`, `refresh()` e, se ele devolveu `true`, tenta `sessions` de novo → regra por pasta atual. `refresh()` já só relê quando o mtime muda.

- [ ] **Step 1: Escrever os testes**
  - `OpenBotRooms` › `sessão conhecida vai para a sala da conversa, mesmo fora da pasta do agente`: com a fixture da Task 2, `redirect(WS('a-hal'), sid('openbot-thread-agent-a-hal'))` → `WS('a-hal')` (não Homelab), e `redirect(WS('a-hal'), sid('t-home-hal'))` → `'/home/u/Vault/homelab'`.
  - `sessão desconhecida usa a regra por agente`: `redirect(WS('a-hal'), 'sem-registro')` → `'/home/u/Vault/homelab'`.
  - `sessão nova relê o banco na hora quando ele mudou, e só então`: `read` contando chamadas; após `refresh()` inicial, `redirect(..., 'nova')` com mtime igual → `calls === 1` (Review Focus 2); muda mtime e `read` passa a incluir a sessão `nova` → `redirect` devolve a sala dela e `calls === 2`.
  - `model.test.ts`: `roomRedirect: (cwd, sessionId) => (sessionId === 's1' ? '/p/abratens' : undefined)`; `addMain` com `sessionId: 's1'` e `cwd: '/h/OpenBot/Agents/a1'` → `roomId === '/p/abratens'`; com `sessionId: 's3'` no mesmo cwd → `roomId === '/h/openbot/agents/a1'` (forma normalizada que `normalizeCwd` produzir; conferir no teste existente).

- [ ] **Step 2: Rodar e ver falhar**

Run: `npx vitest run server/model/openbot-rooms.test.ts server/model/model.test.ts`
Expected: FAIL nos testes novos.

- [ ] **Step 3: Implementar** `redirect(cwd, sessionId?)`, `roomRedirect(p.cwd, p.sessionId)` em `addMain` e `(cwd, sessionId) => openbotRooms.redirect(cwd, sessionId)` em `index.ts`.

- [ ] **Step 4: Rodar a suíte toda e o typecheck**

Run: `npm test && npm run typecheck`
Expected: todos PASS, typecheck sem erro.

- [ ] **Step 5: Commit** — `feat(server): Office decide a sala do OpenBot pela sessão`

---

### Task 4: Documentação, build e verificação no serviço

**Files:**
- Modify: `server/README.md` (trecho das salas do OpenBot), `CHANGELOG.md` (entrada nova no topo), READMEs na raiz que descrevem a regra ("o agente vai para o canal que lidera…") — `grep -n "canal que lidera" README*.md server/README.md CHANGELOG.md`.

- [ ] **Step 1: Atualizar os textos** para a regra da tabela do spec, em pt-BR (e nas versões en/es/fr dos READMEs onde a regra aparece).

- [ ] **Step 2: Build**

Run: `npm run build`
Expected: termina sem erro; `dist/server/index.js` atualizado.

- [ ] **Step 3: Reiniciar e conferir o log**

Run: `systemctl --user restart habblaud && sleep 4 && systemctl --user is-active habblaud && journalctl --user -u habblaud --since "1 min ago" --no-pager | grep -i -E "openbot|erro|error"`
Expected: `active`; nenhum aviso "Não consegui ler os canais do OpenBot".

- [ ] **Step 4: Verificação ao vivo** (com o titular)
  - Turno do HAL Coordenador na conversa direta → aparece na sala **"HAL"** (pasta `agent-9e307646…`), não em Homelab.
  - Depois que o titular recriar o Homelab com HAL · Homelab líder: turno do HAL · Homelab no canal → sala Homelab.

- [ ] **Step 5: Commit** — `docs: salas do OpenBot seguem a conversa`
