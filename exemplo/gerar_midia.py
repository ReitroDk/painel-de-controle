#!/usr/bin/env python3
"""Gera a mídia de exemplo da galeria — três imagens desenhadas por código.

Existe para a galeria ter o que mostrar num clone recém-feito sem o repositório
carregar foto de ninguém. Nada aqui vem de fora: são senoides, elipses e uma
espiral, desenhadas com Pillow.

  python3 exemplo/gerar_midia.py
"""
import os, math
from PIL import Image, ImageDraw

AQUI  = os.path.dirname(os.path.abspath(__file__))
FUNDO = (24, 26, 32)          # o mesmo fundo do tema escuro do Painel

def png(rel, desenhar, w=900, h=600):
    caminho = os.path.join(AQUI, "midia", rel)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    im = Image.new("RGB", (w, h), FUNDO)
    desenhar(ImageDraw.Draw(im), w, h)
    im.save(caminho)
    print(" ", os.path.relpath(caminho, os.path.dirname(AQUI)))

def ondas(d, w, h):
    for i in range(70):
        t = i / 69
        cor = (int(60 + 160*t), int(110 + 60*(1-t)), int(200 - 90*t))
        d.line([(x, h/2 + math.sin(x/70 + t*6.3) * (40 + 90*t)) for x in range(0, w, 6)],
               fill=cor, width=2)

def circulos(d, w, h):
    for gx in range(6):
        for gy in range(4):
            x, y = 60 + gx*135, 60 + gy*125
            lado = 40 + (gx*gy) % 60
            d.ellipse([x, y, x+lado, y+lado],
                      outline=(210 - gx*18, 120 + gy*25, 90 + gx*20), width=4)

def espiral(d, w, h):
    """três braços grossos, para a figura ainda se ler na miniatura de 400 px"""
    cx, cy = w/2, h/2
    for braco in range(3):
        pts = []
        for i in range(900):
            a = i*0.028 + braco * (2*math.pi/3)
            r = 14 + i*0.30
            pts.append((cx + math.cos(a)*r, cy + math.sin(a)*r*0.66))
        for i in range(len(pts)-1):
            t = i/len(pts)
            d.line([pts[i], pts[i+1]],
                   fill=(int(80+170*t), int(210-100*t), int(235-70*t)),
                   width=max(2, int(9 - 6*t)))

if __name__ == "__main__":
    png("formas/curvas/ondas.png", ondas)
    png("formas/repeticao/circulos.png", circulos)
    png("formas/curvas/espiral.png", espiral)
