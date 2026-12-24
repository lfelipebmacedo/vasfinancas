# AGENTS.md — Guia para Agentes de Código (Vasfinanças)

Este arquivo descreve a arquitetura, convenções e regras obrigatórias para qualquer agente de IA ou contribuidor trabalhando neste repositório.

---

## Visão Geral & Princípios

- **Sem build step e sem `node_modules`:** o projeto é 100% estático (HTML5 + CSS3 + Vanilla JavaScript com ES Modules nativos). **Não introduza** bundlers, frameworks ou dependências npm sem solicitação explícita.
- **PWA + Armazenamento híbrido:** funciona 100% offline/local via `localStorage` e sincroniza opcionalmente com Firebase (Authentication Google + Firestore) no plano Spark gratuito.
- **Idioma:** toda a interface, mensagens ao usuário e documentação devem permanecer em **pt-BR**.

---

## Mapa de Arquivos

| Arquivo | Responsabilidade |
| :--- | :--- |
| `index.html` | Estrutura das abas (`Resumo`, `Ano`, `Lançamentos`, `Parcelas`, `Contas e fixos`, `Dados & Sync`), modal de lançamento e login gate. |
| `styles/main.css` | Estilos responsivos, suporte a tema claro/escuro/auto e layout mobile. |
| `src/utils.js` | Constantes (`DONOS`, `CONTAS_CASA`, `CATEGORIES`, `TYPES`), formatação BRL/datas, normalização (`slug`) e exportação CSV/TSV segura contra formula injection. |
| `src/engine.js` | **Engine pura** (`deriveState`, `buildBaseItems`): combina base inicial + coleções do usuário e calcula totais mensais, divisão, parcelas, assinaturas e pagamentos órfãos. Mantenha livre de DOM. |
| `src/csv-import.js` | Parser de faturas CSV multi-banco (Nubank, Mercado Pago, Itaú, Banco do Brasil), decodificação UTF-8/Windows-1252, detecção de parcelas e duplicatas. |
| `src/storage.js` | Camada `HybridStorage` (`localStorage` + Firestore em tempo real + backup/restauração JSON). |
| `src/firebase-config.js` | Configuração web pública do Firebase (nunca colocar chaves privadas aqui). |
| `src/app.js` | Orquestração da UI, eventos, renderização das telas e integração com `HybridStorage` e `deriveState`. |
| `sw.js` | Service Worker do PWA (`CACHE_NAME` e lista `ASSETS`). |
| `tests/engine.test.js` | Testes automatizados usando `node:test` nativo. |
| `ROADMAP.md` | Backlog priorizado de melhorias de produto. |

---

## Comandos

```bash
# Rodar todos os testes automatizados (obrigatório antes de commitar)
npm test

# Subir servidor local em http://localhost:4173
npm run dev

# Deploy manual no Firebase Hosting (o CI faz automaticamente em push na main)
npm run deploy
```

---

## Regras Obrigatórias

1. **Privacidade e segurança (repositório público):**
   - **Nunca** versione `dados.json`, `firestore.rules`, arquivos `.env*` ou chaves de conta de serviço (`*firebase-adminsdk*.json`).
   - Mantenha exemplos genéricos apenas em `firestore.rules.example` e `firebase-config.example.js`.
2. **Testes compatíveis com CI:**
   - `dados.json` é ignorado no Git. Todo teste em `tests/` **deve funcionar sem `dados.json` presente** (usando fixtures sintéticas quando o arquivo local não existir).
   - Toda alteração em lógica de negócio (`src/engine.js`, `src/csv-import.js`, `src/utils.js`, `src/storage.js`) deve incluir ou atualizar testes em `tests/engine.test.js`.
3. **Cache do PWA (`sw.js` e `index.html`):**
   - Ao adicionar novos arquivos em `src/` ou `styles/`, inclua-os em `ASSETS` no `sw.js`.
   - Ao alterar CSS ou JS para produção, incremente `CACHE_NAME` em `sw.js` e o parâmetro `?v=` em `index.html` para evitar cache obsoleto nos celulares.
4. **Deploy no Firebase Hosting (`firebase.json`):**
   - Ao criar novos arquivos de documentação ou configuração na raiz do repositório, adicione-os à lista `hosting.ignore` em `firebase.json` para não publicá-los no site.
5. **CI/CD (`.github/workflows/deploy.yml`):**
   - Todo push ou PR para `main` executa `npm test`.
   - Pushes na `main` publicam automaticamente no Firebase Hosting usando o secret `FIREBASE_SERVICE_ACCOUNT_VASFINANCAS`.
