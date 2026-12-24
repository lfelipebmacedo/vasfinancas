import { parseMoney, round2, slug, stripParcelaSuffix } from "./utils.js";

const CATEGORY_RULES = [
  [/uber|99\b|posto|localiza|estaciona|pedagio|combustivel|shell|ipiranga|metr[oô]|onibus/i, "Transporte"],
  [/ifood|ifd\*|outback|abbraccio|bacio|padaria|panificacao|lanch|rest\b|buffet|bar\b|ze delivery|bocadilho|nema|confeitaria|cafe|pizza|burger|mc ?donald/i, "Alimentação"],
  [/mercado|supermercado|hortifruti|atacadao|assai|guanabara|mundial|zonasul|carrefour|extra\b/i, "Mercado"],
  [/drogaria|farmacia|farma|granado|sallve|clinica|hospital|laboratorio|medico|dentista|odonto|raia|pacheco|venancio/i, "Saúde e beleza"],
  [/academia|fitness|total ?pass|wellhub|gympass|smart ?fit|bodytech/i, "Academia"],
  [/spotify|netflix|amazon ?prime|hbo|max\b|apple\.com|google\*|globoplay|disney|youtube|icloud|nucel|claro|vivo|tim\b|chatgpt|claude|openai/i, "Assinaturas e apps"],
  [/leroy|tintas|c&c|telhanorte|ferragem|moveis|tok&stok|etna|decor|casa\b/i, "Casa"],
  [/alura|duolingo|udemy|coursera|escola|faculdade|livro|livraria|saraiva|cultura/i, "Educação"],
  [/iof|tarifa|anuidade|juros|multa/i, "Taxas"],
  [/amazon|mercado ?livre|shopee|shein|hering|netshoes|dell|kabum|magalu|renner|riachuelo|zara|centauro/i, "Compras"]
];

const SKIP_TITLE_RX =
  /^(pagamento recebido|pagamento efetuado|pagamento de fatura|pagamento da fatura|pagto\.?\s*fatura|saldo anterior|saldo inicial|s\s+a\s+l\s+d\s+o|total da fatura|total dos lan[cç]amentos|resumo da fatura|sub\s*total)\b/i;

const DATE_HEADERS = new Set([
  "date",
  "data",
  "data-da-compra",
  "data-compra",
  "data-lancamento",
  "data-do-lancamento",
  "data-movimento",
  "dt-lancamento",
  "release-date",
  "data-transacao"
]);

const TITLE_HEADERS = new Set([
  "title",
  "descricao",
  "descricao-do-lancamento",
  "lancamento",
  "estabelecimento",
  "nome",
  "historico",
  "detalhe",
  "transaction-type",
  "estabelecimento-descricao"
]);

const AMOUNT_HEADERS = new Set([
  "amount",
  "valor",
  "value",
  "quantia",
  "valor-r",
  "valor-em-r",
  "valor-brl",
  "valor-rs",
  "valor-total",
  "transaction-net-amount",
  "valor-da-compra"
]);

const PARCEL_HEADERS = new Set(["parcela", "parcelas", "prestacao", "nro-parcela"]);
const DC_HEADERS = new Set(["tipo", "natureza", "d-c", "dc", "sinal"]);
const CAT_HEADERS = new Set(["category", "categoria"]);

/**
 * Decodes a CSV ArrayBuffer using UTF-8, falling back to Windows-1252 (ISO-8859-1)
 * when replacement characters appear (common in Itaú and Banco do Brasil exports).
 */
