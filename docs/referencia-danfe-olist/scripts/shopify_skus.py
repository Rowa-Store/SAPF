#!/usr/bin/env python3
"""
Gera os filtros de busca por SKU para consultar o Shopify em lotes.

Uso:
    python shopify_skus.py nota1.json [nota2.json ...] [--lote 60] [-o consultas.json]

Para cada item, inclui todas as formas candidatas do SKU (com e sem espaço,
com a continuação da linha de baixo do PDF), porque é o Shopify que decide
qual é a certa.

Saída: lista de strings para a variável $q da query:

    query PrecosPorSku($q: String!) {
      productVariants(first: 250, query: $q) {
        nodes { sku price barcode product { title } }
        pageInfo { hasNextPage endCursor }
      }
    }
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from montar_planilha import candidatos_sku  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("notas", nargs="+")
    ap.add_argument("--lote", type=int, default=60)
    ap.add_argument("-o", "--saida")
    a = ap.parse_args()
    cands = []
    for n in a.notas:
        for it in json.loads(Path(n).read_text(encoding="utf-8"))["itens"]:
            for c in candidatos_sku(it):
                if c not in cands and "'" not in c:
                    cands.append(c)
    lotes = [cands[i:i + a.lote] for i in range(0, len(cands), a.lote)]
    filtros = [" OR ".join(f"sku:'{c}'" for c in l) for l in lotes]
    out = json.dumps(filtros, ensure_ascii=False, indent=1)
    if a.saida:
        Path(a.saida).write_text(out, encoding="utf-8")
    print(f"{len(cands)} SKUs candidatos em {len(filtros)} consulta(s)" + (f" -> {a.saida}" if a.saida else ""))
    if not a.saida:
        print(out)


if __name__ == "__main__":
    main()
