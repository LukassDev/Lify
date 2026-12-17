# Lify Stream API

Backend Node.js independente para resolver e encaminhar áudio do YouTube. O
serviço oferece `GET /health` para monitoramento e
`GET /stream/:videoId?profile=standard` como perfil usado pelo app; também
aceita `dataSaver` para poupança de dados. Downloads explícitos
usam `GET /download/:videoId?profile=standard`.

## Resolvedores

- **yt-dlp (padrão):** resolve o áudio antes de iniciar o streaming. Evita as
  interrupções `403` observadas nas URLs Innertube após o primeiro bloco.
- **Innertube (opcional, `YT_RESOLVER=innertube`):** usa `youtubei.js@^18` e chama os clientes
  `ANDROID_VR`, `IOS` e `TV`, nessa ordem, até um deles devolver um formato de
  áudio decifrado. Não usa cookies. Timeout de 8 segundos por resolução.
  - `standard`: maior bitrate ≤128 kbps; senão ≤160; senão o melhor.
  - `dataSaver`: maior bitrate ≤64 kbps; senão ≤96; senão o pior.
  - A sessão Innertube é única e criada de forma preguiçosa. É aquecida no
    arranque (`npm start`/`npm run dev`), não ao criar a app. É recriada a cada
    ~6 horas ou após 3 falhas seguidas.
- **Fallback:** quando o Innertube é ativado, falhas de resolução usam yt-dlp.
  Uma URL que devolve `403`/`410` antes do início da resposta é renovada uma vez,
  incluindo quando a URL original já veio do yt-dlp.
  Enquanto o Innertube resolve a faixa, o servidor prepara a URL yt-dlp em
  paralelo (limitada às mesmas quatro resoluções simultâneas em segundo plano).
  Se um bloco posterior falhar, uma nova requisição pode reutilizar essa URL.
  Isso ainda não produz uma transição sem interrupções: os formatos podem ser
  diferentes e o player precisa reabrir a faixa na posição correspondente.
- **Downloads diretos:** `/download/:videoId` usa sempre yt-dlp para baixar o
  áudio completo para um temporário no servidor. Só envia o arquivo ao app após
  o yt-dlp concluir com sucesso e o arquivo ser validado. Isso não altera o
  resolvedor principal de `/stream`.
- **Escolher resolvedor:** o padrão é yt-dlp; `YT_RESOLVER=ytdlp` também o mantém.
  Ative o modo alternativo explicitamente com `YT_RESOLVER=innertube`.
- Os logs `[stream]` indicam o resolvedor usado no campo `resolver`
  (`innertube` ou `ytdlp`).

## Blocos de upstream (Innertube)

- Para URLs do Innertube, o proxy pede ao googlevideo blocos `bytes=a-b` de no
  máximo `UPSTREAM_CHUNK_BYTES` bytes (padrão `262144`, 256 KB), em sequência,
  numa ligação keep-alive partilhada, e escreve cada bloco na mesma resposta ao app.
- O padrão vem de uma medição: o googlevideo respondeu `206` a Range limitado
  até 256 KB, em qualquer offset e em pedidos seguidos na mesma URL, e `403` a
  partir de 512 KB ou com Range aberto/ausente. Valores acima de 256 KB tendem a
  receber `403`.
- `UPSTREAM_CHUNK_BYTES` aceita apenas inteiros positivos; valores inválidos usam o padrão.
- Sem `Range` do app: `200` com `Content-Length` = tamanho total e sem `Content-Range`.
- Com `Range: bytes=N-M` ou `bytes=N-`: `206` com `Content-Range` e `Content-Length`
  do intervalo, limitado ao tamanho total. Outros formatos de `Range` são tratados
  como ausentes.
- Se o primeiro bloco devolver `403`/`410`, o cache da faixa é apagado e a
  resolução é repetida uma vez pelo yt-dlp. Se um bloco posterior devolver
  `403`/`410`, o cache é apagado, a resposta é encerrada e a próxima tentativa
  da mesma faixa usa yt-dlp durante até dois minutos. O app repete o pedido a
  partir da posição atual.
- Os logs `[stream]` incluem `chunks` (blocos pedidos) e `chunkBytes`. URLs do
  yt-dlp não usam blocos.

## Streaming e latência

