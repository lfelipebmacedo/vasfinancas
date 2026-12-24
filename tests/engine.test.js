import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { deriveState } from "../src/engine.js";
import { parseInvoiceCsv } from "../src/csv-import.js";
import { HybridStorage } from "../src/storage.js";
import { addMonths, parseMoney, formatExportTable } from "../src/utils.js";

const dadosUrl = new URL("../dados.json", import.meta.url);
const hasLocalSeed = existsSync(dadosUrl);

const fallbackSeed = {
  gerado: "2026-12-23",
  meses: [
    { mes: "jan/27", situacao: "Fatura", total: 117.0, felipe: 50.0, amanda: 67.0 },
    { mes: "fev/27", situacao: "Previsão", total: 100.0, felipe: 50.0, amanda: 50.0 }
  ],
  lancamentos: [
    {
      mes: "jan/27",
      data: "2026-12-23",
      nome: "Auto Posto do Trabalho",
      valor: 17.0,
      pessoa: "Amanda",
      tipo: "Avulso",
      cat: "Transporte",
      cartao: "Nubank",
      origem: "Fatura"
    },
    {
      mes: "jan/27",
      data: "2026-12-20",
      nome: "Mercado Exemplo",
      valor: 100.0,
      pessoa: "Dividido",
      tipo: "Avulso",
      cat: "Mercado",
      cartao: "Nubank",
      origem: "Fatura"
    },
    {
      mes: "jan/27",
      data: "",
      nome: "Empréstimo",
      valor: 1172.17,
      pessoa: "Dividido",
      tipo: "Empréstimo",
      cat: "Empréstimo",
      cartao: "",
      origem: "Lançado na planilha",
      pagoPlanilha: true
    },
    {
      mes: "fev/27",
      data: "",
      nome: "Assinatura Exemplo",
      valor: 100.0,
      pessoa: "Dividido",
      tipo: "Assinatura",
      cat: "Assinaturas e apps",
      cartao: "Nubank",
      origem: "Lançado na planilha"
    }
  ],
  parcelas: [],
  assinaturas: []
};

const seed = hasLocalSeed ? JSON.parse(readFileSync(dadosUrl, "utf-8")) : fallbackSeed;

test("deriveState matches seed totals for all months", () => {
  const storage = new HybridStorage();
  const { M } = deriveState(seed, storage.maps);
  assert.equal(M.length, seed.meses.length);

  for (const expected of seed.meses) {
    const actual = M.find(m => m.mes === expected.mes);
    assert.ok(actual, `Missing month ${expected.mes}`);
    assert.equal(actual.total, expected.total, `Total mismatch in ${expected.mes}`);
    assert.equal(actual.felipe, expected.felipe, `Felipe mismatch in ${expected.mes}`);
    assert.equal(actual.amanda, expected.amanda, `Amanda mismatch in ${expected.mes}`);
  }

  const jan = M.find(m => m.mes === "jan/27");
  assert.equal(jan.fora, 1172.17, "Jan/27 already-paid loan should be tracked in fora");
  assert.deepEqual(jan.semConta, ["Gás", "Luz", "Condomínio", "Empréstimo do Apartamento", "Ajuda Mãe"]);
  assert.deepEqual(jan.semAtrasada, []);
});

test("HybridStorage persists house bills, payments, paid months, and backup/restore", async () => {
  const storage = new HybridStorage();
  const baseJanTotal = seed.meses.find(m => m.mes === "jan/27").total;
  await storage.set("contas", "jan-27_gas", {
    mes: "jan/27",
    nome: "Gás",
    valor: 84.27,
    pessoa: "Amanda"
  });

  let state = deriveState(seed, storage.maps);
  let jan = state.M.find(m => m.mes === "jan/27");
  assert.equal(jan.total, Math.round((baseJanTotal + 84.27) * 100) / 100);
  assert.ok(!jan.semConta.includes("Gás"));

  // Mark month paid
  await storage.set("meses", "jan-27", {
    mes: "jan/27",
    data: "2026-12-24",
    total: jan.total,
    ids: jan.itens.map(i => i.id)
  });
  state = deriveState(seed, storage.maps);
  jan = state.M.find(m => m.mes === "jan/27");
  assert.equal(jan.falta, 0);
  assert.equal(jan.aberto.length, 0);

  // New transaction added after month marked paid still appears as unpaid
  await storage.set("custom_lancamentos", "tx_new", {
    mes: "jan/27",
    data: "2026-12-24",
    nome: "Padaria Nova",
    valor: 30,
    pessoa: "Dividido",
    tipo: "Avulso",
    cat: "Alimentação",
    cartao: "Nubank"
  });
  state = deriveState(seed, storage.maps);
  jan = state.M.find(m => m.mes === "jan/27");
  assert.equal(jan.falta, 30);
  assert.equal(jan.faltaF, 15);
  assert.equal(jan.faltaA, 15);

  // Backup and restore into a fresh storage instance
  const snap = storage.exportSnapshot();
  const storage2 = new HybridStorage();
  await storage2.importSnapshot(snap);
  const state2 = deriveState(seed, storage2.maps);
  assert.equal(state2.M.find(m => m.mes === "jan/27").falta, 30);
});

