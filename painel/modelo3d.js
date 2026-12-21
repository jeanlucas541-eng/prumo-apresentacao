const ICONE_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5v11l9-5.5z"/></svg>';
const ICONE_PAUSA = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';
// Aba "Modelo 3D" do painel do Prumo (v0.6). Carregado sob demanda pela página, só quando a aba abre.
// O 3D só desenha: frações previstas, registros do diário e o cartão da peça vêm das APIs do painel (banco).
// Sem importmap (Safari < 16.4): os módulos do three.js vêm por URL completa do CDN.
const CDN = "https://cdn.jsdelivr.net/npm/three@0.160.0";
const CORES_FRENTE = { CANAL: "#257de0", GRAMPEADO: "#f47230", TORRE: "#00b894", VIARIO: "#f2a600", CANTEIRO: "#ee7fac" };
const SITUACAO = {
  com_registro: { cor: "#0aac23", icone: "✓" },
  sem_registro: { cor: "#fbb315", icone: "!" },
  antes: { cor: "#4f7fd1", icone: "↑" },
  sem_dado: { cor: "#9aa5a0", icone: "?" },
  nao_previsto: { cor: "#e3e8e5", icone: "·" },
};
const NEUTRO = "#dde3df", FANTASMA = "#b7c6d3", TERRA = "#a48a62", BASE = "#c9c2ae";
const LINEARES = ["CANAL", "VIARIO", "GRAMPEADO"];
const MODOS = { planejado: "Planejado", realizado: "Realizado", comparacao: "Planejado × realizado" };

const E = {  // estado único da aba (sobrevive à troca de abas)
  raiz: null, THREE: null, renderer: null, cena: null, camera: null, controles: null, gltf: null,
  malhas: [], nos: {}, eixo: [], modelo: null, plano: null, situacao: null, modo: "planejado", mes: null,
  tocando: null, destaque: null, pronto: false, erro: null, util: null,
};
let util = null;

export async function abrir(main, ajuda) {
  util = ajuda;
  if (E.raiz) {  // já montada: só recoloca na página
    main.replaceChildren(E.raiz);
    redimensionar();
    return;
  }
  main.innerHTML = util.vazio("Consultando o modelo da obra…");
  let info;
  try {
    info = await json("./painel/api/modelo");
  } catch (e) {
    main.innerHTML = util.vazio(e.message);
    return;
  }
  if (!info.ativo) {
    main.innerHTML = `<section class="empty"><h2>Nenhum modelo importado</h2>
      <p>Importe o modelo de referência (ou o executivo) com o mapa que liga as peças ao cronograma:</p>
      <pre class="cmd">${util.esc(info.comando)}</pre></section>`;
    return;
  }
  E.modelo = info.ativo;
  E.raiz = document.createElement("div");
  E.raiz.className = "m3d";
  E.raiz.innerHTML = layout(info);
  main.replaceChildren(E.raiz);
  ligarControles();
  E.raiz.querySelector("#legendaCaixa").open = E.raiz.querySelector("#visor").clientWidth >= 640;
  try {
    E.plano = await json("./painel/api/modelo/planejado");
    E.mes = E.plano.mes;
    preencherMeses();
    E.situacao = await json("./painel/api/modelo/situacao?mes=" + E.mes);
    await iniciar3D();
    aplicar();
  } catch (e) {
    mostrarErro(e);
  }
}

// ------------------------------------------------------------------ layout e controles