export function decodeCsvBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (utf8.includes("\uFFFD")) {
    try {
      return new TextDecoder("windows-1252").decode(bytes);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

export function guessCategory(nome, valor) {
  const text = String(nome || "");
  for (const [rx, cat] of CATEGORY_RULES) {
    if (rx.test(text)) return cat;
  }
  return "Outros";
}

export function detectInstallment(nome, parcelaCol = "") {
  const fromCol = String(parcelaCol || "").match(/\b0?(\d{1,2})\s*(?:\/|de)\s*0?(\d{1,2})\b/i);
  const fromName =
    String(nome || "").match(/(?:-\s*)?parcela\s*0?(\d{1,2})\s*\/\s*0?(\d{1,2})/i) ||
    String(nome || "").match(/\b0?(\d{1,2})\s*\/\s*0?(\d{1,2})\s*$/);
  const m = fromCol || fromName;
  if (!m) return null;
  const current = Number(m[1]);
  const total = Number(m[2]);
  if (current >= 1 && total >= 2 && current <= total && total <= 48) {
    return { current, total };
  }
  return null;
}

export function detectType(nome, valor, cat, inst = null) {
  if (valor < 0 || /estorno|cr[eé]dito de |cashback|devolu[cç][aã]o/i.test(nome)) return "Estorno";
  if (inst || detectInstallment(nome)) return "Parcela";
  if (
    cat === "Assinaturas e apps" ||
    /assinatura|spotify|amazonprime|hbo|duolingo|total ?pass|nucel|apple\.com/i.test(nome)
  ) {
    return "Assinatura";
  }
  return "Avulso";
}

function splitCsvLine(line, sep) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeDate(raw) {
  const s = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const brShort = s.match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if (brShort) return `20${brShort[3]}-${brShort[2]}-${brShort[1]}`;
  return "";
}

function parseBankAmount(raw, dcCol = "", invertSigns = false) {
  let str = String(raw || "").trim();
  if (!str) return NaN;

  // Detect inline Banco do Brasil D/C suffix, e.g. "120,50 D" or "45,00 C"
  let inlineFlag = "";
  const suffix = str.match(/\s*([DC])$/i);
  if (suffix) {
    inlineFlag = suffix[1].toUpperCase();
    str = str.slice(0, suffix.index).trim();
  }

  let val = parseMoney(str);
  if (!Number.isFinite(val)) return NaN;

  const flag = (inlineFlag || String(dcCol || "").trim()).toUpperCase();
  if (flag === "C" || flag.startsWith("CRED") || flag.startsWith("CRÉD")) {
    val = -Math.abs(val);
  } else if (flag === "D" || flag.startsWith("DEB") || flag.startsWith("DÉB")) {
    val = Math.abs(val);
  }

  if (invertSigns) val = -val;
  return round2(val);
}

function detectHeaderRow(lines) {
  const limit = Math.min(lines.length, 15);
  for (let i = 0; i < limit; i++) {
    const line = lines[i];
    const semi = (line.match(/;/g) || []).length;
    const comma = (line.match(/,/g) || []).length;
    const tab = (line.match(/\t/g) || []).length;
    const sep = tab > semi && tab > comma ? "\t" : semi >= comma && semi > 0 ? ";" : ",";
    const headers = splitCsvLine(line, sep).map(h => slug(h));

    const idxTitle = headers.findIndex(h => TITLE_HEADERS.has(h));
    const idxAmount = headers.findIndex(h => AMOUNT_HEADERS.has(h));
    if (idxTitle !== -1 && idxAmount !== -1) {
      return {
        headerIndex: i,
        sep,
        idxDate: headers.findIndex(h => DATE_HEADERS.has(h)),
        idxTitle,
        idxAmount,
        idxCat: headers.findIndex(h => CAT_HEADERS.has(h)),
        idxParcel: headers.findIndex(h => PARCEL_HEADERS.has(h)),
        idxDc: headers.findIndex(h => DC_HEADERS.has(h))
      };
    }
  }
  return null;
}

/**
 * Parses CSV statements from Nubank, Mercado Pago, Itaú, Banco do Brasil, or generic BR CSVs.
 * Deduplicates against `existingItems` in `targetMes` and suggests owners from history.
 */
export function parseInvoiceCsv(
  csvText,
  { targetMes, cartao = "Nubank", existingItems = [], invertSigns = false }
) {
  const cleanText = String(csvText || "").replace(/^\uFEFF/, "").trim();
  if (!cleanText) return { rows: [], error: "O arquivo CSV está vazio." };

  const lines = cleanText.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], error: "CSV precisa ter cabeçalho e pelo menos uma linha." };
  }

  const hdr = detectHeaderRow(lines);
  if (!hdr) {
    return {
      rows: [],
      error:
        "Colunas não reconhecidas. Formatos aceitos: Nubank (date,title,amount), Itaú (Data;Lançamento;Valor), Banco do Brasil (Data;Histórico/Descrição;Valor) e Mercado Pago (Data;Descrição;Valor)."
    };
  }

  // Build lookup of previous owners per merchant store
  const storeOwners = new Map();
  for (const item of existingItems) {
    if (!item.pessoa || item.pessoa === "A classificar") continue;
    const key = slug(stripParcelaSuffix(item.nome));
    if (!storeOwners.has(key)) storeOwners.set(key, new Set());
    storeOwners.get(key).add(item.pessoa);
  }

  // Build multiset of existing items in targetMes for duplicate detection
  const existingCounts = new Map();
  for (const item of existingItems) {
    if (item.mes !== targetMes) continue;
    const sig = `${item.data || ""}_${slug(item.nome)}_${Math.round(item.valor * 100)}`;
    existingCounts.set(sig, (existingCounts.get(sig) || 0) + 1);
  }
  const matchedCounts = new Map();

  const rows = [];
  for (let i = hdr.headerIndex + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], hdr.sep);
    let nome = (cols[hdr.idxTitle] || "").trim();
    const dcCol = hdr.idxDc >= 0 ? cols[hdr.idxDc] || "" : "";
    const valor = parseBankAmount(cols[hdr.idxAmount], dcCol, invertSigns);
    const data = hdr.idxDate >= 0 ? normalizeDate(cols[hdr.idxDate]) : "";
    const parcelCol = hdr.idxParcel >= 0 ? (cols[hdr.idxParcel] || "").trim() : "";

    if (!nome || !Number.isFinite(valor) || valor === 0) continue;
    if (SKIP_TITLE_RX.test(nome)) continue;

    const inst = detectInstallment(nome, parcelCol);
    if (inst && !/parcela\s+\d+\/\d+/i.test(nome)) {
      nome = `${stripParcelaSuffix(nome.replace(/\s+0?\d{1,2}\/0?\d{1,2}\s*$/, ""))} - Parcela ${inst.current}/${inst.total}`;
    }

    const catFromCsv = hdr.idxCat >= 0 ? (cols[hdr.idxCat] || "").trim() : "";
    const cat = catFromCsv || guessCategory(nome, valor);
    const tipo = detectType(nome, valor, cat, inst);

    const storeKey = slug(stripParcelaSuffix(nome));
    const owners = storeOwners.get(storeKey);
    const suggestedPessoa = owners && owners.size === 1 ? [...owners][0] : "A classificar";

    const sig = `${data}_${slug(nome)}_${Math.round(valor * 100)}`;
    const used = matchedCounts.get(sig) || 0;
    const isDuplicate = used < (existingCounts.get(sig) || 0);
    if (isDuplicate) matchedCounts.set(sig, used + 1);

    rows.push({
      mes: targetMes,
      data,
      nome,
      valor: round2(valor),
      pessoa: suggestedPessoa,
      tipo,
      cat,
      cartao,
      origem: "Fatura CSV",
      installment: inst,
      isDuplicate,
      selected: !isDuplicate
    });
  }

  return { rows, error: rows.length ? "" : "Nenhum lançamento válido encontrado no CSV." };
}
