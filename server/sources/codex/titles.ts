// Nomes escolhidos pelo Codex Desktop/CLI, fora do rollout. Somente leitura: uma instância por CODEX_HOME.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { maskSecrets, truncate } from '../../../shared/activity';
import { isThreadId } from './rollout';

export class CodexSessionTitles {
  private version?: string;
  private titles = new Map<string, string>();

  constructor(private readonly home: string) {}

  /** Chamado uma vez por ciclo/conta; só relê o índice quando o arquivo muda. */
  refresh(): void {
    const path = join(this.home, 'session_index.jsonl');
    try {
      const st = statSync(path);
      const version = `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
      if (version === this.version) return;
      const titles = new Map<string, string>();
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        try {
          const row: unknown = JSON.parse(line);
          if (!row || typeof row !== 'object') continue;
          const { id, thread_name: name } = row as Record<string, unknown>;
          if (typeof id !== 'string' || !isThreadId(id) || typeof name !== 'string' || !name.trim()) continue;
          titles.set(id.toLowerCase(), truncate(maskSecrets(name.slice(0, 1_000)), 90));
        } catch {
          // Um append pode estar pela metade; as outras linhas continuam valendo.
        }
      }
      this.titles = titles;
      this.version = version;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.titles.clear();
        this.version = undefined;
      }
      // Falha transitória de leitura: preserva a última leitura e tenta no próximo ciclo.
    }
  }

  get(threadId: string): string | undefined {
    return this.titles.get(threadId.toLowerCase());
  }
}
