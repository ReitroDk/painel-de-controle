'use strict';
/* Painel de Controle — leitura + revisão.
   Nada aqui escreve em .md: toda ação do dono vira evento no servidor. */
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const api = async (r, opc) => {
  const x = await fetch(r, opc);
  const j = await x.json().catch(() => ({}));
  if (!x.ok) throw new Error(j.erro || ('falha em ' + r));
  return j;
};
const guarda = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
// MODO PUBLICO — borra os itens marcados como sensiveis, para dar para abrir a
// galeria em lugar publico sem o conteudo deles aparecer na tela.
// ⚠️ NASCE LIGADO de proposito. O custo de errar para o lado seguro e um
// clique; o custo de errar para o outro lado e o conteudo aparecer na tela de
// alguem num lugar publico. Assimetria dessas decide o padrao.
// ⚠️ A MARCA E POR ITEM, nunca por grupo. A primeira versao borrava um grupo
// inteiro e estava errada: o grupo diz de onde o arquivo veio, nao o que ele
// mostra. Borrar 74 itens para proteger 6 so torna a galeria inutil.
// A lista vive em dados/sensiveis.json e da para editar pelo proprio Painel,
// no modo revisao.
// Nao ha botao de ligar/desligar: sem botao nao ha estado para guardar, e um
// valor velho no localStorage poderia deixar tudo aberto sem nenhum controle
// visivel para religar. Quem quer ver um item usa o "👁 mostrar" dele.
const publicoLigado = () => true;
const sensivel = i => i && (E.sensiveis || []).includes(i.id);
const lembra = (k, p) => { try { return localStorage.getItem(k) ?? p; } catch { return p; } };

const E = { indice:null, galeria:null, sensiveis:[], porItem:{}, porSecao:{}, eventos:[], doc:null, itemAberto:null, percurso:null,
            aba:'docs', visao:'tudo', versao:null, modo:'ver',
            filtroGaleria:{tipo:'', grupo:'', cat:'', rev:''}, busca:'',
            sub:'minhas', grupos:[], contadores:{}, selecao:new Set(),
            fRev:{envio:'', proc:'', pri:'', grupo:'', alvo:'', tipo:'', doc:'', busca:''},
            thread:null, solo:false, cartaoMsg:{}, escolhendo:null,
            encerradasAbertas:new Set(),
            ordem: lembra('painel_ordem','recente') };

const DIAS = 3;
const recente = m => (Date.now()/1000 - m) < DIAS*86400;

/* Quem é o dono do Painel. A CHAVE (`CFG.dono`) é a palavra gravada em cada
   evento e no `acao:` dos .md; o NOME (`CFG.dono_nome`) é só o rótulo da tela.
   As duas vêm do servidor, de PAINEL_DONO — não dá para chumbar nenhuma das
   duas aqui, porque trocar a chave de um projeto com dados já gravados faz o
   Painel não reconhecer o que já estava lá.
   Os valores abaixo valem só até `/api/config` responder, no início do boot. */
const CFG = { dono: 'owner', dono_nome: 'Owner', agente: 'claude' };
const ehDono   = a => a === CFG.dono;
const ehAgente = a => a === CFG.agente;
/* o nome de um autor, como se escreve na tela */
const nomeDe   = a => ehAgente(a) ? 'Claude' : CFG.dono_nome;
/* o pedaço de classe de CSS de um lado da conversa. NÃO é a chave: a chave do
   dono muda de projeto para projeto, e o estilo não pode depender dela —
   `.de-dono` existe no estilo.css, `.de-fulano` não existiria. */
const ladoDe   = a => ehDono(a) ? 'dono' : (ehAgente(a) ? 'claude' : 'nenhum');
const ROTULO = { nota:'nota em documento', resposta:'resposta', sugestao:'sugestão', marcar:'marcada',
  decisao:'decisão', duvida:'dúvida', nota_galeria:'nota da galeria', conferencia:'conferência',
  pedido:'pedido', alteracao_inline:'trecho alterado', avulsa:'avulsa',
  texto_sumiu:'texto sumiu', alteracao_texto:'texto alterado', secao_sumiu:'seção sumiu',
  documento_removido:'documento removido', marcada:'marcada' };
const PRIS = [['baixa','baixa'],['media','média'],['alta','alta']];
const VEREDITOS = [['manter','manter'],['remover','remover'],['revisar_depois','revisar depois'],['destaque','destaque']];
const normaliza = t => String(t||'').replace(/\s+/g,' ').trim();
const LIMITE_ANCORA = 170;
/* a âncora é guardada inteira; quem corta é a tela, com "ver mais" */
function blocoAncora(texto, origem){
  const t = normaliza(texto);
  const longo = t.length > LIMITE_ANCORA;
  const selo = origem?.startsWith('inferida') ? '<span class="etq conferir">âncora inferida</span>'
             : origem?.startsWith('linha oficial') ? '<span class="etq conferir">alteração dentro da linha</span>' : '';
  return `<div class="rev-ancora ${longo?'cortavel':''}" data-ancora="${esc(t)}">
    <span class="rev-ancora-rot">responde a</span>
    <span class="ancora-txt">${esc(longo ? t.slice(0, LIMITE_ANCORA).trimEnd() : t)}</span>
    ${longo ? `<span class="ancora-resto" hidden>${esc(t.slice(LIMITE_ANCORA))}</span>
               <button class="bt-vermais" data-vermais="1">… ver mais</button>` : ''}
    ${selo}</div>`;
}

/* ---------------------------------------------------------- índice de eventos */
function indexar(){
  E.porSecao = {}; E.porItem = {};
  for (const e of E.eventos) {
    /* Cancelada o dono desfez; arquivada ele guardou. Nenhuma das duas marca
       documento: são as duas formas explícitas de dizer "tira isso da frente",
       e o documento é a vista onde atrapalhar mais custa. */
    if (e.estado === 'cancelado' || e.arquivado_em) continue;
    if (e.documento) (E.porSecao[e.documento + '|' + e.section_id] ||= []).push(e);
    const g = e.alvo_galeria;
    if (g && g.id) (E.porItem[g.id] ||= []).push(e);
  }
}
const evsSecao = (doc, sid) => E.porSecao[doc + '|' + sid] || [];
// ⚠️ `?.` nao e enfeite: E.porItem so nasce quando os eventos carregam, e a
// galeria le isso ANTES se voce abrir a aba galeria direto numa pagina nova.
// Dava TypeError e a grade ficava vazia, sem erro visivel na tela.
const evsItem  = id => E.porItem?.[id] || [];
async function recarregarEventos(){
  E.eventos = (await api('/api/eventos')).eventos;
  const gr = await api('/api/grupos');
  E.grupos = gr.grupos; E.contagemGrupos = gr.contagem || {};
  E.contadores = await api('/api/contadores');
  indexar();
  // `|| ''` escondia o selo no zero, e aí não dava para saber se eram zero
  // rascunhos ou se o contador não tinha carregado. Zero é uma resposta.
  $('#selo-revisao').textContent = E.contadores.rascunhos ?? 0;
  $('#selo-revisao').title = `${E.contadores.rascunhos} rascunho(s) · ${E.contadores.inbox} na fila do Claude`;
}

/* ---------------------------------------------------------- estado de gravação */
let tEstado;
function marcarGravacao(estado, msg){
  const el = $('#gravacao');
  el.className = estado;
  el.textContent = msg || {salvando:'salvando…', salvo:'salvo', erro:'erro ao salvar'}[estado] || '';
  clearTimeout(tEstado);
  if (estado === 'salvo') tEstado = setTimeout(() => { el.textContent = ''; el.className = ''; }, 2500);
}
async function enviar(metodo, rota, corpo){
  marcarGravacao('salvando');
  try {
    const r = await api(rota, {method: metodo, headers:{'Content-Type':'application/json'},
                               body: JSON.stringify(corpo)});
    await recarregarEventos();
    marcarGravacao('salvo');
    return r;
  } catch (err) {
    marcarGravacao('erro', 'ERRO: ' + err.message);
    alert('Não consegui salvar no servidor.\n\n' + err.message +
          '\n\nA alteração NÃO foi gravada. Verifique se o painel ainda está no ar.');
    throw err;
  }
}

/* ---------------------------------------------------------- visões */
function passaVisao(meta, mtime, temRev){
  const m = meta || {};
  switch (E.visao) {
    case 'agora':     return m.importancia === 'alta' && ['ativo','pendente'].includes(m.estado);
    case 'dono':      return ehDono(m.acao);
    case 'claude':    return ehAgente(m.acao);
    case 'recente':   return recente(mtime);
    case 'historico': return ['historico','arquivado','decidido'].includes(m.estado);
    case 'minhas':    return !!temRev;
    default:          return true;
  }
}

/* ---------------------------------------------------------- barra lateral */
function desenharLado(){
  if (E.aba === 'galeria') { $('#lista-docs').hidden = true; $('#filtros-galeria').hidden = false; return; }
  $('#lista-docs').hidden = false; $('#filtros-galeria').hidden = true;
  const docs = E.indice.documentos.filter(d => passaVisao(d.meta, d.mtime, d.eventos));
  const porCat = {};
  docs.forEach(d => (porCat[d.meta.categoria || 'outros'] ||= []).push(d));
  $('#lista-docs').innerHTML = Object.entries(porCat).sort().map(([cat, ds]) => `
    <div class="rotulo">${esc(cat)}</div>
    ${ds.map(d => `<button class="doc-item ${E.doc?.nome===d.nome?'ativa':''}" data-doc="${esc(d.nome)}">
        <span class="pip ${d.meta.importancia||'baixa'}"></span>
        <span class="nome" title="${esc(d.meta.titulo||d.nome)}">${esc(d.meta.titulo||d.nome)}</span>
        ${d.eventos_novos ? `<span class="selo">${d.eventos_novos}</span>` : ''}
      </button>`).join('')}`).join('')
    || '<div class="rotulo">nenhum documento nesta visão</div>';
}

/* ---------------------------------------------------------- eventos na seção */
function etiqueta(e){
  const cls = e.conflito ? 'conflito' : e.precisa_conferencia ? 'conferir' : 'tipo-' + e.tipo;
  const extra = e.conflito ? ' · conflito' : e.precisa_conferencia ? ' · precisa conferir' : '';
  return `<span class="etq ${cls}">${esc(CFG.dono_nome)} · ${esc(ROTULO[e.tipo] || e.tipo)}${extra}</span>` + selosEstado(e);
}
/* O rótulo diz de QUE dimensão ele fala. Um "baixa" sozinho já confundiu
   o dono, que não lembrava do que era a etiqueta: o nome curto economizava
   duas palavras e custava uma dúvida. Média aparece também — etiqueta ausente
   não distingue "média" de "ninguém definiu". */
const PRIO_ROT = {alta: 'prioridade alta', media: 'prioridade média',
                  baixa: 'prioridade baixa'};
function seloPrioridade(e){
  const p = e.prioridade || 'media';
  return `<span class="etq pri-${esc(p)}">${esc(PRIO_ROT[p] || p)}</span>`;
}
/* "Encerrada por X" nos dois casos, com o nome de quem fechou.

   Antes eram dois nomes para o mesmo estado: "processada" quando fechava o
   o agente e "encerrada por você" quando fechava o dono. É um estado só —
   `processado` — e a única diferença é a assinatura. Dois nomes faziam parecer
   duas coisas, e ainda obrigavam a lembrar qual era qual. */
const rotuloEncerrada = e => 'encerrada por ' + nomeDe(e.processado_por);
function selosEstado(e){
  const s = [];
  if (e.estado === 'processado')      s.push(`<span class="etq est-proc">${esc(rotuloEncerrada(e))}</span>`);
  else if (e.estado === 'descartado') s.push('<span class="etq est-desc">descartada</span>');
  /* sem esta linha uma revisão cancelada caía no `else` e se dizia "rascunho" —
     passava despercebido porque cancelada some da lista padrão */
  else if (e.estado === 'cancelado')  s.push('<span class="etq est-desc">cancelada</span>');
  else if (e.estado_envio === 'enviado') s.push('<span class="etq est-env">enviada ao Claude</span>');
  else s.push('<span class="etq est-rasc">rascunho</span>');
  s.push(seloPrioridade(e));
  if (e.grupo) s.push(`<span class="etq grupo">${esc(e.grupo)}</span>`);
  return s.join('');
}
/* Editar vale para qualquer rascunho ainda aberto, inclusive os importados do
   HTML antigo — são justamente os que precisam de limpeza antes de virar
   trabalho. Nada se perde: o PATCH empilha o texto anterior em `versoes`.
   Depois de enviada, não: aí o servidor devolve 409 e é o certo. */
function podeEditar(e){
  return e.estado === 'novo' && e.estado_envio !== 'enviado' && e.tipo !== 'avulsa';
}
function textoEditavel(e){
  if (e.tipo === 'sugestao') return e.texto_sugerido;
  if (e.texto) return e.texto;
  const leg = e.legado || {};
  return (leg.linhas_adicionadas || leg.linhas_removidas || []).join('\n');
}
/* As já encerradas entram recolhidas atrás de uma linha.

   O histórico ancorado no parágrafo é o que impede rediscutir do zero o que já
   foi decidido — por isso não some. Mas ele também não pode enterrar o texto:
   quanto mais trabalho a gente faz, mais resolvido tem embaixo de cada seção, e
   o documento deixa de ser legível justamente por ter sido bem revisado.
   Aberta/fechada é lembrado por seção enquanto a página vive; recarregar volta
   ao recolhido, que é o estado que serve para ler. */
function blocoEncerradas(evs, sid){
  if (!evs.length) return '';
  const aberto = E.encerradasAbertas.has(sid);
  const n = evs.length;
  return `<div class="encerradas ${aberto ? 'aberta' : ''}">
    <button class="enc-linha" data-encerradas="${esc(sid)}">
      <span class="enc-seta">${aberto ? '▾' : '▸'}</span>
      ${n} ${n === 1 ? 'revisão encerrada' : 'revisões encerradas'}
      <span class="enc-dica">${aberto ? 'ocultar' : 'mostrar'}</span>
    </button>
    ${aberto ? `<div class="enc-corpo">${evs.map(blocoEvento).join('')}</div>` : ''}
  </div>`;
}
function blocoEvento(e){
  const legado = e.legado || {};
  const linhas = legado.linhas_adicionadas || legado.linhas_removidas;
  const podeMexer = podeEditar(e);
  return `<article class="rev ${e.conflito?'x-conflito':''} ${e.precisa_conferencia?'x-conferir':''}"
            data-ev="${esc(e.id)}">
    <div class="rev-cab">${etiqueta(e)}
      <span class="rev-meta">${esc((e.criado_em||'').replace('T',' ').slice(0,16))}
        ${e.origem==='revisao_html_legada' ? ' · importada do HTML antigo' : ''}
        ${e.estado === 'processado' ? ' · ' + esc(rotuloEncerrada(e))
          : e.estado !== 'novo' ? ' · ' + esc(e.estado) : ''}
        ${e.versoes?.length ? ` · ${e.versoes.length} versão(ões) anterior(es)` : ''}</span>
      <span class="rev-acoes">
         ${e.estado_envio !== 'enviado' && e.estado === 'novo'
           ? '<button class="bt-min enviar" data-ev-acao="enviar">enviar ao Claude</button>' : ''}
         ${podeMexer ? '<button class="bt-min" data-ev-acao="editar">editar</button>' : ''}
         ${e.estado_envio !== 'enviado' && e.estado === 'novo'
           ? '<button class="bt-min" data-ev-acao="cancelar">cancelar</button>' : ''}
         ${(e.conversa || []).length < 2
           ? `<button class="bt-min" data-abrir-thread="${esc(e.id)}">conversa</button>` : ''}</span>
    </div>
    ${e.conflito ? `<div class="alerta-conf">O conteúdo oficial mudou depois desta revisão.
       <button class="bt-min" data-ev-acao="ver-base">ver o que eu estava vendo</button></div>` : ''}
    ${e.ancora_texto ? blocoAncora(e.ancora_texto, e.ancora_origem) : ''}
    ${e.texto ? `<div class="rev-texto recolhivel">${esc(e.texto)}</div>` : ''}
    ${e.nota != null || e.veredito ? `<div class="rev-texto">
        ${e.nota != null ? `<b>nota ${e.nota}</b>` : ''}
        ${e.veredito ? ` <span class="ver-${esc(e.veredito)}">${esc(e.veredito.replace('_',' '))}</span>` : ''}
      </div>` : ''}
    ${e.texto_sugerido != null ? `<div class="rev-sug">
        <div class="rev-sug-cab">texto sugerido
          <button class="bt-min" data-ev-acao="diff">ver diferenças</button></div>
        <pre class="rev-pre recolhivel">${esc(e.texto_sugerido)}</pre>
        <div class="diff" hidden></div></div>` : ''}
    ${linhas ? `<div class="rev-pre recolhivel">${esc(linhas.join('\n'))}</div>` : ''}
    ${resumoConversa(e)}
    <div class="rev-editor" hidden></div>
  </article>`;
}

/* No documento a conversa fica ENCOLHIDA de propósito. A primeira mensagem já é
   o texto da revisão, renderizado acima; aqui entra só a última, com a contagem
   do que ficou no meio. Conversa comprida dentro da seção tornaria o documento
   ilegível, que é justamente o que o Painel existe para evitar. */
function resumoConversa(e){
  const fio = e.conversa || [];
  if (fio.length < 2) return '';
  const ultima = fio[fio.length - 1];
  const meio = fio.length - 2;
  const quem = nomeDe(ultima.autor);
  const rasc = ultima.estado_envio !== 'enviado';
  return `<div class="rev-conversa">
    ${meio > 0 ? `<button class="rev-meio" data-abrir-thread="${esc(e.id)}">⋯ ${meio} ${meio > 1 ? 'mensagens' : 'mensagem'} no meio — ver a conversa inteira</button>` : ''}
    <div class="rev-resp ${ehDono(ultima.autor) ? 'de-dono' : ''} ${rasc ? 'rasc' : ''}">
      <b>${quem}:</b>${rasc ? ' <span class="msg-resp">rascunho — ainda não enviado</span>' : ''}
      <div class="recolhivel">${esc(semMarcacao(ultima.texto))}</div>
    </div>
    <button class="bt-min" data-abrir-thread="${esc(e.id)}">responder</button>
  </div>`;
}
function ferramentas(doc, sid){
  const tipos = [['nota','nota'],['resposta','responder'],['decisao','decisão'],
                 ['duvida','dúvida'],['marcar','marcar'],['sugestao','sugerir alteração']];
  return `<div class="rev-barra" data-doc="${esc(doc)}" data-sid="${esc(sid)}">
    ${tipos.map(([t,r]) => `<button class="bt-rev" data-novo="${t}">+ ${r}</button>`).join('')}
    <button class="bt-rev bt-ocultar-sec" data-sid="${esc(sid)}" title="esconder a seção inteira (o arquivo não muda)">ocultar</button>
    <div class="rev-form" hidden></div></div>`;
}

/* ---------------------------------------------------------- documentos */
function tagsDe(m){
  const t = [];
  if (m.importancia && m.importancia !== 'baixa') t.push(`<span class="tag imp-${m.importancia}">${m.importancia}</span>`);
  if (m.estado)   t.push(`<span class="tag est-${m.estado}">${m.estado}</span>`);
  if (m.acao && m.acao !== 'nenhum') t.push(`<span class="tag acao-${ladoDe(m.acao)}">ação: ${esc(m.acao)}</span>`);
  if (m.categoria) t.push(`<span class="tag">${esc(m.categoria)}</span>`);
  return `<div class="tags">${t.join('')}</div>`;
}
/* O selo da seção fala de TRABALHO PENDENTE, não de histórico.

   Antes, uma seção cujas revisões já tinham sido todas respondidas continuava
   marcada, com o texto "N anotações" — e a marca é a mesma que grita "tem coisa
   para fazer aqui". Conforme as revisões vão sendo resolvidas, o documento
   inteiro ia ficando marcado e a marca deixava de querer dizer alguma coisa.
   Resolvida não some do modo revisão: o histórico ancorado no parágrafo
   continua lá. O que sai é a marca. */
function selosSecao(s){
  const partes = [];
  const novos = pendentesSecao(E.doc.nome, s.id);
  if (novos.length) partes.push(novos.length === 1 ? '1 revisão pendente'
                                                    : `${novos.length} revisões pendentes`);
  if (s.conferir) partes.push('precisa conferir');
  if (s.conflitos) partes.push('conflito');
  if (!partes.length) return '';
  /* `selo-rev`, não `rev`: `.rev` sozinho é o CARTÃO de revisão, e a etiqueta
     herdava o padding, a borda de 3px e os cantos dele — ficava 60% mais alta
     que as tags ao lado e fora de alinhamento. Modificador de `.selo` leva o
     prefixo para não colidir com nome de bloco. */
  return `<span class="selo selo-rev">${esc(partes.join(' · '))}</span>`;
}
const pendentesSecao = (doc, sid) => evsSecao(doc, sid).filter(x => x.estado === 'novo');

/* Chegar na seção pedida exige mais que um scrollIntoView, e cada item abaixo
   foi um motivo real de o documento abrir no topo:
   - a seção pode estar FORA da visão atual, e aí nem existe na página (por isso
     abrirDoc passa a desenhá-la sempre, logo abaixo);
   - pode estar oculta pelo dono, e `hidden` faz o scrollIntoView não fazer nada;
   - a altura muda DEPOIS do primeiro desenho (o corte de 3 linhas, as fontes),
     então a primeira rolagem mira um lugar que se move. Daí rolar de novo dois
     quadros depois. E piscar, para o olho achar onde parou. */
function irParaSecao(sid){
  const a = $('#sec-' + CSS.escape(sid));
  if (!a) return;
  a.hidden = false;
  const vai = () => a.scrollIntoView({block:'start'});
  vai(); requestAnimationFrame(() => requestAnimationFrame(vai));
  a.classList.add('piscou'); setTimeout(() => a.classList.remove('piscou'), 1600);
}

async function abrirDoc(nome, irPara, manterScroll){
  const topo = manterScroll ? $('#principal').scrollTop : 0;
  E.doc = await api('/api/doc/' + encodeURIComponent(nome));
  const d = E.doc;
  // `s.id === irPara`: a seção pedida entra mesmo que a visão atual a filtre —
  // sem isso não há `#sec-…` na página e não existe para onde rolar
  const secs = d.secoes.filter(s => E.visao === 'tudo' || s.id === irPara ||
      passaVisao(s.meta, d.mtime, evsSecao(d.nome, s.id).length));
  $('#painel-docs').innerHTML = `
    <div class="cab-doc">
      <h1>${esc(d.meta.titulo || d.nome)}</h1>
      <div class="cam">${esc(d.caminho_real)} · ${d.secoes.length} seções · atualizado ${esc(d.meta.atualizado || '')}</div>
      ${tagsDe(d.meta)}
    </div>
    <div class="sec-corpo">${d.abertura_html}</div>
    ${secs.map(s => {
      const ev = evsSecao(d.nome, s.id);
      /* a barra lateral da seção segue o mesmo critério do selo: pendência */
      const marcar = pendentesSecao(d.nome, s.id).length || s.conferir || s.conflitos;
      return `<section class="sec ${s.nivel===3?'n3':''} ${marcar?'tem-rev':''}" id="sec-${esc(s.id)}"
                data-sid="${esc(s.id)}">
        <div class="sec-cab"><h2>${esc(s.titulo)}</h2>
          ${selosSecao(s)} ${tagsDe(s.meta)}
          <span class="idsec">${esc(s.id)}</span></div>
        <div class="sec-corpo">${s.html}</div>
        ${E.modo==='rev' ? `<div class="area-rev">
            ${ev.filter(x => x.estado === 'novo').map(blocoEvento).join('')}
            ${blocoEncerradas(ev.filter(x => x.estado !== 'novo'), s.id)}
            ${ferramentas(d.nome, s.id)}</div>` : ''}
      </section>`; }).join('')
      || '<div class="vazio">nenhuma seção deste documento entra na visão atual</div>'}`;
  if (E.modo === 'rev') prepararBlocos();
  prepararOcultos();
  prepararRecolhiveis($('#painel-docs'));   // o corte de 3 linhas vale aqui também
  linksExternos($('#painel-docs'));
  desenharLado();
  if (irPara) irParaSecao(irPara);
  else $('#principal').scrollTop = topo;
}

/* ---------------------------------------------------------- âncoras por bloco */
const BLOCOS = 'p, li, tr, blockquote, pre, h3, h4';
function prepararBlocos(){
  $$('.sec').forEach(sec => {
    const corpo = sec.querySelector('.sec-corpo');
    if (!corpo) return;
    corpo.querySelectorAll(BLOCOS).forEach(b => {
      if (b.querySelector(BLOCOS)) return;                 // só o bloco mais interno
      const txt = normaliza(b.innerText);
      if (txt.length < 12) return;
      b.classList.add('ancoravel');
      b.dataset.txt = txt;
      const bt = document.createElement('button');
      bt.className = 'bt-ancora'; bt.dataset.ancorar = '1';
      bt.title = 'anotar exatamente este trecho';
      bt.textContent = '+';
      b.appendChild(bt);
    });
  });
  // destaca o bloco quando o mouse passa pela citação de uma anotação
  /* só as citações DESTE documento: a aba revisões também tem .rev-ancora — o
     "a seção inteira", criado sem data-ancora — e sem o escopo o .replace()
     quebrava nele com TypeError, parando abrirDoc ANTES da linha que rola até a
     seção. Era por isso que o "ir ao documento" parecia quase funcionar. */
  $$('#painel-docs .rev-ancora[data-ancora]').forEach(a => {
    const proc = a.dataset.ancora.replace(/…$/,'').slice(0, 120);
    const alvo = [...$$('.ancoravel')].find(b => normaliza(b.dataset.txt).includes(proc)
                                              || proc.includes(normaliza(b.dataset.txt).slice(0, 120)));
    if (!alvo) { a.classList.add('orfa'); a.title = 'não achei este trecho no texto oficial de hoje'; return; }
    a.classList.add('clicavel');
    a.onmouseenter = () => alvo.classList.add('realce');
    a.onmouseleave = () => alvo.classList.remove('realce');
    a.onclick = () => { alvo.scrollIntoView({block:'center'}); alvo.classList.add('piscou');
                        setTimeout(() => alvo.classList.remove('piscou'), 1600); };
  });
}

/* ---------------------------------------------------------- trechos ocultos
   O dono tira da frente um trecho que não quer ficar lendo. Só a tela esconde:
   o .md continua igual. A lista vive no servidor (dados/ocultos.json), nunca no
   navegador. "ver ocultos" inverte: mostra só o que foi escondido, para trazer
   de volta. A chave é o texto, então um parágrafo editado volta a aparecer. */
/* O olho, em dois estados. `currentColor` para seguir a cor do botão, e
   `stroke-width` fixo para não engrossar quando o botão for redimensionado. */
const _svg = d => `<svg viewBox="0 0 16 16" width="12" height="12" fill="none"
  stroke="currentColor" stroke-width="1.3" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const OLHO_ABERTO  = _svg('<path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="1.8"/>');
const OLHO_RISCADO = _svg('<path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="1.8"/><path d="M2.5 13.5 13.5 2.5"/>');

/* a tabela inteira é um trecho só: ocultar linha por linha não serve a ninguém */
const BLOCOS_OCULTAVEIS = 'p, li, table, blockquote, pre, h3, h4';
const chaveOculto = (doc, txt) => doc + '\u0000' + txt;
function textoBloco(b){
  const c = b.cloneNode(true);
  c.querySelectorAll('.bt-ancora, .bt-ocultar').forEach(x => x.remove());
  return normaliza(c.innerText).slice(0, 400);
}
function prepararOcultos(){
  const doc = E.doc.nome, set = new Set((E.ocultos || []).filter(x => !x.secao).map(x => chaveOculto(x.doc, x.txt)));
  const secs = new Set((E.ocultos || []).filter(x => x.secao && x.doc === doc).map(x => x.sid));
  const voltou = E.restaurados || new Set();
  let total = 0;
  $$('#painel-docs .sec').forEach(sec => {
    const sid = sec.dataset.sid;
    if (secs.has(sid) || voltou.has('§' + sid)) {
      /* seção inteira oculta: some da leitura; em "ver ocultos" aparece inteira,
         com o botão para trazer de volta no cabeçalho */
      total++;
      const oculta = secs.has(sid);
      sec.hidden = !E.verOcultos;
      if (E.verOcultos) sec.querySelector('.sec-cab').insertAdjacentHTML('beforeend', oculta
        ? `<button class="bt-rev bt-ocultar-sec" data-sid="${esc(sid)}" data-mostrar="1">mostrar a seção</button>`
        : `<span class="mini nota">voltou ao texto</span><button class="bt-rev bt-ocultar-sec" data-sid="${esc(sid)}">ocultar de novo</button>`);
      return;
    }
    let aqui = 0, visiveis = 0;
    sec.querySelectorAll('.sec-corpo').forEach(corpo => corpo.querySelectorAll(BLOCOS_OCULTAVEIS).forEach(b => {
      if (b.querySelector(BLOCOS_OCULTAVEIS)) return;
      const txt = textoBloco(b);
      if (txt.length < 12) return;
      const oculto = set.has(chaveOculto(doc, txt)), volta = voltou.has(chaveOculto(doc, txt));
      if (oculto || volta) { aqui++; total++; }
      b.classList.add('ocultavel');
      b.classList.toggle('oculto', E.verOcultos ? !(oculto || volta) : oculto);
      if (!b.classList.contains('oculto')) visiveis++;
      const bt = document.createElement('button');
      bt.className = 'bt-ocultar';
      bt.dataset.ocultar = oculto ? '0' : '1';
      bt.dataset.txt = txt; bt.dataset.sid = sec.dataset.sid;
      /* SVG em vez de fonte de ícone: são DOIS glifos, e a Nerd Font inteira é
         2,4 MB — num repositório de 500 KB — com 10.396 ícones de vários projetos
         (Font Awesome, Material, Octicons...) cujas licenças a release não traz.
         Desenhar o olho aqui evita o peso e o problema de atribuição. */
      bt.innerHTML = oculto ? OLHO_ABERTO : OLHO_RISCADO;
      bt.title = oculto ? 'voltar a mostrar este trecho' : 'tirar este trecho da frente (o arquivo não muda)';
      b.appendChild(bt);
    }));
    if (E.verOcultos) sec.hidden = !aqui;
    else if (aqui) sec.querySelector('.sec-cab').insertAdjacentHTML('beforeend',
      `<span class="mini nota" title="use “ver ocultos” no topo para ver">${aqui} oculto${aqui > 1 ? 's' : ''}</span>`);
  });
  if (E.verOcultos && !total) $('#painel-docs').insertAdjacentHTML('beforeend',
    '<div class="vazio">nenhum trecho oculto neste documento</div>');
  pintarBotaoOcultos();
}
function pintarBotaoOcultos(){
  const b = $('#btocultos'); if (!b) return;
  const n = (E.ocultos || []).length;
  b.hidden = E.aba !== 'docs';
  b.classList.toggle('ativo', !!E.verOcultos);
  b.textContent = E.verOcultos ? 'voltar ao texto' : (n ? `ver ocultos (${n})` : 'ver ocultos');
}
async function alternarOculto(bt){
  const r = await api('/api/ocultos', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({doc: E.doc.nome, sid: bt.dataset.sid, txt: bt.dataset.txt,
                          ocultar: bt.dataset.ocultar === '1'})});
  if (r && r.itens) E.ocultos = r.itens;
  /* em "ver ocultos", o que volta ao texto continua na lista até sair do modo,
     para não sumir debaixo do mouse sem explicação */
  if (E.verOcultos && bt.dataset.ocultar === '0') (E.restaurados ||= new Set()).add(chaveOculto(E.doc.nome, bt.dataset.txt));
  return abrirDoc(E.doc.nome, null, true);
}
async function alternarSecao(bt){
  const ocultar = bt.dataset.mostrar !== '1', sid = bt.dataset.sid;
  const r = await api('/api/ocultos', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({doc: E.doc.nome, sid, secao: true, ocultar})});
  if (r && r.itens) E.ocultos = r.itens;
  E.restaurados ||= new Set();
  if (E.verOcultos && !ocultar) E.restaurados.add('§' + sid); else E.restaurados.delete('§' + sid);
  return abrirDoc(E.doc.nome, null, true);
}

/* ---------------------------------------------------------- formulários */
function seletorOrg(pri, grupo){
  return `<div class="org-lin">
    <label>prioridade</label>
    <select class="sel-pri">${PRIS.map(([v,r]) =>
      `<option value="${v}" ${(pri||'media')===v?'selected':''}>${r}</option>`).join('')}</select>
    <label>grupo</label>
    <select class="sel-grupo">
      <option value="">sem grupo</option>
      ${E.grupos.map(g => `<option value="${esc(g)}" ${grupo===g?'selected':''}>${esc(g)}</option>`).join('')}
      <option value="__novo__">+ criar novo grupo…</option>
    </select>
    <span class="org-dica">organização só sua — não muda a fila do Claude</span>
  </div>`;
}
function formulario(tipo, valor, rotulo, semOrg){
  const grande = tipo === 'sugestao';
  return `<div class="form-rev">
    <div class="form-rot">${esc(rotulo)}</div>
    <textarea class="form-txt ${grande?'alto':''}" spellcheck="false">${esc(valor||'')}</textarea>
    ${semOrg ? '' : seletorOrg('media', '')}
    <div class="form-bts">
      <button class="bt-rev primario" data-form="salvar">salvar rascunho</button>
      <button class="bt-rev" data-form="fechar">cancelar</button>
    </div></div>`;
}
function lerOrg(caixa){
  const sp = caixa.querySelector('.sel-pri'), sg = caixa.querySelector('.sel-grupo');
  return {prioridade: sp ? sp.value : 'media', grupo: sg ? (sg.value || null) : null};
}
function diffLinhas(a, b){
  const A = (a||'').split('\n'), B = (b||'').split('\n');
  const n = A.length, m = B.length;
  const L = Array.from({length:n+1}, () => new Uint32Array(m+1));
  for (let i=n-1; i>=0; i--) for (let j=m-1; j>=0; j--)
    L[i][j] = A[i] === B[j] ? L[i+1][j+1]+1 : Math.max(L[i+1][j], L[i][j+1]);
  const saida = []; let i=0, j=0;
  while (i<n && j<m) {
    if (A[i] === B[j]) { saida.push(['=', A[i]]); i++; j++; }
    else if (L[i+1][j] >= L[i][j+1]) { saida.push(['-', A[i]]); i++; }
    else { saida.push(['+', B[j]]); j++; }
  }
  while (i<n) saida.push(['-', A[i++]]);
  while (j<m) saida.push(['+', B[j++]]);
  return saida;
}
function desenharDiff(a, b){
  return `<div class="diff-corpo">${diffLinhas(a,b).map(([s,l]) =>
    `<div class="dl d${s==='+'?'mais':s==='-'?'menos':'igual'}">${esc((s==='='?'  ':s+' ')+l)}</div>`).join('')}</div>`;
}

/* ---------------------------------------------------------- galeria */
/* A galeria é de mídia em geral: a ficha de um item não conhece os campos
   dele. Sabe os poucos que valem para qualquer arquivo (tipo, tamanho,
   resolução, duração) e mostra o resto — `params` — como veio, chave a chave.
   Foi feita antes para comparar amostras de modelos generativos, com vinte
   rótulos chumbados no código (sampler, CFG, LoRAs, quantização...). Isso é o
   formato de UM uso; o visualizador não tem por que saber dele. */
const colecaoDe = i => i.colecao || i.modelo || null;   // `modelo`: nome antigo
const grupoDe   = i => i.grupo   || i.ramo   || null;   // `ramo`: idem

/* chave_assim vira "chave assim"; o indexador não precisa pensar em maiúscula */
const rotuloParam = k => String(k).replace(/_/g, ' ');

/* um valor de metadado como texto, seja ele qual for. Devolve null para o que
   não vale a linha: vazio, lista vazia, nulo. */
function valorParam(v){
  if (v === null || v === undefined || v === '') return null;
  if (Array.isArray(v)) return v.length ? v.map(x => esc(String(x))).join(', ') : null;
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'object') return `<code>${esc(JSON.stringify(v))}</code>`;
  return esc(String(v));
}

function revItem(id){
  const ev = evsItem(id).filter(e => e.tipo === 'nota_galeria' && e.estado === 'novo');
  return ev[ev.length-1] || null;
}
function selosItem(i){
  const r = revItem(i.id);
  if (!r) return '<span class="mini sem-rev">sem avaliação</span>';
  return (r.nota != null ? `<span class="mini nota">nota ${r.nota}</span>` : '') +
         (r.veredito ? `<span class="mini ver-${esc(r.veredito)}">${esc(r.veredito.replace('_',' '))}</span>` : '') +
         (r.texto ? '<span class="mini">comentada</span>' : '');
}
function desenharGaleria(manterScroll){
  const topo = manterScroll ? $('#principal').scrollTop : 0;
  const f = E.filtroGaleria;
  const itens = E.galeria.itens.filter(i => {
    if (f.tipo && i.tipo !== f.tipo) return false;
    if (f.grupo && grupoDe(i) !== f.grupo) return false;
    if (f.cat  && i.categoria !== f.cat) return false;
    const r = revItem(i.id);
    if (f.rev === 'sem' && r) return false;
    if (f.rev === 'com' && !r) return false;
    if (['manter','remover','revisar_depois','destaque'].includes(f.rev) && r?.veredito !== f.rev) return false;
    return true;
  });
  const opc = (campo, rot, chave) => {
    const ler = campo === 'grupo' ? grupoDe : (i => i[campo]);
    const vals = [...new Set(E.galeria.itens.map(ler))].filter(Boolean).sort();
    return `<div class="rotulo">${rot}</div>` + [''].concat(vals).map(v =>
      `<button class="visao ${(f[chave]||'')===v?'ativa':''}" data-fg="${chave}" data-val="${esc(v)}">${v||'todos'}</button>`).join('');
  };
  const opcRev = () => `<div class="rotulo">minha revisão</div>` +
    [['','todos'],['sem','ainda não avaliei'],['com','já avaliei'],['manter','manter'],
     ['remover','remover'],['revisar_depois','revisar depois'],['destaque','destaque']].map(([v,r]) =>
      `<button class="visao ${(f.rev||'')===v?'ativa':''}" data-fg="rev" data-val="${v}">${r}</button>`).join('');
  E.listaGaleria = itens.map(i => i.id);   // ordem da grade = ordem das setas ao ABRIR
  $('#filtros-galeria').innerHTML = opc('tipo','tipo','tipo') + opc('grupo','grupo','grupo') +
                                    opc('categoria','categoria','cat') + opcRev();
  $('#painel-galeria').innerHTML = `
    <div class="cab-doc"><h1>Galeria</h1>
      <div class="cam">${itens.length} de ${E.galeria.itens.length} itens · índice de ${esc(E.galeria.gerado_em)}
      · ${E.modo==='rev' ? 'modo revisão: dá para avaliar' : 'somente leitura'}</div></div>
    <div class="grade">${itens.map(i => `
      <figure class="mid ${revItem(i.id)?'avaliada':''} ${publicoLigado()&&sensivel(i)?'velado':''}" data-id="${i.id}">
        ${i.miniatura ? `<img loading="lazy" src="/thumb/${i.miniatura}">` : '<div class="semimg"></div>'}
        ${publicoLigado()&&sensivel(i) ? '<button class="revelar" title="mostrar só este item">👁 mostrar</button>' : ''}
        <figcaption class="leg"><b>${esc(i.nome)}</b>
          <div class="cantos">
            <span class="mini">${i.tipo}</span>
            ${i.segundos ? `<span class="mini">${i.segundos<90 ? i.segundos+'s' : Math.round(i.segundos/60)+' min'}</span>` : ''}
            ${i.largura ? `<span class="mini">${i.largura}×${i.altura}</span>` : ''}
            ${E.modo==='rev' ? selosItem(i) : (revItem(i.id) ? '<span class="mini nota">revisada</span>' : '')}
          </div></figcaption>
      </figure>`).join('')}</div>`;
  $('#principal').scrollTop = topo;
}

function ficha(i){
  const p = i.params || {};
  const linha = (k, v) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))
      ? '' : `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>`;
  const tempo = i.segundos ? (i.segundos < 90 ? i.segundos+' s' : `${i.segundos} s (~${Math.round(i.segundos/60)} min)`) : null;
  const vel = publicoLigado() && sensivel(i);
  const visual = (vel ? '<div class="velado-ficha"><button class="revelar" title="mostrar só este item">👁 mostrar</button>' : '')
    + (i.tipo === 'imagem'
      ? `<img src="/midia/${encodeURI(i.arquivo)}">`
      : `<video src="/midia/${encodeURI(i.arquivo)}" controls loop ${vel?'':'autoplay'} playsinline></video>`)
    + (vel ? '</div>' : '');
  const irmas = colecaoDe(i) ? E.galeria.itens.filter(x => colecaoDe(x) === colecaoDe(i) && x.id !== i.id) : [];
  const r = revItem(i.id);
  /* No modo visualização a avaliação inteira sumia da ficha, e sem avaliação
     feita não sobrava nem sinal de que ela existia — quem abria um item pela
     primeira vez concluía que o Painel não avalia imagem. Agora o modo
     visualização sempre diz onde está o que ele escondeu. */
  const painelRev = E.modo !== 'rev' ? `<div class="aviso-rev-ver">${r
      ? 'você já avaliou este item — passe para o modo revisão (tecla <b>r</b>) para ver e editar'
      : 'modo visualização: para dar nota, veredito ou observação, passe para o modo revisão (tecla <b>r</b>)'}</div>` : `
    <div class="rev-galeria">
      <div class="rev-cab"><span class="etq tipo-nota_galeria">${esc(CFG.dono_nome)} · avaliação</span>
        ${r ? `<span class="rev-meta">criada ${esc((r.criado_em||'').replace('T',' ').slice(0,16))}</span>` : ''}</div>
      <div class="notas-lin">nota:
        ${[...Array(11).keys()].map(n => `<button class="bt-nota ${r?.nota===n?'on':''}" data-nota="${n}">${n}</button>`).join('')}
        ${r?.nota!=null ? '<button class="bt-min" data-nota="">limpar</button>' : ''}</div>
      <div class="notas-lin">veredito:
        ${VEREDITOS.map(([v,rot]) => `<button class="bt-ver ${r?.veredito===v?'on':''}" data-veredito="${v}">${rot}</button>`).join('')}
        ${r?.veredito ? '<button class="bt-min" data-veredito="">limpar</button>' : ''}</div>
      <textarea id="coment-galeria" class="form-txt" placeholder="observação livre…"
        spellcheck="false">${esc(r?.texto || '')}</textarea>
      <div class="form-bts"><button class="bt-rev primario" id="salvar-coment">salvar observação</button>
        <button class="bt-rev" id="bt-sensivel" data-id="${i.id}">${sensivel(i)
          ? 'desmarcar como sensível' : 'marcar como sensível'}</button></div>
      <div class="nota-aviso">Isto registra a sua decisão. O Painel não apaga nem move nenhum arquivo.</div>
    </div>`;
  const lista = E.percurso || E.listaGaleria || E.galeria.itens.map(x => x.id);
  const pos = lista.indexOf(i.id);
  return `<button class="fechar" id="fechar-lupa">fechar</button>
    <div class="visual">
      <div class="conta">${pos >= 0 ? (pos+1) + ' de ' + lista.length : ''}</div>
      <button class="seta esq" data-passo="-1" title="anterior (seta esquerda)" ${pos <= 0 ? 'disabled' : ''}>‹</button>
      <button class="seta dir" data-passo="1" title="próxima (seta direita)" ${pos < 0 || pos >= lista.length-1 ? 'disabled' : ''}>›</button>
      ${visual}
    </div>
    <div class="ficha"><h3>${esc(i.nome)}</h3>
      ${painelRev}
      <div class="rotulo" style="margin-top:.8rem">dados técnicos (somente leitura)</div>
      ${linha('tipo', esc(i.tipo))}
      ${linha('coleção', esc(colecaoDe(i)))}
      ${linha('grupo / categoria', [grupoDe(i), i.categoria].filter(Boolean).map(esc).join(' / '))}
      ${linha('resolução', i.largura ? `${i.largura}×${i.altura}` : null)}
      ${linha('duração', i.duracao ? (+i.duracao).toFixed(2) + ' s' : null)}
      ${linha('tempo de processamento', tempo)}
      ${linha('tamanho', i.bytes ? (i.bytes/1048576).toFixed(1)+' MB' : null)}
      ${linha('modificado', i.mtime ? new Date(i.mtime*1000).toISOString().slice(0,16).replace('T',' ') : null)}
      ${linha('arquivo', `<code>${esc(i.caminho_real || i.arquivo)}</code>`)}
      ${/* o resto do que o indexador achou, como veio: a galeria não sabe o que
            são esses campos, e é por isso que ela serve para qualquer coleção */
        Object.entries(p).map(([k, v]) => linha(esc(rotuloParam(k)), valorParam(v))).join('')}
      ${irmas.length ? `<div class="rotulo" style="margin-top:.8rem">outros itens da mesma coleção (${irmas.length})</div>
        <div class="irmas">${irmas.slice(0,12).map(x =>
          `<img src="/thumb/${x.miniatura}" title="${esc(x.nome)}" data-ir="${x.id}">`).join('')}</div>` : ''}
    </div>`;
}
function abrirItem(id){
  /* Ao ABRIR, congela a lista que as setas percorrem.

     Sem isso, avaliar um item com o filtro "ainda não avaliei" ligado o tirava
     da lista por baixo: a seta passava a procurar a posição de um item que não
     estava mais lá, não achava, e não fazia nada — com o contador e as setas
     ainda mostrando o estado antigo, ou seja, um botão que parece bom e não
     funciona. O percurso é de quem começou a revisar; o filtro manda na grade,
     não no caminho já iniciado. Fechar a lupa solta o congelamento. */
  if ($('#lupa').hidden) E.percurso = (E.listaGaleria || []).slice();
  E.itemAberto = id;
  $('#lupa-conteudo').innerHTML = ficha(E.galeria.itens.find(x => x.id === id));
  $('#lupa').hidden = false;
}
function irItem(passo){
  const lista = E.percurso || E.listaGaleria || [];
  const i = lista.indexOf(E.itemAberto);
  const j = i + passo;
  if (i < 0 || j < 0 || j >= lista.length) return;
  abrirItem(lista[j]);
  const cartao = document.querySelector(`.mid[data-id="${CSS.escape(lista[j])}"]`);
  if (cartao) cartao.scrollIntoView({block:'center'});
}
function fecharLupa(){ E.itemAberto = null; E.percurso = null;
  $('#lupa').hidden = true; $('#lupa-conteudo').innerHTML = ''; }


/* ============================ revisão avulsa =============================
   Uma thread estilo e-mail, sem documento nem seção de origem. Reaproveita o
   evento: mesma fila, mesmo histórico, mesma prioridade e grupo. O que muda é
   o corpo — em vez de um texto só, uma lista de mensagens, cada uma com seu
   próprio rascunho/enviado. Salvar nunca envia. */

const ehAvulsa = e => e && e.tipo === 'avulsa';
const dataCurta = t => String(t || '').replace('T', ' ').slice(0, 16);

function rascunhoDe(ev){
  return (ev.mensagens || []).find(m => m.estado_envio === 'rascunho' && ehDono(m.autor)) || null;
}
function seloOuvindo(){
  /* aparece no alto E no rodapé da janela: numa conversa longa, principalmente
     na aba exclusiva, o topo fica a uma tela de distância de onde se escreve —
     e é na hora de escrever que interessa saber se tem alguém do outro lado */
  return `<span class="etq ouvinte jn-ouvindo ${E.ouvindo ? 'sim' : ''}">${
    E.ouvindo ? 'Claude ouvindo' : 'Claude não está ouvindo'}</span>`;
}
function seloVez(ev){
  if (ev.estado === 'processado') return `<span class="etq vez-fim">${esc(rotuloEncerrada(ev))}</span>`;
  if (ev.estado === 'descartado') return '<span class="etq est-desc">descartada</span>';
  const v = ev.aguardando;
  if (ehAgente(v)) return '<span class="etq vez-claude">aguardando Claude</span>';
  if (ehDono(v))   return '<span class="etq vez-dono">aguardando você</span>';
  return '<span class="etq est-rasc">rascunho</span>';
}
function seletorOrgJanela(ev){
  const pri = ev?.prioridade || 'media', grupo = ev?.grupo || '';
  return `<div class="jn-lin">
    <div class="jn-campo"><label>prioridade</label>
      <select id="jn-pri">${PRIS.map(([v,r]) =>
        `<option value="${v}" ${pri===v?'selected':''}>${r}</option>`).join('')}</select></div>
    <div class="jn-campo"><label>grupo</label>
      <select id="jn-grupo" class="sel-grupo"><option value="">sem grupo</option>
        ${E.grupos.map(g => `<option value="${esc(g)}" ${grupo===g?'selected':''}>${esc(g)}</option>`).join('')}
        <option value="__novo__">+ criar novo grupo…</option></select></div>
  </div>`;
}

function janelaNova(){
  return `<div class="jn-cab"><h2>Nova revisão avulsa</h2>
      <div class="jn-meta">${seloOuvindo()}</div>
      <div class="cam">não fica presa a documento, seção nem imagem. Vira uma conversa com o Claude.</div>
    </div>
    <button class="jn-fechar" data-jn="fechar" title="fechar (Esc)">×</button>
    <div class="jn-corpo">
      <div class="jn-campo"><label>assunto</label>
        <input id="jn-assunto" placeholder="Devemos manter dois modelos de vídeo ou apenas um?"
               autocomplete="off"></div>
      ${seletorOrgJanela(null)}
      <div class="jn-campo"><label>mensagem</label>
        <textarea id="jn-texto" spellcheck="false"
          placeholder="Depois dos testes fiquei em dúvida…"></textarea></div>
      <div class="jn-erro" id="jn-erro"></div>
    </div>
    <div class="jn-pe">
      <button class="bt-rev primario" data-jn="criar-enviar">enviar ao Claude</button>
      <span class="jn-aviso">ao fechar, o texto fica salvo como rascunho — o Claude só vê depois de "enviar"</span>
    </div>`;
}

function janelaThread(ev){
  const r = rascunhoDe(ev);
  const fio = ev.conversa || [];
  const enviadas = fio.filter(m => m.estado_envio === 'enviado');
  /* processada NÃO fecha a conversa: responder à minha resposta reabre o assunto.
     Só descartada e cancelada travam. */
  const fechada = ev.estado === 'descartado' || ev.estado === 'cancelado';
  const escolhendo = E.escolhendo === ev.id;
  const msgs = fio.map(m => {
    const rasc = m.estado_envio !== 'enviado';
    return `<div class="msg de-${ladoDe(m.autor)} ${rasc?'rasc':''} ${m.marcada?'marcada':''}"
              data-k="${m.k}">
      <div class="msg-cab">
      ${escolhendo ? `<input type="checkbox" class="cx msg-cx" data-escolha="${m.k}">` : ''}
      <b>${esc(nomeDe(m.autor))}</b>
        <span>${rasc ? 'rascunho — ainda não enviado' : dataCurta(m.enviado_em)}</span>
        ${m.responde_a ? `<span class="msg-resp">em resposta a ${
            esc(nomeDe(((ev.mensagens||[]).find(x => x.n === m.responde_a) || {}).autor))}</span>` : ''}
        ${m.origem === 'revisao' ? '<span class="msg-resp">a revisão original</span>' : ''}
        ${m.marcada ? '<span class="msg-marca">★ marcada</span>' : ''}
        ${escolhendo ? '' : `<button class="msg-menu" data-menu="${m.k}" title="o que fazer com esta mensagem">⋯</button>`}
      </div>
      ${escolhendo ? '' : `<div class="msg-acoes" hidden>
        ${m.n != null ? `<button class="bt-min" data-msg-acao="marcar" data-k="${m.k}">${
            m.marcada ? 'tirar a marca' : 'marcar mensagem'}</button>` : ''}
        <button class="bt-min" data-msg-acao="daqui" data-k="${m.k}">revisar daqui</button>
        <button class="bt-min" data-msg-acao="escolher" data-k="${m.k}">revisar escolhendo…</button>
      </div>`}
      <div class="msg-txt md">${m.texto_html || esc(m.texto || '')}</div></div>`;
  }).join('') || '<div class="jn-vazio">nenhuma mensagem ainda</div>';

  const responder = fechada ? '' : `
    <div class="jn-campo" style="margin-top:.9rem">
      <label>${enviadas.length ? 'responder' : 'sua mensagem'}${
        enviadas.length ? ` — em resposta a ${ehAgente(enviadas[enviadas.length-1].autor)
          ? 'Claude' : 'você mesmo'}` : ''}</label>
      <textarea id="jn-resposta" spellcheck="false"
        placeholder="escreva aqui…">${esc(r ? r.texto : '')}</textarea>
    </div>
    <div class="jn-erro" id="jn-erro"></div>`;

  return `<div class="jn-cab">
      <div class="jn-titulo">
        <h2>${esc(ev.rotulo_conversa)}</h2>
        <button class="bt-min bt-titulo" data-jn="titulo"
          title="${ev.assunto ? 'trocar o título' : 'dar um título a esta revisão'}">${
          ev.assunto ? 'trocar título' : 'dar um título'}</button>
        <span class="ev-id jn-id">${esc(ev.thread_id || ev.id)} · criada ${dataCurta(ev.criado_em)}</span>
      </div>
      ${ev.tipo !== 'avulsa' ? `<div class="cam">${esc(ROTULO[ev.tipo] || ev.tipo)}${
          ev.alvo_texto ? ' · ' + esc(ev.alvo_texto) : ''}${
          ev.ancora_texto ? ' · responde a “' + esc(normaliza(ev.ancora_texto).slice(0,110)) +
          (normaliza(ev.ancora_texto).length > 110 ? '…' : '') + '”' : ''}</div>` : ''}
      <div class="jn-meta">${seloVez(ev)}${seloOuvindo()}
        ${/* prioridade e grupo só quando os seletores NÃO estão no cabeçalho:
              na janela normal eles ficam 20px abaixo e a etiqueta só repetia */
          E.solo || fechada ? `
        ${seloPrioridade(ev)}
        ${ev.grupo ? `<span class="etq grupo">${esc(ev.grupo)}</span>` : ''}` : ''}
        ${E.solo ? '' : `<button class="bt-nova-aba" data-jn="nova-aba"
            title="abrir esta conversa numa aba só dela">abrir em aba ↗</button>`}
      </div>
      ${fechada || E.solo ? '' : seletorOrgJanela(ev)}
      ${escolhendo ? `<div class="barra-escolha">
          <b id="conta-escolha">nenhuma escolhida</b>
          <span>marque as mensagens que vão como contexto</span>
          <button class="bt-rev primario" data-jn="criar-escolhidas">criar revisão</button>
          <button class="bt-rev" data-jn="cancelar-escolha">sair da seleção (Esc)</button>
        </div>` : ''}
      ${ev.estado === 'processado' ? `<div class="jn-reabre">esta revisão está encerrada.
         Se você responder, ela reabre e volta para a fila do Claude.</div>` : ''}
    </div>
    ${E.solo ? '' : '<button class="jn-fechar" data-jn="fechar" title="fechar (Esc)">×</button>'}
    <div class="jn-corpo">${E.solo && !fechada ? seletorOrgJanela(ev) : ''}
      ${blocoContexto(ev)}
      ${msgs}${escolhendo ? '' : responder}</div>
    <div class="jn-pe">
      ${ev.estado === 'processado' ? `<button class="bt-rev" data-rev-acao="reabrir"
             data-rid="${esc(ev.id)}">reabrir</button>` : ''}
      ${botoesArquivo(ev)}
      ${ev.estado === 'processado'
        ? '<span class="jn-aviso">encerrada — responder aqui também reabre</span>' : ''}
      ${fechada ? `<span class="jn-aviso">conversa ${esc(ev.estado)} — não aceita mensagem nova</span>`
        : `<button class="bt-rev primario" data-jn="enviar">${enviadas.length ? 'enviar resposta' : 'enviar ao Claude'}
           </button>
           <button class="bt-rev" data-jn="atualizar" title="buscar agora, sem esperar">atualizar</button>
           <button class="bt-rev" data-rev-acao="encerrar" data-rid="${esc(ev.id)}"
             title="dar o assunto por resolvido">encerrar assunto</button>
           <span class="jn-aviso">o texto se salva sozinho — o Claude só vê depois de "enviar"</span>`}
    </div>`;
}


/* A conversa se atualiza sozinha: o vigia de versão já bate no servidor a cada
   5 s, então quando o arquivo muda e há uma conversa aberta, ela é redesenhada.
   O que estiver sendo digitado na caixa de resposta é preservado — redesenhar
   por baixo dos dedos de alguém seria pior que não atualizar. */
/* Aviso de mensagem nova para quem está lendo mais acima. Vive fora do HTML
   que `desenharJanela` reescreve, por isso é criado na hora e some sozinho ao
   chegar perto do fim. */
function avisarNaJanela(){
  const caixa = $('#janela-caixa'); if (!caixa) return;
  let b = $('#jn-nova');
  if (!b) {
    b = document.createElement('button');
    b.id = 'jn-nova'; b.textContent = 'mensagem nova ↓';
    b.onclick = () => { const a = areaJanela(); a.scrollTop = a.scrollHeight; b.remove(); };
    caixa.appendChild(b);
    const area = areaJanela();
    area.addEventListener('scroll', function some(){
      if (area.scrollHeight - area.scrollTop - area.clientHeight < 80) {
        b.remove(); area.removeEventListener('scroll', some);
      }
    });
  }
}
async function atualizarJanela(){
  if (!E.thread || E.thread.novo || E.thread.grupos) return;
  const ta = $('#jn-resposta');
  const rascunho = ta ? ta.value : null;
  const cursor   = ta ? ta.selectionStart : 0;
  const foco     = document.activeElement === ta;
  const antes    = (E.thread.conversa || []).length;
  const noFim    = (ancorarJanela() || {}).noFim;

  await recarregarEventos();
  const novo = E.eventos.find(x => x.id === E.thread.id);
  if (!novo) return;
  E.thread = novo;
  desenharJanela();

  const ta2 = $('#jn-resposta');
  if (ta2 && rascunho !== null) {
    ta2.value = rascunho;
    /* `preventScroll` não é detalhe: a caixa de resposta fica no FIM da
       conversa, e focar um elemento rola até ele. O `desenharJanela` acima
       acabou de restaurar a posição de leitura, e um focus() comum a desfazia
       na hora — quem estava lendo lá em cima, enquanto tinha texto escrito na
       caixa, era arrancado para o fim a cada volta do laço de 5 s. */
    if (foco) { ta2.focus({preventScroll: true}); ta2.setSelectionRange(cursor, cursor); }
  }
  const depois = (E.thread.conversa || []).length;
  if (depois > antes) {
    const ultima = $$('#janela .msg').pop();
    if (ultima) {
      ultima.classList.add('chegou');
      /* Só puxa para a mensagem nova quem já estava no fim, acompanhando a
         conversa. Quem está lendo no meio fica onde está e ganha um aviso —
         ser arrastado para o fim no meio de um parágrafo é pior do que não
         ver a mensagem chegar. */
      if (noFim) ultima.scrollIntoView({block:'center'});
      else avisarNaJanela();
    }
  }
  desenharRevisao();
}

function blocoContexto(ev){
  const c = ev.contexto_msgs;
  if (!c) return '';
  if (c.perdida) return `<div class="ctx"><div class="ctx-cab">contexto de ${esc(c.origem)} —
    não achei a revisão de origem</div></div>`;
  return `<div class="ctx">
    <div class="ctx-cab">contexto trazido de
      <button class="ctx-ir" data-abrir-thread="${esc(c.origem)}">${esc(c.rotulo)}</button>
      · ${c.mensagens.length} mensagem(ns) · referência, não cópia</div>
    ${c.mensagens.map(m => `<div class="ctx-msg"><b>${esc(nomeDe(m.autor))}</b>
      <span>${esc(dataCurta(m.enviado_em))}</span>
      <div class="msg-txt recolhivel">${esc(m.texto || '')}</div></div>`).join('')}
  </div>`;
}
async function criarDesdobrada(ev, posicoes){
  if (!posicoes.length) { alert('Marque pelo menos uma mensagem para levar como contexto.'); return; }
  const sugestao = (ev.assunto || ev.rotulo_conversa || '').slice(0, 40);
  const assunto = prompt('Assunto da nova revisão:', sugestao);
  if (assunto === null || !assunto.trim()) return;
  const texto = prompt('Primeira mensagem da nova revisão:',
                       'Continuando daqui — ver o contexto trazido acima.');
  if (texto === null || !texto.trim()) return;
  const r = await enviar('POST', '/api/thread', {
    assunto: assunto.trim(), texto: texto.trim(),
    prioridade: ev.prioridade, grupo: ev.grupo,
    contexto: {de: ev.id, posicoes}});
  E.escolhendo = null;
  E.thread = E.eventos.find(x => x.id === r.evento.id) || null;
  desenharJanela(); return redesenhar();
}
/* Quem rola na janela normal é a `.jn-corpo`; na aba exclusiva é a página.
   Em vez de decidir pelo modo, pergunta-se quem de fato tem o que rolar. */
function areaJanela(){
  const c = $('.jn-corpo');
  if (c && c.scrollHeight > c.clientHeight + 4) return c;
  return document.scrollingElement || document.documentElement;
}
const topoDe = area => area === (document.scrollingElement || document.documentElement)
  ? 0 : area.getBoundingClientRect().top;
function ancorarJanela(){
  const area = areaJanela();
  const alto = topoDe(area);
  const noFim = area.scrollHeight - area.scrollTop - area.clientHeight < 80;
  for (const el of $$('#janela .msg')) {
    const r = el.getBoundingClientRect();
    if (r.bottom > alto + 4) return {k: el.dataset.k, dist: r.top - alto, noFim, topo: area.scrollTop};
  }
  return {k: null, noFim, topo: area.scrollTop};
}
function restaurarJanela(a){
  if (!a) return;
  const area = areaJanela();
  if (a.k) {
    const el = $(`#janela .msg[data-k="${CSS.escape(a.k)}"]`);
    if (el) { area.scrollTop += (el.getBoundingClientRect().top - topoDe(area)) - a.dist; return; }
  }
  area.scrollTop = a.topo;
}

/* ABRIR é diferente de REDESENHAR, e a janela se redesenha sozinha a cada 5 s
   quando chega resposta. Ao abrir, cair no fim da conversa e focar a caixa é o
   certo — é onde se quer começar. Ao redesenhar, fazer o mesmo arranca o leitor
   do parágrafo que ele está lendo e o joga para o fim: era este o "do nada ele
   puxa para baixo". */
let janelaAberta = null;
function desenharJanela(){
  if (!E.thread) { $('#janela').hidden = true; janelaAberta = null; return; }
  $('#janela').hidden = false;
  const chave = E.thread.grupos ? '#grupos' : E.thread.novo ? '#nova' : E.thread.id;
  const abrindo = chave !== janelaAberta;
  janelaAberta = chave;
  const ancora = abrindo ? null : ancorarJanela();
  $('#janela-caixa').innerHTML = E.thread.grupos ? janelaGrupos()
    : E.thread.novo ? janelaNova() : janelaThread(E.thread);
  if (E.thread.grupos) return;
  if (!abrindo) { restaurarJanela(ancora); return; }
  const c = $('.jn-corpo');
  if (c && !E.thread.novo && !E.escolhendo) c.scrollTop = c.scrollHeight;
  const foco = $('#jn-assunto') || $('#jn-resposta'); if (foco) foco.focus();
}
/* ---------------------------------------------------------- rascunho sozinho
   O dono escreveu uma resposta longa na janela, fechou, voltou e tinha perdido
   tudo: só o botão "salvar rascunho" guardava. Agora o texto vai sozinho para o
   servidor — 1,5 s depois que ele para de digitar, ao fechar ou trocar de
   conversa, e ao sair da página. No servidor é o MESMO rascunho do botão, então
   nunca chega ao agente antes de "enviar". Nada fica no navegador. */
const RASC = {salvo: {}, t: null};
function salvarRascunhoJa(saindo){
  clearTimeout(RASC.t);
  if (!E.thread || E.thread.grupos) return;
  const opc = corpo => ({method: E.thread.novo ? 'POST' : 'PATCH', keepalive: !!saindo,
                         headers: {'Content-Type': 'application/json'}, body: JSON.stringify(corpo)});
  const falhou = err => marcarGravacao('erro', 'rascunho NÃO salvo: ' + err.message);
  if (!E.thread.novo) {
    const ta = $('#jn-resposta'); if (!ta) return;
    const id = E.thread.id, txt = ta.value.trim();
    // o que já está gravado não precisa ser regravado a cada pausa
    if (RASC.salvo[id] === undefined) RASC.salvo[id] = ((rascunhoDe(E.thread) || {}).texto || '').trim();
    if (RASC.salvo[id] === txt) return;
    RASC.salvo[id] = txt;
    fetch('/api/thread/' + id, opc({rascunho: txt}))
      .then(r => { if (!r.ok) throw new Error('servidor respondeu ' + r.status);
                   if (!saindo) { marcarGravacao('salvo', 'rascunho salvo'); recarregarEventos(); } })
      .catch(err => { delete RASC.salvo[id]; falhou(err); });
    return;
  }
  /* A avulsa nova só vira rascunho no servidor ao fechar ou sair: criar a
     conversa no meio da digitação redesenharia a janela debaixo do cursor.
     Sem assunto ela ganha um provisório, senão o servidor recusa. */
  if (!saindo && saindo !== false) return;
  const at = $('#jn-assunto'), tx = $('#jn-texto');
  const texto = tx ? tx.value.trim() : '';
  if (!texto) return;
  const assunto = (at && at.value.trim()) ||
    'rascunho sem assunto — ' + new Date().toLocaleString('pt-BR').slice(0, 17);
  tx.value = '';          // não criar duas vezes se fechar e sair em seguida
  fetch('/api/thread', opc({assunto, texto, ...lerOrgJanela()}))
    .then(r => { if (!r.ok) throw new Error('servidor respondeu ' + r.status);
                 if (!saindo) { marcarGravacao('salvo', 'rascunho salvo em "' + assunto + '"');
                                recarregarEventos().then(redesenhar); } })
    .catch(falhou);
}
document.addEventListener('input', e => {
  if (e.target.id !== 'jn-resposta') return;
  clearTimeout(RASC.t);
  RASC.t = setTimeout(() => salvarRascunhoJa(), 1500);
});
/* `keepalive` no fetch: sem ele a requisição morre junto com a página */
window.addEventListener('pagehide', () => salvarRascunhoJa(true));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && E.thread && !E.thread.novo) salvarRascunhoJa(true);
});

function abrirNovaAvulsa(){ salvarRascunhoJa(false); E.thread = {novo:true}; desenharJanela(); }
function abrirThread(id){
  salvarRascunhoJa(false);          // o que estava escrito na conversa anterior
  const ev = E.eventos.find(x => x.id === id);
  if (!ev) { console.warn('não achei a revisão', id); return; }
  E.thread = ev; desenharJanela();
}
function fecharJanela(){
  if (E.solo) return;
  salvarRascunhoJa(false);
  E.thread = null; janelaAberta = null;   // reabrir a mesma conversa conta como abrir
  $('#janela').hidden = true; $('#janela-caixa').innerHTML = '';
}
function lerOrgJanela(){
  const p = $('#jn-pri'), g = $('#jn-grupo');
  return {prioridade: p ? p.value : 'media',
          grupo: g && g.value !== '__novo__' ? (g.value || null) : null};
}
function erroJanela(msg){ const e = $('#jn-erro'); if (e) e.textContent = msg || ''; }