function layout(info) {
  const m = info.ativo, esc = util.esc;
  const guardados = info.guardados.filter((g) => !g.ativo);
  const outros = guardados.length ? `<small>Guardados para comparação: ${guardados.map((g) => esc(g.fonte)).join(", ")}</small>` : "";
  return `<div class="referencia m3d-etiqueta"><b>${m.papel === "referencia" ? "◇ " : "✓ "}${esc(m.etiqueta)}</b> ${outros}</div>
  <div class="m3d-corpo">
   <div class="m3d-esq">
   <div class="m3d-visor" id="visor">
    <div class="m3d-carga" id="carga"><span id="cargaTexto">Preparando o visualizador…</span><div class="m3d-barra"><i id="cargaBarra"></i></div></div>
    <div class="m3d-erro" id="erro3d" hidden></div>
    <details class="m3d-legenda" id="legendaCaixa"><summary>Legenda</summary><div id="legenda" aria-live="polite"></div></details>
    <div class="m3d-dica" id="dica" hidden></div>
    <aside class="m3d-cartao" id="cartao" hidden></aside>
   </div>
   <div class="m3d-tempo">
    <button id="tocar2" class="m3d-play" aria-label="Reproduzir os meses"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5v11l9-5.5z"/></svg></button>
    <div class="m3d-trilho"><input type="range" id="tempo3d" min="0" max="0" step="1" value="0" aria-label="Arraste para escolher o mês da obra">
     <i class="m3d-hoje" id="marcaHoje" title="Mês atual da obra"></i></div>
    <output id="tempoRotulo" for="tempo3d"></output>
   </div>
   </div>
   <section class="m3d-painel">
    <h3>Modo</h3>
    <div class="modos" id="modos">${Object.entries(MODOS).map(([k, v]) => `<button data-modo="${k}" aria-pressed="${k === "planejado"}">${v}</button>`).join("")}</div>
    <h3>Mês da obra</h3>
    <div class="m3d-mes"><select id="mes3d" aria-label="Mês da obra"></select>
     <button id="tocar" aria-label="Reproduzir os meses">▶ Reproduzir</button></div>
    <p class="muted" id="mesRotulo"></p>
    <h3>Atalhos</h3>
    <div class="m3d-atalhos">
     <button data-atalho="hoje">Onde estamos hoje</button>
     <button data-atalho="proximo">O que vem no próximo mês</button>
     <button data-atalho="chuva">Frentes paradas por chuva nesta semana</button>
     <button disabled title="As fotos ainda não têm localização">Fotos no mapa</button>
    </div>
    <p class="muted" id="avisoAtalho" aria-live="polite"></p>
    <details class="m3d-sobre"><summary>Como ler</summary>
     <p><b>Planejado</b>: avanço previsto do cronograma ativo no fim do mês, distribuído por estaca de jusante para montante (premissa do mapa).</p>
     <p><b>Realizado</b>: trechos onde o diário registrou produção. Produção sem trecho aparece listrada como “sem localização”.</p>
     <p><b>Planejado × realizado</b>: sem medição ainda, mostra só se o diário registrou produção onde o plano previa. Não indica atraso.</p>
     <p>Clique numa peça para ver itens, diários, pendências e documentos da frente.</p>
    </details>
   </section>
  </div>`;
}

