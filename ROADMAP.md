# Roadmap de Melhorias — Vasfinanças

Documento de planejamento de produto para evoluir o **Vasfinanças** de um organizador de faturas para uma ferramenta completa de análise, fechamento mensal e tomada de decisão financeira para o casal (**Felipe & Amanda**).

---

## Visão Geral das Fases

| Fase | Foco | Objetivo principal |
| :--- | :--- | :--- |
| **Fase 1 — Quick Wins** | Redução de fricção diária | Diminuir o tempo gasto classificando faturas e facilitar a comunicação do casal. |
| **Fase 2 — Fechamento & Controle** | Acerto de contas e limites | Resolver o fechamento com múltiplos cartões e dar referência visual de orçamento. |
| **Fase 3 — Análise Avançada** | Planejamento e previsibilidade | Trazer visão de renda, tendências históricas, reconciliação inteligente e simulações. |

---

## Fase 1 — Quick Wins (Alto impacto, baixo esforço)

- [ ] **Motor de regras automáticas ("Sempre classificar assim")**
  - **Problema atual:** a categorização usa regex fixa em `src/csv-import.js` (lojas recorrentes caem em `Outros`) e a fila *Falta classificar* exige cliques manuais todo mês.
  - **Melhoria:** permitir salvar regras no Firestore (ex.: `Auto Posto do Trabalho` → `Amanda` + `Transporte`) com aplicação automática em futuras importações CSV e opção de aplicar retroativamente em itens existentes.

- [ ] **Campo de notas / observações por lançamento**
  - **Problema atual:** difícil lembrar o contexto de gastos genéricos semanas depois (ex.: compras em farmácia, presentes, jantares).
  - **Melhoria:** adicionar campo curto `nota` no modal de lançamento e exibir indicador discreto na tabela.

- [ ] **Botão `? Perguntar` na fila de classificação**
  - **Problema atual:** quando um dos dois não reconhece um gasto na fatura, o item fica travado em `A classificar` sem contexto.
  - **Melhoria:** adicionar estado/tag de dúvida (ex.: *Perguntar para Amanda* / *Perguntar para Felipe*) com filtro rápido para revisão assíncrona.

- [ ] **Classificação rápida no mobile + Ações em lote**
  - **Problema atual:** classificar dezenas de itens em tabela com scroll horizontal no celular gera atrito.
  - **Melhoria:** visualização em cards empilhados no mobile com 3 botões grandes (`Felipe` | `50/50` | `Amanda`) + seleção múltipla para alterar dono ou categoria em lote.

- [ ] **Resumo mensal pronto para WhatsApp**
  - **Problema atual:** alinhar o fechamento do mês exige copiar números manualmente.
  - **Melhoria:** botão **Copiar resumo do mês** na aba `Resumo` gerando texto limpo com total, pago vs. aberto, divisão Felipe × Amanda, pendências de contas da casa e valor do acerto.

---

## Fase 2 — Fechamento & Controle

- [ ] **Calculadora de "Acerto do Mês" (quem transfere quanto para quem)**
  - **Problema atual:** o app calcula quanto cada um *consome*, mas não cruza com quem *efetivamente pagou* cada cartão ou conta da casa (ex.: Nubank, Mercado Pago, Pix).
  - **Melhoria:** associar cada cartão/conta a um **pagador padrão** e calcular o saldo líquido mensal (*"Amanda transfere R$ X para Felipe"*), com botão para marcar o acerto como liquidado.

- [ ] **Orçamentos por categoria + Ritmo de gasto (Burn Rate)**
  - **Problema atual:** as barras por categoria mostram o valor absoluto, mas sem meta ou teto de referência.
  - **Melhoria:** cadastro de teto mensal por categoria com semáforo visual (verde/amarelo/vermelho) e indicador de ritmo proporcional ao dia do mês (ex.: *"Dia 15 — 78% do limite de Alimentação usado"*).

- [ ] **Contas da casa editáveis com vencimento e valor estimado**
  - **Problema atual:** a lista `CONTAS_CASA` está fixa no código em `src/utils.js`, sem dia de vencimento.
  - **Melhoria:** gerenciar contas fixas pela interface (nome, dia de vencimento, valor médio, pagador padrão) com checklist mensal ordenado por vencimento e alerta de contas próximas.

- [ ] **Divisão flexível além do 50/50**
  - **Problema atual:** lançamentos `Dividido` são sempre 50/50 em `src/engine.js`.
  - **Melhoria:** suportar regra proporcional configurável (ex.: 60/40 baseado na renda) para contas compartilhadas e override pontual por lançamento.

---

## Fase 3 — Análise Avançada & Planejamento

- [ ] **Renda mensal & Taxa de comprometimento**
  - **Problema atual:** o app controla apenas despesas, sem mostrar quanto da renda já está comprometido.
  - **Melhoria:** cadastro opcional da renda mensal (Felipe e Amanda) para exibir *% comprometido com fixos/parcelas*, *saldo livre estimado* e *taxa de poupança*.

- [ ] **Comparativo Mês a Mês (MoM) e Média dos últimos 3 meses**
  - **Melhoria:** mostrar variação percentual (`+18% vs. média`) no total do mês e em cada categoria para evidenciar desvios rapidamente.

- [ ] **Gráfico anual multi-visão**
  - **Melhoria:** na aba `Ano`, permitir alternar o gráfico empilhado entre **Por tipo** (atual), **Felipe × Amanda** e **Por categoria**, além de evidenciar a linha base de gastos fixos + parcelas contratadas.

- [ ] **Reconciliação inteligente entre Previsão e Fatura CSV**
  - **Problema atual:** assinaturas ou parcelas previstas podem vir com nome diferente na fatura (ex.: `Spotify` vs. `Ebn*Spotify`), causando duplicidade manual.
  - **Melhoria:** na prévia da importação CSV, detectar correspondências por valor aproximado/loja e oferecer **Substituir previsão existente**.

- [ ] **Simulador "Cabe no bolso?" (Impacto de novas parcelas)**
  - **Melhoria:** mini-simulador na aba `Parcelas` para testar uma compra parcelada (valor + número de parcelas) e visualizar o impacto nos próximos meses antes de comprar.

---

## Infraestrutura & Entrega Contínua (Próximo Foco)

- [ ] Inicializar repositório Git e revisar `.gitignore` (garantir proteção de dados pessoais como `dados.json` e credenciais sensíveis, se aplicável).
- [ ] Subir o projeto para o **GitHub**.
- [ ] Configurar **GitHub Actions** para:
  - Rodar os testes automatizados (`npm test`) em todo push e Pull Request.
  - Fazer deploy automático no **Firebase Hosting** ao mesclar/enviar para a branch `main` (e preview channels em PRs, opcionalmente).
