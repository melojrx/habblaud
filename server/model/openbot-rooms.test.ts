import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  buildOpenBotRoomMap,
  OpenBotRooms,
  readOpenBotDb,
  type OpenBotAgent,
  type OpenBotChannel,
  type OpenBotData,
  type OpenBotThread,
} from './openbot-rooms';

const WS = (id: string) => `/home/u/OpenBot/Agents/${id}`;
const agents: OpenBotAgent[] = [
  { id: 'a-hal', workspacePath: WS('a-hal'), name: 'HAL' },
  { id: 'a-abr', workspacePath: WS('a-abr'), name: 'HAL · Abratens' },
  { id: 'a-tl', workspacePath: WS('a-tl'), name: 'Tech Lead' },
  { id: 'a-portal', workspacePath: WS('a-portal') },
  { id: 'a-solo', workspacePath: WS('a-solo') },
];
const channels: OpenBotChannel[] = [
  { id: 'c1', name: 'Abratens', archived: false, leadAgentId: 'a-abr', memberIds: ['a-abr', 'a-tl', 'a-hal'], folders: ['/home/u/Projetos/Abratens'] },
  { id: 'c2', name: 'Homelab', archived: false, leadAgentId: 'a-hal', memberIds: ['a-hal', 'a-tl'], folders: ['/home/u/Vault/homelab'] },
  { id: 'c3', name: 'Portal Dados Abertos', archived: false, leadAgentId: 'a-portal', memberIds: ['a-portal'], folders: [] },
  { id: 'c4', name: 'Antigo', archived: true, leadAgentId: 'a-solo', memberIds: ['a-solo'], folders: ['/home/u/Projetos/antigo'] },
];
const threads: OpenBotThread[] = [
  { id: 'openbot-thread-a-hal', agentId: 'a-hal', title: 'HAL' },
  { id: 'openbot-thread-a-tl', agentId: 'a-tl', title: 'Tech Lead' },
  { id: 'openbot-thread-a-abr', agentId: 'a-abr', title: 'HAL · Abratens' },
  { id: 't-abr-tl', agentId: 'a-tl', title: 'Abratens' },
  { id: 't-home-hal', agentId: 'a-hal', title: 'Homelab' },
  { id: 't-velho', agentId: 'a-hal', title: 'Canal Excluído' },
  { id: 't-portal', agentId: 'a-portal', title: 'Portal Dados Abertos ' },
  { id: 't-fantasma', agentId: 'a-fantasma', title: 'Abratens' },
];
const sid = (t: string) => `s:${t}`;
const data: OpenBotData = {
  agents,
  channels,
  threads,
  sessions: [...threads.map((t) => ({ externalId: sid(t.id), threadId: t.id })), { externalId: 's:x', threadId: 'nao-existe' }],
};

