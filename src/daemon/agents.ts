import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

export interface Agent {
  id: string;
  /** Client name the MCP client reported at initialize, e.g. "claude-code" or "claude-ai". */
  name: string;
  version: string | null;
  connectedAt: number;
  lastActivityAt: number | null;
  lastTool: string | null;
  toolCalls: number;
}

/** MCP clients currently attached to the daemon. Presence lasts as long as their stream stays open. */
export class AgentRegistry extends EventEmitter {
  private agents = new Map<string, Agent>();

  add(name: string, version: string | null): Agent {
    const agent: Agent = {
      id: randomUUID(),
      name,
      version,
      connectedAt: Date.now(),
      lastActivityAt: null,
      lastTool: null,
      toolCalls: 0,
    };
    this.agents.set(agent.id, agent);
    this.changed();
    return agent;
  }

  remove(id: string): void {
    if (this.agents.delete(id)) this.changed();
  }

  touch(id: string | undefined, tool: string): void {
    const a = id ? this.agents.get(id) : undefined;
    if (!a) return;
    a.lastActivityAt = Date.now();
    a.lastTool = tool;
    a.toolCalls++;
    this.changed();
  }

  list(): Agent[] {
    return [...this.agents.values()].sort((a, b) => a.connectedAt - b.connectedAt);
  }

  private changed(): void {
    this.emit('change', this.list());
  }
}
