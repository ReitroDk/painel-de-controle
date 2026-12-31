#!/usr/bin/env python3
"""Monta dados/galeria.json e as miniaturas que o Painel serve.

Varre a pasta de mídia (PAINEL_OUT), acha imagens e vídeos, gera uma miniatura
para cada um e escreve o índice. Roda de novo quando quiser: miniatura que já
existe e está atualizada não é refeita.

  python3 indexar_galeria.py [pasta]

A pasta é opcional; sem ela vale PAINEL_OUT (veja local.conf.exemplo).

COMO O ÍNDICE SAI DO CAMINHO DOS ARQUIVOS
Para `retratos/2026/praia/ana.jpg`, contando a partir da raiz da varredura:
  grupo     = retratos    o primeiro nível, o corte mais largo
  categoria = praia       a pasta onde o arquivo está
  colecao   = ana         o nome do arquivo, sem extensão
A coleção é o que junta o mesmo assunto espalhado em pastas diferentes: abrir um
item mostra os outros da mesma coleção. Se isso não fizer sentido para a sua
pasta, ignore — os três são só filtros, e a galeria funciona sem nenhum deles.

METADADOS EXTRA
Um `<nome do arquivo>.json` ao lado do arquivo (ou um `metadados.json` na pasta,
com o nome do arquivo como chave) entra em `params` e aparece na ficha do item,
chave a chave. O Painel não interpreta nada disso: mostra como veio.

DEPENDÊNCIAS
Pillow para as miniaturas de imagem, ffmpeg/ffprobe para as de vídeo. Faltando
qualquer um, os itens entram no índice sem miniatura em vez de o script parar.
"""
import os, re, sys, json, time, subprocess, hashlib

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
from config import OUT, DADOS

RAIZ   = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.abspath(OUT)
if os.path.commonpath([RAIZ, os.path.abspath(OUT)]) != os.path.abspath(OUT):
    sys.exit(f"a pasta a indexar precisa estar dentro de PAINEL_OUT.\n"
             f"  PAINEL_OUT: {os.path.abspath(OUT)}\n"
             f"  pedida:     {RAIZ}\n"
             f"O Painel serve a mídia a partir de PAINEL_OUT; fora dela, todo\n"
             f"item do índice apontaria para um arquivo que ele não alcança.")
THUMBS = os.path.join(DADOS, "thumbs")
ALVO   = os.path.join(DADOS, "galeria.json")

IMAGENS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif"}
VIDEOS  = {".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v"}
LADO    = 400          # lado maior da miniatura

try:
    from PIL import Image
except ImportError:
    Image = None

def tem(prog):
    from shutil import which
    return which(prog) is not None

def ident(rel):
    """o id vem do caminho: reindexar não embaralha as avaliações já feitas,
    que são guardadas por id. Mover o arquivo, sim — aí é outro item."""
    return hashlib.sha1(rel.encode("utf-8")).hexdigest()[:16]

def thumb_imagem(src, dst):
    if not Image: return False
    try:
        with Image.open(src) as im:
            im.draft("RGB", (LADO * 2, LADO * 2))     # JPEG abre menor, e mais rápido
            im = im.convert("RGB")
            im.thumbnail((LADO, LADO))
            im.save(dst, "JPEG", quality=82)
        return True
    except Exception as e:
        print(f"  miniatura falhou: {os.path.basename(src)} ({e})")
        return False

def thumb_video(src, dst):
    if not tem("ffmpeg"): return False
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-ss", "1", "-i", src,
             "-frames:v", "1", "-vf", f"scale={LADO}:-2", dst],
            check=True, timeout=60)
        return os.path.exists(dst)
    except Exception:
        return False

def medidas(caminho, tipo):
    """largura, altura e duração — o que der, sem travar se a ferramenta faltar"""
    if tipo == "imagem" and Image:
        try:
            with Image.open(caminho) as im: return im.width, im.height, None
        except Exception: return None, None, None
    if tipo == "video" and tem("ffprobe"):
        try:
            saida = subprocess.run(
                ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                 "stream=width,height:format=duration", "-of", "json", caminho],
                capture_output=True, text=True, timeout=30).stdout
            d = json.loads(saida)
            fluxo = (d.get("streams") or [{}])[0]
            dur = (d.get("format") or {}).get("duration")
            return fluxo.get("width"), fluxo.get("height"), (float(dur) if dur else None)
        except Exception: return None, None, None
    return None, None, None

