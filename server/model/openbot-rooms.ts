// Salas por canal do OpenBot (https://openbot.run). O OpenBot roda cada agente na pasta própria
// (~/OpenBot/Agents/<id>), então cada agente virava uma sala com o id dele. Aqui o Habblaud lê, somente leitura, os
// canais e agentes do banco do OpenBot e leva cada agente para a sala do canal em que trabalha: a pasta anexada ao
// canal (a mesma sala do Claude Code/Codex aberto no repositório) e o nome do canal.
//
// A sala segue a conversa: cada sessão de provedor (projection_provider_sessions) aponta para uma conversa do OpenBot.
// Conversa de canal → sala do canal. Conversa direta → sala do canal que o agente lidera ou, sem liderar, a sala
// própria dele, com o nome do agente. Canal sem pasta usa a pasta do líder como sala; canais arquivados não contam.
//
// Reserva, para sessões fora do banco (ainda não gravadas, ou de canal excluído/renomeado): a regra por agente — o
// agente vai para o canal que lidera; sem liderar, para o único canal de que é membro; membro de vários canais sem
// liderar nenhum fica na própria sala.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathKey } from './room-aliases';

export interface OpenBotAgent {
  id: string;
  workspacePath: string;
  /** Nome do agente no OpenBot (sala própria dele). */
  name?: string;
  /** Conversa direta com o agente (`threadId` do agente; na falta, `openbot-thread-<id do agente>`). */
  threadId?: string;
}

/** Conversa do OpenBot: direta (o `threadId` do agente) ou de canal (título = nome do canal). */
export interface OpenBotThread {
  id: string;
  agentId: string;
  title: string;
}

/** Sessão de um provedor (Antigravity, Codex, Claude) ligada a uma conversa do OpenBot. */
export interface OpenBotProviderSession {
  /** Id da sessão no provedor: o mesmo sessionId que o Habblaud vê. */
  externalId: string;
  threadId: string;
}

export interface OpenBotData {
  agents: OpenBotAgent[];
  channels: OpenBotChannel[];
  threads: OpenBotThread[];
  sessions: OpenBotProviderSession[];
}

export interface OpenBotChannel {
  id: string;
  name: string;
  archived: boolean;
  leadAgentId?: string;
  memberIds: string[];
  folders: string[];
}

export interface OpenBotRoom {
  /** Pasta da sala (sem normalizar). */
  path: string;
  /** Nome do canal. */
  name: string;
}

export interface OpenBotRoomMap {
  /** pathKey(pasta do agente) → sala do canal (regra por agente, reserva). */
  redirects: Map<string, OpenBotRoom>;
  /** pathKey(pasta da sala) → nome do canal, ou do agente na sala própria dele. */
  names: Map<string, string>;
  /** Id da sessão do provedor → sala da conversa do OpenBot a que ela pertence. */
  sessions: Map<string, OpenBotRoom>;
}


