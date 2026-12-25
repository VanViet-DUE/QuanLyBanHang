import type {
  AddBatchInput,
  AuthUser,
  CreateInvoiceInput,
  CreateProductInput,
  CreateReturnInput,
  Invoice,
  Product,
  UpdateBatchInput,
  UpdateProductInput,
} from '../../shared/types.js';

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface DbRepository {
  readonly mode: 'neon' | 'local';
  init(): Promise<void>;
  findUserByUsername(username: string): Promise<StoredUser | null>;
  findUserById(id: number): Promise<StoredUser | null>;
  updateUserPassword(id: number, newPasswordHash: string): Promise<void>;
  listProducts(search?: string): Promise<Product[]>;
  getProductById(id: number): Promise<Product | null>;
  getProductByBarcode(barcode: string): Promise<Product | null>;
  createProduct(input: CreateProductInput): Promise<Product>;
  updateProduct(id: number, input: UpdateProductInput): Promise<Product>;
  deleteProduct(id: number): Promise<void>;
  addBatch(productId: number, input: AddBatchInput): Promise<Product>;
  updateBatch(batchId: number, input: UpdateBatchInput): Promise<Product>;
  listInvoices(search?: string): Promise<Invoice[]>;
  getInvoiceById(id: number): Promise<Invoice | null>;
  createInvoice(input: CreateInvoiceInput): Promise<Invoice>;
  createReturn(invoiceId: number, input: CreateReturnInput): Promise<Invoice>;
  seedDemoDataIfEmpty(): Promise<boolean>;
}
