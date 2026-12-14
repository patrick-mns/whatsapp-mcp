# whatsapp-mcp

Conecta o Claude (e qualquer cliente MCP) ao seu WhatsApp pessoal: ler conversas, buscar mensagens, achar contatos e enviar mensagens.

> ⚠️ **Não oficial.** Usa o protocolo do WhatsApp Web via [Baileys](https://github.com/WhiskeySockets/Baileys), não a API oficial da Meta. Isso vai contra os termos de uso do WhatsApp e o número **pode ser banido**. Use com moderação, na sua própria conta, e nunca para envio em massa.

## Como funciona

```
 Claude Code ─┐                       ┌─────────────── daemon (127.0.0.1:47321) ───────────────┐
 Claude app  ─┼─ stdio ─ whatsapp-mcp ┼─ HTTP ─▶ API + token ─▶ Baileys ◀──▶ WhatsApp           │
 Cursor      ─┘   (um por cliente)    │          painel React (pareamento + agentes conectados) │
                                      │          SQLite (~/.whatsapp-mcp/store.db)              │
                                      └─────────────────────────────────────────────────────────┘
```

- **daemon**: dono da única conexão com o WhatsApp. Guarda conversas, contatos e mensagens num SQLite local com busca full‑text e serve o painel.
- **servidor MCP** (`whatsapp-mcp` sem argumentos): um processo leve por cliente MCP. Inicia o daemon sozinho se ele não estiver rodando e repassa as chamadas.
- **painel**: onboarding (QR code ou código de pareamento por número) e, depois de conectado, a lista de agentes MCP ligados ao daemon.

Vários clientes (Claude Code, Claude Desktop, Cursor…) compartilham a mesma sessão do WhatsApp sem derrubar uns aos outros.

## Instalação

Requer Node.js 22.13 ou mais novo.

```bash
npm install
npm run build
```

### Parear

```bash
node dist/index.js ui
```

Isso abre o painel no navegador. No celular: **Configurações › Aparelhos conectados › Conectar um aparelho** e escaneie o QR code (ou use "Conectar com número de telefone"). Na primeira conexão o WhatsApp envia o histórico, o que pode levar alguns minutos.

### Adicionar ao Claude Code

```bash
claude mcp add whatsapp --scope user -- node /caminho/para/whatsapp-mcp/dist/index.js
```

### Claude Desktop / outros clientes

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "node",
      "args": ["/caminho/para/whatsapp-mcp/dist/index.js"]
    }
  }
}
```

Se o daemon ainda não estiver pareado, o primeiro uso abre o painel automaticamente.

## Ferramentas MCP

| Ferramenta | O que faz |
| --- | --- |
| `whatsapp_status` | Conexão, conta pareada e tamanho do histórico local |
| `list_chats` | Conversas recentes, com filtro por nome, não lidas e grupos |
| `get_messages` | Mensagens de uma conversa (por JID, número ou nome), com paginação por data |
| `search_messages` | Busca full‑text, ignorando acentos e maiúsculas |
| `search_contacts` | Contatos por nome ou parte do número |
| `send_message` | Envia texto (opcionalmente respondendo uma mensagem) — marcada como escrita |
| `mark_read` | Marca uma conversa como lida — marcada como escrita |

As ferramentas de escrita vêm anotadas como não somente-leitura, então o cliente pede confirmação antes de usá-las.

## CLI

```
whatsapp-mcp            servidor MCP via stdio
whatsapp-mcp ui         inicia o daemon se preciso e abre o painel
whatsapp-mcp daemon     roda o daemon em primeiro plano
whatsapp-mcp status     estado do daemon e da conexão
whatsapp-mcp stop       encerra o daemon
```

| Variável | Padrão | |
| --- | --- | --- |
| `WHATSAPP_MCP_DIR` | `~/.whatsapp-mcp` | credenciais, banco e log |
| `WHATSAPP_MCP_PORT` | `47321` | porta do painel (usa outra livre se ocupada) |
| `WHATSAPP_MCP_LOG_LEVEL` | `warn` | log do Baileys (vai para `daemon.log`) |
| `WHATSAPP_MCP_OPEN_UI` | `1` | `0` impede abrir o navegador ao precisar parear |

## Segurança

- Tudo fica na sua máquina. `~/.whatsapp-mcp` é criado com permissão `700`. **Quem tiver essa pasta tem acesso à sua conta**: não a sincronize nem a coloque no git.
- O daemon só escuta em `127.0.0.1`, recusa requisições com outro `Host` (proteção contra DNS rebinding) e exige um token aleatório, gerado a cada início e gravado em `daemon.json` (`600`).
- O painel recebe o token embutido no HTML. Outros sites não conseguem lê-lo porque o daemon não envia cabeçalhos CORS.

## Desenvolvimento

```bash
npm run daemon      # daemon via tsx (src/)
npm run dev:ui      # Vite com proxy para o daemon; abra com ?token=<token de daemon.json>
npm run typecheck
npm test
```

```
src/
  core/      config, store (SQLite + FTS5), parse (mensagens → texto), whatsapp (Baileys), tools
  daemon/    servidor HTTP: API, SSE, presença de agentes, arquivos do painel
  mcp/       servidor MCP stdio, cliente do daemon
  index.ts   CLI
ui/          painel React (Vite) → dist/ui
test/        testes do store, parser e ferramentas
```

## Próximos passos

- Empacotar daemon + painel como app (Electron ou Tauri) com ícone na barra de menu
- Mídia: baixar e descrever imagens e transcrever áudios
- Enviar arquivos e reações