describe('buildOpenBotRoomMap', () => {
  const map = buildOpenBotRoomMap(data);

  it('leva o líder para a sala do canal, na pasta do canal e com o nome do canal', () => {
    expect(map.redirects.get(WS('a-abr').toLowerCase())).toEqual({ path: '/home/u/Projetos/Abratens', name: 'Abratens' });
    expect(map.names.get('/home/u/projetos/abratens')).toBe('Abratens');
  });

  it('agente líder de um canal fica nele mesmo sendo membro de outros', () => {
    expect(map.redirects.get(WS('a-hal').toLowerCase())?.name).toBe('Homelab');
  });

  it('membro de vários canais sem liderar nenhum continua na própria sala', () => {
    expect(map.redirects.has(WS('a-tl').toLowerCase())).toBe(false);
  });

  it('canal sem pasta usa o workspace do líder como sala, com o nome do canal', () => {
    expect(map.redirects.get(WS('a-portal').toLowerCase())).toEqual({ path: WS('a-portal'), name: 'Portal Dados Abertos' });
    expect(map.names.get(WS('a-portal').toLowerCase())).toBe('Portal Dados Abertos');
  });

  it('ignora canais arquivados', () => {
    expect(map.redirects.has(WS('a-solo').toLowerCase())).toBe(false);
    expect(map.names.has('/home/u/projetos/antigo')).toBe(false);
  });

  it('membro de um único canal vai para ele', () => {
    const m = buildOpenBotRoomMap({
      agents: [{ id: 'x', workspacePath: WS('x') }, { id: 'y', workspacePath: WS('y') }],
      channels: [{ id: 'c', name: 'Canal', archived: false, leadAgentId: 'x', memberIds: ['x', 'y'], folders: [] }],
      threads: [],
      sessions: [],
    });
    expect(m.redirects.get(WS('y').toLowerCase())).toEqual({ path: WS('x'), name: 'Canal' });
  });

  it('especialista em canal vai para a sala do canal', () => {
    expect(map.sessions.get(sid('t-abr-tl'))).toEqual({ path: '/home/u/Projetos/Abratens', name: 'Abratens' });
  });

  it('conversa direta com quem lidera canal vai para o canal', () => {
    expect(map.sessions.get(sid('openbot-thread-a-abr'))).toEqual({ path: '/home/u/Projetos/Abratens', name: 'Abratens' });
  });

  it('conversa direta com quem não lidera canal fica na sala própria com o nome do agente', () => {
    expect(map.sessions.get(sid('openbot-thread-a-tl'))).toEqual({ path: WS('a-tl'), name: 'Tech Lead' });
    expect(map.names.get(WS('a-tl').toLowerCase())).toBe('Tech Lead');
  });

  it('thread de canal excluído ou renomeado não tem entrada', () => {
    expect(map.sessions.has(sid('t-velho'))).toBe(false);
  });

  it('sessão de thread ou agente desconhecido é ignorada', () => {
    expect(map.sessions.has('s:x')).toBe(false);
    expect(map.sessions.has(sid('t-fantasma'))).toBe(false);
  });

  it('título com espaço sobrando casa com o canal', () => {
    expect(map.sessions.get(sid('t-portal'))).toEqual({ path: WS('a-portal'), name: 'Portal Dados Abertos' });
  });

  it('reconhece a conversa direta com ids no formato real do OpenBot', () => {
    // No OpenBot o id do agente já começa com "agent-" e a conversa direta é "openbot-thread-" + id do agente;
    // o agente também traz o threadId da conversa direta.
    const m = buildOpenBotRoomMap({
      agents: [
        { id: 'agent-r1', workspacePath: WS('agent-r1'), name: 'Real' },
        { id: 'agent-r2', workspacePath: WS('agent-r2'), name: 'Outro', threadId: 'thread-direta-r2' },
      ],
      channels: [],
      threads: [
        { id: 'openbot-thread-agent-r1', agentId: 'agent-r1', title: 'Real' },
        { id: 'thread-direta-r2', agentId: 'agent-r2', title: 'Outro' },
      ],
      sessions: [
        { externalId: 'e1', threadId: 'openbot-thread-agent-r1' },
        { externalId: 'e2', threadId: 'thread-direta-r2' },
      ],
    });
    expect(m.sessions.get('e1')).toEqual({ path: WS('agent-r1'), name: 'Real' });
    expect(m.sessions.get('e2')).toEqual({ path: WS('agent-r2'), name: 'Outro' });
  });

  it('sala de canal mantém o nome do canal mesmo com agente de mesmo workspace', () => {
    expect(map.names.get(WS('a-portal').toLowerCase())).toBe('Portal Dados Abertos');
  });
});

describe('OpenBotRooms', () => {
  it('sessão conhecida vai para a sala da conversa, mesmo fora da pasta do agente', () => {
    const rooms = new OpenBotRooms({ dbPath: '/x/openbot.db', read: () => data, mtime: () => 1 });
    rooms.refresh();
    expect(rooms.redirect(WS('a-tl'), sid('openbot-thread-a-tl'))).toBe(WS('a-tl'));
    expect(rooms.redirect(WS('a-tl'), sid('t-abr-tl'))).toBe('/home/u/Projetos/Abratens');
  });

  it('sessão desconhecida usa a regra por agente', () => {
    const rooms = new OpenBotRooms({ dbPath: '/x/openbot.db', read: () => data, mtime: () => 1 });
    rooms.refresh();
    expect(rooms.redirect(WS('a-hal'), 'sem-registro')).toBe('/home/u/Vault/homelab');
  });

  it('avisa onChange quando o banco mudou, inclusive quando a releitura vem de redirect', () => {
    let mtime = 1;
    let changes = 0;
    const rooms = new OpenBotRooms({ dbPath: '/x/openbot.db', read: () => data, mtime: () => mtime, onChange: () => changes++ });
    rooms.refresh();
    expect(changes).toBe(1);
    rooms.refresh();
    expect(changes).toBe(1);
    mtime = 2;
    rooms.redirect(WS('a-tl'), 'sessao-nova');
    expect(changes).toBe(2);
  });

  it('banco ilegível também avisa onChange (as salas somem e precisam ser recalculadas)', () => {
    let mtime = 1;
    let fail = false;
    let changes = 0;
    const rooms = new OpenBotRooms({
      dbPath: '/x/openbot.db',
      read: () => {
        if (fail) throw new Error('locked');
        return data;
      },
      mtime: () => mtime,
      onChange: () => changes++,
    });
    rooms.refresh();
    fail = true;
    mtime = 2;
    rooms.refresh();
    expect(changes).toBe(2);
  });

  it('sessão nova relê o banco na hora quando ele mudou, e só então', () => {
    let mtime = 1;
    let calls = 0;
    let current: OpenBotData = data;
    const rooms = new OpenBotRooms({
      dbPath: '/x/openbot.db',
      read: () => {
        calls++;
        return current;
      },
      mtime: () => mtime,
    });
    rooms.refresh();
    expect(rooms.redirect(WS('a-tl'), 'nova')).toBeUndefined();
    expect(rooms.redirect(WS('a-tl'), 'nova')).toBeUndefined();
    expect(calls).toBe(1);
    current = { ...data, sessions: [...data.sessions, { externalId: 'nova', threadId: 'openbot-thread-a-tl' }] };
    mtime = 2;
    expect(rooms.redirect(WS('a-tl'), 'nova')).toBe(WS('a-tl'));
    expect(calls).toBe(2);
  });
  it('redireciona a pasta do agente e as subpastas dela, e devolve o nome da sala', () => {
    const rooms = new OpenBotRooms({ dbPath: '/x/openbot.db', read: () => data, mtime: () => 1 });
    expect(rooms.refresh()).toBe(true);
    expect(rooms.redirect(`${WS('a-abr')}/`)).toBe('/home/u/Projetos/Abratens');
    expect(rooms.redirect(`${WS('a-abr')}/lab/sub`)).toBe('/home/u/Projetos/Abratens');
    expect(rooms.redirect(`${WS('a-abr')}-outro`)).toBeUndefined();
    expect(rooms.redirect('/home/u/Projetos/Abratens')).toBeUndefined();
    expect(rooms.roomName('/home/u/Projetos/Abratens/')).toBe('Abratens');
  });

  it('só relê quando o banco muda e fica vazio quando a leitura falha', () => {
    let mtime = 1;
    let calls = 0;
    let fail = false;
    const rooms = new OpenBotRooms({
      dbPath: '/x/openbot.db',
      read: () => {
        calls++;
        if (fail) throw new Error('locked');
        return data;
      },
      mtime: () => mtime,
    });
    expect(rooms.refresh()).toBe(true);
    expect(rooms.refresh()).toBe(false);
    expect(calls).toBe(1);
    mtime = 2;
    fail = true;
    expect(rooms.refresh()).toBe(true);
    expect(rooms.redirect(WS('a-abr'))).toBeUndefined();
  });

  it('sem banco não faz nada', () => {
    const rooms = new OpenBotRooms({ dbPath: '/x/openbot.db', read: () => data, mtime: () => undefined });
    expect(rooms.refresh()).toBe(false);
    expect(rooms.redirect(WS('a-abr'))).toBeUndefined();
  });
});

