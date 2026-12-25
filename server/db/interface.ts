import type {
  AddBatchInput,
  CreateInvoiceInput,
  CreateProductInput,
  CreateReturnInput,
  Invoice,
  Product,
  UpdateProductInput,
} from '../../shared/types.js';

export interface DbRepository {
  readonly mode: 'neon' | 'local';
  init(): Promise<void>;
  listProducts(search?: string): Promise<Product[]>;
  getProductById(id: number): Promise<Product | null>;
  getProductByBarcode(barcode: string): Promise<Product | null>;
  createProduct(input: CreateProductInput): Promise<Product>;
  updateProduct(id: number, input: UpdateProductInput): Promise<Product>;
  deleteProduct(id: number): Promise<void>;
  addBatch(productId: number, input: AddBatchInput): Promise<Product>;
  listInvoices(search?: string): Promise<Invoice[]>;
  getInvoiceById(id: number): Promise<Invoice | null>;
  createInvoice(input: CreateInvoiceInput): Promise<Invoice>;
  createReturn(invoiceId: number, input: CreateReturnInput): Promise<Invoice>;
  seedDemoDataIfEmpty(): Promise<boolean>;
}
