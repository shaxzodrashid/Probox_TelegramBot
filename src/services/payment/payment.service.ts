import { SapService } from '../../sap/sap-hana.service';
import { HanaService } from '../../sap/hana.service';
import { PaymentContract, PaymentItem } from '../../interfaces/payment.interface';
import { getPurchases, SapLookupIdentifiers } from '../purchases';

export class PaymentService {
  private static readonly sapService = new SapService(new HanaService());

  /**
   * Parses the itemsPairs string from SAP into an array of PaymentItem
   * Format: "CODE1::Name1::Price1||CODE2::Name2::Price2"
   * Handles both ":: " and ": :" separator formats
   */
  private static parseItemsPairs(itemsPairs: string): PaymentItem[] {
    if (!itemsPairs) return [];

    // Normalize: convert ": :" to "::" to handle both formats
    const normalized = itemsPairs.replace(/: :/g, '::');

    const pairs = normalized.split('||');
    return pairs
      .map((pair) => {
        const parts = pair.split('::');
        return {
          code: parts[0]?.trim() || '',
          name: parts[1]?.trim() || parts[0]?.trim() || '',
          price: parseFloat(parts[2]) || 0,
        };
      })
      .filter((item) => item.name);
  }

  /**
   * Finds the most expensive item from the items list
   */
  private static getMostExpensiveItem(items: PaymentItem[]): string {
    if (items.length === 0) return '';

    const mostExpensive = items.reduce((prev, current) =>
      prev.price > current.price ? prev : current,
    );

    return mostExpensive.name;
  }

  static async getPaymentsByCardCode(cardCode: string): Promise<PaymentContract[]> {
    return this.getPaymentsByIdentifiers({ cardCode });
  }

  static async getPaymentsByIdentifiers(ids: SapLookupIdentifiers): Promise<PaymentContract[]> {
    const purchases = await getPurchases(this.sapService, ids, (row, total, paid) => {
      if (paid >= total) return 'paid';
      if (paid > 0) return 'incomplete';
      return new Date(row.InstDueDate) <= new Date() ? 'overdue' : 'future';
    });

    return purchases.map(({ itemsPairs, purchaseDate, totalAmount, ...document }) => {
      const allItems = this.parseItemsPairs(itemsPairs);
      document.installments.sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate));
      return {
        ...document,
        mainItemName: this.getMostExpensiveItem(allItems),
        allItems,
        docDate: purchaseDate,
        total: totalAmount,
      };
    });
  }
}
