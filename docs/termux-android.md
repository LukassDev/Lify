# Iniciar o servidor pelo Termux no Android

O Lify pode pedir ao Termux para iniciar o servidor automaticamente. O Termux, Node.js, yt-dlp, FFmpeg e as dependências do backend continuam necessários no celular. A internet continua necessária para conteúdo online.

## Configuração inicial

1. Instale o Termux e configure o backend como já faz normalmente. Confirme no Termux que ele inicia e que `curl http://127.0.0.1:4000/health` retorna `{"status":"ok"}`.
2. No Termux, permita chamadas de aplicativos externos. Edite `~/.termux/termux.properties` e adicione ou altere a linha `allow-external-apps=true`. Execute `termux-reload-settings` ou reinicie o Termux. Não duplique uma linha existente para a mesma propriedade.
3. Crie o script `~/.lify/start-server.sh`. Ajuste o caminho abaixo para a pasta **backend** que contém seu `index.js` (pode usar `pwd` nessa pasta para descobri-lo):

   ```sh
   mkdir -p ~/.lify
   nano ~/.lify/start-server.sh
   ```

   Conteúdo, substituindo o caminho de exemplo:

   ```sh
   #!/data/data/com.termux/files/usr/bin/bash
   cd "$HOME/Lify/backend" || exit 1
   export HOST=127.0.0.1 PORT=4000
   exec node --env-file-if-exists=.env index.js >> "$HOME/.lify/server.log" 2>&1
   ```

   Salve e execute `chmod 700 ~/.lify/start-server.sh`. Use uma cópia atualizada do backend: a opção `HOST` requer a alteração incluída nesta versão. Se o seu comando atual for diferente, substitua a última linha pelo comando que você já usa, mantendo o `cd` e as variáveis acima. O script e a configuração do Termux permanecem no celular, mesmo após atualizar o APK.
4. Instale um **novo APK** do Lify gerado com esta alteração (não funciona no Expo Go nem em APKs antigos). Nas configurações Android do Lify, em Permissões / permissões adicionais, permita executar comandos no Termux. Os nomes variam conforme o Android.
5. No Lify, abra **Ajustes → Servidor de áudio → Usar servidor no Termux**. Nas próximas aberturas, com esse endereço selecionado, o Lify tenta iniciar o servidor se ele ainda não estiver respondendo. Para voltar a um servidor externo, salve o endereço dele no mesmo menu.

Se não conectar, confira `~/.lify/server.log`, se o script inicia manualmente com `bash ~/.lify/start-server.sh`, se `allow-external-apps=true` está ativo e se o Lify tem a permissão. Feche o servidor manual antes de testar o script para evitar conflito de porta. O Termux pode mostrar notificações e o Android pode encerrar processos em segundo plano; as configurações de bateria do dispositivo podem afetar a reprodução. O Lify não instala nem atualiza as dependências do Termux.

A permissão de executar comandos dá ao aplicativo autorizado acesso amplo ao ambiente do Termux; conceda-a somente a aplicativos confiáveis. Referência: https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent
