#!/usr/bin/env python3
"""
Extrai os itens de uma NF-e (XML ou PDF da DANFE) para JSON.

Uso:
    python extrair_nfe.py <arquivo.xml|arquivo.pdf> [-o saida.json]

Saída (JSON):
{
  "arquivo": "...", "fonte": "xml"|"pdf",
  "numero": "022.181", "serie": "1", "emissao": "...",
  "emitente": {"cnpj": "...", "nome": "..."},
  "destinatario": {"cnpj": "...", "nome": "..."},
  "valor_total_produtos": 12345.67 | null,
  "itens": [
    {"sku": "...", "sku_bruto": "...", "descricao": "...", "ncm": "62064000",
     "cst": "200", "origem": 2, "cfop": "5102", "unidade": "UN",
     "quantidade": 5.0, "valor_unitario": 135.93, "valor_total": 679.65,
     "continuacao_sku": "..."}   # só PDF: texto que caiu na linha de baixo
  ],
  "soma_itens": 12345.67,
  "avisos": ["..."]
}

O XML é sempre preferível: o PDF quebra códigos longos em duas linhas.
No PDF, o texto que continua na coluna CÓDIGO é guardado em
`continuacao_sku`; quem decide se ele faz parte do SKU é o montar_planilha.py,
conferindo com os SKUs do Shopify.
"""
import json
import re
import sys
import argparse
import xml.etree.ElementTree as ET
from pathlib import Path


def br_num(s):
    """'1.234,56' -> 1234.56 ; '5,0000' -> 5.0"""
    s = str(s).strip().replace(" ", "")
    if not s:
        return None
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def fmt_nf(n):
    n = re.sub(r"\D", "", str(n or ""))
    if not n:
        return ""
    n = n.zfill(6)[-9:]
    # 022181 -> 022.181
    return f"{n[:-3]}.{n[-3:]}" if len(n) > 3 else n


# ---------------------------------------------------------------- XML ----
def extrair_xml(path):
    tree = ET.parse(path)
    root = tree.getroot()
    # remove namespaces
    for el in root.iter():
        if "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    inf = root.find(".//infNFe")
    if inf is None:
        raise ValueError("XML sem infNFe: não parece uma NF-e")

    def t(node, path, default=""):
        x = node.find(path) if node is not None else None
        return x.text.strip() if x is not None and x.text else default

    ide = inf.find("ide")
    emit = inf.find("emit")
    dest = inf.find("dest")
    out = {
        "arquivo": str(path),
        "fonte": "xml",
        "numero": fmt_nf(t(ide, "nNF")),
        "serie": t(ide, "serie"),
        "emissao": t(ide, "dhEmi") or t(ide, "dEmi"),
        "emitente": {"cnpj": t(emit, "CNPJ"), "nome": t(emit, "xNome")},
        "destinatario": {"cnpj": t(dest, "CNPJ") or t(dest, "CPF"), "nome": t(dest, "xNome")},
        "valor_total_produtos": float(t(inf, "total/ICMSTot/vProd")) if t(inf, "total/ICMSTot/vProd") else None,
        "itens": [],
        "avisos": [],
    }
    for det in inf.findall("det"):
        prod = det.find("prod")
        icms = det.find("imposto/ICMS")
        orig, cst = "", ""
        if icms is not None and len(icms):
            g = icms[0]
            orig = t(g, "orig")
            cst = orig + (t(g, "CST") or t(g, "CSOSN"))
        sku = t(prod, "cProd")
        out["itens"].append({
            "sku": sku,
            "sku_bruto": sku,
            "descricao": t(prod, "xProd"),
            "ncm": t(prod, "NCM"),
            "cst": cst,
            "origem": int(orig) if orig.isdigit() else None,
            "cfop": t(prod, "CFOP"),
            "unidade": t(prod, "uCom"),
            "quantidade": float(t(prod, "qCom") or 0),
            "valor_unitario": float(t(prod, "vUnCom") or 0),
            "valor_total": float(t(prod, "vProd") or 0),
            "gtin": t(prod, "cEAN") if t(prod, "cEAN") not in ("", "SEM GTIN") else "",
        })
    return out