function ligarControles() {
  const r = E.raiz;
  r.querySelector("#modos").onclick = (ev) => {
    const b = ev.target.closest("[data-modo]");
    if (!b) return;
    E.modo = b.dataset.modo; E.destaque = null;
    r.querySelectorAll("[data-modo]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    aplicar();
  };
  r.querySelector("#mes3d").onchange = (ev) => irPara(ev.target.value);
  r.querySelector("#tocar").onclick = alternarReproducao;
  r.querySelector("#tocar2").onclick = alternarReproducao;
  let espera = null;
  r.querySelector("#tempo3d").oninput = (ev) => {
    const m = E.plano.meses[+ev.target.value];
    if (!m) return;
    pararReproducao();
    r.querySelector("#tempoRotulo").textContent = m.rotulo;
    clearTimeout(espera);
    espera = setTimeout(() => irPara(m.mes), 90);  // arrastar: consulta só quando o dedo assenta
  };
  r.querySelector(".m3d-atalhos").onclick = (ev) => {
    const b = ev.target.closest("[data-atalho]");
    if (b) atalho(b.dataset.atalho);
  };
}

function preencherMeses() {
  const sel = E.raiz.querySelector("#mes3d");
  sel.innerHTML = E.plano.meses.map((m) => `<option value="${m.mes}">${util.esc(m.rotulo)}</option>`).join("");
  sel.value = E.mes;
  const t = E.raiz.querySelector("#tempo3d"), n = E.plano.meses.length;
  t.max = String(Math.max(0, n - 1));
  const iHoje = E.plano.meses.findIndex((m) => m.mes === E.plano.mes_atual);
  const marca = E.raiz.querySelector("#marcaHoje");
  marca.hidden = iHoje < 0;
  if (iHoje >= 0) marca.style.left = `calc(${(100 * iHoje) / Math.max(1, n - 1)}% + ${8 - (16 * iHoje) / Math.max(1, n - 1)}px)`;
  sincronizarTempo();
}

function sincronizarTempo() {
  const i = E.plano.meses.findIndex((m) => m.mes === E.mes);
  const t = E.raiz.querySelector("#tempo3d");
  if (i >= 0 && document.activeElement !== t) t.value = String(i);
  if (i >= 0) E.raiz.querySelector("#tempoRotulo").textContent = E.plano.meses[i].rotulo;
}

async function irPara(mes, manterReproducao = false) {
  if (!manterReproducao) pararReproducao();
  E.mes = mes; E.destaque = null;
  E.raiz.querySelector("#mes3d").value = mes;
  sincronizarTempo();
  try {
    const [plano, situacao] = await Promise.all([json("./painel/api/modelo/planejado?mes=" + mes),
      json("./painel/api/modelo/situacao?mes=" + mes)]);
    if (E.mes !== mes) return;
    E.plano = plano; E.situacao = situacao;
    aplicar();
  } catch (e) {
    aviso(e.message);
  }
}

function alternarReproducao() {
  if (E.tocando) return pararReproducao();
  const lista = E.plano.meses.map((m) => m.mes);
  let i = lista.indexOf(E.mes);
  if (i >= lista.length - 1) i = -1;
  E.raiz.querySelector("#tocar").textContent = "❚❚ Pausar";
  E.raiz.querySelector("#tocar2").innerHTML = ICONE_PAUSA;
  const passo = async () => {
    i += 1;
    if (i >= lista.length) return pararReproducao();
    await irPara(lista[i], true);
    if (E.tocando) E.tocando = setTimeout(passo, 900);
  };
  E.tocando = setTimeout(passo, 10);
}

function pararReproducao() {
  if (E.tocando) clearTimeout(E.tocando);
  E.tocando = null;
  const b = E.raiz && E.raiz.querySelector("#tocar");
  if (b) b.textContent = "▶ Reproduzir";
  const b2 = E.raiz && E.raiz.querySelector("#tocar2");
  if (b2) b2.innerHTML = ICONE_PLAY;
}

function atalho(tipo) {
  const lista = E.plano.meses.map((m) => m.mes);
  aviso("");
  if (tipo === "hoje") irPara(E.plano.mes_atual || lista[0]);
  if (tipo === "proximo") {
    const i = lista.indexOf(E.plano.mes_atual || E.mes);
    if (i + 1 < lista.length) irPara(lista[i + 1]); else aviso("O mês atual já é o último do cronograma.");
  }
  if (tipo === "chuva") {
    const frentes = E.situacao.realizado ? E.situacao.realizado.chuva_semana : [];
    if (!frentes.length) { aviso("Nenhuma frente com parada por chuva registrada nesta semana."); return; }
    E.destaque = new Set(frentes);
    aviso("Paradas por chuva nesta semana (desde " + util.data(E.situacao.realizado.semana_inicio) + "): " + frentes.join(", ") + ".");
    aplicar();
  }
}

function aviso(t) { const p = E.raiz.querySelector("#avisoAtalho"); if (p) p.textContent = t; }

// ------------------------------------------------------------------ 3D

async function iniciar3D() {
  const carga = E.raiz.querySelector("#cargaTexto"), barra = E.raiz.querySelector("#cargaBarra");
  carga.textContent = "Carregando o visualizador 3D…";
  let THREE, OrbitControls, GLTFLoader;
  try {
    [THREE, { OrbitControls }, { GLTFLoader }] = await Promise.all([
      import(CDN + "/+esm"),
      import(CDN + "/examples/jsm/controls/OrbitControls.js/+esm"),
      import(CDN + "/examples/jsm/loaders/GLTFLoader.js/+esm"),
    ]);
  } catch (e) {
    throw new Error("Não foi possível carregar o visualizador 3D (three.js do CDN). Confira a conexão com a internet.");
  }
  E.THREE = THREE;
  const visor = E.raiz.querySelector("#visor");
  const toque = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
  const renderer = new THREE.WebGLRenderer({ antialias: !toque });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, toque ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = "m3d-canvas";
  visor.prepend(renderer.domElement);
  const cena = new THREE.Scene();
  cena.background = new THREE.Color("#cfe0ea");
  cena.fog = new THREE.Fog("#cfe0ea", 600, 3200);
  const camera = new THREE.PerspectiveCamera(38, 1, 1, 8000);
  const controles = new OrbitControls(camera, renderer.domElement);
  controles.enableDamping = true;
  controles.maxPolarAngle = Math.PI * 0.48;
  cena.add(new THREE.HemisphereLight("#eef3ef", "#4b5a50", 1.15));
  const sol = new THREE.DirectionalLight("#fff1d6", 2.2);
  sol.position.set(400, 700, 300);
  cena.add(sol);
  Object.assign(E, { renderer, cena, camera, controles });
  new ResizeObserver(redimensionar).observe(visor);
  redimensionar();

  const arquivo = E.modelo.arquivos.find((a) => /\.gl(b|tf)$/i.test(a.nome));
  if (!arquivo) throw new Error("O modelo ativo não tem arquivo GLB.");
  carga.textContent = "Baixando o modelo (" + (arquivo.bytes / 1048576).toFixed(1).replace(".", ",") + " MB)…";
  const gltf = await new Promise((ok, falha) => new GLTFLoader().load(arquivo.url, ok, (p) => {
    const total = p.total || arquivo.bytes;
    barra.style.width = Math.min(100, (100 * p.loaded) / total).toFixed(0) + "%";
  }, () => falha(new Error("Não foi possível baixar o modelo 3D. Confira se ele foi importado na pasta de dados."))));
  carga.textContent = "Preparando as peças…";
  await new Promise((r) => setTimeout(r, 30));
  E.gltf = gltf;
  cena.add(gltf.scene);
  preparar(gltf.scene);
  enquadrar();
  E.raiz.querySelector("#carga").hidden = true;
  E.pronto = true;
  ligarSelecao();
  renderizar();
}

// conferência automática (testes de navegador): resumo do estado, sem expor dados além do que a tela mostra
window.__m3d = () => ({
  pronto: E.pronto, modo: E.modo, mes: E.mes, malhas: E.malhas.length, eixo: E.eixo.length,
  regras: E.malhas.reduce((a, x) => { const u = x.m.material.userData.u; a[x.no + (x.regra.material ? ":" + x.regra.material : "")] = [u.uModo.value, u.uLimA.value, u.uLimB.value, u.uVista.value]; return a; }, {}),
  olhar: (s, dist = 90) => {
    const P = E.eixo, i = Math.max(1, P.findIndex((p) => p.s >= s)), a = P[i - 1], b = P[i];
    const y = E.controles.target.y; E.controles.target.set(a.x, y, a.z); E.camera.position.set(a.x + dist, y + dist * 0.8, a.z + dist * 0.6); E.controles.update();
    return [a.s, b.s];
  },
});

function redimensionar() {
  if (!E.renderer) return;
  const visor = E.raiz.querySelector("#visor");
  const w = visor.clientWidth || 1, h = visor.clientHeight || 1;
  E.renderer.setSize(w, h, false);
  E.camera.aspect = w / h;
  E.camera.updateProjectionMatrix();
}

function renderizar() {
  requestAnimationFrame(renderizar);
  if (!E.raiz.isConnected || document.hidden) return;
  E.controles.update();
  E.renderer.render(E.cena, E.camera);
}

const globo = (padrao) => new RegExp("^" + padrao.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
const casa = (padroes, nome) => padroes.some((p) => globo(p).test(nome));
function malhasDe(o) { const r = []; o.traverse((m) => { if (m.isMesh) r.push(m); }); return r; }

function preparar(raiz) {
  const THREE = E.THREE, mapa = E.modelo.mapa;
  raiz.updateMatrixWorld(true);
  for (const o of raiz.children) E.nos[o.name] = o;
  for (const [nome, o] of Object.entries(E.nos)) if (casa(mapa.ocultar || [], nome)) o.visible = false;
  montarEixo();
  const regras = mapa.regras.map((r, i) => ({ ...r, indice: i }));
  // cada malha recebe uma única regra: a de material específico vence a geral
  const alvo = new Map();
  for (const r of [...regras.filter((x) => x.material), ...regras.filter((x) => !x.material)]) {
    const nos = Object.keys(E.nos).filter((n) => casa(r.nos, n)).sort();
    for (const n of nos) for (const m of malhasDe(E.nos[n])) {
      if (alvo.has(m)) continue;
      if (r.material && (m.material && m.material.name) !== r.material) continue;
      alvo.set(m, { regra: r, no: n, nos });
    }
  }
  const v = new THREE.Vector3();
  const caixas = {};
  for (const [m, { regra, no, nos }] of alvo) {
    const pos = m.geometry.attributes.position, n = pos.count, est = new Float32Array(n);
    let lo = 0, hi = 1;
    if (regra.distribuicao === "estaca") {
      [lo, hi] = mapa.faixas[regra.faixa];
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); est[i] = estacaDe(v.x, v.z); }
    } else if (regra.distribuicao === "sequencial") {
      hi = nos.length; est.fill(nos.length - nos.indexOf(no) - 0.5);
    } else if (regra.distribuicao === "inteiro") {
      est.fill(0.5);
    } else {  // eixo_maior_da_caixa: frente ao longo do maior lado do conjunto
      const chave = regra.indice;
      if (!caixas[chave]) {
        const b = new THREE.Box3();
        nos.forEach((x) => b.expandByObject(E.nos[x]));
        const emX = b.max.x - b.min.x >= b.max.z - b.min.z;
        caixas[chave] = { emX, lo: emX ? b.min.x : b.min.z, hi: emX ? b.max.x : b.max.z };
      }
      const c = caixas[chave];
      lo = c.lo; hi = c.hi;
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); est[i] = c.emX ? v.x : v.z; }
    }
    m.geometry.setAttribute("aEst", new THREE.BufferAttribute(est, 1));
    m.geometry.setAttribute("aCor", new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.86), 3));
    m.geometry.setAttribute("aListra", new THREE.BufferAttribute(new Float32Array(n), 1));
    const original = m.material;
    const material = original.clone();
    material.transparent = true;
    material.userData.u = {
      uLimA: { value: 1e9 }, uLimB: { value: 1e9 }, uModo: { value: 0 }, uVista: { value: 0 },
      uBase: { value: new THREE.Color(BASE) },
      uFantasma: { value: new THREE.Color(regra.distribuicao === "estaca" || regra.distribuicao === "eixo_maior_da_caixa" ? TERRA : FANTASMA) },
      uAlfa: { value: regra.distribuicao === "estaca" || regra.distribuicao === "eixo_maior_da_caixa" ? 1 : 0.3 },
    };
    material.onBeforeCompile = (s) => injetar(s, material.userData.u);
    material.customProgramCacheKey = () => "prumo-fase";
    m.material = material;
    E.malhas.push({ m, regra, no, lo, hi, est });
  }
  // contexto (terreno, casas, árvores): nos modos de cor fica cinza claro para as cores de situação aparecerem
  const cinza = new THREE.MeshStandardMaterial({ color: "#e4e8e5", roughness: 0.95 });
  E.contexto = [];
  raiz.traverse((m) => { if (m.isMesh && !alvo.has(m)) E.contexto.push({ m, original: m.material, cinza }); });
}

