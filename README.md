# Vasfinanças

Organizador financeiro pessoal para **casais**, construído com **HTML + CSS + Vanilla JavaScript (ES Modules)** sem dependências de build, suporte a **PWA** (instalável no celular) e armazenamento **híbrido gratuito** — funciona 100% local no navegador de imediato e sincroniza em tempo real entre dois dispositivos via **Firebase Spark (R$ 0)**.

> Identidade visual inspirada no **Vasco da Gama** (com suporte a tema claro, escuro e automático).

---

## Recursos

- **Resumo mensal:** total a pagar, valor já pago, divisão automática **50/50** nos lançamentos compartilhados, alertas de contas da casa pendentes, marcação de mês quitado e detalhamento por tipo e categoria.
- **Visão anual:** gráfico de barras empilhadas por tipo de gasto em todos os meses cadastrados, diferenciando faturas fechadas/abertas de previsões futuras.
- **Lançamentos:**
  - Fila **"Falta classificar"** com sugestão automática baseada no histórico do estabelecimento.
  - Filtros combináveis (mês, pessoa, tipo, categoria, cartão, situação), busca textual, agrupamento dinâmico e marcação individual de pagamento.
  - **Criar, editar e excluir** qualquer lançamento diretamente na tela (com geração automática de parcelas futuras).
  - **Exportação CSV** e **Copiar para planilha** (TSV).
- **Parcelas:** acompanhamento de empréstimos, projeção mensal de quanto será liberado conforme os parcelamentos terminam e controle individual de parcelas.
- **Contas e fixos:** controle de contas da casa (do mês ou atrasadas) e gerenciamento de assinaturas previstas.
- **Importador de fatura CSV multi-banco:** suporte a **Nubank**, **Mercado Pago**, **Itaú** e **Banco do Brasil** (UTF-8 ou Windows-1252, `,` ou `;`), com detecção de duplicatas, categorização automática e projeção de parcelas futuras.
- **Dados & Sync:** gerenciador de meses, backup/restauração em JSON e sincronização opcional na nuvem com login Google restrito aos e-mails do casal.

---

## Stack & Arquitetura

- **Frontend:** HTML5, CSS3, JavaScript (ES Modules) — **zero bundlers ou frameworks**.
- **Testes:** `node:test` + `node:assert/strict` (nativo do Node.js, sem `node_modules`).
- **Offline / Mobile:** PWA com `manifest.json` e Service Worker (`sw.js`).
- **Backend opcional (R$ 0):** Firebase Authentication (Google), Cloud Firestore e Firebase Hosting (plano Spark).
- **CI/CD:** GitHub Actions (`.github/workflows/deploy.yml`) executando testes automatizados e deploy no Firebase Hosting.

---

## Como usar (Fork, Configuração e Deploy)

### 1. Faça o Fork e clone o repositório

Clique em **Fork** no topo do repositório e clone a sua cópia:

```bash
git clone https://github.com/SEU-USUARIO/vasfinancas.git
cd vasfinancas
```

### 2. Rode localmente e valide os testes

```bash
# Rodar os testes automatizados (Node.js 20+)
npm test

# Subir servidor local em http://localhost:4173
npm run dev
```

Sem configurar nada no Firebase, o app já funciona **100% offline/local** salvando tudo no `localStorage` do navegador.

### 3. Personalize para o seu casal (opcional)

Para trocar os nomes das pessoas e as contas da casa padrão, ajuste:
- `src/utils.js` (`DONOS` e `CONTAS_CASA`)
- `src/engine.js` (cálculo de divisão por pessoa)
- `index.html` (rótulos exibidos na interface)

### 4. Configure a sincronização gratuita na nuvem (Firebase Spark)

1. Acesse [console.firebase.google.com](https://console.firebase.google.com) e crie um projeto no plano **Spark (gratuito, sem cartão)**.
2. Ative **Authentication → Sign-in method → Google**.
3. Ative **Firestore Database** (modo produção).
4. Em **Firestore → Regras**, use o modelo em [`firestore.rules.example`](./firestore.rules.example) substituindo pelos dois e-mails Google do casal:
   ```text
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if request.auth != null
           && request.auth.token.email in [
             "pessoa1@exemplo.com",
             "pessoa2@exemplo.com"
           ];
       }
     }
   }
   ```
5. Em **Configurações do projeto → Seus apps → Web**, copie o objeto `firebaseConfig` e:
   - atualize `src/firebase-config.js` (veja [`firebase-config.example.js`](./firebase-config.example.js)) e o `projectId` em `.firebaserc`; **ou**
   - cole o JSON diretamente na aba **Dados & Sync** do próprio app em execução.

> **Privacidade:** arquivos como `dados.json`, `firestore.rules` e `.env*` já estão no `.gitignore` para evitar versionamento acidental de dados pessoais.

### 5. Publicação e Deploy Automático (GitHub Actions + Firebase Hosting)

#### Opção A — Deploy automático no Firebase Hosting via GitHub Actions

1. No **Firebase Console**, vá em **Configurações do projeto → Contas de serviço** e clique em **Gerar nova chave privada** (baixa um `.json`).
2. No seu repositório no GitHub, vá em **Settings → Secrets and variables → Actions → New repository secret**:
   - **Name:** `FIREBASE_SERVICE_ACCOUNT_VASFINANCAS`
   - **Secret:** cole todo o conteúdo do `.json` baixado (apague o arquivo local depois).
3. No arquivo `.github/workflows/deploy.yml`, atualize `projectId` para o ID do seu projeto Firebase.
4. A cada push na branch `main`, o GitHub Actions rodará `npm test` e publicará automaticamente no Firebase Hosting.

#### Opção B — Hospedagem estática gratuita (sem Firebase Hosting)

Como o projeto é 100% estático e sem passo de build, você também pode publicar gratuitamente no **GitHub Pages**, **Vercel** ou **Cloudflare Pages** apontando para a raiz do repositório.

---

## Roadmap

Veja os planos de evolução do produto em [`ROADMAP.md`](./ROADMAP.md). Contribuições via Pull Request são bem-vindas!

---

## Aviso

Projeto pessoal open-source, sem vínculo oficial com o Club de Regatas Vasco da Gama.