test("parseInvoiceCsv handles Nubank CSV, deduplicates, categorizes, and detects installments", () => {
  const storage = new HybridStorage();
  const { L } = deriveState(seed, storage.maps);

  const nubankCsv = [
    "date,title,amount",
    "2026-12-23,Auto Posto do Trabalho,17.00",
    "2026-12-24,Uber *Trip,32.50",
    "2026-12-24,Loja Teste - Parcela 1/3,120.00",
    "2026-12-24,Estorno Loja,-45.00",
    "2026-12-24,Pagamento recebido,-2000.00"
  ].join("\n");

  const res = parseInvoiceCsv(nubankCsv, {
    targetMes: "jan/27",
    cartao: "Nubank",
    existingItems: L
  });

  assert.equal(res.error, "");
  assert.equal(res.rows.length, 4); // Pagamento recebido skipped

  const dup = res.rows[0];
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.selected, false);
  assert.equal(dup.pessoa, "Amanda"); // Learned from previous Auto Posto do Trabalho

  const uber = res.rows[1];
  assert.equal(uber.cat, "Transporte");
  assert.equal(uber.isDuplicate, false);
  assert.equal(uber.selected, true);

  const parc = res.rows[2];
  assert.equal(parc.tipo, "Parcela");
  assert.deepEqual(parc.installment, { current: 1, total: 3 });

  const estorno = res.rows[3];
  assert.equal(estorno.tipo, "Estorno");
  assert.equal(estorno.valor, -45);
});

test("parseInvoiceCsv handles Brazilian semicolon CSV with DD/MM/YYYY and comma decimals", () => {
  const brCsv = [
    "Data;Descrição;Valor",
    "24/12/2026;Supermercado Zona Sul;1.234,56"
  ].join("\r\n");

  const res = parseInvoiceCsv(brCsv, { targetMes: "fev/27", cartao: "Mercado Pago" });
  assert.equal(res.error, "");
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].data, "2026-12-24");
  assert.equal(res.rows[0].valor, 1234.56);
  assert.equal(res.rows[0].cat, "Mercado");
});

test("parseInvoiceCsv handles Itaú, Banco do Brasil, and Mercado Pago CSV formats", () => {
  // Itaú (semicolon, trailing 02/10 installment, payment line skipped)
  const itauCsv = [
    "Data;Lançamento;Valor",
    "15/12/2026;LEROY MERLIN 02/10;150,00",
    "20/12/2026;PAGAMENTO EFETUADO;-1200,00"
  ].join("\r\n");
  const itau = parseInvoiceCsv(itauCsv, { targetMes: "jan/27", cartao: "Itaú" });
  assert.equal(itau.error, "");
  assert.equal(itau.rows.length, 1);
  assert.equal(itau.rows[0].cartao, "Itaú");
  assert.equal(itau.rows[0].tipo, "Parcela");
  assert.deepEqual(itau.rows[0].installment, { current: 2, total: 10 });
  assert.equal(itau.rows[0].nome, "LEROY MERLIN - Parcela 2/10");

  // Banco do Brasil (preamble lines, D/C suffix, Saldo Anterior skipped)
  const bbCsv = [
    "Banco do Brasil - Extrato Cartão",
    "Cliente: Felipe",
    "Data;Histórico;Valor",
    "01/12/2026;Saldo Anterior;500,00 D",
    "12/12/2026;DROGARIA VENANCIO;89,90 D",
    "13/12/2026;ESTORNO COMPRA;20,00 C"
  ].join("\r\n");
  const bb = parseInvoiceCsv(bbCsv, { targetMes: "jan/27", cartao: "Banco do Brasil" });
  assert.equal(bb.error, "");
  assert.equal(bb.rows.length, 2);
  assert.equal(bb.rows[0].valor, 89.9);
  assert.equal(bb.rows[0].cat, "Saúde e beleza");
  assert.equal(bb.rows[1].valor, -20);
  assert.equal(bb.rows[1].tipo, "Estorno");

  // Mercado Pago (separate Parcela column + invertSigns for negative expense statement)
  const mpCsv = [
    "INITIAL_BALANCE;0",
    "Data da compra;Estabelecimento;Parcela;Valor (R$)",
    "18/12/2026;Mercado Livre;3/6;-95,40"
  ].join("\r\n");
  const mp = parseInvoiceCsv(mpCsv, {
    targetMes: "jan/27",
    cartao: "Mercado Pago",
    invertSigns: true
  });
  assert.equal(mp.error, "");
  assert.equal(mp.rows.length, 1);
  assert.equal(mp.rows[0].valor, 95.4);
  assert.equal(mp.rows[0].tipo, "Parcela");
  assert.deepEqual(mp.rows[0].installment, { current: 3, total: 6 });
});

test("utility helpers: addMonths, parseMoney, and CSV formula-injection neutralization", () => {
  assert.equal(addMonths("dez/27", 1), "jan/28");
  assert.equal(addMonths("jan/27", -1), "dez/26");
  assert.equal(parseMoney("R$ 1.250,40"), 1250.4);
  assert.equal(parseMoney("84,27"), 84.27);

  const csv = formatExportTable(
    [
      {
        mes: "jan/27",
        data: "2026-12-24",
        nome: "=SUM(A1:A2)",
        pessoa: "Felipe",
        tipo: "Avulso",
        cat: "Outros",
        cartao: "Nubank",
        valor: 10,
        pago: ""
      }
    ],
    ";"
  );
  assert.ok(csv.includes("'=SUM(A1:A2)"));
});
