import {
  ATRASADAS,
  CONTAS_CASA,
  DONOS,
  atrasadaNome,
  contaId,
  mesId,
  monthOrder,
  round2,
  slug,
  stripParcelaSuffix,
  sum
} from "./utils.js";

export const contaNoTotal = l => !l.pagoPlanilha;

/**
 * Computes a stable base identifier for a seed item from dados.json
 * so users can edit or delete seed items without mutating dados.json.
 */
export function buildBaseItems(seedLancamentos) {
  const seen = {};
  return seedLancamentos.map(l => {
    const k = `${mesId(l.mes)}_${l.data || "nd"}_${slug(l.nome).slice(0, 60)}_${Math.round(l.valor * 100)}`;
    seen[k] = (seen[k] || 0) + 1;
    return { ...l, baseKey: `${k}_${seen[k]}`, isSeed: true };
  });
}

/**
 * Pure derivation function: merges seed data + user collections and computes
 * normalized transactions, monthly summaries, installments, subscriptions, and orphans.
 */
export function deriveState(seed, collections) {
  const {
    contas = new Map(),
    pagos = new Map(),
    meses: quitados = new Map(),
    donos = new Map(),
    custom_lancamentos = new Map(),
    custom_meses = new Map(),
    custom_assinaturas = new Map(),
    hidden_base = new Map()
  } = collections;

  // 1. Merge months (seed + custom_meses)
  const monthMap = new Map();
  for (const m of seed.meses || []) {
    monthMap.set(m.mes, { mes: m.mes, situacao: m.situacao });
  }
  for (const cm of custom_meses.values()) {
    if (cm && cm.mes) {
      const prev = monthMap.get(cm.mes);
      monthMap.set(cm.mes, {
        mes: cm.mes,
        situacao: cm.situacao || prev?.situacao || "Previsão",
        isCustom: !prev
      });
    }
  }
  const monthList = [...monthMap.values()].sort((a, b) => monthOrder(a.mes) - monthOrder(b.mes));
  const MS = monthList.map(m => m.mes);

  // 2. Subscriptions (seed unless overridden/deleted via custom_assinaturas)
  const seedSubs = (seed.assinaturas || []).map(a => ({
    ...a,
    subId: `seed_${slug(a.nome)}`,
    isSeed: true
  }));
  const subMap = new Map(seedSubs.map(a => [a.subId, a]));
  for (const [id, sub] of custom_assinaturas.entries()) {
    if (sub?.deleted) {
      subMap.delete(id);
    } else if (sub && sub.nome && typeof sub.valor === "number") {
      subMap.set(id, { ...sub, subId: id, isCustom: !subMap.get(id)?.isSeed });
    }
  }
  const assinaturas = [...subMap.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  // 3. Base transactions (filtered by hidden_base and replaced house bills)
  const baseWithKeys = buildBaseItems(seed.lancamentos || []);
  const ownContas = [...contas.values()].filter(c => c && MS.includes(c.mes) && typeof c.valor === "number");
  const replacedContas = new Set(ownContas.map(c => contaId(c.mes, c.nome)));

  let L = baseWithKeys.filter(l => {
    if (hidden_base.has(l.baseKey)) return false;
    if (l.tipo === "Conta da casa" && replacedContas.has(contaId(l.mes, l.nome))) return false;
    return true;
  });

  // 4. Add house bills from `contas`
  L = L.concat(
    ownContas.map(c => ({
      mes: c.mes,
      data: c.data || "",
      nome: c.nome,
      valor: round2(c.valor),
      pessoa: c.pessoa,
      tipo: "Conta da casa",
      cat: "Contas da casa",
      cartao: "",
      origem: "Registrado no site",
      contaDocId: contaId(c.mes, c.nome)
    }))
  );

  // 5. Add custom/imported/edited transactions from `custom_lancamentos`
  for (const [docId, item] of custom_lancamentos.entries()) {
    if (!item || item.deleted || !MS.includes(item.mes) || typeof item.valor !== "number") continue;
    L.push({
      mes: item.mes,
      data: item.data || "",
      nome: item.nome,
      valor: round2(item.valor),
      pessoa: item.pessoa || "A classificar",
      tipo: item.tipo || "Avulso",
      cat: item.cat || "Sem categoria",
      cartao: item.cartao || "",
      origem: item.origem || "Registrado no site",
      pagoPlanilha: !!item.pagoPlanilha,
      customId: docId,
      parcelGroupId: item.parcelGroupId || null,
      parcelNum: item.parcelNum || null,
      parcelTotal: item.parcelTotal || null
    });
  }

  // Sort by month order, then date descending (matching original visual order)
  L.sort((a, b) => {
    const md = monthOrder(a.mes) - monthOrder(b.mes);
    if (md !== 0) return md;
    if (a.data && b.data && a.data !== b.data) return b.data.localeCompare(a.data);
    return 0;
  });

  // 6. Owner override (`did`) for invoice items or "A classificar" items
  const vistos = {};
  L = L.map(l => {
    if (l.origem !== "Fatura" && l.origem !== "Fatura CSV" && l.pessoa !== "A classificar") {
      return l;
    }
    const k = `${mesId(l.mes)}_${l.data || ""}_${slug(l.nome).slice(0, 80)}_${Math.round(l.valor * 100)}`;
    vistos[k] = (vistos[k] || 0) + 1;
    const did = `${k}_${vistos[k]}`;
    const override = donos.get(did)?.pessoa;
    return {
      ...l,
      did,
      pessoa: DONOS.some(d => d[0] === override) ? override : l.pessoa
    };
  });

  // 7. Payment status (`id`, `pago`)
  const quitado = (mes, id) => {
    const q = quitados.get(mesId(mes));
    return q?.ids?.includes(id) ? q.data : "";
  };

  const seen = {};
  L = L.map(l => {
    const k = `${mesId(l.mes)}_${slug(stripParcelaSuffix(l.nome)).slice(0, 80)}_${Math.round(l.valor * 100)}`;
    seen[k] = (seen[k] || 0) + 1;
    const id = `${k}_${seen[k]}`;
    return {
      ...l,
      id,
      pago: l.pagoPlanilha ? "planilha" : pagos.get(id)?.data || quitado(l.mes, id)
    };
  });

  // 8. Monthly aggregations
  const half = arr => {
    const solo = arr.filter(l => l.pessoa === "Felipe");
    const div = arr.filter(l => l.pessoa === "Dividido");
    return round2(sum(solo) + Math.round(sum(div) * 50 + 1e-7) / 100);
  };
  const semDonoSum = arr => sum(arr.filter(l => l.pessoa === "A classificar"));

  const M = monthList.map(m => {
    const all = L.filter(l => l.mes === m.mes);
    const ls = all.filter(contaNoTotal);
    const total = sum(ls);
    const fora = sum(all.filter(l => !contaNoTotal(l)));
    const felipe = half(ls);
    const amanda = round2(total - felipe - semDonoSum(ls));
    const paid = ls.filter(l => l.pago);
    const pago = sum(paid);
    const aberto = ls.filter(l => !l.pago);
    const falta = round2(total - pago);
    const faltaF = half(aberto);
    const semDonoAberto = semDonoSum(aberto);
    const faltaA = round2(falta - faltaF - semDonoAberto);

    return {
      ...m,
      fora,
      quitado: quitados.get(mesId(m.mes)) || null,
      aberto,
      itens: ls,
      total,
      felipe,
      amanda,
      pago,
      falta,
      faltaF,
      faltaA,
      semDono: semDonoAberto,
      semConta: CONTAS_CASA.filter(
        n => !all.some(l => l.tipo === "Conta da casa" && slug(l.nome) === slug(n))
      ),
      semAtrasada: (ATRASADAS[m.mes]?.nomes || []).filter(
        n =>
          !all.some(
            l =>
              l.tipo === "Conta da casa" &&
              slug(l.nome) === slug(atrasadaNome(n, ATRASADAS[m.mes].ref))
          )
      )
    };
  });

  // 9. Installments (seed parcelas + custom parcel groups)
  const parcelas = buildInstallmentSeries(seed.parcelas || [], L);

  // 10. Orphan payments
  const liveIds = new Set(L.map(l => l.id));
  const orphans = [...pagos.entries()].filter(([id]) => !liveIds.has(id));

  return { L, M, MS, parcelas, assinaturas, orphans };
}

function buildInstallmentSeries(seedParcelas, allLancamentos) {
  const series = seedParcelas.map(p => ({ ...p, isSeed: true }));

  // Group custom installment transactions by parcelGroupId
  const customGroups = new Map();
  for (const l of allLancamentos) {
    if (!l.customId || l.tipo !== "Parcela" || !l.parcelGroupId) continue;
    if (!customGroups.has(l.parcelGroupId)) {
      customGroups.set(l.parcelGroupId, []);
    }
    customGroups.get(l.parcelGroupId).push(l);
  }

  for (const [, items] of customGroups.entries()) {
    items.sort((a, b) => monthOrder(a.mes) - monthOrder(b.mes));
    const first = items[0];
    const meses = {};
    for (const it of items) {
      meses[it.mes] = round2((meses[it.mes] || 0) + it.valor);
    }
    const tot = first.parcelTotal || items.length;
    const startNum = first.parcelNum || 1;
    series.push({
      nome: stripParcelaSuffix(first.nome),
      origem: first.cartao || "Registrado no site",
      pessoa: first.pessoa,
      parcela: `${startNum}/${tot}`,
      valor: first.valor,
      meses,
      pagas: [],
      falta: round2(items.reduce((s, it) => s + it.valor, 0)),
      isCustom: true
    });
  }

  return series;
}
