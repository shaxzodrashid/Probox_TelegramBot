export interface Installment {
  id: number;
  dueDate: string;
  total: number;
  paid: number;
  currency: string;
  status: string;
}

export interface Contract {
  id: string;
  itemName: string;
  contractNumber: string;
  purchaseDate: string;
  dueDate: string;
  totalAmount: number;
  totalPaid: number;
  totalPaidCurrency: string;
  cardName: string;
  currency: string;
  sourceCurrency: string;
  displayCurrency: string;
  docTotal?: number;
  docTotalFC?: number;
  installments: Installment[];
}