function injetar(s, u) {
  Object.assign(s.uniforms, u);
  s.vertexShader = s.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float aEst;\nattribute vec3 aCor;\nattribute float aListra;\nvarying float vEst;\nvarying vec3 vCor;\nvarying float vListra;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvEst = aEst; vCor = aCor; vListra = aListra;");
  s.fragmentShader = s.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uLimA, uLimB, uModo, uVista, uAlfa;\nuniform vec3 uBase, uFantasma;\nvarying float vEst;\nvarying vec3 vCor;\nvarying float vListra;")
    .replace("#include <color_fragment>", `#include <color_fragment>
    if (uVista < 0.5) {
      if (uModo > 1.5 && uModo < 2.5) { if (vEst < uLimB) discard; }
      else if (uModo > 2.5) { if (vEst >= uLimB) discard; }
      else {
        if (vEst < uLimA) { diffuseColor.rgb = uFantasma; diffuseColor.a *= uAlfa; }
        else if (uModo > 0.5 && vEst < uLimB) { diffuseColor.rgb = uBase; }
      }
    } else {
      diffuseColor.rgb = vCor;
      if (vListra > 0.5 && mod(gl_FragCoord.x + gl_FragCoord.y, 14.0) < 6.0) diffuseColor.rgb *= 0.5;
    }`);
}

