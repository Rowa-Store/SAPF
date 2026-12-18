#!/usr/bin/env python3
"""
Monta a planilha de importação da Olist (64 colunas, .xls) a partir de uma ou
mais notas extraídas com extrair_nfe.py.

Uso:
    python montar_planilha.py \
        --nota nf022181.json=54.54 --nota nf022081.json=50 \
        --shopify shopify.tsv \
        [--existentes export_olist.xls ...] \
        [--gtin] [--modelo assets/modelo_olist.xls] \
        --saida produtos_FRANQUIA_olist.xls --relatorio relatorio.md

--nota      arquivo JSON da nota + "=" + desconto em % (o desconto CONFIRMADO pelo Yago).
            Um desconto só vale para a nota inteira: nf.json=54.54
            Desconto por categoria: nf.json=vestuario:54.54,acessorios:50
--categoria força a categoria de um item ou modelo: --categoria "Bolsa Rowa Daily=acessorios"
            (aceita SKU do filho, SKU do pai ou nome do modelo; pode repetir)
--saida     nome base da planilha. Sai uma planilha por categoria encontrada:
            <base>_vestuario.xls e/ou <base>_acessorios.xls
--shopify   TSV com colunas sku<TAB>preco<TAB>codigo_barras (cabeçalho opcional).
            Sem ele, o preço vem do cálculo pelo desconto e todo item vai para revisão.
--existentes  planilha(s) .xls exportadas da conta Olist da franquia (ou planilhas
            já importadas antes). Serve para reaproveitar o SKU do pai e para achar
            SKUs já cadastrados com espaço (erro "Variações iguais para o mesmo pai").
--gtin      preenche GTIN/EAN com o código de barras do Shopify.
"""
import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, OrderedDict, defaultdict
from pathlib import Path

AQUI = Path(__file__).resolve().parent
MODELO_PADRAO = AQUI.parent / "assets" / "modelo_olist.xls"

# Famílias em que o espaço faz parte do SKU de verdade (ver contexto, armadilha 1)
PREFIXOS_COM_ESPACO = ["4FSS23TFSHM376"]

RE_TAM = re.compile(
    r"^(PP|P|M|G|GG|XG|XGG|EG|EGG|EXG|XP|XS|S|L|XL|XXL|G[1-5]|U|UN|UNICO|TU|\d{2}|\d{2}/\d{2}|"
    r"(PP|P|M|G|GG|XG|XL|S|L)/(PP|P|M|G|GG|XG|XL|S|L))$",
    re.I,
)
STOP = {"de", "da", "do", "das", "dos", "com", "para"}
CATEGORIAS_PADRAO = AQUI.parent / "references" / "categorias.json"
CATS = ("vestuario", "acessorios")
NOME_CAT = {"vestuario": "Vestuário", "acessorios": "Acessórios"}