- URLs resolvidas são mantidas em cache por até 45 minutos (até 500 entradas),
  sem ultrapassar a expiração indicada pelo YouTube.
- Pedidos simultâneos pela mesma faixa compartilham uma única resolução.
- O serviço executa no máximo quatro resoluções simultâneas; pedidos acima do
  limite recebem `503` com `Retry-After: 2`.
- A resolução yt-dlp tem timeout de 45 segundos. A conexão upstream tem
  timeout de 30 segundos e o fluxo de áudio tem timeout de inatividade de
  30 segundos.

O cache contém apenas metadados/URLs temporárias de resolução, não o áudio.
Assim, o encaminhamento continua compatível com pedidos `Range` e seek, sem
armazenar conteúdo protegido ou servir URLs depois da expiração.

Rotas de catálogo usadas pelo cliente web:

- `GET /catalog/search?q=...&type=song|artist`
- `GET /catalog/suggestions?q=...`
- `GET /catalog/artist/:id`
- `GET /catalog/collection/:kind/:id` (`album` ou `playlist`)
- `GET /catalog/related/:videoId`

O navegador não pode chamar diretamente a API privada do YouTube Music por
CORS. Na web, o app usa essas rotas do backend; no mobile, continua usando
`youtubei.js` diretamente.

## Executar localmente

Requer Node.js 22 ou superior e FFmpeg com o codificador libx264 disponível no PATH (ou em `FFMPEG_PATH`). O canvas usa Innertube por padrão, independentemente do resolvedor de áudio, escolhendo vídeo MP4 até 480p quando disponível; se a resolução falhar, usa yt-dlp. Os clipes `/canvas/:videoId` são gerados a partir da metade do vídeo, com duração de até oito segundos. O FFmpeg acede ao vídeo pelo proxy local com suporte a Range e blocos Innertube limitados: normalmente não precisa transferir toda a primeira metade, embora possa precisar de metadados e fotogramas anteriores ao ponto de corte. O tempo depende do upstream e da codificação. Até seis clipes de até 16 MiB ficam em memória durante cinco minutos para evitar nova geração no loop. A geração é limitada e deixa capacidade de resolução para o áudio.

```powershell
npm install
npm run dev
```

Por padrão, o servidor escuta na porta `4000`.

Por padrão, o yt-dlp usa cookies do Chrome. Se o YouTube responder
`Sign in to confirm you're not a bot`, inicie sessão no YouTube no Chrome e
reinicie o servidor. Para usar outro navegador, configure, por exemplo,
`YT_COOKIES_FROM_BROWSER=firefox` em `backend/.env`. Defina
`YT_COOKIES_FROM_BROWSER=` para desativar a leitura do navegador (por exemplo,
num servidor sem interface gráfica). O navegador e o perfil têm de
estar acessíveis ao processo do servidor. Alguns navegadores podem precisar de
ser fechados ou de acesso ao gestor de chaves para ler os cookies.

Em servidores sem navegador, `YT_COOKIES` aceita o conteúdo de um ficheiro de
cookies em formato Netscape; esta opção tem prioridade sobre o navegador.
Cookies dão acesso à conta: mantenha-os privados e fora do Git. O YouTube pode
exigir uma sessão renovada ou continuar a bloquear pedidos mesmo com cookies.

## Publicar no Render

O arquivo `../render.yaml` contém o blueprint de deploy. Crie um Web Service a
partir desse blueprint; ele já define `Backend/` como raiz, instala com `npm ci`,
inicia com `npm start` e verifica `/health`.

Também é possível criar um Web Service manualmente com:

- **Root Directory:** `Backend`
- **Build Command:** `npm ci`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`
- **Runtime:** Node

O app usa sempre o perfil `dataSaver`. Se hospedar uma cópia própria do backend,
informe seu endereço HTTPS em **Ajustes → Servidor de áudio** no app.

Para clientes web, a API habilita CORS por padrão porque não usa cookies nem
credenciais de navegador. Para restringir as origens permitidas, defina
`CORS_ORIGINS` como uma lista separada por vírgulas, por exemplo
`https://lify.example,https://preview.lify.example`. CORS não substitui
autenticação nem controle de acesso; a API continua pública.

## Testes

```powershell
npm test
```