// eixo do canal pelos nós Canal_<trecho>: cada trecho é fatiado ao longo da direção local e recebe estacas lineares
function montarEixo() {
  const THREE = E.THREE, mapa = E.modelo.mapa, prefixo = (mapa.eixo && mapa.eixo.prefixo_no_trecho) || "Canal_";
  const ts = mapa.trechos.filter((t) => E.nos[prefixo + t.id]);
  const centro = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  const cs = ts.map((t) => centro(E.nos[prefixo + t.id]));
  E.eixo = [];
  const v = new THREE.Vector3();
  ts.forEach((t, i) => {
    const a = cs[Math.max(0, i - 1)], b = cs[Math.min(cs.length - 1, i + 1)];
    const d = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    const k = Math.max(2, Math.round((t.fim - t.ini) / 8));
    const pontos = [];
    for (const m of malhasDe(E.nos[prefixo + t.id])) {
      const pos = m.geometry.attributes.position, passo = Math.max(1, Math.floor(pos.count / 4000));
      for (let j = 0; j < pos.count; j += passo) { v.fromBufferAttribute(pos, j).applyMatrix4(m.matrixWorld); pontos.push([v.x, v.z]); }
    }
    if (!pontos.length) return;
    const proj = pontos.map((p) => p[0] * d.x + p[1] * d.z);
    const min = Math.min(...proj), max = Math.max(...proj), largura = (max - min) / k || 1;
    const somas = Array.from({ length: k }, () => [0, 0, 0]);
    pontos.forEach((p, j) => { const q = Math.min(k - 1, Math.floor((proj[j] - min) / largura)); somas[q][0] += p[0]; somas[q][1] += p[1]; somas[q][2]++; });
    // a direção d aponta para o próximo trecho (de montante para jusante): estaca cresce com a projeção
    somas.forEach((s, j) => { if (s[2]) E.eixo.push({ x: s[0] / s[2], z: s[1] / s[2], s: t.ini + (t.fim - t.ini) * (j + 0.5) / k }); });
  });
}

function estacaDe(x, z) {
  const P = E.eixo;
  if (P.length < 2) return 0;
  let melhor = Infinity, s = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    const px = a.x + u * dx - x, pz = a.z + u * dz - z, d2 = px * px + pz * pz;
    if (d2 < melhor) { melhor = d2; s = a.s + u * (b.s - a.s); }
  }
  return s;
}

