import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codexHome, threadId } from '../../test/codex-fixtures';
import { CodexSessionTitles } from './titles';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

describe('nomes de sessões no índice do Codex', () => {
  it('aceita linhas válidas, ignora linhas parciais e usa a última renomeação', () => {
    const home = codexHome();
    cleanups.push(home.cleanup);
    const id = threadId(1);
    const index = join(home.dir, 'session_index.jsonl');
    writeFileSync(index, [
      JSON.stringify({ id, thread_name: 'Antigo' }),
      'linha quebrada',
      JSON.stringify({ id: threadId(2), thread_name: 123 }),
      JSON.stringify({ id: 'inválido', thread_name: 'Não é uma sessão' }),
      JSON.stringify({ id: id.toUpperCase(), thread_name: '  Nome real\n da conversa  ' }),
      '{"id":',
    ].join('\n'));
    const titles = new CodexSessionTitles(home.dir);
    titles.refresh();
    expect(titles.get(id)).toBe('Nome real da conversa');
    expect(titles.get(threadId(2))).toBeUndefined();
    rmSync(index);
    titles.refresh();
    expect(titles.get(id)).toBeUndefined();
    writeFileSync(index, JSON.stringify({ id, thread_name: 'Criado novamente' }));
    titles.refresh();
    expect(titles.get(id)).toBe('Criado novamente');
  });

  it('aplica a mesma máscara de segredos e limite de exibição do título do rollout', () => {
    const home = codexHome();
    cleanups.push(home.cleanup);
    const id = threadId(1);
    writeFileSync(join(home.dir, 'session_index.jsonl'), JSON.stringify({ id, thread_name: `OPENAI_API_KEY=sk-${'x'.repeat(40)} ${'z'.repeat(150)}` }));
    const titles = new CodexSessionTitles(home.dir);
    titles.refresh();
    expect(titles.get(id)).not.toContain('sk-');
    expect(titles.get(id)!.length).toBeLessThanOrEqual(90);
  });
});
