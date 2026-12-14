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

## App para Mac e Windows

O app (Electron) traz o painel numa janela própria e um ícone na barra de menu ou na bandeja, sem precisar de Node instalado. Baixe o `.dmg` ou o `.exe` em Releases.

- Fechar a janela deixa o app na bandeja; os agentes continuam funcionando mesmo depois de sair do app.
- O executável do app também é o servidor MCP: com `ELECTRON_RUN_AS_NODE=1` ele roda `dist/index.js` como Node. O botão "prompt" do painel já monta o comando certo.
- Os instaladores ainda não são assinados. No Mac, na primeira vez abra com clique direito → Abrir. No Windows, em "O Windows protegeu o computador", clique em Mais informações → Executar assim mesmo.

Para gerar localmente:

```bash
npm run dist:mac    # release/*.dmg (arm64 e x64)
npm run dist:win    # release/*.exe
npm run app         # roda o app sem empacotar
npm run icons       # regenera build/icon.png e assets/tray*.png
```

No GitHub, uma tag `v*` roda o workflow **Instaladores**, que gera os dois em máquinas Mac e Windows e cria um Release em rascunho.

## Instalação pelo terminal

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
| `send_audio` | Envia um arquivo de áudio, por padrão como mensagem de voz — marcada como escrita |
| `mark_read` | Marca uma conversa como lida — marcada como escrita |

As ferramentas de escrita vêm anotadas como não somente-leitura, então o cliente pede confirmação antes de usá-las.

### Áudio

O `send_audio` não gera voz: ele envia um arquivo que já existe. Assim o agente usa a ferramenta de voz que você já tem (um MCP de text-to-speech, o `say` do macOS, uma gravação) e passa o caminho do arquivo.

- Aceita mp3, m4a, aac, ogg, opus, wav, aiff, flac e webm, até 16 MB.
- Com o [ffmpeg](https://ffmpeg.org) instalado (`brew install ffmpeg` no Mac, `winget install ffmpeg` no Windows), o áudio vira mensagem de voz, com a duração e a onda do áudio, e qualquer formato da lista funciona. Para usar um ffmpeg em outro lugar, defina `WHATSAPP_MCP_FFMPEG`.
- Sem ffmpeg, `.ogg`/`.opus` saem como mensagem de voz e mp3/m4a/aac como arquivo de áudio; wav, aiff, flac e webm precisam do ffmpeg.
- `as_voice: false` envia como arquivo de áudio em vez de mensagem de voz.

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
  app/       processo principal do Electron (janela + bandeja)
  index.ts   CLI
ui/          painel React (Vite) → dist/ui
test/        testes do store, parser e ferramentas
```

## Próximos passos

- Assinar os instaladores (Apple Developer ID + notarização; certificado no Windows)
- Mídia: baixar e descrever imagens e transcrever áudios
- Enviar arquivos e reações
