# 📱 IPTV BR Manager Mobile (Estilo Netflix) — Guia Rápido

Este é o projeto nativo **Android / iOS (React Native + Expo)** criado a partir da casca aprovada no Figma e com todo o motor da **v2** do seu `iptv_br_manager_v2.py` portado:

* **4 Fontes Públicas Legais** (`iptv-org`, `iptv-org categorizada`, `iptv-com PT-BR`, `Free-TV`) com sincronização limpa.
* **Parser M3U v2 completo**: preserva `#EXTVLCOPT`, `#KODIPROP`, `#EXTGRP`, `#EXTHTTP` e aplica `User-Agent` / `Referer` no player e nos testes.
* **Testador paralelo honesto**: rejeita links do YouTube (`inválido`) e páginas HTML falsas, valida o 1º segmento de vídeo de listas HLS `.m3u8`, limita a 2 conexões simultâneas por servidor e tem botão **Cancelar teste**.
* **Seleção por clique (`✓`) + `Marcar todos` + `Desmarcar`** e exportação explícita (**Somente selecionados com ✓** ou **Todos visíveis**), deduplicação por menor latência, filtro **Somente Online**, cabeçalho **EPG Brasil (`x-tvg-url`)** e relatório **CSV (Excel)**.
* **Corrigir Minha Lista M3U**: abre sua lista `.m3u`/`.m3u8` do celular, testa os canais, busca substitutos online por nome exato ou aproximado (`substituído (revisar)`), permite troca manual e compartilha/salva a lista corrigida.
* **Configuração Android importante já pronta (`usesCleartextTraffic: true`)**: permite tocar streams abertos tanto `https://` quanto `http://` no Android 9+.

---

## Opção 1: Testar no seu celular em 1 minuto (sem precisar gerar APK antes!)

1. No seu celular Android (ou iPhone), instale na Play Store o app gratuito **Expo Go**.
2. No seu computador (com [Node.js](https://nodejs.org/) instalado), abra a pasta `iptv-br-mobile` no terminal e rode:
   ```bash
   npm install --legacy-peer-deps
   npx expo start
   ```
3. Vai aparecer um **QR Code** no terminal: abra o **Expo Go** no celular (estando no mesmo Wi-Fi) e escaneie o QR Code — o app abre na hora na tela do seu celular!

---

## Opção 2: Gerar o arquivo `.APK` instalável na nuvem (sem instalar Android Studio!)

O projeto já vem configurado no arquivo `eas.json` com `"buildType": "apk"` (para gerar direto o arquivo `.apk` de instalar no celular, e não `.aab` de loja).

1. Crie uma conta gratuita em [expo.dev](https://expo.dev/).
2. Na pasta `iptv-br-mobile`, rode no terminal:
   ```bash
   npm install --legacy-peer-deps
   npx eas-cli login
   npx eas-cli build -p android --profile preview
   ```
3. Confirme com `Enter` quando ele perguntar se deseja gerar a chave Android (*Keystore*) automaticamente.
4. Em poucos minutos ele te entrega um **link / QR Code direto para baixar o `.apk`** e instalar no seu Android!

---

## Opção 3: Gerar o `.APK` pelo GitHub Actions (100% gratuito)

Já deixei pronto o arquivo `.github/workflows/gerar-apk-android.yml` dentro do projeto:
1. Suba esta pasta `iptv-br-mobile` em um repositório no seu GitHub.
2. Entre na aba **Actions** do repositório → clique em **Gerar APK Android (IPTV BR Manager)** → clique em **Run workflow**.
3. Quando ficar verde, baixe o arquivo **`IPTV-BR-Manager-v2-Android-APK`** pronto para instalar!
