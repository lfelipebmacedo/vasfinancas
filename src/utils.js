export const FULL_MONTHS = {
  jan: "Janeiro",
  fev: "Fevereiro",
  mar: "Março",
  abr: "Abril",
  mai: "Maio",
  jun: "Junho",
  jul: "Julho",
  ago: "Agosto",
  set: "Setembro",
  out: "Outubro",
  nov: "Novembro",
  dez: "Dezembro"
};

export const MONTH_KEYS = Object.keys(FULL_MONTHS);

export const TYPES = [
  ["Avulso", "Compras avulsas", "--c1"],
  ["Parcela", "Parcelas", "--c2"],
  ["Assinatura", "Assinaturas", "--c3"],
  ["Conta da casa", "Contas da casa", "--c4"],
  ["Empréstimo", "Empréstimo", "--c5"]
];

export const DONOS = [
  ["Felipe", "Meu"],
  ["Amanda", "Amanda"],
  ["Dividido", "50/50"]
];

export const CONTAS_CASA = [
  "Gás",
  "Luz",
  "Condomínio",
  "Empréstimo do Apartamento",
  "Ajuda Mãe"
];

export const CATEGORIES = [
  "Alimentação",
  "Transporte",
  "Mercado",
  "Compras",
  "Casa",
  "Contas da casa",
  "Saúde e beleza",
  "Academia",
  "Assinaturas e apps",
  "Educação",
  "Taxas",
  "Empréstimo",
  "Outros",
  "Sem categoria"
];

export const ATRASADAS = {};

export const round2 = v => Math.round((Number(v) || 0) * 100) / 100;

export const sum = arr => round2(arr.reduce((acc, item) => acc + (Number(item.valor) || 0), 0));

export const brl = v =>
  (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const longMonth = m => {
  if (!m || !m.includes("/")) return m || "";
  const [mm, yy] = m.split("/");
  return `${FULL_MONTHS[mm] || mm} de 20${yy}`;
};

export const monthOrder = m => {
  if (!m || !m.includes("/")) return 0;
  const [mm, yy] = m.split("/");
  return Number(yy) * 12 + MONTH_KEYS.indexOf(mm);
};

export const addMonths = (m, offset) => {
  const idx = monthOrder(m) + offset;
  const y = Math.floor(idx / 12);
  const mm = ((idx % 12) + 12) % 12;
  return `${MONTH_KEYS[mm]}/${String(y).padStart(2, "0")}`;
};

export const anterior = m => addMonths(m, -1);

export const atrasadaNome = (nome, ref) => `${nome} (ref. ${ref})`;

export const mesId = m => String(m || "").replace("/", "-");

export const slug = t =>
  String(t || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export const contaId = (mes, nome) => `${mesId(mes)}_${slug(nome)}`;

export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};

export const brDate = d => {
  if (!d) return "";
  return d.split("-").reverse().join("/");
};

export const shortDate = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "previsto");

export const stripParcelaSuffix = nome =>
  String(nome || "").replace(/\s*-\s*Parcela\s+\d+\/\d+$/i, "").trim();

export const parseMoney = raw => {
  if (typeof raw === "number") return round2(raw);
  let t = String(raw || "").trim().replace(/[R$\s]/g, "");
  if (!t) return NaN;
  const hasComma = t.includes(",");
  const hasDot = t.includes(".");
  if (hasComma && hasDot) {
    if (t.lastIndexOf(",") > t.lastIndexOf(".")) {
      t = t.replace(/\./g, "").replace(",", ".");
    } else {
      t = t.replace(/,/g, "");
    }
  } else if (hasComma) {
    t = t.replace(",", ".");
  }
  const n = Number(t);
  return Number.isFinite(n) ? round2(n) : NaN;
};

export const uid = (prefix = "item") =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function formatExportTable(items, sep = ";") {
  const head = [
    "Mês",
    "Data",
    "Lançamento",
    "De quem",
    "Tipo",
    "Categoria",
    "Cartão",
    "Valor",
    "Pago em"
  ];
  const clean = s => {
    let str = String(s ?? "");
    if (/^[=+\-@]/.test(str)) str = "'" + str;
    return /["\n\t;,]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const rows = items.map(l =>
    [
      ...[
        l.mes,
        l.data ? brDate(l.data) : "",
        l.nome,
        l.pessoa,
        l.tipo,
        l.cat,
        l.cartao || ""
      ].map(clean),
      Number(l.valor).toFixed(2).replace(".", ","),
      l.pagoPlanilha ? "planilha (fora do total)" : l.pago ? brDate(l.pago) : ""
    ].join(sep)
  );
  return [head.join(sep), ...rows].join("\r\n");
}
