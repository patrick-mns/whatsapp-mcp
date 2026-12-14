import type { Agent } from './api';
import { Bot } from './Bot';
import { brandFor } from './brands';

const W = 800;
const PHONE_X = 112;
const NODE_R = 30;
const BOT_X = 372;
const BOT_SIZE = 150;
const BOT_HALF = 46; // metade da largura do balão, onde os cabos encostam
const AGENT_X = 584;
const ROW = 80;

/**
 * Mesa de cabos: celular → mascote → agentes.
 * Um cabo pulsa quando o agente usou alguma ferramenta no último minuto.
 */
export function Switchboard({ agents, now, account, phone }: { agents: Agent[]; now: number; account: string; phone: string }) {
  const rows = Math.max(agents.length, 1);
  const H = Math.max(270, rows * ROW + 90);
  const cy = H / 2;
  const top = cy - ((rows - 1) * ROW) / 2;
  const isActive = (a: Agent) => a.lastActivityAt != null && now - a.lastActivityAt < 60_000;
  const anyActive = agents.some(isActive);

  return (
    <div className="board">
      <svg className="board-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Conexões: celular, ${agents.length} agente(s)`}>
        <defs>
          <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1" className="board-dot" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="url(#dots)" />

        {/* cabos */}
        <Cable d={`M${PHONE_X + NODE_R} ${cy} L${BOT_X - BOT_HALF} ${cy}`} active={anyActive} />
        {agents.length === 0 ? (
          <Cable d={curve(BOT_X + BOT_HALF, cy, AGENT_X - NODE_R, cy)} ghost />
        ) : (
          agents.map((a, i) => <Cable key={a.id} d={curve(BOT_X + BOT_HALF, cy, AGENT_X - NODE_R, top + i * ROW)} active={isActive(a)} />)
        )}

        {/* celular */}
        <g transform={`translate(${PHONE_X} ${cy})`}>
          <circle r={NODE_R} className="node" />
          <rect x="-9" y="-15" width="18" height="30" rx="4" className="glyph" />
          <path d="M-3 10 H3" className="glyph" />
        </g>
        <text x={PHONE_X} y={cy + NODE_R + 30} textAnchor="middle" className="b-name">{truncate(account, 24)}</text>
        <text x={PHONE_X} y={cy + NODE_R + 49} textAnchor="middle" className="b-sub">{phone}</text>

        {/* agentes */}
        {agents.length === 0 ? (
          <g transform={`translate(${AGENT_X} ${cy})`}>
            <circle r={NODE_R} className="node ghost" />
            <path d="M-8 0 H8 M0 -8 V8" className="glyph muted" />
            <text x={NODE_R + 18} y="-3" className="b-name muted">Seu agente</text>
            <text x={NODE_R + 18} y="16" className="b-sub">aparece aqui ao conectar</text>
          </g>
        ) : (
          agents.map((a, i) => <AgentNode key={a.id} agent={a} y={top + i * ROW} active={isActive(a)} now={now} />)
        )}
      </svg>

      <div className="board-bot" style={{ left: `${(BOT_X / W) * 100}%`, top: `${(cy / H) * 100}%`, width: `${(BOT_SIZE / W) * 100}%` }}>
        <Bot mood={anyActive ? 'busy' : 'happy'} size={BOT_SIZE} />
      </div>
    </div>
  );
}

function AgentNode({ agent, y, active, now }: { agent: Agent; y: number; active: boolean; now: number }) {
  const brand = brandFor(agent.name);
  const s = 1.05; // escala do logo 24×24
  return (
    <g transform={`translate(${AGENT_X} ${y})`} className={active ? 'agent-node on' : 'agent-node'}>
      {active && <circle r={NODE_R + 4} className="agent-ring" />}
      <circle r={NODE_R} className={brand.path ? 'node brand' : 'node'} style={brand.path ? { fill: brand.color } : undefined} />
      {brand.path ? (
        <path d={brand.path} transform={`translate(${-12 * s} ${-12 * s}) scale(${s})`} className="brand-logo" />
      ) : (
        <text y="7" textAnchor="middle" className="b-initial">{brand.title.slice(0, 1).toUpperCase()}</text>
      )}
      <text x={NODE_R + 18} y="-3" className="b-name">{truncate(brand.title, 18)}</text>
      <text x={NODE_R + 18} y="16" className="b-sub">
        {agent.lastTool && agent.lastActivityAt ? `${truncate(agent.lastTool, 16)} · ${ago(agent.lastActivityAt, now)}` : 'ainda sem chamadas'}
      </text>
    </g>
  );
}

function Cable({ d, active, ghost }: { d: string; active?: boolean; ghost?: boolean }) {
  return (
    <g className={`cable${active ? ' on' : ''}${ghost ? ' ghost' : ''}`}>
      <path d={d} className="cable-line" />
      {active && <path d={d} className="cable-pulse" />}
    </g>
  );
}

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  return `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
}

function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} d`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
