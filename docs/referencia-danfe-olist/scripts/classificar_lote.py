#!/usr/bin/env python3
"""
Mostra, antes de montar a planilha, quais categorias (vestuário / acessórios)
aparecem em cada nota e quais modelos não foram reconhecidos.

Uso:
    python classificar_lote.py nota1.json [nota2.json ...] [--categoria "Modelo=acessorios"]

Serve para perguntar ao usuário o desconto certo de cada categoria em cada
nota antes de rodar o montar_planilha.py.
"""
import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from montar_planilha import (CATEGORIAS_PADRAO, NOME_CAT, carregar_categorias, classificar,  # noqa: E402
                             limpar_descricao, norm, norm_cat, brl, chave_modelo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("notas", nargs="+")
    ap.add_argument("--categoria", action="append", default=[])
    ap.add_argument("--regras-categoria", default=str(CATEGORIAS_PADRAO))
    a = ap.parse_args()
    regras = carregar_categorias(a.regras_categoria)
    forcar = {norm(f.rsplit("=", 1)[0]): norm_cat(f.rsplit("=", 1)[1]) for f in a.categoria}
    duvidas = {}
    for arq in a.notas:
        n = json.loads(Path(arq).read_text(encoding="utf-8"))
        tot = defaultdict(lambda: [0, 0.0, set()])
        for it in n["itens"]:
            _, modelo, _, _ = limpar_descricao(it["descricao"])
            if norm(modelo) in forcar:
                cat, mot = forcar[norm(modelo)], "forçada"
            else:
                cat, mot = classificar(modelo, it["ncm"], regras)
            t = tot[cat]
            t[0] += it["quantidade"] or 0
            t[1] += it["valor_total"] or 0
            t[2].add(chave_modelo(modelo))
            if mot in ("NCM", "indefinido"):
                duvidas[modelo] = (NOME_CAT[cat], mot, it["ncm"])
        print(f"NF {n.get('numero') or arq}:")
        for cat, (pc, val, mods) in tot.items():
            print(f"  {NOME_CAT[cat]}: {len(mods)} modelos, {pc:g} peças, R$ {brl(val)}")
    if duvidas:
        print("\nModelos sem categoria certa (confirmar com o usuário):")
        for m, (c, mot, ncm) in duvidas.items():
            print(f"  - {m}: foi para {c} pelo {'NCM' if mot == 'NCM' else 'padrão'} (NCM {ncm})")


if __name__ == "__main__":
    main()
