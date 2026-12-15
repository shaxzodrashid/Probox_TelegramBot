import type { SapService } from '../sap/sap-hana.service';
import type { Contract, Installment } from '../interfaces/contract.interface';
import type { IPurchaseInstallment } from '../interfaces/purchase.interface';
import {
  getDocumentTotalByCurrency,
  getInstallmentDisplayCurrency,
  normalizeCurrencyCode,
  parseNumericAmount,
} from '../utils/currency-conversion.util';
import { logger } from '../utils/logger';

export interface SapLookupIdentifiers {
  cardCode?: string;
  jshshir?: string;
}

async function loadInstallments(sap: SapService, identifiers: SapLookupIdentifiers) {
  const jshshir = identifiers.jshshir?.trim();
  const fallback = identifiers.cardCode?.trim();
  if (jshshir) {
    try {
      const partners = await sap.getBusinessPartnerByJshshir(jshshir);
      const code = partners[0]?.CardCode?.trim();
      if (code) return await sap.getBPpurchasesByCardCode(code);
    } catch (error) {
      if (!fallback) throw error;
      logger.warn('[SAP] Identity lookup failed, falling back to CardCode', error);
    }
  }
  return fallback ? sap.getBPpurchasesByCardCode(fallback) : [];
}

type Purchase<S extends string> = Omit<Contract, 'itemName' | 'installments'> & {
  itemsPairs: string;
  installments: Array<Installment & { status: S }>;
};

// Both views use the same document totals, currency rules and SAP fallback.
// The contract keeps SAP's installment status, the payment view calculates it.
export async function getPurchases<S extends string>(
  sap: SapService,
  identifiers: SapLookupIdentifiers,
  status: (row: IPurchaseInstallment, total: number, paid: number) => S,
) {
  const purchases = new Map<number, Purchase<S>>();
  for (const row of await loadInstallments(sap, identifiers)) {
    const source = normalizeCurrencyCode(row.DocCur);
    const currency = normalizeCurrencyCode(row.TotalCurrency || source);
    const amount = getDocumentTotalByCurrency(currency, row.DocTotal, row.DocTotalFC, row.Total);
    let purchase = purchases.get(row.DocEntry);
    if (!purchase) {
      purchase = {
        id: String(row.DocEntry),
        itemsPairs: row.itemsPairs,
        contractNumber: String(row.DocNum).trim(),
        purchaseDate: row.DocDate,
        dueDate: row.DocDueDate,
        totalAmount: amount,
        totalPaid: parseNumericAmount(row.TotalPaid),
        totalPaidCurrency: normalizeCurrencyCode(row.TotalPaidCurrency || currency),
        cardName: row.CardName,
        currency,
        sourceCurrency: source,
        displayCurrency: currency,
        docTotal: row.DocTotal,
        docTotalFC: row.DocTotalFC,
        installments: [],
      };
      purchases.set(row.DocEntry, purchase);
    }
    const total = parseNumericAmount(row.InstTotal);
    const paid = parseNumericAmount(row.InstPaidToDate ?? row.InstPaidSys);
    purchase.installments.push({
      id: row.InstlmntID,
      dueDate: row.InstDueDate,
      total,
      paid,
      currency: normalizeCurrencyCode(
        row.InstCurrency || getInstallmentDisplayCurrency(source, total, amount),
      ),
      status: status(row, total, paid),
    });
  }
  return Array.from(purchases.values()).sort((a, b) => Number(b.id) - Number(a.id));
}