let ocupado = false;
async function acaoJanela(bt){
  const acao = bt.dataset.jn;
  /* clique duplo em "enviar" mandava a mensagem duas vezes: o segundo clique
     pegava o textarea ainda cheio, antes do redesenho, e gravava outro rascunho.
     Não é hipótese: aconteceu. */
  if (['criar-rascunho','criar-enviar','salvar','enviar','criar-escolhidas'].includes(acao)) {
    if (ocupado) return;
    ocupado = true;
    bt.disabled = true;
    try { return await acaoJanelaReal(bt, acao); }
    finally { ocupado = false; if (bt.isConnected) bt.disabled = false; }
  }
  return acaoJanelaReal(bt, acao);
}
async function acaoJanelaReal(bt, acao){
  if (acao === 'fechar') return fecharJanela();
  if (acao === 'titulo') {
    const atual = E.thread.assunto || '';
    const novo = prompt(E.thread.tipo === 'avulsa'
      ? 'Assunto da conversa:'
      : 'Título desta revisão (deixe vazio para tirar):', atual);
    if (novo === null) return;                       // cancelou
    if (novo.trim() === atual.trim()) return;
    await enviar('PATCH', '/api/thread/' + E.thread.id, {assunto: novo.trim()});
    E.thread = E.eventos.find(x => x.id === E.thread.id) || E.thread;
    desenharJanela(); return redesenhar();
  }
  if (acao === 'cancelar-escolha') { E.escolhendo = null; return desenharJanela(); }
  if (acao === 'criar-escolhidas') {
    const ks = $$('#janela [data-escolha]:checked').map(c => +c.dataset.escolha);
    return criarDesdobrada(E.thread, ks);
  }
  if (acao === 'atualizar') return atualizarJanela();
  if (acao === 'nova-aba')
    return window.open('/?thread=' + encodeURIComponent(E.thread.id), '_blank');

  if (acao === 'criar-rascunho' || acao === 'criar-enviar') {
    const assunto = ($('#jn-assunto').value || '').trim();
    const texto   = ($('#jn-texto').value || '').trim();
    if (!assunto) return erroJanela('falta o assunto');
    if (!texto)   return erroJanela('falta a mensagem');
    const r = await enviar('POST', '/api/thread', {assunto, texto, ...lerOrgJanela()});
    if (acao === 'criar-enviar') await enviar('POST', `/api/thread/${r.evento.id}/enviar`, {});
    E.thread = E.eventos.find(x => x.id === r.evento.id) || null;
    desenharJanela(); return redesenhar();
  }

  if (acao === 'salvar' || acao === 'enviar') {
    const ta = $('#jn-resposta');
    const texto = ta ? (ta.value || '').trim() : '';
    if (acao === 'enviar' && !texto) return erroJanela('escreva a mensagem antes de enviar');
    await enviar('PATCH', '/api/thread/' + E.thread.id, {rascunho: texto, ...lerOrgJanela()});
    if (acao === 'enviar') await enviar('POST', `/api/thread/${E.thread.id}/enviar`, {});
    E.thread = E.eventos.find(x => x.id === E.thread.id) || null;
    desenharJanela(); return redesenhar();
  }
}
/* a conversa se abre dos dois lados; depois de mexer nela, atualiza a tela que
   estiver aberta, não só a de Revisões */
function redesenhar(){
  if (E.aba === 'docs' && E.doc) return abrirDoc(E.doc.nome, null, true);
  if (E.aba === 'galeria' && E.itemAberto) { desenharGaleria(true); return abrirItem(E.itemAberto); }
  return desenharRevisao();
}


/* ------------------------------------------------------ administrar grupos */
function janelaGrupos(){
  const c = E.contagemGrupos || {};
  const linhas = E.grupos.length ? E.grupos.map(g => `<div class="gr-lin">
      <span class="etq grupo">${esc(g)}</span>
      <span class="gr-n">${c[g] || 0} revisão(ões)</span>
      <button class="bt-min" data-gr-filtrar="${esc(g)}">ver</button>
      <button class="bt-min perigo" data-gr-excluir="${esc(g)}">excluir</button>
    </div>`).join('')
    : '<div class="jn-vazio">nenhum grupo. Eles nascem quando você põe a primeira revisão em um.</div>';
  return `<div class="jn-cab"><h2>Grupos</h2>
      <div class="cam">excluir um grupo só tira o rótulo das revisões — nenhuma revisão é apagada.
        Grupo que fica sem nenhuma revisão desaparece sozinho.</div></div>
    <button class="jn-fechar" data-jn="fechar" title="fechar (Esc)">×</button>
    <div class="jn-corpo">${linhas}</div>
    <div class="jn-pe"><button class="bt-rev" data-jn="fechar">fechar</button></div>`;
}

/* ---------------------------------------------------------- página Revisões */
function filtraRevisoes(lista, ignorar){
  const f = ignorar ? {...E.fRev, [ignorar]: ''} : E.fRev;
  const q = (f.busca || '').toLowerCase().trim();
  return lista.filter(e => {
    if (f.envio && (e.estado_envio || 'rascunho') !== f.envio) return false;
    if (f.proc === 'pendentes'  && e.estado !== 'novo') return false;
    if (f.proc === 'processado' && e.estado !== 'processado') return false;
    if (f.proc === 'descartado' && e.estado !== 'descartado') return false;
    if (f.proc === 'cancelado'  && e.estado !== 'cancelado') return false;
    if (f.proc === 'conflito'   && !e.conflito) return false;
    if (f.proc === 'conferir'   && !e.precisa_conferencia) return false;
    /* Na aba de arquivadas nada se esconde por estado: arquivar uma cancelada
       e vê-la sumir de lá também seria perdê-la de vez. */
    if (!f.proc && e.estado === 'cancelado' && E.sub !== 'arquivadas') return false;
    if (f.pri && (e.prioridade || 'media') !== f.pri) return false;
    if (f.grupo === '__sem__' && e.grupo) return false;
    if (f.grupo && f.grupo !== '__sem__' && e.grupo !== f.grupo) return false;
    if (f.tipo && e.tipo !== f.tipo) return false;
    if (f.alvo === 'galeria'  && !e.alvo_galeria) return false;
    if (f.alvo === 'doc'      && !e.documento) return false;
    if (f.alvo === 'avulsa'   && e.tipo !== 'avulsa') return false;
    if (f.proc === 'ag_dono'   && !ehDono(e.aguardando))   return false;
    if (f.proc === 'ag_claude' && !ehAgente(e.aguardando)) return false;
    if (f.doc && e.documento !== f.doc) return false;
    if (q) {
      const campos = [e.texto, e.texto_sugerido, e.documento, e.section_id, e.tipo, e.grupo,
                      e.resposta_claude, e.ancora_texto, e.alvo_galeria?.nome,
                      e.assunto, e.thread_id,
                      ...(e.mensagens || []).map(m => m.texto),
                      ...(e.legado?.linhas_adicionadas || []), ...(e.legado?.linhas_removidas || [])];
      if (!campos.some(c => String(c || '').toLowerCase().includes(q))) return false;
    }
    return true;
  });
}

/* ---- ordem de exibição da lista de revisões ----
   Ordenar é diferente de filtrar: não esconde nada, muda a sequência. A lista
   nascia na ordem de criação, o que faz a coisa mais nova ficar no fim de 130
   cartões — exatamente o que menos se quer ver por último. */
const ORDENS = [
  ['recente',    'mais recente'],
  ['antiga',     'mais antiga'],
  ['vez',        'esperando você'],
  ['pri-alta',   'prioridade alta'],
  ['pri-baixa',  'prioridade baixa'],
  ['alvo',       'por documento / alvo'],
];
function atividade(e){
  /* a última vez que ALGUÉM falou nesta revisão — não conta troca de
     prioridade nem de grupo, que não são conversa */
  let t = e.criado_em || '';
  for (const m of (e.conversa || []))
    for (const q of [m.enviado_em, m.criado_em]) if (q && q > t) t = q;
  return t;
}
const PESO_PRI = {alta: 0, media: 1, baixa: 2};
/* a vez do dono vem antes da do agente; a chave do dono varia, o peso não */
const pesoVez = v => ehDono(v) ? 0 : ehAgente(v) ? 1 : v === 'ninguem' ? 2 : 3;
function ordenar(lista){
  const l = [...lista];
  const recente = (a, b) => atividade(b).localeCompare(atividade(a));
  switch (E.ordem) {
    case 'antiga':     return l.sort((a, b) => atividade(a).localeCompare(atividade(b)));
    case 'vez':        return l.sort((a, b) =>
      pesoVez(a.aguardando) - pesoVez(b.aguardando) || recente(a, b));
    case 'pri-alta':   return l.sort((a, b) =>
      (PESO_PRI[a.prioridade] ?? 1) - (PESO_PRI[b.prioridade] ?? 1) || recente(a, b));
    case 'pri-baixa':  return l.sort((a, b) =>
      (PESO_PRI[b.prioridade] ?? 1) - (PESO_PRI[a.prioridade] ?? 1) || recente(a, b));
    case 'alvo':       return l.sort((a, b) =>
      String(a.rotulo_conversa || '').localeCompare(String(b.rotulo_conversa || '')) || recente(a, b));
    default:           return l.sort(recente);
  }
}
function barraFiltros(){
  const f = E.fRev;
  const sel = (chave, opcoes, rot) => `<label class="fl"><span>${rot}</span>
    <select data-frev="${chave}">${opcoes.map(([v,r]) =>
      `<option value="${esc(v)}" ${f[chave]===v?'selected':''}>${esc(r)}</option>`).join('')}</select></label>`;
  /* o mesmo conjunto que a lista vai mostrar, menos o próprio filtro — assim a contagem
     ao lado de cada opção diz quantas revisões aquela escolha traz de verdade */
  const conta = chave => {
    const m = new Map();
    for (const e of filtraRevisoes(E.eventos, chave))
      for (const v of (chave === 'doc' ? [e.documento] : [e.tipo])) if (v) m.set(v, (m.get(v)||0)+1);
    return m;
  };
  const cTipo = conta('tipo'), cDoc = conta('doc');
  const rot = (v, r, m) => [v, m.has(v) ? `${r} (${m.get(v)})` : `${r} (0)`];
  const docs  = [...new Set(E.eventos.map(e => e.documento).filter(Boolean))].sort();
  const tipos = [...new Set(E.eventos.map(e => e.tipo))].sort(
    (x,y) => (cTipo.get(y)||0) - (cTipo.get(x)||0) || x.localeCompare(y));
  return `<div class="filtros-rev">
    <input id="busca-rev" placeholder="pesquisar nas revisões…" value="${esc(f.busca)}">
    ${sel('envio', [['','envio: todos'],['rascunho','só rascunhos'],['enviado','enviadas ao Claude']], 'envio')}
    ${sel('proc', [['','processamento: todas (menos canceladas)'],
                   ['pendentes','pendentes — o Claude ainda não tocou'],['processado','encerradas'],
                   ['descartado','descartadas'],['cancelado','canceladas'],['conflito','com conflito'],
                   ['conferir','precisa conferir'],
                   ['ag_dono','avulsas esperando você'],
                   ['ag_claude','avulsas esperando o Claude']], 'processamento')}
    ${sel('pri', [['','prioridade: todas'],['alta','alta'],['media','média'],['baixa','baixa']], 'prioridade')}
    ${sel('grupo', [['','grupo: todos'],['__sem__','sem grupo'], ...E.grupos.map(g => [g,g])], 'grupo')}
    ${sel('alvo', [['','alvo: tudo'],['galeria','só a galeria'],['doc','só documentos'],
                   ['avulsa','só avulsas']], 'alvo')}
    ${sel('tipo', [['','tipo: todos'], ...tipos.map(t => rot(t, ROTULO[t] || t, cTipo))], 'tipo')}
    ${sel('doc',  [['','documento: todos'], ...docs.map(d => rot(d, d, cDoc))], 'documento')}
    <label class="fl"><span>ordem</span>
      <select data-ordem>${ORDENS.map(([v,r]) =>
        `<option value="${v}" ${E.ordem===v?'selected':''}>ordem: ${esc(r)}</option>`).join('')}</select></label>
    <button class="bf" id="limpar-filtros">limpar filtros</button>
    <button class="bf" id="abrir-grupos" title="ver e excluir grupos">grupos…</button>
  </div>`;
}
function barraContadores(){
  const c = E.contadores;
  const chip = (n, r, t) => `<span class="chip ${t||''}"><b>${n ?? 0}</b> ${r}</span>`;
  return `<div class="chips">
    ${chip(c.total,'revisões')} ${chip(c.rascunhos,'rascunhos','rasc')}
    ${chip(c.enviadas,'enviadas','env')} ${chip(c.inbox,'na fila do Claude','inbox')}
    ${chip(c.processadas,'encerradas','proc')} ${chip(c.alta,'prioridade alta','alta')}
    ${chip(c.conferir,'precisa conferir','conf')}
    ${c.aguardando_dono ? chip(c.aguardando_dono,'avulsas esperando você','vez') : ''}</div>`;
}

/* No cartão a mensagem vira prévia de 3 linhas: Markdown cru ali aparece como
   sujeira ("## 1. Sim, o ao vivo..."), e renderizar não serve porque um título
   dentro de uma caixa de 3 linhas fica pior ainda. Então tira a marcação. */
