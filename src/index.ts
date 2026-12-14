#!/usr/bin/env node
import { runDaemon, openBrowser } from './daemon/server.js';
import { readDaemonInfo } from './daemon/info.js';
import { ensureDaemon, runMcpServer } from './mcp/server.js';

const HELP = `whatsapp-mcp — conecta clientes MCP (como o Claude) ao seu WhatsApp

Uso:
  whatsapp-mcp            servidor MCP via stdio (é o que o Claude executa)
  whatsapp-mcp ui         inicia o daemon se preciso e abre o painel no navegador
  whatsapp-mcp daemon     roda o daemon em primeiro plano (conexão WhatsApp + painel)
  whatsapp-mcp status     mostra se o daemon está rodando
  whatsapp-mcp stop       encerra o daemon

Variáveis:
  WHATSAPP_MCP_DIR        pasta de dados (padrão ~/.whatsapp-mcp)
  WHATSAPP_MCP_PORT       porta do painel (padrão 47321)
  WHATSAPP_MCP_LOG_LEVEL  nível de log do Baileys (padrão warn)
`;

const [cmd, ...rest] = process.argv.slice(2);

switch (cmd) {
  case undefined:
  case 'mcp':
    await runMcpServer();
    break;
  case 'daemon':
    await runDaemon({ openOnPair: rest.includes('--open-on-pair') });
    break;
  case 'ui': {
    const d = await ensureDaemon();
    const url = `http://127.0.0.1:${d.port}`;
    console.log(`Painel: ${url}`);
    openBrowser(url);
    break;
  }
  case 'status': {
    const d = await readDaemonInfo();
    if (!d) {
      console.log('daemon parado');
      break;
    }
    const res = await fetch(`http://127.0.0.1:${d.port}/api/status`, { headers: { authorization: `Bearer ${d.token}` } });
    const s = (await res.json()) as { status: string; me: { jid: string } | null; agents: unknown[]; stats: { messages: number } };
    console.log(`daemon pid ${d.pid} em http://127.0.0.1:${d.port}`);
    console.log(`WhatsApp: ${s.status}${s.me ? ` (${s.me.jid})` : ''}`);
    console.log(`agentes conectados: ${s.agents.length} · mensagens guardadas: ${s.stats.messages}`);
    break;
  }
  case 'stop': {
    const d = await readDaemonInfo();
    if (!d) console.log('daemon já estava parado');
    else {
      process.kill(d.pid, 'SIGTERM');
      console.log(`daemon ${d.pid} encerrado`);
    }
    break;
  }
  case 'help':
  case '--help':
  case '-h':
    console.log(HELP);
    break;
  default:
    console.error(`comando desconhecido: ${cmd}\n\n${HELP}`);
    process.exit(1);
}
