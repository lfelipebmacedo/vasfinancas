# Vasfinanças

Organizador financeiro pessoal do casal (**Felipe & Amanda**) com identidade visual inspirada no **Vasco da Gama**, arquitetura modular sem dependências de build, suporte a **PWA** e armazenamento **híbrido gratuito** (100% local no navegador de imediato + sincronização opcional via Firebase Spark).

## Recursos

- **Resumo mensal**: total a pagar, já pago, divisão automática **Felipe × Amanda** (50/50 nos lançamentos divididos), alertas de contas da casa pendentes/atrasadas, marcação de mês quitado e detalhamento por tipo e categoria.
- **Visão anual**: gráfico de barras empilhadas por tipo de gasto em todos os meses cadastrados.
- **Lançamentos**:
  - Fila **"Falta classificar"** com sugestão baseada no histórico da loja.
  - Filtros combináveis, busca textual, agrupamento dinâmico, marcação individual de pagamento e detecção de pagamentos órfãos.
  - **Criar, editar e excluir** qualquer lançamento diretamente na tela (com geração automática de parcelas futuras).
  - **Download de CSV nativo** e **Copiar para planilha** (TSV).
- **Parcelas**: acompanhamento do empréstimo, projeção de quanto libera por mês ao encerrar parcelamentos e controle de cada parcela.
- **Contas e fixos**: contas da casa (do mês ou atrasadas) e gerenciamento completo de assinaturas previstas.
- **Dados & Sync**:
  - **Importador de fatura CSV** (Nubank `date,title,amount` e planilhas BR separadas por `;`), com detecção de duplicatas, categorização automática e projeção de parcelas futuras.
  - **Gerenciador de meses** para adicionar meses além de `dez/27` e alternar entre `Previsão` e `Fatura`.
  - **Backup e restauração JSON**.
  - **Sincronização na nuvem (Firebase Spark gratuito)** plug-and-play.

## Como rodar localmente

```bash
npm run dev
```

Depois abra `http://localhost:4173` no navegador.

Para rodar os testes automatizados:

```bash
npm test
```

## Publicação gratuita (R$ 0)

Como o projeto é 100% estático (HTML + CSS + ES Modules), você pode publicar de graça no **GitHub Pages**, **Vercel** ou **Cloudflare Pages** sem nenhum passo de build — basta apontar para a raiz do repositório.

## Como ativar a sincronização gratuita entre Felipe e Amanda (Firebase Spark)

1. Acesse [console.firebase.google.com](https://console.firebase.google.com) e crie um projeto no plano **Spark (gratuito, sem cartão)**.
2. No menu lateral, ative **Firestore Database** (modo produção) e **Authentication → Sign-in method → Google**.
3. Em **Firestore → Regras**, restrinja o acesso apenas aos e-mails de vocês dois (o modelo pronto está na aba **Dados & Sync** do próprio app).
4. Em **Configurações do projeto → Seus apps → Web**, copie o objeto `firebaseConfig`.
5. No Vasfinanças, abra **Dados & Sync**, cole o JSON e clique em **Conectar Firebase** → **Entrar com Google** → **Enviar dados locais para a nuvem**.