describe('readOpenBotDb', () => {
  it('lê agentes e canais das projeções do OpenBot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'habblaud-openbot-'));
    try {
      const file = join(dir, 'openbot.db');
      const db = new DatabaseSync(file);
      db.exec('create table projection_agents (agent_id text, agent_json text)');
      db.exec('create table projection_channels (channel_id text, channel_json text)');
      db.prepare('insert into projection_agents values (?, ?)').run('a-abr', JSON.stringify({ id: 'a-abr', name: 'HAL', workspacePath: WS('a-abr'), threadId: 'openbot-thread-a-abr' }));
      db.prepare('insert into projection_agents values (?, ?)').run('a-sem', JSON.stringify({ id: 'a-sem' }));
      db.prepare('insert into projection_channels values (?, ?)').run(
        'c1',
        JSON.stringify({ id: 'c1', name: 'Abratens', archived: false, leadAgentId: 'a-abr', members: [{ agentId: 'a-abr' }], folders: ['/p/abr'] }),
      );
      db.prepare('insert into projection_channels values (?, ?)').run('c2', '{"id":"c2"');
      db.close();
      // Banco sem projection_threads/projection_provider_sessions (OpenBot mais antigo): listas vazias, sem erro.
      expect(readOpenBotDb(file)).toEqual({
        agents: [{ id: 'a-abr', workspacePath: WS('a-abr'), name: 'HAL', threadId: 'openbot-thread-a-abr' }],
        channels: [{ id: 'c1', name: 'Abratens', archived: false, leadAgentId: 'a-abr', memberIds: ['a-abr'], folders: ['/p/abr'] }],
        threads: [],
        sessions: [],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lê threads e sessões do provedor', () => {
    const dir = mkdtempSync(join(tmpdir(), 'habblaud-openbot-'));
    try {
      const file = join(dir, 'openbot.db');
      const db = new DatabaseSync(file);
      db.exec('create table projection_agents (agent_id text, agent_json text)');
      db.exec('create table projection_channels (channel_id text, channel_json text)');
      db.exec('create table projection_threads (thread_id text, agent_id text, title text)');
      db.exec('create table projection_provider_sessions (id text, thread_id text, provider text, external_session_id text)');
      db.prepare('insert into projection_threads values (?, ?, ?)').run('openbot-thread-agent-a-abr', 'a-abr', 'HAL');
      db.prepare('insert into projection_threads values (?, ?, ?)').run('t-c1', 'a-abr', 'Abratens');
      db.prepare('insert into projection_provider_sessions values (?, ?, ?, ?)').run('ps1', 't-c1', 'antigravity', 'conv-1');
      db.prepare('insert into projection_provider_sessions values (?, ?, ?, ?)').run('ps2', 't-c1', 'codex', null);
      db.close();
      const data = readOpenBotDb(file);
      expect(data.threads).toEqual([
        { id: 'openbot-thread-agent-a-abr', agentId: 'a-abr', title: 'HAL' },
        { id: 't-c1', agentId: 'a-abr', title: 'Abratens' },
      ]);
      expect(data.sessions).toEqual([{ externalId: 'conv-1', threadId: 't-c1' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