def extras(caminho):
    """os metadados soltos que houver ao lado do arquivo"""
    fora = {}
    pasta, nome = os.path.split(caminho)
    comum = os.path.join(pasta, "metadados.json")
    if os.path.exists(comum):
        try: fora.update((json.load(open(comum, encoding="utf-8")) or {}).get(nome) or {})
        except Exception: pass
    proprio = os.path.splitext(caminho)[0] + ".json"
    if os.path.exists(proprio):
        try: fora.update(json.load(open(proprio, encoding="utf-8")) or {})
        except Exception: pass
    return fora if isinstance(fora, dict) else {}

def main():
    if not os.path.isdir(RAIZ):
        sys.exit(f"não existe a pasta de mídia: {RAIZ}\n"
                 f"aponte PAINEL_OUT no local.conf, ou passe a pasta como argumento.")
    os.makedirs(THUMBS, exist_ok=True)
    itens, usadas = [], set()
    for pasta, dirs, arquivos in os.walk(RAIZ):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for nome in sorted(arquivos):
            ext = os.path.splitext(nome)[1].lower()
            tipo = "imagem" if ext in IMAGENS else "video" if ext in VIDEOS else None
            if not tipo: continue
            caminho = os.path.join(pasta, nome)
            rel = os.path.relpath(caminho, os.path.abspath(OUT))   # vira a URL /midia/<rel>
            partes = os.path.relpath(caminho, RAIZ).split(os.sep)[:-1]
            i = ident(rel)
            mini = f"{i}.jpg"
            destino = os.path.join(THUMBS, mini)
            st = os.stat(caminho)
            # só refaz a miniatura se o arquivo mudou depois dela
            if not os.path.exists(destino) or os.path.getmtime(destino) < st.st_mtime:
                ok = thumb_imagem(caminho, destino) if tipo == "imagem" else thumb_video(caminho, destino)
            else:
                ok = True
            # a de antes continua servindo se a geração de agora não deu certo
            if not ok and os.path.exists(destino): ok = True
            if ok: usadas.add(mini)
            w, h, dur = medidas(caminho, tipo)
            itens.append({
                "id": i, "tipo": tipo,
                "nome": os.path.splitext(nome)[0],
                "arquivo": rel.replace(os.sep, "/"),
                "caminho_real": caminho,
                "bytes": st.st_size, "mtime": int(st.st_mtime),
                "miniatura": mini if ok else None,
                "grupo": partes[0] if partes else None,
                "categoria": partes[-1] if partes else None,
                "colecao": os.path.splitext(nome)[0],
                "largura": w, "altura": h, "duracao": dur,
                "params": extras(caminho),
            })

    # Indexar uma SUBPASTA não pode jogar fora o resto do índice. O argumento
    # lê-se como "reindexe esta parte", então os itens de fora da parte varrida
    # são preservados como estavam, e só os de dentro são substituídos.
    if os.path.abspath(RAIZ) != os.path.abspath(OUT):
        try:
            antigos = (json.load(open(ALVO, encoding="utf-8")) or {}).get("itens") or []
        except Exception:
            antigos = []
        dentro = os.path.relpath(RAIZ, os.path.abspath(OUT)).replace(os.sep, "/") + "/"
        novos = {x["id"] for x in itens}
        for x in antigos:
            arq = (x.get("arquivo") or "")
            if not arq.startswith(dentro) and x.get("id") not in novos:
                itens.append(x)
                if x.get("miniatura"): usadas.add(x["miniatura"])
        itens.sort(key=lambda x: x.get("arquivo") or "")

    # Miniatura de arquivo que sumiu não precisa ocupar disco. Mas o critério é
    # "não existe mais um item com esse id", NUNCA "a geração falhou agora":
    # sem Pillow, toda geração de imagem falha, e apagar por falha destruiria de
    # uma vez as miniaturas boas de todas as execuções anteriores.
    esperadas = {f"{x['id']}.jpg" for x in itens}
    orfas = 0
    for f in os.listdir(THUMBS):
        if f.endswith(".jpg") and f not in esperadas:
            os.remove(os.path.join(THUMBS, f)); orfas += 1

    os.makedirs(DADOS, exist_ok=True)
    tmp = ALVO + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"gerado_em": time.strftime("%Y-%m-%dT%H:%M:%S"),
                   "raiz": RAIZ, "itens": itens}, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, ALVO)

    img = sum(1 for x in itens if x["tipo"] == "imagem")
    com = sum(1 for x in itens if x["miniatura"])
    print(f"{len(itens)} itens  ({img} imagens, {len(itens)-img} vídeos) · {com} miniaturas"
          + (f" · {orfas} órfãs removidas" if orfas else ""))
    if not Image:
        print("  (sem Pillow: nenhuma miniatura de imagem — pip install Pillow)")
    if not tem("ffmpeg") and len(itens) - img:
        print("  (sem ffmpeg: nenhuma miniatura de vídeo)")

if __name__ == "__main__":
    main()