# ----------------------------------------------------------------- util ---
def sem_acento(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def norm(s):
    return re.sub(r"\s+", " ", sem_acento(str(s)).lower()).strip()


def chave_modelo(nome):
    pal = [p for p in re.findall(r"[a-z0-9]+", norm(nome)) if p not in STOP]
    return " ".join(sorted(pal))


def slug_sku(nome):
    s = sem_acento(nome).upper()
    s = re.sub(r"[^A-Z0-9]+", "-", s).strip("-")
    return s


def fmt_ncm(n):
    d = re.sub(r"\D", "", str(n or ""))
    return f"{d[:4]}.{d[4:6]}.{d[6:8]}" if len(d) == 8 else str(n or "")


def lcp(strs):
    if not strs:
        return ""
    a, b = min(strs), max(strs)
    i = 0
    while i < len(a) and i < len(b) and a[i] == b[i]:
        i += 1
    return a[:i]


def brl(v, casas=2):
    return f"{v:,.{casas}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def moda(vals):
    vals = [v for v in vals if v not in (None, "")]
    return Counter(vals).most_common(1)[0][0] if vals else None


# --------------------------------------------------------------- entradas -
def ler_shopify(path):
    """sku -> {'preco': float, 'barcode': str}. Aceita TSV, CSV (;) ou JSON."""
    if not path:
        return {}
    p = Path(path)
    txt = p.read_text(encoding="utf-8")
    out = {}
    if p.suffix.lower() == ".json":
        d = json.loads(txt)
        for k, v in d.items():
            if isinstance(v, dict):
                out[k] = {"preco": float(v.get("preco") or v.get("price") or 0) or None,
                          "barcode": str(v.get("barcode") or v.get("codigo_barras") or "")}
            else:
                out[k] = {"preco": float(v), "barcode": ""}
        return out
    sep = "\t" if "\t" in txt else ";"
    for ln in txt.splitlines():
        if not ln.strip():
            continue
        cols = ln.split(sep)
        if cols[0].strip().lower() in ("sku", "código", "codigo"):
            continue
        sku = cols[0].strip("\r\n")  # NÃO tira espaço interno
        sku = sku.strip()
        preco = cols[1].strip().replace(",", ".") if len(cols) > 1 else ""
        try:
            preco = float(preco) if preco else None
        except ValueError:
            preco = None
        out[sku] = {"preco": preco, "barcode": cols[2].strip() if len(cols) > 2 else ""}
    return out


def ler_existentes(paths):
    """Lê planilhas no formato Olist. Retorna (sku->pai, set de skus)."""
    if not paths:
        return {}, set(), {}
    import xlrd
    pai_de, skus, pai_por_modelo = {}, set(), {}
    for path in paths:
        sh = xlrd.open_workbook(path).sheet_by_index(0)
        hdr = [str(h).strip() for h in sh.row_values(0)]
        ix = {h: i for i, h in enumerate(hdr)}
        isku, ipai = ix.get("Código (SKU)"), ix.get("Código do pai")
        itipo, idesc = ix.get("Tipo do produto"), ix.get("Descrição")
        if isku is None:
            print(f"AVISO: {path} não tem coluna 'Código (SKU)'", file=sys.stderr)
            continue
        for r in range(1, sh.nrows):
            row = sh.row_values(r)
            sku = str(row[isku]).strip()
            if not sku:
                continue
            skus.add(sku)
            if ipai is not None and str(row[ipai]).strip():
                pai_de[sku] = str(row[ipai]).strip()
            if itipo is not None and idesc is not None and str(row[itipo]).strip() == "V":
                pai_por_modelo[chave_modelo(str(row[idesc]))] = sku
    return pai_de, skus, pai_por_modelo


# -------------------------------------------------------------- categoria --
def carregar_categorias(path):
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    out = {}
    for c in CATS:
        out[c] = {"palavras": {norm(w) for w in d[c]["palavras"]},
                  "ncm": [re.sub(r"\D", "", x) for x in d[c]["ncm_prefixos"]]}
    return out


def norm_cat(c):
    c = norm(c).replace("ó", "o")
    if c.startswith("aces"):
        return "acessorios"
    if c.startswith("vest") or c.startswith("roup"):
        return "vestuario"
    raise ValueError(f"categoria desconhecida: {c} (use vestuario ou acessorios)")


def classificar(modelo, ncm, regras):
    """Retorna (categoria, motivo)."""
    pal = re.findall(r"[a-z0-9\-]+", norm(modelo))
    if pal:
        for c in CATS:
            if pal[0] in regras[c]["palavras"]:
                return c, "nome"
    for c in CATS:
        if any(p in regras[c]["palavras"] for p in pal[1:]):
            return c, "nome (palavra do meio)"
    d = re.sub(r"\D", "", str(ncm or ""))
    # prefixo mais longo vence (ex.: 6115 meias = acessório, antes de 61 = vestuário)
    melhor = max(((len(px), c) for c in CATS for px in regras[c]["ncm"] if d.startswith(px)), default=None)
    if melhor:
        return melhor[1], "NCM"
    return "vestuario", "indefinido"


# ------------------------------------------------------------ SKU / desc --
def candidatos_sku(it):
    bruto = it.get("sku_bruto") or it["sku"]
    cont = (it.get("continuacao_sku") or "").strip()
    junto = re.sub(r"\s+", "", bruto)
    cands = []
    for base in (junto, bruto.strip()):
        if cont:
            cands += [base + cont, base + " " + cont]
        cands.append(base)
    # família com espaço real
    for pre in PREFIXOS_COM_ESPACO:
        for c in list(cands):
            cj = c.replace(" ", "")
            if cj.startswith(pre) and len(cj) > len(pre):
                cands.insert(0, pre + " " + cj[len(pre):])
    vistos, out = set(), []
    for c in cands:
        if c and c not in vistos:
            vistos.add(c)
            out.append(c)
    return out


def resolver_sku(it, shopify):
    cands = candidatos_sku(it)
    if shopify:
        low = {k.lower(): k for k in shopify}
        for c in cands:
            if c in shopify:
                return c, True
            if c.lower() in low:
                return low[c.lower()], True
    # sem Shopify (ou não achado): regra padrão = SKU sem espaços + continuação
    cont = (it.get("continuacao_sku") or "").strip()
    padrao = re.sub(r"\s+", "", (it.get("sku_bruto") or it["sku"])) + cont
    for pre in PREFIXOS_COM_ESPACO:
        if padrao.startswith(pre) and len(padrao) > len(pre):
            padrao = pre + " " + padrao[len(pre):]
    return padrao, False


def limpar_descricao(desc):
    """'Macaquinho Nay - Azul Indigo - Azul Indigo - M' -> partes sem repetição.
    Retorna (descricao_limpa, modelo, cor, tamanho)."""
    partes = [p.strip() for p in re.split(r"\s+-\s+", desc) if p.strip()]
    if not partes:
        return desc, desc, "", ""
    tam = ""
    if len(partes) >= 2 and RE_TAM.match(sem_acento(partes[-1]).upper().replace(" ", "")):
        tam = partes.pop()
    modelo = partes[0]
    cores = []
    for c in partes[1:]:
        nc = norm(c)
        if any(nc == norm(x) or set(nc.split()) <= set(norm(x).split()) for x in cores):
            continue  # cor repetida ou contida na anterior
        cores.append(c)
    cor = " - ".join(cores)
    limpa = " - ".join([modelo] + cores + ([tam] if tam else []))
    return limpa, modelo, cor, tam


# ------------------------------------------------------------------ main --
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nota", action="append", required=True, help="nota.json=desconto%%")
    ap.add_argument("--shopify")
    ap.add_argument("--existentes", action="append")
    ap.add_argument("--gtin", action="store_true")
    ap.add_argument("--modelo", default=str(MODELO_PADRAO))
    ap.add_argument("--saida", required=True)
    ap.add_argument("--relatorio", required=True)
    ap.add_argument("--categoria", action="append", default=[])
    ap.add_argument("--regras-categoria", default=str(CATEGORIAS_PADRAO))
    ap.add_argument("--tolerancia", type=float, default=1.0, help="R$ de folga na conferência de preço")
    a = ap.parse_args()

    shopify = ler_shopify(a.shopify)
    pai_existente, skus_existentes, pai_por_modelo = ler_existentes(a.existentes)
    existentes_sem_espaco = defaultdict(list)
    for s in skus_existentes:
        existentes_sem_espaco[s.replace(" ", "")].append(s)

    notas = []
    for arg in a.nota:
        if "=" not in arg:
            sys.exit(f"--nota precisa do desconto: {arg}=54.54")
        arq, desc = arg.rsplit("=", 1)

        def pct(x):
            v = float(x.strip().replace(",", ".").replace("%", ""))
            return v / 100 if v >= 1 else v
        if ":" in desc:
            ds = {}
            for parte in re.split(r"[;,](?=\s*[A-Za-zÀ-ú])", desc):
                c, v = parte.split(":", 1)
                ds[norm_cat(c)] = pct(v)
            faltam = [c for c in CATS if c not in ds]
            if faltam:
                # categoria sem desconto informado: só é problema se aparecer na nota
                for c in faltam:
                    ds[c] = None
        else:
            v = pct(desc)
            ds = {c: v for c in CATS}
        nota = json.loads(Path(arq).read_text(encoding="utf-8"))
        nota["_descontos"] = ds
        notas.append(nota)

    regras = carregar_categorias(a.regras_categoria)
    forcar = {}
    for f in a.categoria:
        alvo, c = f.rsplit("=", 1)
        forcar[norm(alvo)] = norm_cat(c)

    rel = []          # linhas do relatório
    revisar = []      # (sku, motivo)
    corrigidos = []   # (bruto, final)

    # ---- notas duplicadas (ex.: Rowex 022.006 x 022.090)
    def assinatura(n):
        return (round(n.get("soma_itens") or 0, 2),
                tuple(sorted((re.sub(r"\s+", "", i["sku"]), i["quantidade"], i["valor_unitario"]) for i in n["itens"])))
    duplicadas = []
    for i in range(len(notas)):
        for j in range(i + 1, len(notas)):
            if assinatura(notas[i]) == assinatura(notas[j]):
                duplicadas.append((notas[i]["numero"], notas[j]["numero"]))

    # ---- consolida itens por SKU
    itens = OrderedDict()
    for n in notas:
        for it in n["itens"]:
            sku, achou = resolver_sku(it, shopify)
            bruto = it.get("sku_bruto") or it["sku"]
            if (it.get("continuacao_sku") or bruto.replace(" ", "") != sku.replace(" ", "")
                    or (bruto != sku and " " in bruto)):
                corrigidos.append((bruto + ((" + " + it["continuacao_sku"]) if it.get("continuacao_sku") else ""), sku, n["numero"]))
            limpa, modelo, cor, tam = limpar_descricao(it["descricao"])
            if norm(sku) in forcar or norm(modelo) in forcar:
                cat, motivo_cat = forcar.get(norm(sku)) or forcar[norm(modelo)], "forçada"
            else:
                cat, motivo_cat = classificar(modelo, it["ncm"], regras)
            d = n["_descontos"].get(cat)
            if d is None:
                sys.exit(f"NF {n['numero']}: o item {sku} ({modelo}) é de {NOME_CAT[cat]}, mas não foi "
                         f"informado desconto para essa categoria. Use =vestuario:X,acessorios:Y ou --categoria.")
            e = itens.get(sku)
            if e is None:
                e = itens[sku] = {
                    "sku": sku, "descricao": limpa, "modelo": modelo, "cor": cor, "tamanho": tam,
                    "ncm": it["ncm"], "origem": it.get("origem"), "unidade": "Un",
                    "qtd": 0.0, "custo_total": 0.0, "notas": [], "no_shopify": achou,
                    "precos_calc": [], "categoria": cat, "cat_motivo": motivo_cat,
                }
            e["qtd"] += it["quantidade"] or 0
            e["custo_total"] += (it["quantidade"] or 0) * (it["valor_unitario"] or 0)
            e["notas"].append(n["numero"])
            e["precos_calc"].append((n["numero"], it["valor_unitario"], d, it["valor_unitario"] / (1 - d)))
            if e["ncm"] != it["ncm"]:
                revisar.append((sku, f"NCM diferente entre notas ({e['ncm']} x {it['ncm']})"))

    # ---- preço de cada SKU
    for e in itens.values():
        e["custo"] = round(e["custo_total"] / e["qtd"], 2) if e["qtd"] else 0.0
        sh = shopify.get(e["sku"])
        e["barcode"] = (sh or {}).get("barcode", "")
        if sh and sh.get("preco"):
            e["preco"] = sh["preco"]
            for nf, vun, d, calc in e["precos_calc"]:
                if abs(calc - e["preco"]) > max(a.tolerancia, 0.01 * e["preco"]):
                    revisar.append((e["sku"], f"preço não bate na NF {nf}: custo {brl(vun)} ÷ {brl(1-d, 4)} = "
                                              f"{brl(calc)}, Shopify {brl(e['preco'])} (desconto real "
                                              f"{brl((1 - vun / e['preco']) * 100)}%)"))
        else:
            e["preco"] = round(e["precos_calc"][-1][3], 2)
            motivo = "SKU não encontrado no Shopify" if shopify else "sem consulta ao Shopify"
            revisar.append((e["sku"], f"{motivo}: preço calculado pelo desconto ({brl(e['preco'])})"))

    # ---- SKUs já cadastrados com espaço na conta (armadilha 2)
    conflitos = []
    for sku in list(itens):
        if sku in skus_existentes:
            continue
        olds = [s for s in existentes_sem_espaco.get(sku.replace(" ", ""), []) if s != sku]
        if olds:
            conflitos.append((itens.pop(sku), olds))

    # ---- agrupa por modelo
    grupos = OrderedDict()
    nomes = defaultdict(Counter)
    for e in itens.values():
        k = chave_modelo(e["modelo"])
        grupos.setdefault(k, []).append(e)
        nomes[k][e["modelo"]] += 1

    cat_grupo = {}
    for k, g in grupos.items():
        nome = nomes[k].most_common(1)[0][0]
        if norm(nome) in forcar:
            c, mot = forcar[norm(nome)], "forçada"
        else:
            cont = Counter(x["categoria"] for x in g)
            c = cont.most_common(1)[0][0]
            mot = Counter(x["cat_motivo"] for x in g if x["categoria"] == c).most_common(1)[0][0]
            if len(cont) > 1:
                revisar.append((nome, f"variações em categorias diferentes ({dict(cont)}); o modelo inteiro foi para "
                                      f"{NOME_CAT[c]}"))
        cat_grupo[k] = (c, mot)
        if mot in ("NCM", "indefinido"):
            revisar.append((nome, f"categoria {NOME_CAT[c]} definida pelo {'NCM' if mot == 'NCM' else 'padrão (nome e NCM não reconhecidos)'}"
                                  f": confirme ou use --categoria \"{nome}=acessorios|vestuario\""))

    todos_skus = {s: k for k, g in grupos.items() for s in (x["sku"] for x in g)}
    RE_TAM_SKU = re.compile(r"(?:[A-Z]{1,3}/[A-Z]{1,3}|/[A-Z]{1,3}|XGG|EGG|PP|GG|XG|EG|P|M|G|U)$", re.I)

    def prefixo(g):
        if len(g) == 1:
            s = g[0]["sku"]
            return RE_TAM_SKU.sub("", s) if g[0]["tamanho"] else s
        return lcp([x["sku"] for x in g])

    # prefixo candidato de cada modelo
    cand = {}
    for k, g in grupos.items():
        if len(g) == 1 and not g[0]["tamanho"] and k not in pai_por_modelo \
                and g[0]["sku"] not in pai_existente:
            continue  # produto simples
        cand[k] = prefixo(g).rstrip("-_ /")
    contagem = Counter(cand.values())
    pais_usados = set()

    def sku_pai(k, g):
        # 1) pai que já existe na conta da franquia
        ps = Counter(pai_existente[x["sku"]] for x in g if x["sku"] in pai_existente)
        if ps:
            return ps.most_common(1)[0][0], "existente"
        if k in pai_por_modelo:
            return pai_por_modelo[k], "existente (pelo nome)"
        nome = nomes[k].most_common(1)[0][0]
        p = cand[k]
        primeira = slug_sku(nome).split("-")[0]
        if len(p) >= 5 and p not in todos_skus:
            # 2) mesmo prefixo em mais de um modelo -> prefixo + primeira palavra do nome
            if contagem[p] > 1:
                q = f"{p}-{primeira}"
                if q not in pais_usados:
                    return q, "prefixo+nome"
            # 3) prefixo que contém o de outro modelo (ex.: G-S928225 x G-S9282) -> nome
            elif not any(kk != k and len(pp) >= 5 and p != pp and p.startswith(pp) for kk, pp in cand.items()) \
                    and p not in pais_usados:
                return p, "prefixo"
        # 4) nome do produto em maiúsculas
        p = slug_sku(nome)
        base, n = p, 2
        while p in pais_usados or p in todos_skus:
            p = f"{base}-{n}"
            n += 1
        return p, "nome"

    COLS_FIXAS = {"Situação": "Ativo", "Sob encomenda": "Não", "Controlar lotes": "Não",
                  "Permitir inclusão nas vendas": "Sim", "Unidade": "Un"}
    linhas = []

    def linha(sku, desc, ncm, origem, preco, custo, tipo, estoque=None, pai="", var="", gtin="", cat="vestuario"):
        r = dict(COLS_FIXAS)
        r["_cat"] = cat
        r.update({"Código (SKU)": sku, "Descrição": desc, "NCM (Classificação fiscal)": fmt_ncm(ncm),
                  "Origem": origem, "Preço": round(preco, 2), "Preço de custo": round(custo, 2),
                  "Tipo do produto": tipo})
        if estoque is not None:
            r["Estoque"] = estoque
        if pai:
            r["Código do pai"] = pai
        if var:
            r["Variações"] = var
        if gtin and a.gtin:
            r["GTIN/EAN"] = gtin
            r["GTIN/EAN tributável"] = gtin
        linhas.append(r)

    resumo_grupos = []
    for k, g in grupos.items():
        nome = nomes[k].most_common(1)[0][0]
        cat = cat_grupo[k][0]
        if len(nomes[k]) > 1:
            revisar.append((nome, "nomes diferentes juntados num pai só: " + " / ".join(nomes[k])))
        simples = (len(g) == 1 and not g[0]["tamanho"] and k not in pai_por_modelo
                   and g[0]["sku"] not in pai_existente)
        if simples:
            e = g[0]
            linha(e["sku"], e["descricao"], e["ncm"], e["origem"], e["preco"], e["custo"], "S",
                  estoque=e["qtd"], gtin=e["barcode"], cat=cat)
            resumo_grupos.append((nome, "(simples)", 1, e["qtd"], cat))
            continue
        psku, origem_pai = sku_pai(k, g)
        pais_usados.add(psku)
        ncm_pai = moda([x["ncm"] for x in g])
        if len({x["ncm"] for x in g}) > 1:
            revisar.append((psku, "NCM diferente entre as cores: " + ", ".join(sorted({fmt_ncm(x['ncm']) for x in g}))
                            + f" (pai ficou com {fmt_ncm(ncm_pai)})"))
        tq = sum(x["qtd"] for x in g)
        custo_pai = round(sum(x["custo"] * x["qtd"] for x in g) / tq, 2) if tq else 0
        linha(psku, nome, ncm_pai, moda([x["origem"] for x in g]), moda([x["preco"] for x in g]),
              custo_pai, "V", cat=cat)
        for e in g:
            partes = []
            if e["cor"]:
                partes.append(f"Cor:{e['cor']}")
            if e["tamanho"]:
                partes.append(f"Tamanho:{e['tamanho']}")
            if not partes:
                revisar.append((e["sku"], "não consegui separar cor/tamanho da descrição"))
                partes.append(f"Cor:{e['descricao']}")
            linha(e["sku"], e["descricao"], e["ncm"], e["origem"], e["preco"], e["custo"], "S",
                  estoque=e["qtd"], pai=psku, var="||".join(partes), gtin=e["barcode"], cat=cat)
        resumo_grupos.append((nome, f"{psku} ({origem_pai})", len(g), tq, cat))

    # ---- grava .xls
    import xlrd
    import xlwt
    hdr = [str(h) for h in xlrd.open_workbook(a.modelo).sheet_by_index(0).row_values(0)]
    if len(hdr) != 64:
        print(f"AVISO: modelo com {len(hdr)} colunas (esperado 64)", file=sys.stderr)
    base = Path(a.saida)
    stem = base.stem
    arquivos = {}
    for cat in CATS:
        sub = [r for r in linhas if r["_cat"] == cat]
        if not sub:
            continue
        destino = base.with_name(f"{stem}_{cat}.xls")
        wb = xlwt.Workbook(encoding="utf-8")
        ws = wb.add_sheet("Planilha 1")
        for c, h in enumerate(hdr):
            ws.write(0, c, h)
        for r, row in enumerate(sub, start=1):
            for c, h in enumerate(hdr):
                v = row.get(h)
                if v is None or v == "":
                    continue
                ws.write(r, c, v)
        wb.save(str(destino))
        arquivos[cat] = (destino, sub)

    # ---- relatório
    def desc_txt(ds):
        vs = {c: v for c, v in ds.items() if v is not None}
        if len(set(vs.values())) == 1:
            return f"{brl(next(iter(vs.values())) * 100)}%"
        return " / ".join(f"{NOME_CAT[c][:4]}. {brl(v * 100)}%" for c, v in vs.items())

    def resumo(sub):
        pc = sum(r.get("Estoque") or 0 for r in sub)
        ct = sum((r.get("Estoque") or 0) * r["Preço de custo"] for r in sub if r["Tipo do produto"] == "S")
        nv = sum(1 for r in sub if r["Tipo do produto"] == "V")
        return pc, ct, nv, len(sub) - nv

    pecas = sum(r.get("Estoque") or 0 for r in linhas)
    rel.append(f"# Relatório de importação: `{Path(a.saida).stem}`\n")
    rel.append("## Notas\n")
    rel.append("| NF | Fonte | Destinatário | Desconto | Itens | Peças | Soma itens | Total produtos | Confere |")
    rel.append("|---|---|---|---|---|---|---|---|---|")
    for n in notas:
        pc = sum(i["quantidade"] or 0 for i in n["itens"])
        tot = n.get("valor_total_produtos")
        ok = "—" if tot is None else ("sim" if abs(n["soma_itens"] - tot) <= 0.05 else "**NÃO**")
        tot_s = f"{brl(tot)}" if tot is not None else "não lido"
        rel.append(f"| {n['numero']} | {n['fonte']} | {n['destinatario'].get('nome') or n['destinatario'].get('cnpj')} "
                   f"| {desc_txt(n['_descontos'])} | {len(n['itens'])} | {pc:g} | {brl(n['soma_itens'])} | {tot_s} | {ok} |")
        for av in n.get("avisos", []):
            rel.append(f"\n> Aviso NF {n['numero']}: {av}")
    rel.append("\n## Planilhas geradas\n")
    rel.append("| Categoria | Arquivo | Linhas | Pais | Filhos/simples | Peças | Custo total |")
    rel.append("|---|---|---|---|---|---|---|")
    for cat, (destino, sub) in arquivos.items():
        pc, ct, nv, ns = resumo(sub)
        rel.append(f"| {NOME_CAT[cat]} | `{destino.name}` | {len(sub)} | {nv} | {ns} | {pc:g} | R$ {brl(ct)} |")
    if len(arquivos) == 1:
        so = next(iter(arquivos))
        rel.append(f"\nO lote só tem itens de {NOME_CAT[so]}, então saiu uma planilha só.")
    rel.append("")
    if duplicadas:
        rel.append("## ⚠️ Notas que parecem a mesma venda\n")
        for x, y in duplicadas:
            rel.append(f"- NF {x} e NF {y} têm os mesmos itens, quantidades e valores. Se forem a mesma venda, "
                       f"rode de novo sem uma delas, senão o estoque entra em dobro.")
        rel.append("")
    if conflitos:
        rel.append("## SKUs tirados da planilha: ajustar à mão na Olist\n")
        rel.append("A conta já tem esses produtos com o SKU errado (com espaço). Importar o SKU certo daria o erro "
                   "\"Variações iguais para o mesmo pai\". Lance o estoque na variação existente e corrija o código.\n")
        rel.append("| SKU correto | SKU na Olist | Produto | Categoria | Estoque | Custo | Preço |")
        rel.append("|---|---|---|---|---|---|---|")
        for e, olds in conflitos:
            rel.append(f"| {e['sku']} | {' / '.join(olds)} | {e['descricao']} | {NOME_CAT[e['categoria']]} | "
                       f"+{e['qtd']:g} | {brl(e['custo'])} | {brl(e['preco'])} |")
        rel.append("")
    if revisar:
        rel.append("## Itens para revisar\n")
        vistos = set()
        for sku, mot in revisar:
            if (sku, mot) in vistos:
                continue
            vistos.add((sku, mot))
            rel.append(f"- `{sku}`: {mot}")
        rel.append("")
    if corrigidos:
        rel.append("## SKUs corrigidos (quebra de linha / espaço da DANFE)\n")
        rel.append("| Como veio na nota | Como ficou | NF |")
        rel.append("|---|---|---|")
        for b, f, nf in corrigidos:
            if b != f:
                rel.append(f"| `{b}` | `{f}` | {nf} |")
        rel.append("")
    for cat in arquivos:
        rel.append(f"## Modelos: {NOME_CAT[cat]}\n")
        rel.append("| Modelo | SKU do pai (origem) | Variações | Peças | Categoria por |")
        rel.append("|---|---|---|---|---|")
        for nome, psku, nv, q, c in resumo_grupos:
            if c == cat:
                k = chave_modelo(nome)
                rel.append(f"| {nome} | {psku} | {nv} | {q:g} | {cat_grupo.get(k, ('', '?'))[1]} |")
        rel.append("")
    Path(a.relatorio).write_text("\n".join(rel) + "\n", encoding="utf-8")

    print(f"OK: {len(linhas)} linhas, {pecas:g} peças, {len(revisar)} avisos, {len(conflitos)} conflitos, "
          f"{len(duplicadas)} pares de notas duplicadas")
    for cat, (destino, sub) in arquivos.items():
        print(f"-> {NOME_CAT[cat]}: {destino} ({len(sub)} linhas)")
    print(f"-> {a.relatorio}")


if __name__ == "__main__":
    main()
