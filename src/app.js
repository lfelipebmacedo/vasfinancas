import {
  ATRASADAS,
  CATEGORIES,
  DONOS,
  MONTH_KEYS,
  TYPES,
  addMonths,
  anterior,
  atrasadaNome,
  brDate,
  brl,
  contaId,
  formatExportTable,
  longMonth,
  mesId,
  monthOrder,
  parseMoney,
  round2,
  shortDate,
  slug,
  stripParcelaSuffix,
  sum,
  today,
  uid
} from "./utils.js";
import { contaNoTotal, deriveState } from "./engine.js";
import { decodeCsvBuffer, parseInvoiceCsv } from "./csv-import.js";
import { HybridStorage } from "./storage.js";
import { FIREBASE_CONFIG } from "./firebase-config.js";

const TABS = ["resumo", "ano", "lancamentos", "parcelas", "fixos", "dados"];
const THEME_KEY = "vasfinancas_v1_theme";

const $ = id => document.getElementById(id);

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) Object.assign(e, props);
  e.append(...kids.filter(k => k != null));
  return e;
}
const td = (t, n) => el("td", { className: n ? "n" : "" }, t);
const tr = (...c) => el("tr", null, ...c);

// Register PWA service worker when served over http(s)
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// Theme management (Auto / Claro / Escuro)
function initTheme() {
  const modes = ["auto", "light", "dark"];
  const labels = { auto: "Tema: Auto", light: "Tema: Claro", dark: "Tema: Escuro" };
  let cur = localStorage.getItem(THEME_KEY) || "auto";
  if (!modes.includes(cur)) cur = "auto";

  const apply = mode => {
    if (mode === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", mode);
    $("theme-btn").textContent = labels[mode];
    localStorage.setItem(THEME_KEY, mode);
  };
  apply(cur);
  $("theme-btn").onclick = () => {
    cur = modes[(modes.indexOf(cur) + 1) % modes.length];
    apply(cur);
  };
}

// Tab routing
function showTab(forcedTab = null) {
  const h = forcedTab || location.hash.slice(1);
  const t = TABS.includes(h) ? h : "resumo";
  document.querySelectorAll("[data-tab]").forEach(e => (e.hidden = e.dataset.tab !== t));
  document
    .querySelectorAll("nav a")
    .forEach(a => (a.hash === "#" + t ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
}

function downloadText(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

(async function main() {
  initTheme();
  // Mobile sub-tabs inside Resumo (Placar | Por tipo | Categorias)
  const setResumoSub = sub => {
    document.body.dataset.resumoSub = sub;
    document
      .querySelectorAll("#resumo-subtabs button")
      .forEach(b => b.setAttribute("aria-selected", String(b.dataset.sub === sub)));
  };
  setResumoSub("placar");
  document.querySelectorAll("#resumo-subtabs button").forEach(b => {
    b.addEventListener("click", () => setResumoSub(b.dataset.sub));
  });

  showTab();
  addEventListener("hashchange", () => {
    showTab();
    scrollTo(0, 0);
  });
  document.querySelectorAll("nav a").forEach(a => {
    a.addEventListener("click", () => {
      const target = a.hash.slice(1);
      if (TABS.includes(target)) {
        showTab(target);
        scrollTo(0, 0);
      }
    });
  });

  const isLocalhost = ["localhost", "127.0.0.1"].includes(location.hostname);
  const EMPTY_SEED = { gerado: today(), meses: [], lancamentos: [], parcelas: [], assinaturas: [] };
  let localSeed = null;
  try {
    const res = await fetch("./dados.json");
    if (res.ok) localSeed = await res.json();
  } catch {
    // dados.json is omitted on Firebase Hosting for privacy; seed comes from Firestore
  }

  const storage = new HybridStorage();
  let D = storage.maps.seed.get("base") || localSeed || EMPTY_SEED;
  let autoSeeded = false;
  let allowLocalBypass = false;
  let derived = deriveState(D, storage.maps);
  let csvPreviewRows = [];
  let editingItem = null;

  const state = {
    mes: derived.MS[0] || "jan/27",
    f: { mes: derived.MS[0] || "jan/27", pessoa: "", tipo: "", cat: "", cartao: "", sit: "", q: "" },
    g: "cat"
  };

  function recompute() {
    D = storage.maps.seed.get("base") || localSeed || EMPTY_SEED;
    derived = deriveState(D, storage.maps);
    if (derived.MS.length && !derived.MS.includes(state.mes)) {
      state.mes = derived.MS[0];
      if (!state.f.mes || !derived.MS.includes(state.f.mes)) {
        state.f.mes = state.mes;
      }
    }
    $("foot").textContent = D.gerado
      ? `Planilha base lida em ${brDate(D.gerado)}, combinada com seus lançamentos, importações e pagamentos. Cada mês é o da fatura.`
      : "Vasfinanças — sincronizado com segurança no Firebase.";
  }

  function refresh() {
    const at = document.activeElement?.dataset?.id;
    recompute();
    syncSelectors();
    drawMonthsBar();
    drawChart();
    drawMonth();
    drawList();
    drawMonthsManager();
    if (at) {
      document.querySelector(`[data-id="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
    }
  }

  storage.onChange(() => refresh());
  storage.onStatus(async st => {
    const dot = $("sync-dot");
    dot.className = "dot" + (st.mode === "firebase" ? (st.connected ? " cloud" : " err") : "");
    $("sync-text").textContent =
      st.mode === "firebase" ? (st.connected ? "Nuvem" : "Login") : "Local";
    $("hdr-login").hidden = !(st.mode === "firebase" && !st.userEmail);
    $("hdr-logout").hidden = !(st.mode === "firebase" && st.userEmail);
    if (st.userEmail) $("hdr-logout").title = `Sair de ${st.userEmail}`;
    $("fb-status").textContent = st.message;
    $("fb-google").hidden = st.mode !== "firebase";
    $("fb-push").hidden = st.mode !== "firebase";
    $("fb-seed-label").hidden = st.mode !== "firebase";
    $("fb-disconnect").hidden = st.mode !== "firebase";

    // Login Gate control
    const needGate =
      st.mode === "firebase" && !allowLocalBypass && (!st.userEmail || st.permissionDenied);
    $("auth-gate").hidden = !needGate;
    $("auth-local-wrap").hidden = !isLocalhost;
    if (needGate) {
      $("auth-status").textContent = !st.authResolved
        ? "Verificando sessão…"
        : st.permissionDenied
          ? `A conta ${st.userEmail || ""} não está autorizada nas regras do Firestore.`
          : "Entre com sua conta Google autorizada para acessar as finanças.";
      $("auth-google").hidden = !st.authResolved || st.permissionDenied;
      $("auth-switch").hidden = !st.permissionDenied;
    }

    // Auto-migrate local dados.json to Firestore seed/base once when authenticated on localhost
    if (st.mode === "firebase" && st.connected && !autoSeeded && localSeed && !storage.maps.seed.has("base")) {
      autoSeeded = true;
      try {
        await storage.seedToCloud(localSeed);
        $("fb-msg").textContent = "Base inicial (dados.json) enviada automaticamente para o Firestore!";
      } catch {
        autoSeeded = false;
      }
    }
  });

  // Populate static / dynamic dropdowns
  function populateSelect(id, allLabel, values, labelFn = v => v, keepValue = true) {
    const sel = $(id);
    const prev = keepValue ? sel.value : "";
    const opts = [];
    if (allLabel !== null) opts.push(el("option", { value: "", textContent: allLabel }));
    for (const v of values) opts.push(el("option", { value: v, textContent: labelFn(v) }));
    sel.replaceChildren(...opts);
    if (keepValue && [...sel.options].some(o => o.value === prev)) {
      sel.value = prev;
    }
  }

  function syncSelectors() {
    const { L, MS } = derived;
    const uniq = k => [...new Set(L.map(l => l[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    populateSelect("f-mes", "Todos os meses", MS, longMonth);
    populateSelect("f-pessoa", "Todos", [...DONOS.map(d => d[0]), "A classificar"]);
    populateSelect("f-tipo", "Todos", uniq("tipo"));
    populateSelect("f-cat", "Todas", uniq("cat"));
    populateSelect("f-cartao", "Todos", uniq("cartao"));
    populateSelect("c-mes", null, MS, longMonth);
    populateSelect("csv-mes", null, MS, longMonth);
    populateSelect("tx-mes", null, MS, longMonth);
    populateSelect("tx-cat", null, [...new Set([...CATEGORIES, ...uniq("cat")])]);

    $("f-mes").value = state.f.mes;
    if (!$("c-mes").value) $("c-mes").value = state.mes;
    if (!$("csv-mes").value) $("csv-mes").value = state.mes;
    updateContaRefs();

    // Suggest next month in month manager
    const lastMes = MS[MS.length - 1] || "dez/27";
    if (!$("m-new-mes").value) $("m-new-mes").value = addMonths(lastMes, 1);
  }

  function updateContaRefs() {
    const mesVal = $("c-mes").value || state.mes;
    const prevMes = anterior(mesVal);
    const antes = $("c-ref").value;
    $("c-ref").replaceChildren(
      el("option", { value: "", textContent: "Do mês" }),
      el("option", { value: prevMes, textContent: `Atrasada de ${prevMes}` })
    );
    $("c-ref").value = antes === prevMes ? prevMes : "";
  }

  function pickMonth(m) {
    state.mes = m;
    state.f.mes = m;
    $("f-mes").value = m;
    $("c-mes").value = m;
    $("csv-mes").value = m;
    updateContaRefs();
    drawMonthsBar();
    drawChart();
    drawMonth();
    drawList();
  }

  function drawMonthsBar() {
    const { M } = derived;
    const btns = M.map(m => {
      const done = !!m.quitado && !m.aberto.length;
      const b = el("button", {
        type: "button",
        textContent: m.mes,
        className: done ? "done" : "",
        onclick: () => pickMonth(m.mes)
      });
      b.setAttribute("aria-pressed", String(m.mes === state.mes));
      return b;
    });
    const addBtn = el("button", {
      type: "button",
      className: "add-month",
      textContent: "+ Mês",
      title: "Adicionar novo mês",
      onclick: () => {
        location.hash = "#dados";
        setTimeout(() => $("m-new-mes")?.focus(), 80);
      }
    });
    $("months").replaceChildren(...btns, addBtn);
  }

  async function setDono(l, pessoa, control) {
    if (control) control.disabled = true;
    try {
      if (l.did) {
        await storage.set("donos", l.did, {
          mes: l.mes,
          data: l.data,
          nome: l.nome,
          valor: l.valor,
          cartao: l.cartao,
          pessoa
        });
      } else if (l.customId) {
        const cur = storage.maps.custom_lancamentos.get(l.customId);
        if (cur) await storage.set("custom_lancamentos", l.customId, { ...cur, pessoa });
      }
    } catch {
      if (control) control.disabled = false;
      $("db-msg").textContent = $("class-msg").textContent = "Não foi possível salvar de quem é.";
    }
  }

  function ownerCell(l) {
    if (!l.did && !l.customId) return td(l.pessoa);
    const s = el(
      "select",
      null,
      ...(l.pessoa === "A classificar" ? [el("option", { value: "", textContent: "Escolha" })] : []),
      ...DONOS.map(([v]) => el("option", { value: v, textContent: v }))
    );
    s.value = l.pessoa === "A classificar" ? "" : l.pessoa;
    s.dataset.id = l.did || l.customId;
    s.setAttribute("aria-label", `De quem é ${l.nome}`);
    s.onchange = () => s.value && setDono(l, s.value, s);
    return el("td", null, s);
  }

  function payButton(l) {
    if (l.valor <= 0) return null;
    if (l.pagoPlanilha) {
      return el("span", {
        className: "mini on",
        textContent: "Pago (planilha)",
        title: "A planilha já dá esta parcela como paga"
      });
    }
    const b = el("button", {
      type: "button",
      className: "mini" + (l.pago ? " on" : ""),
      textContent: l.pago ? `Pago em ${brDate(l.pago).slice(0, 5)}` : "Já paguei",
      title: l.pago ? "Clique para desfazer" : "Marcar como pago"
    });
    b.dataset.id = l.id;
    b.setAttribute("aria-label", `${l.pago ? "Desfazer pagamento de" : "Marcar como pago:"} ${l.nome}, ${brl(l.valor)}`);
    b.onclick = async () => {
      b.disabled = true;
      try {
        if (l.pago) {
          const q = storage.maps.meses.get(mesId(l.mes));
          if (q?.ids?.includes(l.id)) {
            await storage.set("meses", mesId(l.mes), { ...q, ids: q.ids.filter(i => i !== l.id) });
          }
          await storage.delete("pagos", l.id);
        } else {
          await storage.set("pagos", l.id, {
            mes: l.mes,
            nome: l.nome,
            valor: l.valor,
            pessoa: l.pessoa,
            tipo: l.tipo,
            data: $("pay-date").value || today()
          });
        }
      } catch {
        b.disabled = false;
        $("db-msg").textContent = "Não foi possível salvar o pagamento.";
      }
    };
    return b;
  }

  async function deleteTransaction(l) {
    if (!confirm(`Excluir "${l.nome}" (${brl(l.valor)}) de ${l.mes}?`)) return;
    try {
      if (l.contaDocId) {
        await storage.delete("contas", l.contaDocId);
      } else if (l.customId) {
        await storage.delete("custom_lancamentos", l.customId);
      } else if (l.baseKey) {
        await storage.set("hidden_base", l.baseKey, { hidden: true, at: today() });
      }
    } catch {
      $("db-msg").textContent = "Não foi possível excluir o lançamento.";
    }
  }

  function openTxModal(item = null) {
    editingItem = item;
    $("tx-msg").textContent = "";
    $("tx-title").textContent = item ? "Editar lançamento" : "Novo lançamento";
    $("tx-mes").value = item?.mes || state.mes;
    $("tx-data").value = item?.data || today();
    $("tx-nome").value = item?.nome || "";
    $("tx-valor").value = item ? Number(item.valor).toFixed(2).replace(".", ",") : "";
    $("tx-pessoa").value = item?.pessoa || "Dividido";
    $("tx-tipo").value = item?.tipo || "Avulso";
    $("tx-cat").value = item?.cat || "Alimentação";
    $("tx-cartao").value = item?.cartao || "Nubank";
    $("tx-parcela-atual").value = item?.parcelNum || 1;
    $("tx-parcela-total").value = item?.parcelTotal || 2;
    $("tx-gerar-futuras").checked = !item;
    toggleParcelaFields();
    $("tx-dialog").showModal();
    $("tx-nome").focus();
  }

  function toggleParcelaFields() {
    const isParcela = $("tx-tipo").value === "Parcela" && !editingItem;
    $("tx-parcelas-wrap").hidden = !isParcela;
  }

  function drawChart() {
    const { L, M } = derived;
    const data = M.map(m => ({
      m,
      parts: TYPES.map(([t]) => sum(L.filter(l => contaNoTotal(l) && l.mes === m.mes && l.tipo === t)))
    }));
    const max = Math.max(1, ...data.map(d => d.parts.reduce((a, b) => a + b, 0)));
    $("chart").replaceChildren(
      ...data.map(({ m, parts }) => {
        const stack = el(
          "span",
          { className: "stack" },
          ...parts.map((v, i) => {
            if (v <= 0) return null;
            const s = el("i");
            s.style.height = `${Math.max(2, (v / max) * 185)}px`;
            s.style.background = `var(${TYPES[i][2]})`;
            s.title = `${TYPES[i][1]}: ${brl(v)}`;
            return s;
          })
        );
        const b = el(
          "button",
          {
            type: "button",
            className: "col" + (m.situacao === "Fatura" ? "" : " prev"),
            onclick: () => pickMonth(m.mes)
          },
          el("span", {
            className: "v",
            textContent: `${(m.total / 1000).toLocaleString("pt-BR", {
              maximumFractionDigits: 1,
              minimumFractionDigits: 1
            })} mil`
          }),
          stack,
          el("span", { className: "m", textContent: m.mes.slice(0, 3) })
        );
        b.dataset.m = m.mes;
        const text =
          `${longMonth(m.mes)}: ${brl(m.total)}` +
          (m.situacao === "Fatura" ? " (fatura)" : " (previsão)") +
          ". " +
          parts
            .map((v, i) => (v ? `${TYPES[i][1]} ${brl(v)}` : ""))
            .filter(Boolean)
            .join(", ");
        b.setAttribute("aria-label", text);
        b.onmouseenter = b.onfocus = () => ($("tip").textContent = text);
        b.setAttribute("aria-pressed", String(m.mes === state.mes));
        return b;
      })
    );
  }

  function drawMonth() {
    const { L, M } = derived;
    const m = M.find(x => x.mes === state.mes) || M[0];
    if (!m) return;
    const ls = L.filter(l => l.mes === m.mes && contaNoTotal(l));
    const real = m.situacao === "Fatura";

    $("h-label").textContent = `Falta pagar em ${longMonth(m.mes).toLowerCase()}`;
    $("h-total").textContent = brl(m.falta);
    const pago = !!m.quitado && !m.aberto.length;
    $("h-tag").textContent = pago ? "Mês pago" : real ? "Fatura parcial" : "Previsão incompleta";
    $("h-tag").className = "tag " + (pago ? "ok" : "warn");
    $("h-pay").hidden = pago;
    $("h-pay").disabled = !m.aberto.length;
    $("h-pay").textContent = m.quitado ? "Marcar o restante como pago" : "Marcar mês como pago";
    $("h-undo").hidden = !m.quitado;
    $("h-undo").disabled = false;
    $("h-paid").textContent = !m.quitado
      ? ""
      : pago
        ? `Marcado como pago em ${brDate(m.quitado.data)}.`
        : `Este mês foi marcado como pago em ${brDate(m.quitado.data)}. O que aparece a pagar entrou ou mudou depois, ou foi desmarcado.`;
    $("h-note").textContent =
      pago && real
        ? "A fatura ainda está aberta, então compras novas vão aparecer a pagar."
        : real
          ? "A fatura ainda está aberta. O total muda quando ela fechar."
          : "Faltam compras avulsas e algumas assinaturas. O gasto real deve ser maior.";
    $("h-pago").textContent = brl(m.pago);
    $("h-mes").textContent = brl(m.total);
    $("h-fora").textContent = m.fora
      ? `Empréstimo de ${brl(m.fora)} já pago. Não entra nestes valores.`
      : "";
    $("h-miss").textContent = [
      m.semDono ? `Sem dono: ${brl(m.semDono)}, fora das partes de cada um.` : "",
      m.semConta.length ? `Falta lançar neste mês: ${m.semConta.join(", ")}.` : "",
      m.semAtrasada.length
        ? `Falta lançar a atrasada de ${ATRASADAS[m.mes].ref}: ${m.semAtrasada.join(", ")}.`
        : ""
    ]
      .filter(Boolean)
      .join(" ");
    $("h-f").textContent = brl(m.faltaF);
    $("h-a").textContent = brl(m.faltaA);
    const a = el("i");
    const b = el("i");
    a.style.flex = String(Math.max(m.faltaF, 0.001));
    b.style.flex = String(Math.max(m.faltaA, 0.001));
    $("h-split").replaceChildren(a, b);

    const rows = [...TYPES, ["Estorno", "Estornos"]].map(([t, n]) =>
      tr(td(n), td(brl(sum(ls.filter(l => l.tipo === t))), 1))
    );
    rows.push(tr(el("td", null, el("strong", null, "Total")), el("td", { className: "n" }, el("strong", null, brl(m.total)))));
    $("types").replaceChildren(...rows);

    const by = {};
    ls.filter(l => l.cartao || l.origem === "Fatura" || l.origem === "Fatura CSV").forEach(
      l => (by[l.cat] = round2((by[l.cat] || 0) + l.valor))
    );
    const cats = Object.entries(by)
      .filter(c => c[1] > 0)
      .sort((x, y) => y[1] - x[1]);
    $("cats").replaceChildren(
      ...(cats.length
        ? cats.map(([c, v]) => {
            const bar = el("i");
            bar.style.width = `${(v / cats[0][1]) * 100}%`;
            return el("div", { className: "bar" }, el("span", null, c), el("div", { className: "t" }, bar), el("span", null, brl(v)));
          })
        : [el("p", { className: "label" }, "Este mês ainda não tem fatura. Importe um CSV na aba Dados & Sync.")])
    );

    drawInstallments();
  }

  function filtered() {
    const f = state.f;
    const q = f.q.trim().toLowerCase();
    return derived.L.filter(
      l =>
        (!f.mes || l.mes === f.mes) &&
        (!f.pessoa || l.pessoa === f.pessoa) &&
        (!f.tipo || l.tipo === f.tipo) &&
        (!f.cat || l.cat === f.cat) &&
        (!f.cartao || l.cartao === f.cartao) &&
        (!f.sit || (f.sit === "pago") === !!l.pago) &&
        (!q || l.nome.toLowerCase().includes(q) || l.cat.toLowerCase().includes(q))
    );
  }

  function drawClassify() {
    const { L } = derived;
    const todo = L.filter(l => l.pessoa === "A classificar");
    $("nav-lanc").textContent = todo.length ? `Lançamentos (${todo.length})` : "Lançamentos";
    const mLanc = $("mnav-lanc")?.querySelector("span:last-child");
    if (mLanc) mLanc.textContent = todo.length ? `Lanç. (${todo.length})` : "Lanç.";
    $("class-title").textContent = todo.length ? `Falta classificar (${todo.length})` : "Falta classificar";
    $("class-empty").hidden = !!todo.length;
    $("class-wrap").hidden = !todo.length;
    const loja = n => slug(stripParcelaSuffix(n));
    $("class-rows").replaceChildren(
      ...todo.map(l => {
        const ant = [
          ...new Set(L.filter(o => o.pessoa !== "A classificar" && loja(o.nome) === loja(l.nome)).map(o => o.pessoa))
        ];
        const btns = DONOS.map(([v, label]) => {
          const b = el("button", { type: "button", className: "mini", textContent: label });
          b.dataset.id = (l.did || l.id) + v;
          b.setAttribute("aria-label", `${l.nome}: ${label}`);
          b.onclick = () => setDono(l, v, b);
          return b;
        });
        return tr(
          td(l.data ? shortDate(l.data) : l.mes),
          el(
            "td",
            null,
            l.nome,
            ant.length === 1
              ? el("div", { className: "label", textContent: `Antes: ${ant[0] === "Dividido" ? "50/50" : ant[0]}` })
              : null
          ),
          td(brl(l.valor), 1),
          el("td", null, el("div", { className: "owners" }, ...btns))
        );
      })
    );
  }

  function drawOrphans() {
    const lost = derived.orphans;
    $("orphans").hidden = !lost.length;
    $("orphan-rows").replaceChildren(
      ...lost.map(([id, p]) => {
        const b = el("button", {
          type: "button",
          className: "mini",
          textContent: "Remover registro",
          onclick: async () => {
            b.disabled = true;
            try {
              await storage.delete("pagos", id);
            } catch {
              b.disabled = false;
            }
          }
        });
        return tr(td(p.mes), td(p.nome), td(brl(Number(p.valor) || 0), 1), el("td", null, b));
      })
    );
  }

  function drawList() {
    const ls = filtered();
    const counted = ls.filter(contaNoTotal);
    const out = ls.filter(l => !contaNoTotal(l));
    $("sum").textContent =
      `${ls.length} ${ls.length === 1 ? "item" : "itens"}, ${brl(sum(counted))}` +
      (out.length ? ` (mais ${brl(sum(out))} já pago, fora da soma)` : "");
    $("msg").textContent = "";
    drawOrphans();
    drawClassify();

    $("rows").replaceChildren(
      ...(ls.length
        ? ls.map(l => {
            const editBtn = el("button", {
              type: "button",
              className: "mini",
              textContent: "✎",
              title: "Editar lançamento",
              onclick: () => openTxModal(l)
            });
            const delBtn = el("button", {
              type: "button",
              className: "mini danger",
              textContent: "✕",
              title: "Excluir lançamento",
              onclick: () => deleteTransaction(l)
            });
            return el(
              "tr",
              { className: l.pago ? "paid" : "" },
              td(l.data ? shortDate(l.data) : l.mes),
              el("td", null, l.nome, l.cartao ? el("div", { className: "label", textContent: l.cartao }) : null),
              ownerCell(l),
              td(l.tipo),
              td(l.cat),
              td(brl(l.valor), 1),
              el("td", null, el("div", { className: "row-actions" }, payButton(l), editBtn, delBtn))
            );
          })
        : [tr(el("td", { colSpan: 7 }, "Nenhum lançamento com esses filtros. Limpe algum filtro para ver mais."))])
    );

    const g = {};
    counted.forEach(l => {
      let k = l[state.g] || "Sem cartão";
      if (state.g === "nome") k = stripParcelaSuffix(k);
      (g[k] = g[k] || []).push(l);
    });
    const ent = Object.entries(g).map(([k, v]) => [k, v.length, sum(v)]);
    ent.sort(state.g === "mes" ? (a, b) => monthOrder(a[0]) - monthOrder(b[0]) : (a, b) => b[2] - a[2]);
    $("groups").replaceChildren(...ent.map(([k, n, v]) => tr(td(k), td(n, 1), td(brl(v), 1))));
  }

  function drawInstallments() {
    const { L, parcelas, assinaturas } = derived;
    const m = state.mes;
    const info = p => {
      const keys = Object.keys(p.meses).sort((a, b) => monthOrder(a) - monthOrder(b));
      const [, tot] = p.parcela.split("/").map(Number);
      const after = keys.filter(k => monthOrder(k) > monthOrder(m));
      return {
        p,
        keys,
        tot,
        end: keys[keys.length - 1],
        n: keys.includes(m) ? tot - after.length : null,
        left: round2(after.reduce((s, k) => s + p.meses[k], 0))
      };
    };
    const all = parcelas.map(info);
    const used = new Set();
    const parcelButton = p => {
      const l = L.find(
        item =>
          item.mes === m &&
          !used.has(item.id) &&
          item.tipo === "Parcela" &&
          stripParcelaSuffix(item.nome) === p.nome &&
          Math.abs(item.valor - p.meses[m]) < 0.005
      );
      if (!l) return null;
      used.add(l.id);
      return payButton(l);
    };

    const buys = all
      .filter(x => x.p.origem !== "Empréstimo" && x.keys.includes(m))
      .sort((a, b) => monthOrder(a.end) - monthOrder(b.end) || b.p.valor - a.p.valor);

    $("p-title").textContent = `Compras parceladas em ${longMonth(m).toLowerCase()}`;
    $("plist").replaceChildren(
      ...(buys.length
        ? buys.map(x => {
            const bar = el("i");
            bar.style.width = `${Math.min(100, (x.n / x.tot) * 100)}%`;
            return tr(
              el("td", null, x.p.nome, el("div", { className: "label", textContent: x.p.origem })),
              td(x.p.pessoa),
              el("td", null, `${x.n} de ${x.tot}`, el("div", { className: "prog" }, bar)),
              td(brl(x.p.valor), 1),
              td(brl(x.left), 1),
              td(x.end),
              el("td", null, parcelButton(x.p))
            );
          })
        : [tr(el("td", { colSpan: 7 }, "Nenhuma compra parcelada ativa neste mês."))])
    );
    $("pfoot").replaceChildren(
      tr(
        el("td", { colSpan: 3 }, `${buys.length} compras`),
        td(brl(round2(buys.reduce((s, x) => s + x.p.valor, 0))), 1),
        td(brl(round2(buys.reduce((s, x) => s + x.left, 0))), 1),
        el("td", { colSpan: 2 })
      )
    );

    const ends = {};
    all
      .filter(x => x.p.origem !== "Empréstimo" && x.end && monthOrder(x.end) >= monthOrder(m))
      .forEach(x => (ends[x.end] = round2((ends[x.end] || 0) + x.p.valor)));
    $("free").replaceChildren(
      ...Object.keys(ends)
        .sort((a, b) => monthOrder(a) - monthOrder(b))
        .map(k => tr(td(`Depois de ${k}`), td(`${brl(ends[k])} a menos por mês`, 1)))
    );

    const loan = all.find(x => x.p.origem === "Empréstimo");
    if (loan) {
      const paid = loan.tot - loan.keys.filter(k => monthOrder(k) > monthOrder(m)).length;
      $("loan").replaceChildren(
        el("p", { className: "label" }, `Falta pagar depois de ${m}`),
        el("p", { className: "big" }, brl(loan.left)),
        el("p", null, `${brl(loan.p.valor)} por mês, dividido meio a meio, até ${loan.end}.`),
        el(
          "div",
          { className: "dots", title: `${paid} de ${loan.tot} parcelas pagas` },
          ...Array.from({ length: loan.tot }, (_, j) => el("i", { className: j < paid ? "on" : "" }))
        ),
        el("p", { className: "note" }, `${paid} de ${loan.tot} parcelas contadas como lançadas até ${m}.`)
      );
      const l = L.find(item => item.mes === m && item.tipo === "Empréstimo");
      $("loan").append(
        l
          ? el("p", { style: "margin-top:8px" }, `Parcela de ${m}: `, payButton(l))
          : el("p", { className: "note" }, `Sem parcela pendente de empréstimo em ${m}.`)
      );
    }

    // Subscriptions
    $("subs").replaceChildren(
      ...assinaturas.map(a => {
        const del = el("button", {
          type: "button",
          className: "mini danger",
          textContent: "Excluir",
          onclick: async () => {
            if (!confirm(`Remover assinatura prevista "${a.nome}"?`)) return;
            await storage.set("custom_assinaturas", a.subId, { deleted: true });
          }
        });
        return tr(
          el("td", null, a.nome, a.origem ? el("div", { className: "label", textContent: a.origem }) : null),
          td(a.pessoa),
          td(brl(a.valor), 1),
          el("td", null, del)
        );
      }),
      tr(
        el("td", { colSpan: 2 }, el("strong", null, "Total por mês")),
        el("td", { className: "n" }, el("strong", null, brl(sum(assinaturas)))),
        el("td", null, "")
      )
    );

    // House bills
    const house = L.filter(l => l.mes === m && l.tipo === "Conta da casa");
    $("house").replaceChildren(
      ...house.map(h => {
        let action = el("span", { className: "label" }, "planilha");
        if (h.contaDocId || h.customId) {
          action = el("button", {
            type: "button",
            className: "mini danger",
            textContent: "Excluir",
            onclick: () => deleteTransaction(h)
          });
        }
        return tr(td(h.nome), td(h.pessoa), td(brl(h.valor), 1), el("td", null, action));
      })
    );
    $("house-note").textContent = house.length
      ? `Total: ${brl(sum(house))}.`
      : `Nenhuma conta da casa lançada em ${m}.`;
  }

  function drawMonthsManager() {
    $("m-list").replaceChildren(
      ...derived.M.map(m => {
        const nextSit = m.situacao === "Fatura" ? "Previsão" : "Fatura";
        const toggleBtn = el("button", {
          type: "button",
          className: "mini",
          textContent: `Mudar para ${nextSit}`,
          onclick: async () => {
            await storage.set("custom_meses", mesId(m.mes), { mes: m.mes, situacao: nextSit });
          }
        });
        return tr(td(`${m.mes} (${longMonth(m.mes)})`), td(m.situacao), el("td", null, toggleBtn));
      })
    );
  }

  // CSV Preview Renderer
  function drawCsvPreview() {
    $("csv-preview-wrap").hidden = !csvPreviewRows.length;
    $("csv-preview-rows").replaceChildren(
      ...csvPreviewRows.map((row, idx) => {
        const chk = el("input", {
          type: "checkbox",
          checked: row.selected,
          onchange: () => (row.selected = chk.checked)
        });
        const ownerSel = el(
          "select",
          {
            onchange: e => (row.pessoa = e.target.value)
          },
          el("option", { value: "A classificar", textContent: "A classificar" }),
          ...DONOS.map(([v]) => el("option", { value: v, textContent: v }))
        );
        ownerSel.value = row.pessoa;

        const catSel = el(
          "select",
          {
            onchange: e => (row.cat = e.target.value)
          },
          ...[...new Set([...CATEGORIES, row.cat])].map(c => el("option", { value: c, textContent: c }))
        );
        catSel.value = row.cat;

        const titleCell = el(
          "td",
          null,
          row.nome,
          row.isDuplicate ? el("span", { className: "badge dup", textContent: "Duplicado" }) : null,
          row.installment
            ? el("span", {
                className: "badge ok",
                textContent: `${row.installment.current}/${row.installment.total}`
              })
            : null
        );

        return el(
          "tr",
          { className: row.isDuplicate ? "dup" : "" },
          el("td", null, chk),
          td(row.data ? shortDate(row.data) : row.mes),
          titleCell,
          el("td", null, ownerSel),
          el("td", null, catSel),
          td(row.tipo),
          td(brl(row.valor), 1)
        );
      })
    );
  }

  // Event bindings
  $("pay-date").value = today();
  $("legend").replaceChildren(
    ...TYPES.map(([, n, c]) => {
      const i = el("i");
      i.style.background = `var(${c})`;
      return el("span", null, i, n);
    })
  );

  $("h-pay").onclick = async () => {
    const m = derived.M.find(x => x.mes === state.mes);
    if (!m) return;
    await storage.set("meses", mesId(m.mes), {
      mes: m.mes,
      data: $("pay-date").value || today(),
      total: m.total,
      ids: m.itens.map(l => l.id)
    });
  };
  $("h-undo").onclick = async () => {
    await storage.delete("meses", mesId(state.mes));
  };
  $("h-add-tx").onclick = () => openTxModal(null);
  $("btn-new-tx").onclick = () => openTxModal(null);

  // Filters
  for (const k of Object.keys(state.f)) {
    const i = $("f-" + k);
    i.addEventListener("input", () => {
      state.f[k] = i.value;
      drawList();
    });
  }
  $("g").addEventListener("input", () => {
    state.g = $("g").value;
    drawList();
  });
  $("clear").onclick = () => {
    for (const k in state.f) {
      state.f[k] = "";
      $("f-" + k).value = "";
    }
    drawList();
  };

  // Export CSV / Copy TSV
  $("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(formatExportTable(filtered(), "\t"));
      $("msg").textContent = "Copiado. Cole no Google Planilhas ou no Excel.";
    } catch {
      $("msg").textContent = "O navegador não permitiu copiar. Use o botão Baixar CSV.";
    }
  };
  $("dl").onclick = () => {
    const name = `vasfinancas-${(state.f.mes || "todos").replace("/", "-")}.csv`;
    downloadText(name, "\ufeff" + formatExportTable(filtered(), ";"), "text/csv;charset=utf-8");
    $("msg").textContent = `Arquivo ${name} baixado.`;
  };

  // House bill form
  $("c-nome").addEventListener("change", () => {
    const manual = ["Empréstimo do Apartamento", "Ajuda Mãe"].includes($("c-nome").value);
    $("c-pessoa").value = manual ? "" : "Amanda";
  });
  $("c-mes").addEventListener("change", updateContaRefs);
  $("cf").addEventListener("submit", async e => {
    e.preventDefault();
    const valor = parseMoney($("c-valor").value);
    const mes = $("c-mes").value;
    const nome = $("c-ref").value ? atrasadaNome($("c-nome").value, $("c-ref").value) : $("c-nome").value;
    if (!Number.isFinite(valor) || valor <= 0) {
      $("c-msg").textContent = "Digite um valor maior que zero, como 84,27.";
      return;
    }
    if (!$("c-pessoa").value) {
      $("c-msg").textContent = "Escolha quem paga.";
      return;
    }
    await storage.set("contas", contaId(mes, nome), {
      mes,
      nome,
      valor,
      pessoa: $("c-pessoa").value,
      registrado: today()
    });
    $("c-valor").value = "";
    $("c-msg").textContent = `Salvo em ${longMonth(mes).toLowerCase()}: ${nome}, ${brl(valor)}.`;
  });

  // New subscription form
  $("sf").addEventListener("submit", async e => {
    e.preventDefault();
    const nome = $("s-nome").value.trim();
    const valor = parseMoney($("s-valor").value);
    if (!nome || !Number.isFinite(valor) || valor <= 0) {
      $("s-msg").textContent = "Informe o nome e um valor maior que zero.";
      return;
    }
    const id = `sub_${slug(nome)}`;
    await storage.set("custom_assinaturas", id, {
      nome,
      valor,
      pessoa: $("s-pessoa").value,
      origem: $("s-cartao").value.trim() || "Nubank"
    });
    $("s-nome").value = "";
    $("s-valor").value = "";
    $("s-msg").textContent = `Assinatura "${nome}" salva.`;
  });

  // Transaction Modal events
  $("tx-tipo").addEventListener("change", toggleParcelaFields);
  $("tx-close").onclick = () => $("tx-dialog").close();
  $("tx-cancel").onclick = () => $("tx-dialog").close();
  $("tx-form").addEventListener("submit", async e => {
    e.preventDefault();
    const mes = $("tx-mes").value;
    const data = $("tx-data").value;
    const nome = $("tx-nome").value.trim();
    let valor = parseMoney($("tx-valor").value);
    const pessoa = $("tx-pessoa").value;
    const tipo = $("tx-tipo").value;
    const cat = $("tx-cat").value;
    const cartao = $("tx-cartao").value.trim();

    if (!nome || !Number.isFinite(valor) || valor === 0) {
      $("tx-msg").textContent = "Preencha descrição e um valor válido.";
      return;
    }
    if (tipo === "Estorno" && valor > 0) valor = -Math.abs(valor);

    const ops = [];
    if (editingItem) {
      // Editing an existing item
      if (editingItem.contaDocId && tipo === "Conta da casa") {
        ops.push({ type: "delete", collection: "contas", id: editingItem.contaDocId });
        ops.push({
          type: "set",
          collection: "contas",
          id: contaId(mes, nome),
          data: { mes, nome, valor, pessoa, data, registrado: today() }
        });
      } else {
        if (editingItem.baseKey) {
          ops.push({ type: "set", collection: "hidden_base", id: editingItem.baseKey, data: { hidden: true } });
        } else if (editingItem.contaDocId) {
          ops.push({ type: "delete", collection: "contas", id: editingItem.contaDocId });
        }
        const docId = editingItem.customId || uid("tx");
        ops.push({
          type: "set",
          collection: "custom_lancamentos",
          id: docId,
          data: {
            mes,
            data,
            nome,
            valor,
            pessoa,
            tipo,
            cat,
            cartao,
            origem: editingItem.origem || "Registrado no site",
            parcelGroupId: editingItem.parcelGroupId || null,
            parcelNum: editingItem.parcelNum || null,
            parcelTotal: editingItem.parcelTotal || null
          }
        });
      }
    } else if (tipo === "Parcela" && $("tx-gerar-futuras").checked) {
      const curNum = Math.max(1, Number($("tx-parcela-atual").value) || 1);
      const totNum = Math.max(curNum, Number($("tx-parcela-total").value) || 2);
      const groupId = uid("parc");
      const baseNome = stripParcelaSuffix(nome);
      for (let p = curNum; p <= totNum; p++) {
        const targetMes = addMonths(mes, p - curNum);
        if (!derived.MS.includes(targetMes)) {
          ops.push({
            type: "set",
            collection: "custom_meses",
            id: mesId(targetMes),
            data: { mes: targetMes, situacao: "Previsão" }
          });
        }
        ops.push({
          type: "set",
          collection: "custom_lancamentos",
          id: uid("tx"),
          data: {
            mes: targetMes,
            data: p === curNum ? data : "",
            nome: `${baseNome} - Parcela ${p}/${totNum}`,
            valor,
            pessoa,
            tipo: "Parcela",
            cat,
            cartao,
            origem: "Registrado no site",
            parcelGroupId: groupId,
            parcelNum: p,
            parcelTotal: totNum
          }
        });
      }
    } else if (tipo === "Conta da casa") {
      ops.push({
        type: "set",
        collection: "contas",
        id: contaId(mes, nome),
        data: { mes, nome, valor, pessoa, data, registrado: today() }
      });
    } else {
      ops.push({
        type: "set",
        collection: "custom_lancamentos",
        id: uid("tx"),
        data: { mes, data, nome, valor, pessoa, tipo, cat, cartao, origem: "Registrado no site" }
      });
    }

    await storage.batchSet(ops);
    $("tx-dialog").close();
  });

  // CSV Import events
  let lastCsvText = "";
  const runCsvParse = () => {
    if (!lastCsvText) return;
    const res = parseInvoiceCsv(lastCsvText, {
      targetMes: $("csv-mes").value || state.mes,
      cartao: $("csv-cartao").value.trim() || "Nubank",
      existingItems: derived.L,
      invertSigns: $("csv-invert").checked
    });
    if (res.error) {
      $("csv-msg").textContent = res.error;
      csvPreviewRows = [];
      drawCsvPreview();
      return;
    }
    csvPreviewRows = res.rows;
    const dups = res.rows.filter(r => r.isDuplicate).length;
    const toImport = res.rows.filter(r => r.selected).length;
    $("csv-msg").textContent = `${res.rows.length} linhas lidas (${toImport} novas selecionadas, ${dups} possíveis duplicatas desmarcadas). Revise e clique em Importar.`;
    drawCsvPreview();
  };

  $("csv-file").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    lastCsvText = decodeCsvBuffer(await file.arrayBuffer());
    runCsvParse();
  });
  $("csv-mes").addEventListener("change", runCsvParse);
  $("csv-cartao").addEventListener("change", runCsvParse);
  $("csv-invert").addEventListener("change", runCsvParse);

  $("csv-cancel").onclick = () => {
    lastCsvText = "";
    csvPreviewRows = [];
    $("csv-file").value = "";
    $("csv-msg").textContent = "";
    drawCsvPreview();
  };

  $("csv-confirm").onclick = async () => {
    const chosen = csvPreviewRows.filter(r => r.selected);
    if (!chosen.length) {
      $("csv-msg").textContent = "Selecione pelo menos um lançamento para importar.";
      return;
    }
    const projectFuture = $("csv-project").checked;
    const markFatura = $("csv-mark-fatura").checked;
    const targetMes = $("csv-mes").value || state.mes;
    const ops = [];

    if (markFatura) {
      ops.push({
        type: "set",
        collection: "custom_meses",
        id: mesId(targetMes),
        data: { mes: targetMes, situacao: "Fatura" }
      });
    }

    let createdCount = 0;
    for (const row of chosen) {
      const inst = row.installment;
      const groupId = inst ? uid("parc") : null;
      ops.push({
        type: "set",
        collection: "custom_lancamentos",
        id: uid("csv"),
        data: {
          mes: targetMes,
          data: row.data,
          nome: row.nome,
          valor: row.valor,
          pessoa: row.pessoa,
          tipo: row.tipo,
          cat: row.cat,
          cartao: row.cartao,
          origem: "Fatura CSV",
          parcelGroupId: groupId,
          parcelNum: inst?.current || null,
          parcelTotal: inst?.total || null
        }
      });
      createdCount++;

      if (projectFuture && inst && inst.current < inst.total) {
        const baseNome = stripParcelaSuffix(row.nome);
        for (let p = inst.current + 1; p <= inst.total; p++) {
          const nextM = addMonths(targetMes, p - inst.current);
          if (!derived.MS.includes(nextM)) {
            ops.push({
              type: "set",
              collection: "custom_meses",
              id: mesId(nextM),
              data: { mes: nextM, situacao: "Previsão" }
            });
          }
          ops.push({
            type: "set",
            collection: "custom_lancamentos",
            id: uid("csv"),
            data: {
              mes: nextM,
              data: "",
              nome: `${baseNome} - Parcela ${p}/${inst.total}`,
              valor: row.valor,
              pessoa: row.pessoa,
              tipo: "Parcela",
              cat: row.cat,
              cartao: row.cartao,
              origem: "Fatura CSV",
              parcelGroupId: groupId,
              parcelNum: p,
              parcelTotal: inst.total
            }
          });
          createdCount++;
        }
      }
    }

    await storage.batchSet(ops);
    csvPreviewRows = [];
    $("csv-file").value = "";
    drawCsvPreview();
    $("csv-msg").textContent = `Importação concluída: ${createdCount} lançamentos salvos em ${longMonth(targetMes)}.`;
    pickMonth(targetMes);
  };

  // Month Manager form
  $("mf").addEventListener("submit", async e => {
    e.preventDefault();
    const raw = $("m-new-mes").value.trim().toLowerCase();
    const match = raw.match(/^([a-z]{3})\/(\d{2})$/);
    if (!match || !MONTH_KEYS.includes(match[1])) {
      $("m-msg").textContent = "Use o formato mmm/aa, por exemplo: jan/28.";
      return;
    }
    const situacao = $("m-new-sit").value;
    const ops = [{ type: "set", collection: "custom_meses", id: mesId(raw), data: { mes: raw, situacao } }];
    if ($("m-copy-subs").checked) {
      for (const sub of derived.assinaturas) {
        ops.push({
          type: "set",
          collection: "custom_lancamentos",
          id: uid("sub"),
          data: {
            mes: raw,
            data: "",
            nome: sub.nome,
            valor: sub.valor,
            pessoa: sub.pessoa,
            tipo: "Assinatura",
            cat: "Assinaturas e apps",
            cartao: sub.origem || "Nubank",
            origem: "Assinatura prevista"
          }
        });
      }
    }
    await storage.batchSet(ops);
    $("m-new-mes").value = addMonths(raw, 1);
    $("m-msg").textContent = `Mês ${longMonth(raw)} criado com sucesso.`;
  });

  // Backup / Restore JSON
  $("bk-export").onclick = () => {
    const snap = storage.exportSnapshot();
    const name = `vasfinancas-backup-${today()}.json`;
    downloadText(name, JSON.stringify(snap, null, 2), "application/json;charset=utf-8");
    $("bk-msg").textContent = `Backup ${name} baixado.`;
  };

  $("bk-import-file").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      await storage.importSnapshot(parsed, { merge: $("bk-merge").checked });
      $("bk-msg").textContent = "Backup restaurado com sucesso.";
    } catch (err) {
      $("bk-msg").textContent = `Erro ao restaurar: ${err.message}`;
    } finally {
      e.target.value = "";
    }
  });

  $("bk-reset").onclick = async () => {
    if (!confirm("Apagar todas as alterações locais e voltar exatamente ao dados.json original?")) return;
    await storage.clearLocalAll();
    $("bk-msg").textContent = "Dados locais limpos.";
  };

  // Firebase Sync controls
  const savedFb = storage.getSavedFirebaseConfig() || FIREBASE_CONFIG;
  if (savedFb) $("fb-config").value = JSON.stringify(savedFb, null, 2);

  $("fb-connect").onclick = async () => {
    try {
      const cfg = JSON.parse($("fb-config").value.trim());
      $("fb-msg").textContent = "Conectando ao Firebase…";
      await storage.connectFirebase(cfg, { persistConfig: true });
      $("fb-msg").textContent = "Firebase conectado! Se usar regras por e-mail, clique em Entrar com Google.";
    } catch (err) {
      $("fb-msg").textContent = `Erro: ${err.message}`;
    }
  };
  const doGoogleLogin = async () => {
    $("auth-err").textContent = "";
    try {
      const user = await storage.signInWithGoogle();
      $("fb-msg").textContent = `Autenticado como ${user.email}.`;
    } catch (err) {
      $("fb-msg").textContent = $("auth-err").textContent = `Erro no login Google: ${err.message}`;
    }
  };
  $("fb-google").onclick = doGoogleLogin;
  $("hdr-login").onclick = doGoogleLogin;
  $("auth-google").onclick = doGoogleLogin;
  $("auth-switch").onclick = doGoogleLogin;
  $("hdr-logout").onclick = async () => {
    allowLocalBypass = false;
    await storage.signOut();
  };
  $("auth-local").onclick = () => {
    allowLocalBypass = true;
    $("auth-gate").hidden = true;
    storage.disconnectFirebase({ forgetConfig: false });
  };
  $("fb-seed-file").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      await storage.seedToCloud(parsed);
      $("fb-msg").textContent = "dados.json importado para o Firestore com sucesso!";
    } catch (err) {
      $("fb-msg").textContent = `Erro ao importar dados.json: ${err.message}`;
    } finally {
      e.target.value = "";
    }
  });
  $("fb-push").onclick = async () => {
    try {
      const n = await storage.pushLocalBackupToFirebase();
      $("fb-msg").textContent = `${n} registros locais enviados para o Firebase.`;
    } catch (err) {
      $("fb-msg").textContent = `Erro ao enviar: ${err.message}`;
    }
  };
  $("fb-disconnect").onclick = () => {
    allowLocalBypass = true;
    storage.disconnectFirebase({ forgetConfig: true });
    $("fb-msg").textContent = "Desconectado. Voltando ao armazenamento local.";
  };

  // Initial render + auto-connect Firebase
  refresh();
  storage.tryAutoConnectFirebase(FIREBASE_CONFIG);
})();