function semMarcacao(t){
  return String(t || '')
    .replace(/^\s*#{1,6}\s*/gm, '')            // títulos
    .replace(/^\s*>\s?/gm, '')                 // citação
    .replace(/^\s*[-*+]\s+/gm, '• ')           // lista
    .replace(/^\s*\|.*\|\s*$/gm, '')           // linha de tabela inteira
    .replace(/```[\s\S]*?```/g, '[código]')    // bloco de código
    .replace(/`([^`]+)`/g, '$1')               // código em linha
    .replace(/\*\*([^*]+)\*\*/g, '$1')         // negrito
    .replace(/(^|\W)[*_]([^*_]+)[*_](\W|$)/g, '$1$2$3')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')   // link
    .replace(/\n{2,}/g, '\n').trim();
}
/* Ir à FONTE da revisão — o documento, ou o item da galeria.

   Mora no cabeçalho, ao lado do id, e não no pé: assim o pé dos dois tipos de
   cartão fica idêntico, com "abrir conversa →" sempre no mesmo canto. Antes o
   cartão de documento tinha "responder" e "abrir no documento" no pé e o de
   avulsa só "abrir conversa", e os botões caíam em pontos diferentes dos dois
   lados. Avulsa não tem fonte, então não ganha o ≡ — é a única diferença, e é
   uma ausência, não uma posição nova. */
function botaoFonte(e){
  const alvo = e.documento ? 'ir ao documento' : e.alvo_galeria ? 'ir à galeria' : null;
  if (!alvo) return '';
  /* É um <a> de verdade, não um <button>: o clique normal é interceptado e
     navega dentro do Painel, mas ctrl+clique e o botão do meio continuam
     abrindo em outra aba, como em qualquer link. Era o que o antigo "+" dessa
     posição fazia, e seria perdido se isto virasse botão. */
  const url = e.documento
    ? `/?doc=${encodeURIComponent(e.documento)}&sec=${encodeURIComponent(e.section_id || '')}`
    : `/?item=${encodeURIComponent(e.alvo_galeria.id)}`;
  return `<a class="bt-fonte" href="${esc(url)}" data-ir-fonte="1" title="${alvo}"
            aria-label="${alvo}">≡</a>`;
}
const arquivada = e => !!e.arquivado_em;
const fechadaDeVez = e => ['processado','cancelado','descartado'].includes(e.estado);
/* Arquivar só depois de fechada, e só aí: esconder conversa viva é perdê-la.
   Desarquivar aparece sempre que estiver arquivada — inclusive se ela voltar
   a estar aberta por algum caminho que eu não previ, para nunca sobrar uma
   invisível sem botão de trazer de volta. */
function botoesArquivo(e){
  if (arquivada(e))
    return `<button class="bt-min" data-rev-acao="desarquivar" data-rid="${esc(e.id)}"
              title="trazer de volta para a lista">desarquivar</button>`;
  if (!fechadaDeVez(e)) return '';
  return `<button class="bt-min" data-rev-acao="arquivar" data-rid="${esc(e.id)}"
            title="tirar da lista sem apagar — volta pelo filtro “arquivadas”">arquivar</button>`;
}
function acoesCartao(e){
  if (e.estado === 'cancelado' || e.estado === 'processado')
    return `<button class="bt-min" data-rev-acao="reabrir" data-rid="${esc(e.id)}">reabrir</button>`
           + botoesArquivo(e);
  if (e.estado === 'descartado') return botoesArquivo(e);
  if (e.estado !== 'novo') return '';
  return `<button class="bt-min" data-rev-acao="encerrar" data-rid="${esc(e.id)}"
            title="dar o assunto por resolvido">encerrar</button>
          <button class="bt-min perigo" data-rev-acao="cancelar" data-rid="${esc(e.id)}">cancelar</button>`;
}

/* ---- carrossel de mensagens dentro do cartão da avulsa ----
   Navegação puramente visual: troca qual mensagem da thread o cartão mostra.
   Não grava nada, não muda estado, não cria evento. A posição vive em
   E.cartaoMsg, em memória, só para sobreviver a um redesenho da lista. */
function autorHora(m){
  const quem = ehAgente(m.autor) ? 'Claude' : 'você';
  return m.estado_envio !== 'enviado' ? `${quem} · rascunho, não enviado`
                                      : `${quem} · ${dataCurta(m.enviado_em)}`;
}
function posicaoCartao(e){
  const n = (e.conversa || []).length;
  const g = E.cartaoMsg[e.id];
  if (!g) return n - 1;                       // sem escolha: a mensagem mais nova
  if (g.i >= g.n - 1) return n - 1;           // estava no fim: acompanha o fim
  return Math.min(g.i, n - 1);
}
function areaPrevia(e, i){
  const fio = e.conversa || [];
  const m = fio[i] || {};
  return `<div class="cr-cab">${esc(autorHora(m))}
      <span class="cr-conta">${i + 1} / ${fio.length}</span></div>
    <div class="ev-texto recolhivel">${esc(semMarcacao(m.texto))}</div>`;
}
function desenharPrevia(cartao, e){
  const i = posicaoCartao(e), n = (e.conversa || []).length;
  cartao.querySelector('.cr-area').innerHTML = areaPrevia(e, i);
  cartao.querySelector('.cr-seta.esq').disabled = i <= 0;
  cartao.querySelector('.cr-seta.dir').disabled = i >= n - 1;
  prepararRecolhiveis(cartao.querySelector('.cr-area'));
}
function andarCartao(bt, passo){
  const cartao = bt.closest('.ev-lista');
  const e = E.eventos.find(x => x.id === cartao.dataset.evId);
  if (!e) return;
  const n = (e.conversa || []).length;
  const i = Math.max(0, Math.min(n - 1, posicaoCartao(e) + passo));
  E.cartaoMsg[e.id] = {i, n};
  desenharPrevia(cartao, e);                  // só esta área; nada de redesenhar a lista
}
function cartaoAvulsa(e, comSelecao){
  const fio = e.conversa || [];
  const i = posicaoCartao(e);
  return `<div class="ev-lista ${E.selecao.has(e.id)?'escolhida':''}" data-ev-id="${esc(e.id)}"
            data-thread="${esc(e.id)}">
    <div class="ev-cab">
      ${comSelecao ? `<input type="checkbox" class="cx" data-cx="${esc(e.id)}" ${E.selecao.has(e.id)?'checked':''}>` : ''}
      <span class="etq avulsa">${esc(CFG.dono_nome)} · avulsa</span>${seloVez(e)}
      <span class="ev-assunto" data-abrir-thread="${esc(e.id)}">${esc(e.assunto || '(sem assunto)')}</span>
      <span class="ev-id">${esc(dataCurta(e.criado_em))} · ${esc(e.thread_id || '')}</span>
      <button class="bt-nova-aba" data-nova-aba-thread="${esc(e.id)}"
              title="abrir esta conversa numa aba só dela">+</button>
    </div>
    <div class="carrossel">
      <button class="cr-seta esq" data-msg="-1" ${i <= 0 ? 'disabled' : ''}
              title="mensagem anterior">‹</button>
      <div class="cr-area">${areaPrevia(e, i)}</div>
      <button class="cr-seta dir" data-msg="1" ${i >= fio.length - 1 ? 'disabled' : ''}
              title="próxima mensagem">›</button>
    </div>
    <div class="ev-pe">
      ${seloPrioridade(e)}
      ${e.grupo ? `<span class="etq grupo">${esc(e.grupo)}</span>` : ''}
      ${acoesCartao(e)}
      <button class="ev-ir" data-abrir-thread="${esc(e.id)}">abrir conversa →</button>
    </div>
  </div>`;
}
function cartaoRevisao(e, comSelecao){
  if (ehAvulsa(e)) return cartaoAvulsa(e, comSelecao);
  const onde = e.documento ? `${e.documento}${e.section_id ? ' › ' + e.section_id : ''}`
             : e.alvo_galeria ? `galeria › ${e.alvo_galeria.nome || e.alvo_galeria.id}` : '(projeto)';
  const alvo = e.assunto ? e.assunto : onde;
  const leg = e.legado || {};
  const linhas = leg.linhas_adicionadas || leg.linhas_removidas;
  return `<div class="ev-lista ${E.selecao.has(e.id)?'escolhida':''}" data-ev-id="${esc(e.id)}"
            data-ir-doc="${esc(e.documento||'')}" data-ir-sec="${esc(e.section_id||'')}"
            data-ir-item="${esc(e.alvo_galeria?.id||'')}">
    <div class="ev-cab">
      ${comSelecao ? `<input type="checkbox" class="cx" data-cx="${esc(e.id)}" ${E.selecao.has(e.id)?'checked':''}>` : ''}
      ${etiqueta(e)}<span class="ev-alvo ${e.assunto?'tem-titulo':''}">${esc(alvo)}</span>
      ${e.assunto ? `<span class="ev-onde">${esc(onde)}</span>` : ''}
      <span class="ev-id">${esc((e.criado_em||'').replace('T',' ').slice(0,16))} · ${esc(e.id)}</span>
      ${botaoFonte(e)}
      <button class="bt-nova-aba" data-nova-aba-thread="${esc(e.id)}"
              title="abrir esta conversa numa aba só dela">+</button>
    </div>
    ${e.ancora_texto ? blocoAncora(e.ancora_texto, e.ancora_origem)
      : (e.documento && e.section_id ? '<div class="rev-ancora sem"><span class="rev-ancora-rot">responde a</span>a seção inteira</div>' : '')}
    <div class="ev-texto recolhivel">${esc(semMarcacao(e.texto))}</div>
    ${e.nota != null || e.veredito ? `<div class="ev-texto">
        ${e.nota != null ? `<b>nota ${e.nota}</b>` : ''}
        ${e.veredito ? ` <span class="ver-${esc(e.veredito)}">${esc(e.veredito.replace('_',' '))}</span>` : ''}
      </div>` : ''}
    ${e.texto_sugerido != null ? `<div class="rev-pre recolhivel">${esc(e.texto_sugerido)}</div>` : ''}
    ${linhas ? `<div class="rev-pre recolhivel">${esc(linhas.join('\n'))}</div>` : ''}
    ${e.resposta_claude ? `<div class="rev-resp"><b>Claude:</b><div class="recolhivel">${esc(semMarcacao(e.resposta_claude))}</div>
        ${e.arquivos_afetados?.length ? `<div class="afetados">arquivos: ${e.arquivos_afetados.map(esc).join(', ')}</div>` : ''}</div>` : ''}
    ${e.motivo_descarte ? `<div class="rev-resp"><b>descartada:</b> ${esc(e.motivo_descarte)}</div>` : ''}
    <div class="ev-pe">
      ${e.estado_envio !== 'enviado' && e.estado === 'novo'
        ? `<button class="bt-min enviar" data-enviar1="${esc(e.id)}">enviar ao Claude</button>` : ''}
      ${podeEditar(e) ? `<button class="bt-min" data-rev-acao="editar" data-rid="${esc(e.id)}">editar</button>` : ''}
      ${acoesCartao(e)}
      <button class="ev-ir" data-abrir-thread="${esc(e.id)}">abrir conversa →</button></div>
    <div class="rev-editor" hidden></div>
  </div>`;
}

/* Cartão de revisão não pode crescer sem limite: uma conversa longa empurrava
   todo o resto da lista para fora da tela. Cada bloco comprido nasce cortado em
   3 linhas e ganha "ler mais" — mas só quando de fato transborda, senão a lista
   fica cheia de botão que não faz nada. A medida tem que ser DEPOIS de desenhar,
   porque antes disso o navegador não sabe a altura. */
/* Link para fora abre em outra aba. Sem isto, clicar numa referência dentro de
   um documento leva o Painel embora da própria página — e com ele a conversa
   aberta, o filtro e o lugar onde a pessoa estava lendo. Link interno (#secao)
   continua navegando aqui dentro, que é o certo. */
function linksExternos(raiz){
  for (const a of (raiz || document).querySelectorAll('a[href]')) {
    const h = a.getAttribute('href') || '';
    if (/^(https?:)?\/\//i.test(h) && !h.startsWith(location.origin)) {
      a.target = '_blank'; a.rel = 'noopener noreferrer';
      if (!a.title) a.title = 'abre em outra aba: ' + h;
    }
  }
}
function prepararRecolhiveis(raiz){
  for (const el of (raiz || document).querySelectorAll('.recolhivel')) {
    if (el.dataset.medido) continue;
    el.dataset.medido = '1';
    const limite = el.clientHeight;                    // vem do max-height do CSS
    if (el.scrollHeight <= limite + 2) { el.classList.remove('recolhivel'); continue; }

    /* O texto é cortado DE VERDADE e o "ler mais" entra como palavra no fim da
       última linha. Posicionar o botão por CSS deixava ele solto à direita
       quando a linha era curta; aqui ele encosta no texto porque É texto.
       Busca binária pelo maior corte que ainda cabe nas 3 linhas com o botão. */
    const cheio = el.textContent;
    const bt = document.createElement('button');
    bt.className = 'ler-mais'; bt.dataset.lermais = '1'; bt.textContent = 'ler mais';
    const recorte = n => cheio.slice(0, n).replace(/\s+\S*$/, '') + '… ';
    const por = n => { el.textContent = recorte(n); el.appendChild(bt); };
    let lo = 0, hi = cheio.length, melhor = 0;
    while (lo <= hi) {
      const meio = (lo + hi) >> 1;
      por(meio);
      if (el.scrollHeight <= limite + 2) { melhor = meio; lo = meio + 1; } else hi = meio - 1;
    }
    por(melhor);
    el.dataset.cheio = cheio;
    el.dataset.curto = recorte(melhor);   // sem o texto do botão junto, senão ele duplica
  }
}
/* A base de cada sub-aba. Estava duplicada entre desenharRevisao e o
   "marcar todas", que é como as duas divergem: o de cima passa a mostrar
   uma coisa e o de baixo a selecionar outra. */
function baseSub(){
  if (E.sub === 'arquivadas') return E.eventos.filter(e => e.arquivado_em);
  const vivas = E.eventos.filter(e => !e.arquivado_em);
  return E.sub === 'minhas' ? vivas : vivas.filter(e => e.estado_envio === 'enviado');
}
function desenharRevisao(){
  const minhas = E.sub === 'minhas';
  const base = baseSub();
  const lista = ordenar(filtraRevisoes(base));
  const n = E.selecao.size;
  $('#painel-revisao').innerHTML = `
    <div class="cab-doc">
      <h1>Revisões</h1>
      <div class="sub-abas">
        <button class="sub ${E.sub==='minhas'?'ativa':''}" data-sub="minhas">minhas revisões</button>
        <button class="sub ${E.sub==='inbox'?'ativa':''}" data-sub="inbox">inbox do Claude</button>
        <button class="sub ${E.sub==='arquivadas'?'ativa':''}" data-sub="arquivadas"
                title="as que saíram da lista sem serem apagadas">revisões arquivadas</button>
        <button class="bt-avulsa" id="nova-avulsa" style="margin-left:auto"
                title="uma conversa que não depende de documento nem de imagem">revisão avulsa</button>
      </div>
      ${barraContadores()}
      <div class="cam">${
        E.sub === 'arquivadas'
          ? 'tiradas da lista, não apagadas. Os filtros abaixo valem aqui dentro. Reabrir desarquiva sozinho.'
        : minhas
          ? 'tudo que eu escrevi. Rascunho é meu; só o que eu enviar vira trabalho do Claude.'
          : 'só o que foi enviado ao Claude. Rascunhos não aparecem aqui.'}</div>
    </div>
    ${barraFiltros()}
    ${minhas ? `<div class="barra-lote ${n?'ativa':''}">
        <label class="rot-lote"><input type="checkbox" id="marcar-todas" ${n && n===lista.length?'checked':''}>
          <span>${n ? n + ' de ' + lista.length + ' selecionada' + (n>1?'s':'')
                    : 'selecionar as ' + lista.length + ' visíveis'}</span></label>
        <button class="bt-rev primario" id="lote-enviar" ${n?'':'disabled'}>enviar selecionadas ao Claude</button>
        <select id="lote-pri" ${n?'':'disabled'}><option value="">mudar prioridade…</option>
          ${PRIS.map(([v,r]) => `<option value="${v}">${r}</option>`).join('')}</select>
        <select id="lote-grupo" ${n?'':'disabled'}><option value="">mover para grupo…</option>
          <option value="__limpar__">sem grupo</option>
          ${E.grupos.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}
          <option value="__novo__">+ criar novo grupo…</option></select>
      </div>` : ''}
    <div class="contagem-res">${lista.length} de ${base.length}</div>
    ${lista.map(e => cartaoRevisao(e, minhas)).join('') || '<div class="vazio">nada corresponde a estes filtros</div>'}`;
  prepararRecolhiveis($('#painel-revisao'));
}

/* ---------------------------------------------------------- busca */
let tBusca;
async function buscar(q){
  E.busca = q;
  if (q.trim().length < 2) { if (E.aba === 'docs' && E.doc) abrirDoc(E.doc.nome); return; }
  const r = await api('/api/busca?q=' + encodeURIComponent(q));
  mostrarPainel('docs');
  const re = new RegExp('(' + q.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + ')', 'ig');
  $('#painel-docs').innerHTML = `<div class="cab-doc"><h1>Busca</h1>
    <div class="cam">${r.length} resultado(s) para “${esc(q)}”</div></div>` +
    (r.map(x => `<div class="res-busca" data-doc="${esc(x.doc)}" data-sec="${esc(x.secao_id)}">
       <div class="onde">${esc(x.doc)} › ${esc(x.titulo)}</div>
       <div class="trecho">…${esc(x.trecho).replace(re,'<mark>$1</mark>')}…</div></div>`).join('')
     || '<div class="vazio">nada encontrado</div>');
}

/* ---------------------------------------------------------- modo e abas */
function aplicarModo(){
  document.body.classList.toggle('modo-rev', E.modo === 'rev');
  $('#btmodo').textContent = E.modo === 'rev' ? 'revisão' : 'visualização';
  $('#btmodo').title = 'trocar para ' + (E.modo === 'rev' ? 'visualização' : 'revisão') + ' (tecla r)';
  guarda('painel_modo', E.modo);
}
async function trocarModo(){
  E.modo = E.modo === 'rev' ? 'ver' : 'rev';
  aplicarModo();
  const item = E.itemAberto;
  if (E.aba === 'docs' && E.doc)   await abrirDoc(E.doc.nome, null, true);
  if (E.aba === 'galeria')          desenharGaleria(true);
  if (item) abrirItem(item);
}
function mostrarPainel(a){
  E.aba = a;
  $('#painel-docs').hidden    = a !== 'docs';
  $('#painel-galeria').hidden = a !== 'galeria';
  $('#painel-revisao').hidden = a !== 'revisao';
  $('#painel-tarefas').hidden = a !== 'tarefas';
  $$('.aba').forEach(b => b.classList.toggle('ativa', b.dataset.aba === a));
  pintarBotaoOcultos();
  desenharLado();
}
async function trocarAba(a){
  mostrarPainel(a);
  if (a === 'galeria') {
    E.galeria ||= await api('/api/galeria');
    if (!E.sensiveis.length) E.sensiveis = (await api('/api/sensiveis'))?.ids || [];
    desenharGaleria();
  }
  if (a === 'revisao') { await recarregarEventos(); desenharRevisao(); }
  if (a === 'tarefas') await desenharTarefas();
  if (a === 'docs')    { if (E.doc) abrirDoc(E.doc.nome); else abrirDoc(E.indice.documentos[0].nome); }
}

/* ---------------------------------------------------------- tarefas */
/* A aba só LÊ o TAREFAS.md (como qualquer documento, por /api/doc): cada ### é uma
   tarefa de uma linha, o "acao" do comentário diz de quem é a vez, "link" aponta
   para ARQUIVO.md#secao (vários separados por vírgula), e o texto da seção é a
   explicação que abre no botão. Os ## agrupam; o grupo "Feitas" vem fechado.
   O servidor continua sem escrever em .md: aqui também só se lê. */
const TAREFAS_MD = 'TAREFAS.md';
async function desenharTarefas(){
  const alvo = $('#painel-tarefas');
  if (!E.indice.documentos.some(d => d.nome === TAREFAS_MD)) {
    alvo.innerHTML = `<div class="vazio">Ainda não há ${TAREFAS_MD} na pasta de documentos.</div>`;
    return;
  }
  const d = await api('/api/doc/' + encodeURIComponent(TAREFAS_MD));
  const grupos = [];
  d.secoes.forEach(s => {
    if (s.nivel === 2) grupos.push({sec: s, tarefas: []});
    else if (grupos.length) grupos.at(-1).tarefas.push(s);
  });
  const quem = a => ehDono(a) ? `<span class="tf-quem dono">${esc(CFG.dono_nome)}</span>`
                  : ehAgente(a) ? '<span class="tf-quem claude">Claude</span>' : '';
  const links = l => (l || '').split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const [doc, sec] = x.split('#');
    return `<button class="tf-link" data-ir-doc="${esc(doc)}" data-ir-sec="${esc(sec || '')}"
              title="abrir ${esc(x)}">${esc(doc.replace(/\.md$/, ''))}</button>`;
  }).join('');
  const linha = s => `
    <details class="tf">
      <summary><span class="tf-seta">▸</span>${quem(s.meta.acao)}
        <span class="tf-tit">${esc(s.titulo)}</span>${links(s.meta.link)}</summary>
      <div class="tf-exp md">${s.html || '<p class="vazio">sem explicação</p>'}</div>
    </details>`;
  const abertas = grupos.filter(g => !/^feitas?$/i.test(g.sec.titulo))
                        .reduce((n, g) => n + g.tarefas.length, 0);
  $('#selo-tarefas').textContent = abertas || '';
  alvo.innerHTML = `
    <div class="cab-doc">
      <h1>${esc(d.meta.titulo || 'Tarefas')}</h1>
      <div class="cam">uma linha por tarefa · ▸ abre a explicação · o botão ao lado leva ao documento ·
        <button class="tf-link" data-ir-doc="${TAREFAS_MD}" data-ir-sec="">ver o ${TAREFAS_MD}</button></div>
    </div>
    ${grupos.map(g => {
      const feitas = /^feitas?$/i.test(g.sec.titulo);
      const corpo = `<div class="tf-lista">${g.tarefas.map(linha).join('') ||
                       '<div class="vazio">nada aqui</div>'}</div>`;
      return feitas
        ? `<details class="tf-grupo"><summary><h2>${esc(g.sec.titulo)} <span class="tf-n">${g.tarefas.length}</span></h2></summary>${corpo}</details>`
        : `<div class="tf-grupo"><h2>${esc(g.sec.titulo)} <span class="tf-n">${g.tarefas.length}</span></h2>${corpo}</div>`;
    }).join('')}`;
}

/* o link fica dentro do <summary>: sem o preventDefault, clicar nele também
   abriria e fecharia a explicação */
$('#painel-tarefas').addEventListener('click', async ev => {
  const b = ev.target.closest('.tf-link'); if (!b) return;
  ev.preventDefault(); ev.stopPropagation();
  /* mostrarPainel, não trocarAba: trocarAba('docs') abre outro documento sem
     esperar, e ele chegava depois deste */
  mostrarPainel('docs');
  await abrirDoc(b.dataset.irDoc, b.dataset.irSec || null);
});

/* ---------------------------------------------------------- sumário lateral */
function ladoVisivel(mostrar){
  document.body.classList.toggle('sem-lado', !mostrar);
  const b = $('#btlado');
  b.textContent = mostrar ? '‹‹' : '››';
  b.title = (mostrar ? 'ocultar' : 'mostrar') + ' o sumário (tecla s)';
  guarda('painel_lado', mostrar ? '1' : '0');
}

/* ---------------------------------------------------------- cliques */
document.addEventListener('click', async ev => {
  const alvo = ev.target;
  /* "ver mais" tem que vir antes de tudo: dentro do cartão de revisão, qualquer
     clique navega para o documento, e ele engoliria este. */
  const lm = alvo.closest('[data-lermais]');
  if (lm) {
    ev.stopPropagation();
    const bloco = lm.closest('.recolhivel');
    if (!bloco) return;
    const aberto = bloco.classList.toggle('aberto');
    bloco.textContent = aberto ? bloco.dataset.cheio : bloco.dataset.curto;
    lm.textContent = aberto ? 'ler menos' : 'ler mais';
    bloco.appendChild(lm);
    return;
  }
  const vm = alvo.closest('[data-vermais]');
  if (vm) {
    ev.stopPropagation();
    const resto = vm.closest('.rev-ancora').querySelector('.ancora-resto');
    const fechado = resto.hidden;
    resto.hidden = !fechado;
    vm.textContent = fechado ? ' ver menos' : '… ver mais';
    return;
  }
  /* a janela de conversa vem antes do resto: ela fica por cima e seus botões
     não podem ser engolidos por nenhum handler de baixo */
  const mm = alvo.closest('[data-menu]');
  if (mm) {
    ev.stopPropagation();
    const cx = mm.closest('.msg').querySelector('.msg-acoes');
    const abrindo = cx.hidden;
    $$('#janela .msg-acoes').forEach(x => x.hidden = true);   // um menu por vez
    cx.hidden = !abrindo;
    return;
  }
  const ma = alvo.closest('[data-msg-acao]');
  if (ma) {
    ev.stopPropagation();
    const k = +ma.dataset.k, t = E.thread;
    if (ma.dataset.msgAcao === 'marcar') {
      await enviar('POST', '/api/marcar', {id: t.id, k});
      E.thread = E.eventos.find(x => x.id === t.id) || t;
      desenharJanela(); return redesenhar();
    }
    if (ma.dataset.msgAcao === 'daqui') {
      const todas = (t.conversa || []).filter(m => m.k >= k).map(m => m.k);
      return criarDesdobrada(t, todas);
    }
    if (ma.dataset.msgAcao === 'escolher') { E.escolhendo = t.id; return desenharJanela(); }
  }

  const jn = alvo.closest('[data-jn]');
  if (jn) { ev.stopPropagation(); return acaoJanela(jn); }
  if (alvo.id === 'janela') return fecharJanela();
  const at = alvo.closest('[data-abrir-thread]');
  if (at) { ev.stopPropagation(); return abrirThread(at.dataset.abrirThread); }
  const nat = alvo.closest('[data-nova-aba-thread]');
  if (nat) { ev.stopPropagation();
             return window.open('/?thread=' + encodeURIComponent(nat.dataset.novaAbaThread), '_blank'); }
  if (alvo.id === 'nova-avulsa') return abrirNovaAvulsa();
  if (alvo.id === 'btnotif') return pedirNotificacao();
  if (alvo.id === 'btrecarregar') return location.reload();
  if (alvo.id === 'abrir-grupos') { E.thread = {grupos:true}; return desenharJanela(); }

  const gx = alvo.closest('[data-gr-excluir]');
  if (gx) {
    const g = gx.dataset.grExcluir, n = (E.contagemGrupos || {})[g] || 0;
    if (!confirm(`Excluir o grupo "${g}"?\n\n` + (n
        ? `As ${n} revisão(ões) dele continuam existindo — só ficam sem grupo.`
        : 'Ele está vazio.'))) return;
    await enviar('POST', '/api/grupo/excluir', {nome: g});
    if (E.fRev.grupo === g) E.fRev.grupo = '';
    desenharJanela(); return desenharRevisao(); }
  const gf = alvo.closest('[data-gr-filtrar]');
  if (gf) { E.fRev.grupo = gf.dataset.grFiltrar; fecharJanela(); return desenharRevisao(); }

  const setaMsg = alvo.closest('[data-msg]');
  if (setaMsg) { ev.stopPropagation(); return andarCartao(setaMsg, +setaMsg.dataset.msg); }

  const ra = alvo.closest('[data-rev-acao]');
  if (ra) {
    ev.stopPropagation();
    const id = ra.dataset.rid, e = E.eventos.find(x => x.id === id);
    if (ra.dataset.revAcao === 'editar') {
      const cx = ra.closest('.ev-lista').querySelector('.rev-editor');
      if (!cx.hidden) { cx.hidden = true; cx.innerHTML = ''; return; }
      cx.dataset.editando = id;
      cx.innerHTML = formulario(e.tipo, textoEditavel(e), 'corrigindo a sua revisão', true);
      cx.hidden = false; cx.querySelector('textarea').focus(); return; }
    if (ra.dataset.revAcao === 'encerrar') {
      if (!confirm('Dar este assunto por resolvido?\n\n' +
                   'Fica registrado como encerrado por você, sai da fila do Claude e some da ' +
                   'lista padrão. Responder nele reabre.')) return;
      await enviar('POST', '/api/encerrar', {ids: [id]});
      if (E.thread && E.thread.id === id) E.thread = E.eventos.find(x => x.id === id) || null;
      desenharJanela(); return redesenhar(); }
    if (ra.dataset.revAcao === 'arquivar' || ra.dataset.revAcao === 'desarquivar') {
      await enviar('POST', '/api/arquivar',
                   {ids: [id], arquivar: ra.dataset.revAcao === 'arquivar'});
      if (E.thread && E.thread.id === id) E.thread = E.eventos.find(x => x.id === id) || null;
      desenharJanela(); return redesenhar(); }
    if (ra.dataset.revAcao === 'cancelar') {
      const aviso = e?.estado_envio === 'enviado'
        ? '\n\nEla já tinha sido enviada: cancelar tira ela da fila do Claude.' : '';
      if (!confirm('Cancelar esta revisão?' + aviso +
                   '\n\nEla some da lista mas fica guardada, com todo o histórico. ' +
                   'Para achá-la de novo, filtre por "canceladas".')) return;
      await enviar('PATCH', '/api/evento/' + id, {estado: 'cancelado'});
    } else {
      await enviar('PATCH', '/api/evento/' + id, {estado: 'novo'});
    }
    if (E.thread && E.thread.id === id) E.thread = E.eventos.find(x => x.id === id) || null;
    desenharJanela(); return redesenhar(); }

  const enc = alvo.closest('[data-encerradas]');
  if (enc) {
    const sid = enc.dataset.encerradas;
    E.encerradasAbertas.has(sid) ? E.encerradasAbertas.delete(sid) : E.encerradasAbertas.add(sid);
    /* redesenha só o documento e volta para onde estava: abrir o histórico de
       uma seção não pode jogar a leitura para o topo da página */
    return abrirDoc(E.doc.nome, null, true);
  }
  if (alvo.id === 'btlado') return ladoVisivel(document.body.classList.contains('sem-lado'));
  if (alvo.id === 'btmodo') return trocarModo();
  if (alvo.id === 'btocultos') { E.verOcultos = !E.verOcultos; E.restaurados = new Set();
                                 return abrirDoc(E.doc.nome, null, true); }
  if (alvo.classList.contains('bt-ocultar')) return alternarOculto(alvo);
  if (alvo.classList.contains('bt-ocultar-sec')) return alternarSecao(alvo);
  if (alvo.id === 'bt-sensivel') {
    const id = alvo.dataset.id, marcar = !E.sensiveis.includes(id);
    const r = await api('/api/sensiveis', {method:'POST',
      headers:{'Content-Type':'application/json'}, body: JSON.stringify({id, marcar})});
    E.sensiveis = r?.ids || E.sensiveis;
    if (E.aba === 'galeria') desenharGaleria(true);
    // mesma armadilha de salvarGaleria: redesenhar a ficha recria o textarea a
    // partir do texto GRAVADO, então o que está sendo escrito tem de voltar
    const digitado = $('#coment-galeria')?.value;
    $('#lupa-conteudo').innerHTML = ficha(E.galeria.itens.find(x => x.id === id));
    const cx = $('#coment-galeria');
    if (cx && digitado != null && digitado !== cx.value) cx.value = digitado;
    return;
  }
  if (alvo.classList.contains('revelar')) {
    // revela SO este item, e so ate recarregar: nada fica gravado
    alvo.closest('.mid, .velado-ficha')?.classList.add('revelado');
    return;
  }
  const aba = alvo.closest('.aba');            if (aba) return trocarAba(aba.dataset.aba);
  const vis = alvo.closest('.visao[data-v]');  if (vis) {
    E.visao = vis.dataset.v;
    $$('.visao[data-v]').forEach(b => b.classList.toggle('ativa', b === vis));
    desenharLado(); if (E.doc) abrirDoc(E.doc.nome); return; }
  const doc = alvo.closest('.doc-item');       if (doc) return abrirDoc(doc.dataset.doc);
  const res = alvo.closest('.res-busca');      if (res) return abrirDoc(res.dataset.doc, res.dataset.sec);
  const fg  = alvo.closest('[data-fg]');       if (fg) {
    E.filtroGaleria[fg.dataset.fg] = fg.dataset.val; return desenharGaleria(); }
  const fe  = alvo.closest('[data-fe]');       if (fe) { E.filtroEv = fe.dataset.fe; return desenharRevisao(); }
  const sub = alvo.closest('[data-sub]');      if (sub) {
    E.sub = sub.dataset.sub; E.selecao.clear(); return desenharRevisao(); }
  const cx = alvo.closest('[data-cx]');        if (cx) {
    ev.stopPropagation();
    const id = cx.dataset.cx;
    cx.checked ? E.selecao.add(id) : E.selecao.delete(id);
    return desenharRevisao(); }
  const e1 = alvo.closest('[data-enviar1]');   if (e1) {
    ev.stopPropagation();
    if (!confirm('Enviar esta revisão para a fila do Claude?')) return;
    await enviar('POST', '/api/enviar', {ids: [e1.dataset.enviar1]});
    return desenharRevisao(); }
  if (alvo.id === 'limpar-filtros') {
    E.fRev = {envio:'', proc:'', pri:'', grupo:'', alvo:'', tipo:'', doc:'', busca:''};
    return desenharRevisao(); }
  if (alvo.id === 'marcar-todas') {
    const lista = filtraRevisoes(baseSub());
    if (E.selecao.size === lista.length) E.selecao.clear();
    else lista.forEach(x => E.selecao.add(x.id));
    return desenharRevisao(); }
  if (alvo.id === 'lote-enviar') {
    const ids = [...E.selecao];
    if (!ids.length) return;
    if (!confirm(`Enviar ${ids.length} revisão(ões) para a fila do Claude?`)) return;
    await enviar('POST', '/api/enviar', {ids});
    E.selecao.clear(); return desenharRevisao(); }
  /* só estes botões navegam. Clicar no corpo do cartão não leva a lugar nenhum de
     propósito: dá para marcar, selecionar texto e ler sem o cartão fugir do cursor. */
  const fonte = alvo.closest('[data-ir-fonte]');
  if (fonte) {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;  // deixa o navegador abrir a aba
    ev.preventDefault(); ev.stopPropagation();
    const lst = fonte.closest('.ev-lista'); if (!lst) return;
    /* mostrarPainel, não trocarAba: trocarAba('docs') reabre o documento
       ANTERIOR sem esperar, e esse pedido podia chegar depois deste e trocar o
       documento de volta */
    if (lst.dataset.irDoc) { mostrarPainel('docs'); return abrirDoc(lst.dataset.irDoc, lst.dataset.irSec); }
    if (lst.dataset.irItem) { await trocarAba('galeria'); return abrirItem(lst.dataset.irItem); }
    return; }

  /* ----- galeria */
  const irma = alvo.closest('[data-ir]');      if (irma) return abrirItem(irma.dataset.ir);
  const mid = alvo.closest('.mid');            if (mid) return abrirItem(mid.dataset.id);
  const seta = alvo.closest('[data-passo]'); if (seta) return irItem(+seta.dataset.passo);
  if (alvo.id === 'fechar-lupa' || alvo.id === 'lupa') return fecharLupa();
  const bn = alvo.closest('[data-nota]');      if (bn) return salvarGaleria({nota: bn.dataset.nota === '' ? null : +bn.dataset.nota});
  const bv = alvo.closest('[data-veredito]');  if (bv) return salvarGaleria({veredito: bv.dataset.veredito || null});
  if (alvo.id === 'salvar-coment')             return salvarGaleria({texto: $('#coment-galeria').value});

  /* ----- revisão de seção */
  const anc = alvo.closest('[data-ancorar]');  if (anc) return abrirFormAncorado(anc);
  const novo = alvo.closest('[data-novo]');    if (novo) return abrirForm(novo);
  const fa   = alvo.closest('[data-form]');    if (fa)   return acaoForm(fa);
  const ea   = alvo.closest('[data-ev-acao]'); if (ea)   return acaoEvento(ea);
});
document.addEventListener('change', async e => {
  if (e.target.matches('[data-escolha]')) {
    const n = $$('#janela [data-escolha]:checked').length;
    const el = $('#conta-escolha');
    if (el) el.textContent = n ? `${n} escolhida${n>1?'s':''}` : 'nenhuma escolhida';
    return;
  }
  const or = e.target.closest('[data-ordem]');
  if (or) { E.ordem = or.value; guarda('painel_ordem', E.ordem); return desenharRevisao(); }
  const fr = e.target.closest('[data-frev]');
  if (fr) { E.fRev[fr.dataset.frev] = fr.value; return desenharRevisao(); }
  if (e.target.id === 'lote-pri' && e.target.value) {
    await enviar('POST', '/api/organizar', {ids:[...E.selecao], prioridade: e.target.value});
    return desenharRevisao(); }
  if (e.target.id === 'lote-grupo' && e.target.value) {
    let g = e.target.value === '__limpar__' ? '' : e.target.value;
    if (g === '__novo__') {
      const nome = (prompt('Nome do novo grupo:') || '').trim();
      if (!nome) { e.target.value = ''; return; }
      E.grupos = (await api('/api/grupo', {method:'POST', headers:{'Content-Type':'application/json'},
                                           body: JSON.stringify({nome})})).grupos;
      g = nome;
    }
    await enviar('POST', '/api/organizar', {ids:[...E.selecao], grupo: g});
    return desenharRevisao(); }
  /* numa thread já aberta, mexer em prioridade ou grupo grava na hora: é
     organização do dono, não gera mensagem nem trabalho para o agente */
  if ((e.target.id === 'jn-pri' || e.target.id === 'jn-grupo')
      && E.thread && !E.thread.novo && e.target.value !== '__novo__') {
    await enviar('PATCH', '/api/thread/' + E.thread.id, lerOrgJanela());
    E.thread = E.eventos.find(x => x.id === E.thread.id) || E.thread;
    desenharRevisao(); return; }

  const sg = e.target.closest('.sel-grupo');
  if (!sg || sg.value !== '__novo__') return;
  const nome = (prompt('Nome do novo grupo:') || '').trim();
  if (!nome) { sg.value = ''; return; }
  api('/api/grupo', {method:'POST', headers:{'Content-Type':'application/json'},
                     body: JSON.stringify({nome})})
    .then(r => { E.grupos = r.grupos;
      sg.innerHTML = `<option value="">sem grupo</option>` +
        E.grupos.map(g => `<option value="${esc(g)}" ${g===nome?'selected':''}>${esc(g)}</option>`).join('') +
        `<option value="__novo__">+ criar novo grupo…</option>`;
      sg.value = nome;
      /* Trocar o `value` por código NÃO dispara "change". O `change` do
         #jn-grupo é quem faz o PATCH, e ele já voltou aqui por causa do
         `__novo__` — então, na conversa aberta, o grupo novo aparecia
         selecionado e a conversa nunca entrava nele. Pior: grupo é derivado
         das revisões, então um grupo sem nenhuma some ao recarregar.
         Nos formulários de revisão nova isso não acontece, porque lá o valor
         só é lido na hora de salvar. */
      if (sg.id === 'jn-grupo' && E.thread && !E.thread.novo)
        return enviar('PATCH', '/api/thread/' + E.thread.id, lerOrgJanela()).then(() => {
          E.thread = E.eventos.find(x => x.id === E.thread.id) || E.thread;
          desenharRevisao(); });
    });
});
document.addEventListener('keydown', e => {
  const digitando = ['TEXTAREA','INPUT'].includes(document.activeElement?.tagName);
  if (e.key === 'Escape' && !$('#janela').hidden) {
    if (E.escolhendo) { E.escolhendo = null; return desenharJanela(); }
    return fecharJanela();
  }
  if (e.key === 'Escape' && !$('#lupa').hidden) fecharLupa();
  if (!$('#janela').hidden) return;   // digitando na conversa: nenhum atalho de tecla
  if (!$('#lupa').hidden && !digitando) {
    if (e.key === 'ArrowLeft')  { e.preventDefault(); return irItem(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); return irItem(1); }
  }
  if (digitando) return;
  if (e.key === '/') { e.preventDefault(); $('#busca').focus(); }
  if (e.key === 's' || e.key === 'S') ladoVisivel(document.body.classList.contains('sem-lado'));
  if (e.key === 'r' || e.key === 'R') trocarModo();
});
let tRev;
document.addEventListener('input', e => {
  if (e.target.id !== 'busca-rev') return;
  E.fRev.busca = e.target.value;
  clearTimeout(tRev);
  tRev = setTimeout(() => {
    const foco = document.activeElement === e.target;
    const pos = e.target.selectionStart;
    desenharRevisao();
    // mesmo motivo do `preventScroll` em atualizarJanela: o redesenho não pode
    // mover a página por causa de quem recupera o foco
    if (foco) { const n = $('#busca-rev'); n.focus({preventScroll: true}); n.setSelectionRange(pos, pos); }
  }, 200);
});
$('#busca').addEventListener('input', e => { clearTimeout(tBusca); tBusca = setTimeout(() => buscar(e.target.value), 220); });

/* ---------------------------------------------------------- ações de revisão */
async function abrirForm(bt){
  const barra = bt.closest('.rev-barra');
  const caixa = barra.querySelector('.rev-form');
  const tipo = bt.dataset.novo;
  let valor = '';
  if (tipo === 'sugestao') {
    const s = await api(`/api/secao?doc=${encodeURIComponent(barra.dataset.doc)}&id=${encodeURIComponent(barra.dataset.sid)}`);
    valor = s.markdown;
  }
  caixa.dataset.tipo = tipo; caixa.dataset.editando = '';
  caixa.innerHTML = formulario(tipo, valor,
    tipo === 'sugestao' ? 'reescreva o markdown desta seção — vira uma sugestão, não altera o .md'
                        : 'sua ' + (ROTULO[tipo] || tipo));
  caixa.hidden = false;
  caixa.querySelector('textarea').focus();
}
function abrirFormAncorado(bt){
  const bloco = bt.closest('.ancoravel');
  const sec = bt.closest('.sec');
  const barra = sec.querySelector('.rev-barra');
  const caixa = barra.querySelector('.rev-form');
  caixa.dataset.tipo = 'nota'; caixa.dataset.editando = '';
  caixa.dataset.ancora = normaliza(bloco.dataset.txt);
  caixa.innerHTML = `<div class="form-rev">
      <div class="form-rot">anotação ancorada em:</div>
      ${blocoAncora(bloco.dataset.txt, null).replace('responde a','trecho')}
      <div class="tipo-lin">tipo:
        ${[['nota','nota'],['resposta','resposta'],['decisao','decisão'],['duvida','dúvida']].map(([t,r],i) =>
          `<button class="bt-ver ${i===0?'on':''}" data-tipo="${t}">${r}</button>`).join('')}</div>
      <textarea class="form-txt" spellcheck="false"></textarea>
      ${seletorOrg('media','')}
      <div class="form-bts">
        <button class="bt-rev primario" data-form="salvar">salvar rascunho</button>
        <button class="bt-rev" data-form="fechar">cancelar</button></div></div>`;
  caixa.hidden = false;
  caixa.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    caixa.querySelectorAll('[data-tipo]').forEach(x => x.classList.remove('on'));
    b.classList.add('on'); caixa.dataset.tipo = b.dataset.tipo; });
  caixa.querySelector('textarea').focus();
  bloco.scrollIntoView({block:'center'});
}

async function acaoForm(bt){
  const caixa = bt.closest('.rev-form') || bt.closest('.rev-editor');
  if (bt.dataset.form === 'fechar') { caixa.hidden = true; caixa.innerHTML = ''; return; }
  const txt = caixa.querySelector('textarea').value;
  if (!txt.trim()) { alert('Escreva alguma coisa antes de salvar.'); return; }
  const editando = caixa.dataset.editando;
  if (editando) {
    const e = E.eventos.find(x => x.id === editando);
    await enviar('PATCH', '/api/evento/' + editando,
                 e.tipo === 'sugestao' ? {texto_sugerido: txt} : {texto: txt});
  } else {
    const barra = caixa.closest('.rev-barra');
    const tipo = caixa.dataset.tipo;
    await enviar('POST', '/api/evento', {
      tipo, documento: barra.dataset.doc, section_id: barra.dataset.sid,
      texto: tipo === 'sugestao' ? 'sugestão de reescrita desta seção' : txt,
      texto_sugerido: tipo === 'sugestao' ? txt : null,
      ancora_texto: caixa.dataset.ancora || null, ...lerOrg(caixa)});
  }
  return redesenhar();
}
async function acaoEvento(bt){
  const art = bt.closest('.rev');
  const id = art.dataset.ev;
  const e = E.eventos.find(x => x.id === id);
  const acao = bt.dataset.evAcao;
  if (acao === 'enviar') {
    if (!confirm('Enviar esta revisão para a fila do Claude?\n\nEla continua em Revisões, mas passa a ser trabalho dele.')) return;
    await enviar('POST', '/api/enviar', {ids: [id]});
    return abrirDoc(E.doc.nome, null, true);
  }
  if (acao === 'cancelar') {
    if (!confirm('Cancelar esta revisão? Ela sai da lista, mas fica guardada no histórico.')) return;
    await enviar('PATCH', '/api/evento/' + id, {estado: 'cancelado'});
    return abrirDoc(E.doc.nome, null, true);
  }
  if (acao === 'editar') {
    const cx = art.querySelector('.rev-editor');
    cx.dataset.editando = id;
    cx.innerHTML = formulario(e.tipo, textoEditavel(e), 'corrigindo a sua revisão', true);
    cx.hidden = false; cx.querySelector('textarea').focus(); return;
  }
  if (acao === 'diff') {
    const d = art.querySelector('.diff');
    const sec = E.doc.secoes.find(s => s.id === e.section_id);
    d.hidden = !d.hidden;
    if (!d.hidden) d.innerHTML = desenharDiff(e.conteudo_base || sec?.markdown || '', e.texto_sugerido || '');
    return;
  }
  if (acao === 'ver-base') {
    const sec = E.doc.secoes.find(s => s.id === e.section_id);
    const d = art.querySelector('.rev-editor');
    d.hidden = !d.hidden;
    d.innerHTML = d.hidden ? '' : `<div class="form-rot">oficial de então × oficial de agora</div>` +
      desenharDiff(e.conteudo_base || '(não guardei o texto da época — esta revisão veio do HTML antigo)',
                   sec?.markdown || '');
    return;
  }
}
async function salvarGaleria(campos){
  const i = E.galeria.itens.find(x => x.id === E.itemAberto);
  if (!i) return;
  /* O que está digitado na observação e ainda NÃO foi salvo. A ficha é
     redesenhada no fim desta função, e o textarea nasce de novo com o texto
     GRAVADO — então, sem guardar isto, escrever uma observação e clicar numa
     nota antes de salvar apagava o que foi escrito, sem aviso. Mesma armadilha
     que a janela de conversa já tratava. */
  const digitado = $('#coment-galeria')?.value;
  const r = revItem(i.id);
  if (r) await enviar('PATCH', '/api/evento/' + r.id, campos);
  else   await enviar('POST', '/api/evento', {
           tipo: 'nota_galeria', texto: campos.texto || '',
           nota: campos.nota ?? null, veredito: campos.veredito ?? null,
           alvo_galeria: {id: i.id, arquivo: i.arquivo, nome: i.nome}});
  /* a grade primeiro, a ficha depois: desenhar a ficha antes deixava nela o
     selo e a contagem de antes da avaliação que acabou de ser gravada */
  if (E.aba === 'galeria') desenharGaleria(true);
  abrirItem(i.id);
  const cx = $('#coment-galeria');
  if (cx && digitado != null && digitado !== cx.value) cx.value = digitado;
}


/* ---- atualização ao vivo da tela inteira, não só da janela de conversa ----
   O mesmo laço de 5 s que já checa a versão. Redesenhar custa pouco; o cuidado
   é não destruir trabalho em andamento nem a posição de leitura. */
function editandoAlgo(){
  return $$('.rev-editor, .rev-form').some(c => !c.hidden && c.querySelector('textarea'));
}
/* ---- ancorar a leitura ----
   Guardar o `scrollTop` não basta. Quando o Claude responde num cartão ACIMA
   do que se está lendo, aquele cartão cresce, e o de baixo desce junto —
   o scrollTop é o mesmo, a leitura é que escorregou. Então a âncora é um
   elemento: o primeiro cartão visível e a distância dele até o topo da área.
   Depois de redesenhar, o mesmo cartão volta para a mesma distância. */
function ancorarLeitura(){
  const area = $('#principal');
  const alto = area.getBoundingClientRect().top;
  for (const el of area.querySelectorAll('.ev-lista, .sec')) {
    const r = el.getBoundingClientRect();
    if (r.bottom > alto + 4) {                      // o primeiro que ainda aparece
      const chave = el.dataset.evId || el.dataset.sid;
      if (chave) return {chave, dist: r.top - alto, topo: area.scrollTop};
    }
  }
  return {chave: null, topo: area.scrollTop};
}
function restaurarLeitura(a){
  const area = $('#principal');
  if (a.chave) {
    const el = area.querySelector(`[data-ev-id="${CSS.escape(a.chave)}"], [data-sid="${CSS.escape(a.chave)}"]`);
    if (el) {
      const alto = area.getBoundingClientRect().top;
      area.scrollTop += (el.getBoundingClientRect().top - alto) - a.dist;
      return;
    }
  }
  area.scrollTop = a.topo;   // o cartão sumiu (filtro, arquivada): resta o que dava
}
async function atualizarVista(){
  if (E.thread && !E.thread.novo && !E.thread.grupos) return atualizarJanela();
  const ancora = ancorarLeitura();
  /* Os dados chegam SEMPRE. Antes, ter texto sendo digitado fazia esta função
     voltar sem recarregar nada — e como quem chama já tinha dado a versão por
     vista, a resposta do Claude entrava sem notificação e sem nunca mais ter
     outra chance. Recarregar não atrapalha a digitação: quem apagaria o texto
     é o redesenho, e é só ele que espera. */
  await recarregarEventos();
  if (editandoAlgo()) return;
  if (E.aba === 'revisao')      desenharRevisao();
  else if (E.aba === 'docs' && E.doc) { await abrirDoc(E.doc.nome, null, true); restaurarLeitura(ancora); return; }
  else if (E.aba === 'galeria') desenharGaleria(true);
  else if (E.aba === 'tarefas') await desenharTarefas();
  restaurarLeitura(ancora);
}

/* ---- notificação pelo navegador ----
   O dunst saiu: ele desenhava no Xephyr onde o app roda, não na sessão gráfica
   do dono, e ele nunca viu nenhuma. A página avisa melhor porque é a mesma
   que ele já deixou aberta. */
/* O que conta como "o Claude falou". `processado_em` só vale quando quem
   processou foi o agente: o dono encerrando um assunto grava o mesmo campo, e
   isso fazia o Painel notificá-lo da própria ação como se fosse resposta. */
const falouClaude = e => e.processado_em && ehAgente(e.processado_por);
function marcaClaude(){
  let ultima = '';
  for (const e of E.eventos) {
    for (const m of (e.mensagens || []))
      if (ehAgente(m.autor) && m.enviado_em > ultima) ultima = m.enviado_em;
    if (falouClaude(e) && e.processado_em > ultima) ultima = e.processado_em;
  }
  return ultima;
}
function quemRespondeu(desde){
  for (const e of E.eventos) {
    for (const m of (e.mensagens || []))
      if (ehAgente(m.autor) && m.enviado_em > desde) return e;
    if (falouClaude(e) && e.processado_em > desde) return e;
  }
  return null;
}
/* Não avisa do que ele já está vendo chegar: com a conversa aberta E a aba do
   Painel em primeiro plano, escrevendo ou não, o texto aparece na tela sozinho
   — avisar seria avisar de algo que ele está lendo naquele instante.

   A condição é conjunta de propósito. Conversa aberta com a aba ao fundo, ou
   com a janela do navegador atrás de outra, ele NÃO está vendo — e é
   exatamente aí que o aviso serve. Na dúvida o aviso vai: deixar de avisar
   quem não estava olhando custa uma resposta perdida; avisar quem estava
   olhando custa um pop-up a mais. */
function jaEstaVendo(ev){
  if (!ev) return false;
  const aberta = E.thread && !E.thread.novo && !E.thread.grupos && E.thread.id === ev.id;
  return !!aberta && document.visibilityState === 'visible' && document.hasFocus();
}
function avisarNavegador(ev){
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const hora = new Date().toTimeString().slice(0, 5);
    const n = new Notification(`Claude respondeu · ${hora}`, {
      body: ev ? (ev.rotulo_conversa || ev.id) : 'há novidade no Painel',
      tag: 'painel-claude', renotify: true});
    n.onclick = () => { window.focus(); if (ev) abrirThread(ev.id); n.close(); };
  } catch {}
}
function botaoNotificacao(){
  const el = $('#btnotif');
  if (!el) return;
  if (!('Notification' in window)) { el.hidden = true; return; }
  const p = Notification.permission;
  el.hidden = p === 'granted';            // permitido: some, não tem o que dizer
  if (p === 'denied') {
    /* bloqueado some sem explicação seria pior: ele clicaria em nada e acharia
       que o Painel está quebrado */
    el.textContent = 'avisos bloqueados';
    el.title = 'o navegador bloqueou as notificações deste site; libere no cadeado da barra de endereço';
    el.classList.add('bloqueado');
  } else {
    el.textContent = 'ativar avisos';
    el.title = 'deixar o navegador avisar quando o Claude responder';
    el.classList.remove('bloqueado');
  }
}
async function pedirNotificacao(){
  if (!('Notification' in window)) return;
  await Notification.requestPermission();
  botaoNotificacao();
  if (Notification.permission === 'granted')
    new Notification('Painel de Controle', {body: 'pronto — eu te aviso quando o Claude responder'});
}

/* ---------------------------------------------------------- vigia */
async function vigiar(){
  /* o Claude está do outro lado? Sem este aviso dá para escrever na thread e
     esperar resposta de uma sessão que já morreu. */
  try {
    const v = await api('/api/vigia');
    E.ouvindo = !!v.ouvindo;
    const dica = v.ouvindo ? `o vigia respondeu há ${v.ha_segundos}s`
      : 'nenhum vigia de pé: o que você enviar fica na fila até o Claude voltar';
    for (const el of [$('#vigia'), ...$$('.jn-ouvindo')]) {
      if (!el) continue;
      el.classList.toggle(el.id === 'vigia' ? 'ouvindo' : 'sim', !!v.ouvindo);
      el.textContent = v.ouvindo ? 'Claude ouvindo' : 'Claude não está ouvindo';
      el.title = dica;
    }
  } catch {}
  try {
    const r = await api('/api/versao');
    const v = r.versao;
    if (!E.versaoApp) E.versaoApp = r.app;
    else if (r.app !== E.versaoApp) { $('#btrecarregar').hidden = false; }
    const s = $('#estadoservidor');
    if (E.versao && v !== E.versao) { s.className = 'mudou'; s.title = 'algo mudou no servidor — recarregue'; }
    else if (!E.versao) { E.versao = v; s.className = ''; s.title = 'servidor no ar'; }
    /* controle próprio: o ponto de "mudou" é sobre os documentos e fica aceso
       até o dono recarregar; a conversa aberta se resolve sozinha */
    if (E.versaoThread && v !== E.versaoThread) {
      const antes = E.marcaClaude;
      await atualizarVista();
      const agora = marcaClaude();
      if (antes && agora > antes) {
        const quem = quemRespondeu(antes);
        if (!jaEstaVendo(quem)) avisarNavegador(quem);
      }
      E.marcaClaude = agora;
      /* a versão só é dada por vista DEPOIS de tudo ter dado certo: se a
         atualização falhar no meio, a próxima volta do laço tenta de novo em
         vez de engolir a novidade para sempre */
      E.versaoThread = v;
    } else if (!E.versaoThread) { E.versaoThread = v; E.marcaClaude = marcaClaude(); }
  } catch { $('#estadoservidor').className = 'caiu'; $('#estadoservidor').title = 'servidor fora do ar'; }
}

(async () => {
  const par = new URLSearchParams(location.search);
  ladoVisivel(lembra('painel_lado','1') !== '0');
  E.modo = lembra('painel_modo','ver'); aplicarModo();
  Object.assign(CFG, await api('/api/config'));   // antes de qualquer desenho
  E.indice = await api('/api/indice');
  E.ocultos = (await api('/api/ocultos'))?.itens || [];
  E.versao = E.indice.versao;
  await recarregarEventos();
  desenharLado();
  if (par.get('thread')) {
    /* aba só da conversa: a mesma janela, sem a página em volta. Continua
       dando para responder e enviar daqui — é o mesmo código. */
    E.solo = true; document.body.classList.add('thread-solo');
    abrirThread(par.get('thread'));
    botaoNotificacao(); E.marcaClaude = marcaClaude();
    vigiar(); setInterval(vigiar, 5000);
    return;
  }
  if (par.get('item')) {
    E.modo = 'rev'; aplicarModo();
    await trocarAba('galeria'); abrirItem(par.get('item'));
  } else if (par.get('doc')) {
    E.modo = 'rev'; aplicarModo();
    await abrirDoc(par.get('doc'), par.get('sec') || null);
  } else {
    await abrirDoc(E.indice.documentos.find(d => d.nome === 'PENDENCIAS.md')?.nome || E.indice.documentos[0].nome);
  }
  botaoNotificacao(); E.marcaClaude = marcaClaude();
  vigiar(); setInterval(vigiar, 5000);
})();