function enquadrar() {
  const THREE = E.THREE, caixa = new THREE.Box3();
  const prefixo = (E.modelo.mapa.eixo && E.modelo.mapa.eixo.prefixo_no_trecho) || "Canal_";
  for (const [nome, o] of Object.entries(E.nos)) if (nome.startsWith(prefixo) || /^Torre_/.test(nome)) caixa.expandByObject(o);
  if (caixa.isEmpty()) for (const x of E.malhas) caixa.expandByObject(x.m);
  if (caixa.isEmpty()) caixa.setFromObject(E.gltf.scene);
  const c = caixa.getCenter(new THREE.Vector3()), r = caixa.getSize(new THREE.Vector3()).length() / 2 || 100;
  E.controles.target.copy(c);
  E.camera.position.set(c.x + r * 0.55, c.y + r * 0.75, c.z + r * 0.85);
  E.camera.near = Math.max(0.5, r / 500); E.camera.far = r * 12;
  E.camera.updateProjectionMatrix();
  E.controles.maxDistance = r * 4; E.controles.minDistance = Math.max(5, r / 60);
  E.controles.update();
}

// ------------------------------------------------------------------ aplicar modo e mês

const limiteEm = (f, lo, hi) => (f <= 0 ? 1e9 : f >= 0.999 ? -1e9 : hi - f * (hi - lo));

function aplicar() {
  if (!E.raiz) return;
  E.raiz.querySelector("#mesRotulo").textContent = E.plano.rotulo || "";
  if (!E.pronto) { legenda(); return; }
  const THREE = E.THREE, plano = E.plano.regras, sit = E.situacao;
  const cor = new THREE.Color();
  for (const x of E.malhas) {
    const u = x.m.material.userData.u, r = plano[x.regra.indice];
    const f = r ? r.fracoes : [0];
    const fA = f[0] || 0, fB = f.length > 1 ? f[1] : fA;
    u.uModo.value = x.regra.modo === "aparecer" ? 2 : x.regra.modo === "demolir" ? 3 : f.length > 1 ? 1 : 0;
    u.uLimA.value = limiteEm(fA, x.lo, x.hi);
    u.uLimB.value = limiteEm(fB, x.lo, x.hi);
    u.uVista.value = E.modo === "planejado" && !E.destaque ? 0 : 1;
    if (u.uVista.value) colorir(x, cor, sit);
  }
  const cores = E.modo !== "planejado" || !!E.destaque;
  for (const c of E.contexto) c.m.material = cores ? c.cinza : c.original;
  legenda();
}

function trechoDe(s) {
  for (const t of E.modelo.mapa.trechos) if (s >= t.ini && s < t.fim) return t.id;
  return null;
}

function colorir(x, cor, sit) {
  const aCor = x.m.geometry.attributes.aCor, aListra = x.m.geometry.attributes.aListra, n = x.est.length;
  const frente = x.regra.frente, real = (sit.realizado && sit.realizado.frentes[frente]) || null;
  const porTrecho = {};
  for (const t of sit.por_trecho) if (t.frente === frente) porTrecho[t.trecho] = t.situacao;
  const semLoc = !!(sit.sem_localizacao && sit.sem_localizacao[frente]);
  const estaca = x.regra.distribuicao === "estaca";
  const memo = {};
  for (let i = 0; i < n; i++) {
    let hex = NEUTRO, listra = 0;
    const t = estaca ? trechoDe(x.est[i]) : null;
    if (E.destaque) {
      hex = E.destaque.has(frente) ? CORES_FRENTE[frente] || "#75879a" : NEUTRO;
    } else if (E.modo === "realizado") {
      if (estaca) {
        if (real && t && real.trechos[t]) hex = CORES_FRENTE[frente] || "#75879a";
        else if (semLoc) listra = 1;
      } else if (real) {
        listra = 1;  // peça sem trecho: a frente teve produção, mas o diário não diz onde
      }
    } else {
      const chave = estaca ? (t && porTrecho[t]) || (t ? "nao_previsto" : null) : (sit.por_regra || {})[x.regra.indice];
      hex = chave ? SITUACAO[chave].cor : NEUTRO;
    }
    const c = memo[hex] || (memo[hex] = cor.set(hex).clone().convertSRGBToLinear());
    aCor.setXYZ(i, c.r, c.g, c.b);
    aListra.setX(i, listra);
  }
  aCor.needsUpdate = true; aListra.needsUpdate = true;
}

