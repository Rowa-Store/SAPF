// Entrada de rota da importação de produtos para franquias (NF-e → planilha da Olist).

import AbasAtacado from '@/components/ui/AbasAtacado';
import ImportacaoProdutos from '@/features/importacaoProdutos/components/ImportacaoProdutos';

export default function Page() {
  return (
    <>
      <AbasAtacado />
      <ImportacaoProdutos />
    </>
  );
}