# ---------------------------------------------------------------- PDF ----
RE_NCM = re.compile(r"^\d{8}$")
RE_CST = re.compile(r"^\d{3,4}$")
RE_CFOP = re.compile(r"^\d{4}$|^\d\.\d{3}$")
RE_NUM = re.compile(r"^-?[\d\.]*\d,\d+$|^-?\d+$")
FIM_TABELA = ("DADOS ADICIONAIS", "INFORMAÇÕES COMPLEMENTARES", "INFORMACOES COMPLEMENTARES",
              "CÁLCULO DO ISSQN", "CALCULO DO ISSQN", "RESERVADO AO FISCO")


def _linhas(words, tol=2.5):
    """Agrupa palavras por linha (coordenada top)."""
    words = sorted(words, key=lambda w: (round(w["top"]), w["x0"]))
    linhas = []
    for w in words:
        if linhas and abs(linhas[-1]["top"] - w["top"]) <= tol:
            linhas[-1]["words"].append(w)
        else:
            linhas.append({"top": w["top"], "words": [w]})
    for l in linhas:
        l["words"].sort(key=lambda w: w["x0"])
        l["texto"] = " ".join(w["text"] for w in l["words"])
    return linhas


def _achar_cabecalho(linhas):
    """Acha a linha do cabeçalho da tabela de produtos e devolve limites de colunas."""
    for i, l in enumerate(linhas):
        up = l["texto"].upper()
        if "NCM" in up and ("DESCRI" in up) and ("CÓD" in up or "COD" in up):
            xs = {}
            for w in l["words"]:
                u = w["text"].upper()
                if u.startswith("CÓD") or u.startswith("COD"):
                    xs.setdefault("cod", w["x0"])
                elif u.startswith("DESCRI"):
                    xs.setdefault("desc", w["x0"])
                elif u.startswith("NCM"):
                    xs.setdefault("ncm", w["x0"])
            if {"cod", "desc", "ncm"} <= xs.keys():
                return i, xs
    return None, None


def _total_produtos_pdf(pdf):
    """Procura 'VALOR TOTAL DOS PRODUTOS' e o número logo abaixo dele."""
    page = pdf.pages[0]
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False)
    linhas = _linhas(words)
    for i, l in enumerate(linhas):
        up = l["texto"].upper()
        if "TOTAL DOS PRODUTOS" in up or "TOTAL PRODUTOS" in up:
            # x do rótulo
            lab = [w for w in l["words"] if w["text"].upper() in ("PRODUTOS", "PRODUTOS:")]
            x0 = lab[0]["x0"] if lab else l["words"][0]["x0"]
            for nxt in linhas[i + 1:i + 4]:
                cand = [w for w in nxt["words"] if RE_NUM.match(w["text"]) and "," in w["text"]
                        and w["x0"] >= x0 - 80 and w["x0"] <= x0 + 120]
                if cand:
                    return br_num(cand[0]["text"])
    return None