function legenda() {
  const el = E.raiz.querySelector("#legenda"), esc = util.esc;
  const item = (cor, icone, texto, listra = false) =>
    `<li><i class="m3d-amostra${listra ? " listra" : ""}" style="background:${cor}">${icone || ""}</i>${esc(texto)}</li>`;
  let h = "";
  if (E.destaque) {
    h = `<b>Paradas por chuva nesta semana</b><ul>${[...E.destaque].map((f) => item(CORES_FRENTE[f] || "#75879a", "", f)).join("")}${item(NEUTRO, "", "Demais frentes")}</ul>`;
  } else if (E.modo === "planejado") {
    h = `<b>Planejado · ${esc(E.plano.rotulo || "")}</b><ul>${item("#8a8f8a", "", "Concluído no cronograma (cor do material)")}
      ${item(BASE, "", "1ª etapa concluída (base), falta a final")}${item(TERRA, "", "Canal, viário e contenção ainda em terra")}
      ${item(FANTASMA, "", "Torre e lote ainda não executados (translúcido)")}</ul>
      <small>Água, guarda-corpo, grampos e sinalização só aparecem quando concluídos.</small>`;
  } else if (E.modo === "realizado") {
    const sit = E.situacao, semLoc = Object.entries(sit.sem_localizacao || {});
    const loc = Object.entries((sit.realizado && sit.realizado.frentes) || {}).filter(([, v]) => Object.keys(v.trechos).length).map(([f]) => f);
    h = `<b>Realizado · diário até ${esc(util.data(sit.realizado && sit.realizado.ate))}</b><ul>
      ${loc.length ? loc.map((f) => item(CORES_FRENTE[f] || "#75879a", "", f + ": trecho com produção registrada")).join("") : "<li><small>Nenhuma produção com trecho informado até este mês.</small></li>"}
      ${item(NEUTRO, "", "Sem registro de produção", false)}${item(NEUTRO, "", "Frente com produção sem localização (listrado)", true)}</ul>
      ${semLoc.length ? `<small>Sem localização: ${semLoc.map(([f, n]) => f + " (" + n + ")").join(", ")}. O Prumo não inventa onde foi feito.</small>` : ""}`;
  } else {
    h = `<b>Planejado × realizado · ${esc(E.plano.rotulo || "")}</b><ul>
      ${Object.entries(E.situacao.legenda || {}).map(([k, t]) => item(SITUACAO[k].cor, SITUACAO[k].icone, t)).join("")}</ul>
      <small>Sem medição ainda: não indica atraso nem adiantamento.</small>`;
  }
  el.innerHTML = h;
}

// ------------------------------------------------------------------ seleção e cartão

function ligarSelecao() {
  const THREE = E.THREE, tela = E.renderer.domElement, ray = new THREE.Raycaster(), ponto = new THREE.Vector2();
  let inicio = null, ultimo = 0;
  const alvo = (ev) => {
    const r = tela.getBoundingClientRect();
    ponto.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ponto, E.camera);
    for (const h of ray.intersectObject(E.gltf.scene, true)) {
      if (!visivel(h.object)) continue;
      let o = h.object;
      while (o.parent && o.parent !== E.gltf.scene) o = o.parent;
      return o.name;
    }
    return null;
  };
  tela.addEventListener("pointerdown", (ev) => { inicio = [ev.clientX, ev.clientY]; });
  tela.addEventListener("pointerup", (ev) => {
    if (!inicio || Math.hypot(ev.clientX - inicio[0], ev.clientY - inicio[1]) > 6) return;
    const nome = alvo(ev);
    if (nome) abrirCartao(nome);
  });
  if (!matchMedia("(pointer: coarse)").matches) {
    const dica = E.raiz.querySelector("#dica");
    tela.addEventListener("pointermove", (ev) => {
      if (ev.buttons || performance.now() - ultimo < 120) return;
      ultimo = performance.now();
      const nome = alvo(ev);
      const regra = nome && E.modelo.mapa.regras.find((r) => casa(r.nos, nome));
      if (!nome) { dica.hidden = true; tela.style.cursor = ""; return; }
      tela.style.cursor = "pointer";
      dica.hidden = false;
      dica.textContent = nome.replaceAll("_", " ") + (regra ? " · " + regra.frente + " · itens " + regra.itens.map((i) => i.replace(/\.$/, "")).join(", ") : " · contexto");
      const r = E.raiz.querySelector("#visor").getBoundingClientRect();
      dica.style.left = Math.min(r.width - 260, ev.clientX - r.left + 14) + "px";
      dica.style.top = ev.clientY - r.top + 14 + "px";
    });
    tela.addEventListener("pointerleave", () => { dica.hidden = true; });
  }
}

function visivel(o) {
  for (let x = o; x; x = x.parent) if (!x.visible) return false;
  // no modo planejado, peça ainda não "aparecida" não é clicável
  const reg = E.malhas.find((y) => y.m === o);
  if (reg && E.modo === "planejado" && !E.destaque) {
    const u = o.material.userData.u;
    if (u.uModo.value === 2 && u.uLimB.value > 1e8) return false;
  }
  return true;
}