export function buildOpenBotRoomMap({ agents, channels, threads, sessions: providerSessions }: OpenBotData): OpenBotRoomMap {
  const workspace = new Map(agents.map((a) => [a.id, a.workspacePath]));
  const active = channels.filter((c) => !c.archived && c.name.trim()).sort((a, b) => a.name.localeCompare(b.name));
  const roomOf = new Map<string, OpenBotRoom>();
  const names = new Map<string, string>();
  for (const c of active) {
    const owner = [c.leadAgentId, ...c.memberIds].find((id) => id && workspace.has(id));
    const path = c.folders.find((f) => f.trim()) ?? (owner ? workspace.get(owner) : undefined);
    if (!path) continue;
    const room = { path, name: c.name.trim() };
    roomOf.set(c.id, room);
    if (!names.has(pathKey(path))) names.set(pathKey(path), room.name);
  }
  const redirects = new Map<string, OpenBotRoom>();
  const ledRoom = new Map<string, OpenBotRoom>();
  for (const a of agents) {
    const leads = active.filter((c) => c.leadAgentId === a.id && roomOf.has(c.id));
    const member = active.filter((c) => c.memberIds.includes(a.id) && roomOf.has(c.id));
    if (leads[0]) ledRoom.set(a.id, roomOf.get(leads[0].id)!);
    const chosen = leads[0] ?? (member.length === 1 ? member[0] : undefined);
    if (chosen) redirects.set(pathKey(a.workspacePath), roomOf.get(chosen.id)!);
  }
  // Sala própria do agente com o nome dele, sem tomar o nome de uma sala de canal na mesma pasta.
  for (const a of agents) if (a.name && !names.has(pathKey(a.workspacePath))) names.set(pathKey(a.workspacePath), a.name);

  // Sala de cada conversa: direta → canal que o agente lidera, ou a sala própria; de canal → canal ativo do agente
  // com o mesmo nome do título. Sem casamento, a sessão fica sem entrada e vale a regra por agente.
  const agentById = new Map(agents.map((a) => [a.id, a]));
  const threadRoom = new Map<string, OpenBotRoom>();
  for (const t of threads) {
    const agent = agentById.get(t.agentId);
    if (!agent) continue;
    if (t.id === (agent.threadId ?? `openbot-thread-${agent.id}`)) {
      threadRoom.set(t.id, ledRoom.get(agent.id) ?? { path: agent.workspacePath, name: agent.name ?? agent.id });
      continue;
    }
    const title = t.title.trim();
    const channel = active.find(
      (c) => roomOf.has(c.id) && c.name.trim() === title && (c.leadAgentId === agent.id || c.memberIds.includes(agent.id)),
    );
    if (channel) threadRoom.set(t.id, roomOf.get(channel.id)!);
  }
  const sessions = new Map<string, OpenBotRoom>();
  for (const s of providerSessions) {
    const room = threadRoom.get(s.threadId);
    if (room) sessions.set(s.externalId, room);
  }
  return { redirects, names, sessions };
}

interface SqliteDb {
  prepare(sql: string): { all(): unknown[] };
  close(): void;
}

function openReadOnly(file: string): SqliteDb {
  // node:sqlite existe sem flag a partir do Node 22.13; carregado só quando há banco do OpenBot.
  const sqlite = process.getBuiltinModule?.('node:sqlite') as
    | { DatabaseSync: new (path: string, opts: { readOnly: boolean }) => SqliteDb }
    | undefined;
  if (!sqlite) throw new Error('node:sqlite indisponível');
  return new sqlite.DatabaseSync(file, { readOnly: true });
}

function parse(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** Linhas de uma tabela que pode não existir num OpenBot mais antigo: tabela ausente = nenhuma linha. */
function rowsIfTable(db: SqliteDb, sql: string): Record<string, unknown>[] {
  try {
    return db.prepare(sql).all() as Record<string, unknown>[];
  } catch (err) {
    if (/no such table/i.test(String((err as Error)?.message))) return [];
    throw err;
  }
}

/** Agentes, canais, conversas e sessões das projeções do banco do OpenBot. Linhas que não se leem são puladas. */
export function readOpenBotDb(file: string): OpenBotData {
  const db = openReadOnly(file);
  try {
    const agents: OpenBotAgent[] = [];
    for (const row of db.prepare('SELECT agent_json FROM projection_agents').all() as { agent_json: unknown }[]) {
      const j = parse(row.agent_json);
      const id = str(j?.id);
      const workspacePath = str(j?.workspacePath);
      const name = str(j?.name)?.trim();
      const threadId = str(j?.threadId);
      if (id && workspacePath) agents.push({ id, workspacePath, ...(name ? { name } : {}), ...(threadId ? { threadId } : {}) });
    }
    const channels: OpenBotChannel[] = [];
    for (const row of db.prepare('SELECT channel_json FROM projection_channels').all() as { channel_json: unknown }[]) {
      const j = parse(row.channel_json);
      const id = str(j?.id);
      if (!j || !id) continue;
      const members = Array.isArray(j.members) ? j.members : [];
      const folders = Array.isArray(j.folders) ? j.folders : [];
      channels.push({
        id,
        name: str(j.name) ?? '',
        archived: j.archived === true,
        ...(str(j.leadAgentId) ? { leadAgentId: str(j.leadAgentId) } : {}),
        memberIds: members.map((m) => str((m as { agentId?: unknown } | null)?.agentId)).filter((x): x is string => !!x),
        folders: folders.filter((f): f is string => typeof f === 'string'),
      });
    }
    const threads: OpenBotThread[] = [];
    for (const row of rowsIfTable(db, 'SELECT thread_id, agent_id, title FROM projection_threads')) {
      const id = str(row.thread_id);
      const agentId = str(row.agent_id);
      if (id && agentId) threads.push({ id, agentId, title: str(row.title) ?? '' });
    }
    const sessions: OpenBotProviderSession[] = [];
    for (const row of rowsIfTable(db, 'SELECT external_session_id, thread_id FROM projection_provider_sessions')) {
      const externalId = str(row.external_session_id);
      const threadId = str(row.thread_id);
      if (externalId && threadId) sessions.push({ externalId, threadId });
    }
    return { agents, channels, threads, sessions };
  } finally {
    db.close();
  }
}

/** Pasta padrão do banco do OpenBot em cada sistema. */
export function defaultOpenBotDb(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  const home = env.HOME || homedir();
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'OpenBot', 'openbot.db');
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'OpenBot', 'openbot.db');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'OpenBot', 'openbot.db');
}