def extrair_pdf(path):
    import pdfplumber
    out = {"arquivo": str(path), "fonte": "pdf", "numero": "", "serie": "", "emissao": "",
           "emitente": {"cnpj": "", "nome": ""}, "destinatario": {"cnpj": "", "nome": ""},
           "valor_total_produtos": None, "itens": [], "avisos": []}
    with pdfplumber.open(path) as pdf:
        texto1 = pdf.pages[0].extract_text() or ""
        m = re.search(r"N[º°o\.]?\s*:?\s*(\d{3}\.\d{3}\.\d{3}|\d{3}\.\d{3}|\d{6,9})", texto1)
        if m:
            out["numero"] = fmt_nf(m.group(1))
        cnpjs = re.findall(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}", texto1)
        if cnpjs:
            out["emitente"]["cnpj"] = cnpjs[0]
            if len(cnpjs) > 1:
                out["destinatario"]["cnpj"] = cnpjs[1]
        out["valor_total_produtos"] = _total_produtos_pdf(pdf)

        atual = None
        for pno, page in enumerate(pdf.pages):
            linhas = _linhas(page.extract_words(keep_blank_chars=False))
            hi, xs = _achar_cabecalho(linhas)
            if hi is None:
                continue
            for l in linhas[hi + 1:]:
                up = l["texto"].upper()
                if any(f in up for f in FIM_TABELA):
                    break
                ws = l["words"]
                # item = linha com token de NCM (8 dígitos) na região da coluna NCM
                ncm_idx = next((k for k, w in enumerate(ws)
                                if RE_NCM.match(w["text"]) and w["x0"] >= xs["ncm"] - 15), None)
                cod_w = [w for w in ws if w["x0"] < xs["desc"] - 1]
                desc_w = [w for w in ws if xs["desc"] - 1 <= w["x0"] < xs["ncm"] - 15]
                if ncm_idx is not None:
                    resto = [w["text"] for w in ws[ncm_idx + 1:]]
                    # NCM CST CFOP UN QTD VUNIT VTOTAL ...
                    try:
                        cst, cfop, un = resto[0], resto[1], resto[2]
                        qtd, vun, vtot = br_num(resto[3]), br_num(resto[4]), br_num(resto[5])
                    except IndexError:
                        out["avisos"].append(f"pág {pno+1}: linha de item incompleta: {l['texto']}")
                        continue
                    sku = "".join(w["text"] for w in cod_w)  # sem espaços entre pedaços
                    sku_bruto = " ".join(w["text"] for w in cod_w)
                    atual = {
                        "sku": sku, "sku_bruto": sku_bruto,
                        "descricao": " ".join(w["text"] for w in desc_w),
                        "ncm": ws[ncm_idx]["text"], "cst": cst,
                        "origem": int(cst[0]) if cst[:1].isdigit() else None,
                        "cfop": cfop.replace(".", ""), "unidade": un,
                        "quantidade": qtd, "valor_unitario": vun, "valor_total": vtot,
                        "continuacao_sku": "", "pagina": pno + 1,
                    }
                    out["itens"].append(atual)
                elif atual is not None:
                    # linha de continuação: código e/ou descrição quebrados
                    if cod_w:
                        atual["continuacao_sku"] += "".join(w["text"] for w in cod_w)
                    if desc_w:
                        atual["descricao"] += " " + " ".join(w["text"] for w in desc_w)
            atual = None  # item não continua na página seguinte com segurança
    if not out["itens"]:
        out["avisos"].append("Nenhum item encontrado no PDF. Peça o XML da nota.")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("arquivo")
    ap.add_argument("-o", "--saida")
    a = ap.parse_args()
    p = Path(a.arquivo)
    if p.suffix.lower() == ".xml":
        d = extrair_xml(p)
    elif p.suffix.lower() == ".pdf":
        d = extrair_pdf(p)
    else:
        sys.exit("Formato não suportado (use .xml ou .pdf)")
    for it in d["itens"]:
        it["descricao"] = re.sub(r"\s+", " ", it["descricao"]).strip()
    d["soma_itens"] = round(sum((i["valor_total"] or 0) for i in d["itens"]), 2)
    if d["valor_total_produtos"] is None:
        d["avisos"].append("Não achei o 'valor total dos produtos' na nota: confira a soma manualmente.")
    elif abs(d["soma_itens"] - d["valor_total_produtos"]) > 0.05:
        d["avisos"].append(f"Soma dos itens ({d['soma_itens']:.2f}) diferente do total dos produtos "
                           f"({d['valor_total_produtos']:.2f}). Algum item pode não ter sido lido.")
    s = json.dumps(d, ensure_ascii=False, indent=2)
    if a.saida:
        Path(a.saida).write_text(s, encoding="utf-8")
        print(f"{len(d['itens'])} itens · soma {d['soma_itens']:.2f} · total NF {d['valor_total_produtos']} -> {a.saida}")
        for av in d["avisos"]:
            print("AVISO:", av)
    else:
        print(s)


if __name__ == "__main__":
    main()
