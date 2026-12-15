import { SapService } from '../sap/sap-hana.service';
import { HanaService } from '../sap/hana.service';
import { formatItemsList } from '../utils/formatting/items-formatter.util';
import type { Contract } from '../interfaces/contract.interface';
import { getPurchases, SapLookupIdentifiers } from './purchases';

export class ContractService {
  private static readonly sapService = new SapService(new HanaService());

  static async getContractsByCardCode(cardCode: string): Promise<Contract[]> {
    return this.getContractsByIdentifiers({ cardCode });
  }

  static async getContractsByIdentifiers(ids: SapLookupIdentifiers): Promise<Contract[]> {
    const purchases = await getPurchases(this.sapService, ids, (row) => row.InstStatus);
    return purchases.map(({ itemsPairs, ...document }) => ({
      ...document,
      itemName: formatItemsList(itemsPairs),
    }));
  }

  /**
   * Paginates an array of contracts.
   */
  static paginateContracts(contracts: Contract[], page: number, pageSize: number = 10) {
    const totalItems = contracts.length;
    const totalPages = Math.ceil(totalItems / pageSize) || 1;
    const currentPage = Math.max(1, Math.min(page, totalPages));
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    const items = contracts.slice(startIndex, endIndex);

    return {
      items,
      currentPage,
      totalPages,
      totalItems,
      hasNextPage: currentPage < totalPages,
      hasPrevPage: currentPage > 1,
    };
  }
}