function dbMtime(file: string): number | undefined {
  let latest: number | undefined;
  for (const f of [file, `${file}-wal`]) {
    try {
      latest = Math.max(latest ?? 0, statSync(f).mtimeMs);
    } catch {
      /* sem arquivo */
    }
  }
  return latest;
}

export interface OpenBotRoomsOptions {
  dbPath: string;
  read?: (file: string) => OpenBotData;
  mtime?: (file: string) => number | undefined;
  onError?: (err: unknown) => void;
  /**
   * O mapa mudou (banco relido, ilegível ou sumiu), venha a releitura do timer ou de `redirect`: nomes de salas e
   * sessões recém-chegadas precisam ser recalculados.
   */
  onChange?: () => void;
}

const emptyMap = (): OpenBotRoomMap => ({ redirects: new Map(), names: new Map(), sessions: new Map() });

export class OpenBotRooms {
  private map: OpenBotRoomMap = emptyMap();
  private seen: number | undefined;

  constructor(private readonly opts: OpenBotRoomsOptions) {}

  /** Relê o banco quando ele mudou. Devolve true quando o mapa pode ter mudado (e avisa `onChange`). */
  refresh(): boolean {
    const changed = this.reload();
    if (changed) this.opts.onChange?.();
    return changed;
  }

  private reload(): boolean {
    const m = (this.opts.mtime ?? dbMtime)(this.opts.dbPath);
    if (m === undefined) {
      const had = this.map.redirects.size > 0 || this.map.names.size > 0 || this.map.sessions.size > 0;
      this.map = emptyMap();
      this.seen = undefined;
      return had;
    }
    if (m === this.seen) return false;
    this.seen = m;
    try {
      this.map = buildOpenBotRoomMap((this.opts.read ?? readOpenBotDb)(this.opts.dbPath));
    } catch (err) {
      this.map = emptyMap();
      this.opts.onError?.(err);
    }
    return true;
  }

  /**
   * Pasta da sala de uma sessão de agente do OpenBot: a da conversa (pelo id da sessão) ou, fora do banco, a regra por
   * agente (pela pasta de trabalho). Sessão ainda desconhecida relê o banco na hora, se ele mudou.
   */
  redirect(cwd: string, sessionId?: string): string | undefined {
    if (sessionId) {
      const room = this.map.sessions.get(sessionId) ?? (this.refresh() ? this.map.sessions.get(sessionId) : undefined);
      if (room) return room.path;
    }
    const key = pathKey(cwd);
    for (const [ws, room] of this.map.redirects) if (key === ws || key.startsWith(`${ws}/`)) return room.path;
    return undefined;
  }

  /** Nome do canal para a sala desta pasta. */
  roomName(path: string): string | undefined {
    return this.map.names.get(pathKey(path));
  }
}