async function abrirCartao(nome) {
  const el = E.raiz.querySelector("#cartao"), esc = util.esc;
  el.hidden = false;
  el.innerHTML = `<div class="between"><h3>${esc(nome.replaceAll("_", " "))}</h3><button class="fechar" aria-label="Fechar">×</button></div>${util.vazio("Consultando…")}`;
  el.querySelector(".fechar").onclick = () => { el.hidden = true; };
  let d;
  try { d = await json("./painel/api/modelo/peca?no=" + encodeURIComponent(nome) + "&mes=" + E.mes); }
  catch (e) { el.innerHTML += util.vazio(e.message); return; }
  const f = d.ficha;
  let h = `<div class="between"><h3>${esc(f ? f.titulo : nome.replaceAll("_", " "))}</h3><button class="fechar" aria-label="Fechar">×</button></div>`;
  if (f) {
    h += `${f.texto ? `<p class="m3d-ficha">${esc(f.texto)}</p>` : ""}
      ${f.propriedades.length ? `<table class="m3d-props"><tbody>${f.propriedades.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</tbody></table>` : ""}
      ${f.fonte ? `<small class="muted">${esc(f.fonte)} · elemento <code>${esc(nome)}</code></small>` : ""}`;
  }
  if (!d.ligada) {
    h += `<p class="muted">${esc(d.mensagem)}</p>`;
  } else {
    h += `<p>${util.frente(d.frente)} ${d.trechos.length ? "<small>Trechos " + d.trechos.map(esc).join(", ") + "</small>" : ""}</p>
      <h4>Cronograma · ${esc(d.rotulo)}</h4>
      <table><tr><th>Item</th><th>Acumulado</th><th>No mês</th></tr>${d.itens.map((i) =>
        `<tr><td><b>${esc(i.codigo)}</b> ${esc(i.descricao.toLowerCase())}</td><td>${util.num(i.acumulado, "%")}</td><td>${util.num(i.mes, "%")}</td></tr>`).join("")}</table>
      ${d.premissas.length ? `<small>Premissa: ${d.premissas.map(esc).join(" · ")}</small>` : ""}
      <h4>Últimos diários da frente</h4>${d.diarios.length ? d.diarios.map((x) => `<div class="m3d-diario"><b>${util.data(x.data)}</b> ${util.estado(x.estado)}
        <div>${x.itens.map((i) => esc(i.descricao) + (i.quantidade != null ? " · " + util.num(i.quantidade, " " + (i.unidade || "")) : "") + (i.trecho ? " · " + esc(i.trecho) : i.tipo === "producao" && LINEARES.includes(d.frente) ? " · sem trecho" : "")).join("<br>") || "<small>Sem itens desta frente.</small>"}</div>
        ${x.fotos.map((u) => `<img loading="lazy" src="${esc(u)}" alt="Foto do diário">`).join("")}</div>`).join("") : util.vazio("Sem diários confirmados desta frente.")}
      <h4>Ocorrências recentes</h4>${d.ocorrencias.length ? "<ul>" + d.ocorrencias.map((o) => `<li>${util.data(o.data)} · ${esc(o.descricao)}</li>`).join("") + "</ul>" : util.vazio("Nenhuma.")}
      <h4>Pendências abertas</h4>${d.pendencias.length ? "<ul>" + d.pendencias.map((p) => `<li>${esc(p.titulo)} <small>desde ${util.data(p.abertura)}</small></li>`).join("") + "</ul>" : util.vazio("Nenhuma.")}
      <h4>Projetos da frente</h4>${d.documentos.length ? "<ul>" + d.documentos.map((x) => `<li><b>${esc(x.codigo)}</b> ${esc(x.revisao)} · ${esc(x.titulo)} ${util.estado(x.situacao)}</li>`).join("") + "</ul>" : util.vazio("Nenhum documento desta frente.")}
      ${d.entregas.length ? "<h4>Entregas BIM</h4><ul>" + d.entregas.map((x) => `<li>${esc(x.codigo)} · ${esc(x.disciplina)} ${util.estado(x.situacao)}</li>`).join("") + "</ul>" : ""}`;
  }
  el.innerHTML = h;
  el.querySelector(".fechar").onclick = () => { el.hidden = true; };
}

// ------------------------------------------------------------------ utilidades

async function json(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) {
    let msg = "Não foi possível consultar o modelo.";
    try { msg = (await r.json()).detail || msg; } catch (e) { /* mantém a mensagem padrão */ }
    throw new Error(msg);
  }
  return r.json();
}

function mostrarErro(e) {
  console.error(e);
  const el = E.raiz && E.raiz.querySelector("#erro3d");
  if (!el) return;
  el.hidden = false;
  el.textContent = e.message || String(e);
  const carga = E.raiz.querySelector("#carga");
  if (carga) carga.hidden = true;
}
