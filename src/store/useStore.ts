import { create } from 'zustand';
import { cleanProductDescription, getEnrichedProductDescription } from '../constants';
import { safeStorage } from '../utils/storage';
import {
  mirrorBlueFocusConfigToLocalStorage,
  parseServerBlueFocusConfig,
  resolveFullBlueFocusConfig,
} from '../utils/blueFocusConfig';

import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import defaultCategoriesSeed from '../data/seed/categories_data.json';
import defaultProductsSeed from '../data/seed/products_data.json';

const CATALOG_CATEGORIES_CACHE_KEY = 'balbec_cached_categories_v4';
const CATALOG_PRODUCTS_CACHE_KEY = 'balbec_cached_products_v4';
const ORDERS_CACHE_KEY = 'balbec_cached_orders_v4';
const CUSTOMERS_CACHE_KEY = 'balbec_cached_customers_v4';

// Purge legacy caches once so old company data never resurfaces from browser storage
try {
  if (typeof window !== 'undefined' && localStorage.getItem('balbec_clean_slate_v2') !== 'done') {
    const keysToRemove = [
      'balbec_cached_categories_v1',
      'balbec_cached_categories_v2',
      'balbec_cached_categories_v3',
      'balbec_cached_products_v1',
      'balbec_cached_products_v2',
      'balbec_cached_products_v3',
      'balbec_cached_orders_v1',
      'balbec_cached_orders_v2',
      'balbec_cached_orders_v3',
      'balbec_tv_media',
      'balbec_tv_media_backup',
      'balbec_tv_selected_categories',
      'balbec_sync_logs',
      'bluefocus_start_carga_numero',
      'bluefocus_start_carga_sequencia',
      'bluefocus_start_produto_id',
    ];
    keysToRemove.forEach(k => {
      try { safeStorage.removeItem(k); } catch {}
      try { localStorage.removeItem(k); } catch {}
    });
    localStorage.setItem('balbec_clean_slate_v2', 'done');
  }
} catch {}

const getInitialCategories = (): Category[] => {
  try {
    const raw = safeStorage.getItem(CATALOG_CATEGORIES_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return Array.isArray(defaultCategoriesSeed) ? (defaultCategoriesSeed as unknown as Category[]) : [];
};

const saveCategoriesToStorage = (list: Category[]): void => {
  try {
    if (Array.isArray(list)) {
      safeStorage.setItem(CATALOG_CATEGORIES_CACHE_KEY, JSON.stringify(list));
    }
  } catch {}
};

const getInitialProducts = (): Product[] => {
  try {
    const raw = safeStorage.getItem(CATALOG_PRODUCTS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return Array.isArray(defaultProductsSeed) ? (defaultProductsSeed as unknown as Product[]) : [];
};

const saveProductsToStorage = (list: Product[]): void => {
  try {
    if (Array.isArray(list)) {
      safeStorage.setItem(CATALOG_PRODUCTS_CACHE_KEY, JSON.stringify(list));
    }
  } catch {}
};

const safeParseJsonArray = (val: any): any[] => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const getInitialOrders = (): Order[] => {
  try {
    const raw = safeStorage.getItem(ORDERS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((o: any) => ({
          ...o,
          items: safeParseJsonArray(o?.items)
        }));
      }
    }
  } catch {}
  return [];
};

const saveOrdersToStorage = (list: Order[]): void => {
  try {
    if (Array.isArray(list)) {
      safeStorage.setItem(ORDERS_CACHE_KEY, JSON.stringify(list));
    }
  } catch {}
};

const getInitialCustomers = (): Customer[] => {
  try {
    const raw = safeStorage.getItem(CUSTOMERS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
};

const saveCustomersToStorage = (list: Customer[]): void => {
  try {
    if (Array.isArray(list)) {
      safeStorage.setItem(CUSTOMERS_CACHE_KEY, JSON.stringify(list));
    }
  } catch {}
};

const DELETED_IDS_CACHE_KEY = 'balbec_deleted_ids_v1';

interface LocalDeletedRegistry {
  categories: Record<string, number>;
  products: Record<string, number>;
  orders: Record<string, number>;
  customers: Record<string, number>;
  ordersClearedAt?: number;
}

const getLocalDeletedRegistry = (): LocalDeletedRegistry => {
  try {
    const raw = safeStorage.getItem(DELETED_IDS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          categories: parsed.categories || {},
          products: parsed.products || {},
          orders: parsed.orders || {},
          customers: parsed.customers || {},
          ordersClearedAt: parsed.ordersClearedAt || 0,
        };
      }
    }
  } catch {}
  return { categories: {}, products: {}, orders: {}, customers: {}, ordersClearedAt: 0 };
};

const saveLocalDeletedRegistry = (reg: LocalDeletedRegistry): void => {
  try {
    safeStorage.setItem(DELETED_IDS_CACHE_KEY, JSON.stringify(reg));
  } catch {}
};

const markLocalItemDeleted = (collection: 'categories' | 'products' | 'orders' | 'customers', id: string): void => {
  if (!id) return;
  const reg = getLocalDeletedRegistry();
  reg[collection][String(id)] = Date.now();
  saveLocalDeletedRegistry(reg);
};

const unmarkLocalItemDeleted = (collection: 'categories' | 'products' | 'orders' | 'customers', id: string): void => {
  if (!id) return;
  const reg = getLocalDeletedRegistry();
  if (reg[collection] && reg[collection][String(id)]) {
    delete reg[collection][String(id)];
    saveLocalDeletedRegistry(reg);
  }
};

export interface Category {
  id: string;
  name: string;
  order: number;
  externalId?: string;
  isVisible?: boolean;
  availableForDelivery?: boolean;
  availableInStore?: boolean;
  availableForKiosk?: boolean;
  modality?: 'pronto' | 'congelado' | string;
  saleMode?: 'pack' | 'unit';
  defaultPackSize?: number;
  manualFields?: string[];
  updatedAt?: number;
}

export interface User {
  id: string | number;
  uid?: string;
  name: string;
  email: string;
  password?: string;
  role: 'master' | 'admin' | 'padrao' | 'operator';
}

export interface AuditLog {
  id: string;
  timestamp: number;
  type: string;
  title: string;
  description: string;
  userName: string;
  userEmail: string;
  role: string;
  details?: string;
}

export interface Product {
  id: string;
  categoryId: string;
  frozenCategoryId?: string | null;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  isActive: boolean;
  isAddon?: boolean;
  isFlavor?: boolean;
  addonIds?: string[];
  maxAddons?: number;
  flavorIds?: string[];
  externalId?: string;
  order?: number;
  allowFrozen?: boolean;
  minFrozenQuantity?: number;
  saleMode?: 'pack' | 'unit' | null;
  defaultPackSize?: number | null;
  availableForDelivery?: boolean;
  availableInStore?: boolean;
  availableForKiosk?: boolean;
  manualFields?: string[];
  updatedAt?: number;
}

export interface OrderItem {
  productId: string;
  externalId?: string;
  code?: string;
  quantity: number;
  price: number;
  name: string;
  description?: string;
  imageUrl?: string;
  isFrozen?: boolean;
  prepType?: string;
  prepLabel?: string;
  options?: any[];
  addons?: { productId: string; name: string; price: number; externalId?: string; code?: string; isFrozen?: boolean }[];
  flavor?: { productId: string; name: string; price: number; externalId?: string; code?: string };
}

export interface DiningTable {
  id: string;
  number: number;
  name: string;
  section?: string;
  capacity?: number;
  status: 'available' | 'occupied' | 'reserved';
  isActive: boolean;
  createdAt: number;
}

export interface Order {
  id: string;
  items: OrderItem[];
  total: number;
  status: 'pending' | 'preparing' | 'ready' | 'ready_for_delivery' | 'ready_for_pickup' | 'out_for_delivery' | 'completed' | 'cancelled';
  createdAt: number;
  updatedAt?: number;
  preparingAt?: number | null;
  readyAt?: number | null;
  deliveredAt?: number | null;
  type: 'kiosk' | 'delivery' | 'online' | 'dine_in';
  paymentMethod: string;
  paymentStatus?: 'pending' | 'approved' | 'rejected';
  paymentId?: string;
  customerName: string;
  customerPhone?: string;
  customerId?: string;
  customerEmail?: string;
  customerCpf?: string;
  deliveryType?: 'pickup' | 'delivery' | 'dine_in';
  tableNumber?: string | number;
  tableId?: string;
  deliveryAddress?: string;
  deliveryCep?: string;
  deliveryNeighborhood?: string;
  deliveryFee?: number;
  deliveryStatus?: 'pending' | 'ready' | 'in_transit' | 'delivered' | 'cancelled';
  driverId?: string | null;
  driverName?: string | null;
  driverVehicle?: string | null;
  driverPhone?: string | null;
  driverCoords?: { lat: number; lng: number; heading?: number; speed?: number; updatedAt: number } | null;
  customerCoords?: { lat: number; lng: number } | null;
  deliveryAcceptedAt?: number | null;
  deliveryCompletedAt?: number | null;
  scheduledTime?: string;
  scheduledDate?: string;
  scheduledDay?: string;
  scheduledPickupTime?: string;
  hasFrozenItems?: boolean;
  isFrozen?: boolean;
  paymentPlan?: 'integral' | 'parcial';
  paidAmount?: number;
  remainingAmount?: number;
  paymentSplits?: Array<{
    method: string;
    amount: number;
    isOnline?: boolean;
    paymentId?: string;
  }>;
  paymentConfirmedByOperator?: boolean | null;
  paymentConfirmedAt?: number | null;
  paymentConfirmedBy?: string | null;
  isPrinted?: boolean;
  printedAt?: number | null;
  autoPrinted90Min?: boolean;
  blueFocusExported?: boolean;
  blueFocusExportedAt?: number | null;
  blueFocusExportError?: string | null;
  pixReceiptUrl?: string;
  notes?: string;
  termPaymentSubCustomer?: string;
}

export interface TvMediaItem {
  id: string;
  title: string;
  type: 'video' | 'image' | 'youtube';
  url: string;
  durationSeconds?: number;
  order: number;
  showCaptions?: boolean;
  fitMode?: 'fit' | 'vertical_smartphone' | 'cover';
  isActive: boolean;
  createdAt?: string | Date;
}

export interface StoreInfo {
  name: string;
  themeColor: string;
  addButtonColor: string;
  iconColor: string;
  headerPhrase: string;
  logoUrl: string;
  address: string;
  hours: string;
  instagram: string;
  whatsapp: string;
  categoryTitleColor: string;
  deliveryEnabled: boolean;
  inStoreEnabled?: boolean;
  kioskEnabled?: boolean;
  requireQrCodeForOrdering?: boolean;
  isOpen: boolean;
  ntfyTopic?: string;
  ntfyEnabled?: boolean;
  tvTickerText?: string;
  tvMode?: 'fullscreen_media' | 'split_menu' | 'split_orders' | 'fullscreen_orders';
  tvSelectedCategories?: string[] | string;
  tvSoundEnabled?: boolean;
  tvShowClock?: boolean;
  tvShowCaptions?: boolean;
  isMaintenance?: boolean;
  maintenanceMessage?: string;
  weeklySchedule?: any; // DaySchedule[] or JSON string
  autoOpenClose?: boolean;
  forceOpen?: boolean;
  closedMessage?: string;
  aiAgentEnabled?: boolean;
  aiAgentName?: string;
  aiAgentTone?: string;
  aiAgentCustomPrompt?: string;
  aiAgentWhatsAppPhone?: string;
  aiAgentWhatsAppDefaultMessage?: string;
  aiAgentTrainingExamples?: string | AiTrainingExample[];
  aiAgentKnowledgeBase?: string;
  aiAgentForbiddenPhrases?: string;
  aiAgentCreativity?: number; // 0.2 to 0.9 (temperature)
  aiAgentAntiRepeat?: boolean;
  inStoreGpsValidation?: boolean;
  inStoreLatitude?: number;
  inStoreLongitude?: number;
  inStoreMaxRadiusMeters?: number;
  inStorePinValidation?: boolean;
  inStorePinCode?: string;
  preferredPrinterName?: string;
  printerCutMode?: 'partial' | 'full' | 'none';
  printerCopies?: number;
  totemPrinterCutMode?: 'partial' | 'full' | 'none';
  totemPrinterCopies?: number;
  totemPrinterBottomSpaceCm?: number;
  windowsPrinterCutMode?: 'partial' | 'full' | 'none';
  windowsPrinterCopies?: number;
  windowsPrinterBottomSpaceCm?: number;
  configuredPrinters?: PrinterItem[] | string;
  caixaPrinterName?: string;
  autoPrintOrdersOnCaixa?: boolean;
  printerConnectionType?: 'network' | 'windows' | 'usb';
  networkPrinterIp?: string;
  networkPrinterPort?: number;
  clientePrinterEnabled?: boolean;
  clientePrinterName?: string;
  balcaoPrinterEnabled?: boolean;
  balcaoPrinterName?: string;
  balcaoPrinterMode?: 'usb' | 'network';
  orderWindowEnabled?: boolean;
  orderWindowStart?: string;
  orderWindowEnd?: string;
  whatsappAutoSendEnabled?: boolean;
  mercadoPagoEnabled?: boolean;
  mercadoPagoAccessToken?: string;
  mercadoPagoPublicKey?: string;
  mercadoPagoPixKey?: string;
  deliveryEstimatedTimeMin?: number;
  deliveryEstimatedTimeMax?: number;
  onlinePaymentEnabled?: boolean;
  onlinePaymentOperator?: 'mercadopago' | 'stripe' | 'pagseguro';
  onlinePaymentPublicKey?: string;
  onlinePaymentSecretKey?: string;
  deliveryScheduleEnabled?: boolean;
  deliveryScheduleSlots?: string[] | string;
  scheduleIntervalMinutes?: number;
  scheduleStartTime?: string;
  scheduleEndTime?: string;
  scheduleSlotCapacities?: Record<string, number> | string;
  scheduleSlotItemCapacity?: number;
  schedulePrepTimeNormalMinutes?: number;
  schedulePrepTimeFrozenMinutes?: number;
  salgadoPrepFritoEnabled?: boolean;
  salgadoPrepAssadoEnabled?: boolean;
  salgadoPrepFritoCongeladoEnabled?: boolean;
  salgadoPrepAssadoCongeladoEnabled?: boolean;
  minOrderValue?: number;
  paymentConditionsEnabled?: boolean;
  showSystemIntroButton?: boolean;
  blueFocusExportConfig?: string;
}

export interface PrinterItem {
  id: string;
  name: string;
  model: string;
  isOrderPrinter: boolean;
  ip?: string;
  port?: number;
}

export interface AiTrainingExample {
  id: string;
  question: string;
  answer: string;
  active?: boolean;
}

export const DEFAULT_AI_TRAINING_EXAMPLES: AiTrainingExample[] = [
  {
    id: 'ex_1',
    question: 'Vocês aceitam encomendas de bolos ou tortas?',
    answer: 'Sim! Aceitamos encomendas personalizadas de bolos, tortas e cento de salgados com pelo menos 24 horas de antecedência. Você pode solicitar direto pelo nosso WhatsApp.',
    active: true,
  },
  {
    id: 'ex_2',
    question: 'Qual o melhor horário para pegar pão francês quentinho?',
    answer: 'Nossas principais fornadas saem fresquinhas pela manhã às 06:30 e à tarde às 16:30, mas temos fornadas contínuas ao longo de todo o dia!',
    active: true,
  },
  {
    id: 'ex_3',
    question: 'Quais as formas de pagamento aceitas?',
    answer: 'Aceitamos PIX instantâneo, Cartões de Crédito, Cartões de Débito e Dinheiro diretamente no balcão ou pagamento online.',
    active: true,
  },
  {
    id: 'ex_4',
    question: 'Como funciona a retirada dos pedidos?',
    answer: 'Você faz seu pedido aqui pelo cardápio digital, acompanha o status em tempo real e retira tudo quentinho diretamente no balcão da loja!',
    active: true,
  },
];

export interface AppInstall {
  id: string;
  platform: string;
  browser: string;
  deviceType: string;
  installedAt: number;
  userAgent?: string;
}

export interface Customer {
  id: string;
  externalId?: string;
  name: string;
  phone: string;
  email?: string;
  cpf?: string;
  password?: string;
  address?: string;
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  cep?: string;
  source?: string;
  totalOrders: number;
  totalSpent: number;
  lastOrderAt?: number | null;
  createdAt: number;
  tags?: string[] | string;
  notes?: string;
  defaultAddressId?: string;
  status?: 'pending' | 'approved' | 'rejected';
  minOrderValue?: number;
  monthlyGoal?: number;
  pagamentoAPrazo?: boolean;
  mustChangePassword?: boolean;
  passwordChangedAt?: number;
}

export interface CustomerAddress {
  id: string;
  customerId: string;
  alias: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  cep: string;
  reference?: string;
  isDefault: boolean;
  createdAt: number;
}

interface StoreState {
  categories: Category[];
  products: Product[];
  orders: Order[];
  tables: DiningTable[];
  customers: Customer[];
  users: User[];
  tvMediaList: TvMediaItem[];
  storeInfo: StoreInfo;
  appInstallsCount: number;
  appInstallsList: AppInstall[];
  ordersError: string | null;
  isOnline: boolean;
  isInitialized: boolean;
  auditLogs: AuditLog[];
  addAuditLog: (log: Omit<AuditLog, 'id' | 'timestamp'>) => void;
  clearAuditLogs: () => void;
  
  // Setters
  setCategories: (categories: Category[]) => void;
  setProducts: (products: Product[]) => void;
  setOrders: (orders: Order[]) => void;
  setTables: (tables: DiningTable[]) => void;
  setCustomers: (customers: Customer[]) => void;
  setOrdersError: (error: string | null) => void;
  setUsers: (users: User[]) => void;
  setTvMediaList: (list: TvMediaItem[]) => void;
  setStoreInfo: (info: StoreInfo) => void;
  setIsOnline: (isOnline: boolean) => void;
  setIsInitialized: (isInitialized: boolean) => void;
  
  // Cloud SQL Data Load
  fetchData: () => Promise<void>;
  fetchOrdersOnly: () => Promise<void>;
  fetchTables: () => Promise<void>;
  fetchCustomers: () => Promise<void>;
  fetchAppInstalls: () => Promise<void>;
  recordAppInstall: (data?: Partial<AppInstall>) => Promise<void>;

  // Tables / Mesas Actions
  addTable: (table: Omit<DiningTable, 'id' | 'createdAt'>) => Promise<DiningTable | null>;
  addTablesBatch: (tables: Array<Omit<DiningTable, 'id' | 'createdAt'>>) => Promise<void>;
  updateTable: (id: string, table: Partial<DiningTable>) => Promise<void>;
  deleteTable: (id: string) => Promise<void>;

  // Actions (Cloud SQL PostgreSQL API)
  addCategory: (category: Omit<Category, 'id'>) => Promise<void>;
  updateCategory: (id: string, category: Partial<Category>) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  
  addProduct: (product: Omit<Product, 'id'>) => Promise<void>;
  updateProduct: (id: string, product: Partial<Product>) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  cleanAllProductDescriptions: () => Promise<{ success: boolean; count?: number }>;

  // Customer / Leads Actions
  saveCustomer: (customerData: Partial<Customer>) => Promise<Customer | null>;
  updateCustomer: (id: string, customerData: Partial<Customer>) => Promise<Customer | null>;
  deleteCustomer: (id: string) => Promise<boolean>;
  syncCustomersFromOrders: () => Promise<void>;
  
  addUser: (user: Omit<User, 'id'>, id?: string | number) => Promise<void>;
  updateUser: (id: string | number, user: Partial<User>) => Promise<void>;
  deleteUser: (id: string | number) => Promise<void>;
  
  // Smart TV Media Actions
  addTvMedia: (item: Omit<TvMediaItem, 'id'>) => Promise<void>;
  updateTvMedia: (id: string, item: Partial<TvMediaItem>) => Promise<void>;
  deleteTvMedia: (id: string) => Promise<void>;

  placeOrder: (order: Omit<Order, 'id' | 'createdAt' | 'status'> & { status?: Order['status']; deliveryStatus?: Order['deliveryStatus'] }) => Promise<Order>;
  updateOrderStatus: (id: string, status: Order['status'], masterPassword?: string) => Promise<void>;
  confirmOrderPayment: (id: string, password: string, operatorName?: string, pixReceiptUrl?: string) => Promise<{ success: boolean; order?: Order; error?: string }>;
  markOrderPrinted: (id: string) => Promise<void>;
  appendItemsToOrder: (orderId: string, newItems: OrderItem[]) => Promise<{ success: boolean; order?: Order; error?: string }>;
  deleteOrder: (id: string, masterPassword: string) => Promise<void>;
  clearAllOrders: (masterPassword: string) => Promise<void>;
  
  updateStoreInfo: (info: Partial<StoreInfo>) => Promise<void>;
  exportOrderToBlueFocus: (order: Order, config?: any) => Promise<{ success: boolean; saleNumber?: string; order?: Order }>;
  
  currentNotification: { id: string; title: string; message: string; type: 'info' | 'success' | 'warning'; orderId?: string; badge?: string } | null;
  setCurrentNotification: (notif: { id: string; title: string; message: string; type: 'info' | 'success' | 'warning'; orderId?: string; badge?: string } | null) => void;
}

export const defaultStoreInfo: StoreInfo = {
  name: 'BALBEC - REVENDA',
  themeColor: '#e6a800',
  addButtonColor: '#139f09',
  iconColor: '#e6a800',
  headerPhrase: 'Salgados Especiais e Revenda',
  logoUrl: '/logo.svg',
  address: 'Rua São Benedito',
  hours: 'Dom: 07:00 às 13:00 • Seg a Sáb: 06:00 às 20:00',
  instagram: '@balbecrevenda',
  whatsapp: '(34) 3338-3795',
  categoryTitleColor: '#dc2626',
  deliveryEnabled: false,
  inStoreEnabled: true,
  kioskEnabled: false,
  requireQrCodeForOrdering: false,
  isOpen: true,
  ntfyTopic: 'balbecrevenda_pedidos',
  ntfyEnabled: true,
  tvTickerText: '🥟 Salgados fresquinhos e crocantes para revenda e consumo! Peça pelo app ou no balcão!',
  tvMode: 'split_orders',
  tvSelectedCategories: [],
  tvSoundEnabled: false,
  tvShowClock: true,
  tvShowCaptions: false,
  isMaintenance: false,
  maintenanceMessage: 'Estamos atualizando nosso cardápio e sistemas para melhor atendê-lo. Voltaremos em breve!',
  weeklySchedule: JSON.stringify([
    { dayOfWeek: 0, dayName: 'Domingo', shortName: 'Dom', isOpen: true, openTime: '07:00', closeTime: '13:00' },
    { dayOfWeek: 1, dayName: 'Segunda-feira', shortName: 'Seg', isOpen: true, openTime: '06:00', closeTime: '20:00' },
    { dayOfWeek: 2, dayName: 'Terça-feira', shortName: 'Ter', isOpen: true, openTime: '06:00', closeTime: '20:00' },
    { dayOfWeek: 3, dayName: 'Quarta-feira', shortName: 'Qua', isOpen: true, openTime: '06:00', closeTime: '20:00' },
    { dayOfWeek: 4, dayName: 'Quinta-feira', shortName: 'Qui', isOpen: true, openTime: '06:00', closeTime: '20:00' },
    { dayOfWeek: 5, dayName: 'Sexta-feira', shortName: 'Sex', isOpen: true, openTime: '06:00', closeTime: '20:00' },
    { dayOfWeek: 6, dayName: 'Sábado', shortName: 'Sáb', isOpen: true, openTime: '06:00', closeTime: '20:00' },
  ]),
  autoOpenClose: true,
  forceOpen: true,
  closedMessage: 'Estamos fechados no momento. Confira nossos horários de atendimento!',
  aiAgentEnabled: false,
  aiAgentName: 'Balbec IA',
  aiAgentTone: 'amigavel',
  aiAgentCustomPrompt: 'Salgados fresquinhos para festa e revenda. Aceitamos encomendas pelo app e WhatsApp.',
  aiAgentWhatsAppPhone: '',
  aiAgentWhatsAppDefaultMessage: 'Olá! Vim pelo site da Balbec e gostaria de fazer um pedido.',
  aiAgentTrainingExamples: JSON.stringify(DEFAULT_AI_TRAINING_EXAMPLES),
  aiAgentKnowledgeBase: '• Variedades de salgados fritos e assados para revenda e eventos.\n• Encomendas devem ser feitas com antecedência pelo WhatsApp.\n• Pedidos realizados pelo cardápio são retirados diretamente no balcão da loja.',
  aiAgentForbiddenPhrases: 'Não prometa entrega em domicílio (Delivery); Não prometa fiado ou cheque; Não invente produtos que não estejam no cardápio.',
  aiAgentCreativity: 0.65,
  aiAgentAntiRepeat: true,
  inStoreGpsValidation: false,
  inStoreLatitude: -19.7478,
  inStoreLongitude: -47.9392,
  inStoreMaxRadiusMeters: 150,
  inStorePinValidation: false,
  inStorePinCode: '1234',
  preferredPrinterName: 'CLIENTE',
  printerCutMode: 'partial',
  printerCopies: 1,
  totemPrinterCutMode: 'partial',
  totemPrinterCopies: 1,
  totemPrinterBottomSpaceCm: 2.5,
  windowsPrinterCutMode: 'partial',
  windowsPrinterCopies: 1,
  windowsPrinterBottomSpaceCm: 8.0,
  configuredPrinters: [
    { id: 'p1', name: 'CLIENTE', model: 'Impressora Térmica USB (Via Cliente)', isOrderPrinter: true },
    { id: 'p2', name: 'BALCAO', model: 'Impressora Térmica BALCAO (Nome Windows / IP 192.168.1.87)', isOrderPrinter: true, ip: '192.168.1.87' }
  ],
  caixaPrinterName: 'CLIENTE',
  autoPrintOrdersOnCaixa: true,
  printerConnectionType: 'windows',
  networkPrinterIp: '192.168.1.87',
  networkPrinterPort: 9100,
  clientePrinterEnabled: true,
  clientePrinterName: 'CLIENTE',
  balcaoPrinterEnabled: true,
  balcaoPrinterName: 'BALCAO',
  balcaoPrinterMode: 'network',
  orderWindowEnabled: true,
  orderWindowStart: '05:30',
  orderWindowEnd: '16:00',
  whatsappAutoSendEnabled: true,
  deliveryScheduleEnabled: true,
  deliveryScheduleSlots: ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30'],
  scheduleIntervalMinutes: 30,
  scheduleStartTime: '08:00',
  scheduleEndTime: '19:30',
  scheduleSlotCapacities: '{}',
  scheduleSlotItemCapacity: 200,
  schedulePrepTimeNormalMinutes: 40,
  schedulePrepTimeFrozenMinutes: 90,
  salgadoPrepFritoEnabled: true,
  salgadoPrepAssadoEnabled: true,
  salgadoPrepFritoCongeladoEnabled: true,
  salgadoPrepAssadoCongeladoEnabled: true,
  minOrderValue: 150,
  paymentConditionsEnabled: false,
  showSystemIntroButton: false,
  blueFocusExportConfig: '{}',
};

const getInitialStoreInfo = (): StoreInfo => {
  try {
    const saved = localStorage.getItem('balbec_store_info');
    let info = { ...defaultStoreInfo };
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        info = { 
          ...info, 
          ...parsed,
        };
      }
    }
    info.deliveryEnabled = false;
    info.kioskEnabled = false;
    info.requireQrCodeForOrdering = false;
    info.paymentConditionsEnabled = info.paymentConditionsEnabled === true;

    // Garante valores padrão sem sobrescrever o IP salvo pelo administrador
    if (!info.networkPrinterIp || info.networkPrinterIp === '192.168.1.200' || info.networkPrinterIp === '192.168.0.90') {
      info.networkPrinterIp = '192.168.1.87';
    } else if (info.networkPrinterIp === '192.168.0.171' && !localStorage.getItem('balbec_ip_migrated_1_87')) {
      info.networkPrinterIp = '192.168.1.87';
      try { localStorage.setItem('balbec_ip_migrated_1_87', '1'); } catch {}
    }
    if (!info.networkPrinterPort) {
      info.networkPrinterPort = 9100;
    }
    // Migração única de configurações antigas (EPSON Rede -> CLIENTE + BALCAO 192.168.1.87)
    if (String(info.caixaPrinterName || '').includes('EPSON')) {
      info.caixaPrinterName = 'CLIENTE';
      info.preferredPrinterName = 'CLIENTE';
      info.printerConnectionType = 'windows';
      info.clientePrinterEnabled = true;
      info.clientePrinterName = 'CLIENTE';
      info.balcaoPrinterEnabled = true;
      info.balcaoPrinterName = 'BALCAO';
      info.balcaoPrinterMode = 'network';
      info.networkPrinterIp = '192.168.1.87';
      info.networkPrinterPort = 9100;
    }
    if (!info.caixaPrinterName) {
      info.caixaPrinterName = 'CLIENTE';
    }
    if (!info.preferredPrinterName) {
      info.preferredPrinterName = 'CLIENTE';
    }
    if (info.clientePrinterEnabled === undefined) {
      info.clientePrinterEnabled = true;
    }
    if (!info.clientePrinterName || !String(info.clientePrinterName).trim()) {
      info.clientePrinterName = 'CLIENTE';
    }
    if (info.balcaoPrinterEnabled === undefined) {
      info.balcaoPrinterEnabled = true;
    }
    if (!info.balcaoPrinterName || !String(info.balcaoPrinterName).trim()) {
      info.balcaoPrinterName = 'BALCAO';
    }
    if (info.balcaoPrinterMode !== 'network' && info.balcaoPrinterMode !== 'usb') {
      info.balcaoPrinterMode = 'network';
    }

    // Migração local do agendamento: 30 em 30 minutos e capacidade 400 -> 200
    try {
      const parsedSlots: string[] = Array.isArray(info.deliveryScheduleSlots)
        ? info.deliveryScheduleSlots
        : (typeof info.deliveryScheduleSlots === 'string' && info.deliveryScheduleSlots.trim()
            ? JSON.parse(info.deliveryScheduleSlots)
            : []);
      const parsedCaps: Record<string, number> =
        info.scheduleSlotCapacities && typeof info.scheduleSlotCapacities === 'object' && !Array.isArray(info.scheduleSlotCapacities)
          ? { ...info.scheduleSlotCapacities }
          : (typeof info.scheduleSlotCapacities === 'string' && info.scheduleSlotCapacities.trim()
              ? JSON.parse(info.scheduleSlotCapacities)
              : {});
      const has400 = Object.values(parsedCaps).some(v => Number(v) === 400) || Number(info.scheduleSlotItemCapacity) === 400;
      const isHourly = Number(info.scheduleIntervalMinutes) === 60 || (parsedSlots.length > 0 && !parsedSlots.some(s => String(s).endsWith(':30')));
      if (has400 || isHourly) {
        info.scheduleIntervalMinutes = 30;
        const expanded = new Set<string>();
        const base = parsedSlots.length > 0
          ? parsedSlots
          : ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'];
        for (const s of base) {
          expanded.add(s);
          const m = String(s).match(/^(\d{2}):00$/);
          if (m) expanded.add(`${m[1]}:30`);
        }
        const sorted = Array.from(expanded).sort();
        info.deliveryScheduleSlots = sorted;
        const nextCaps: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsedCaps)) {
          nextCaps[k] = Number(v) === 400 ? 200 : Number(v);
        }
        for (const s of sorted) {
          if (nextCaps[s] === undefined || nextCaps[s] === 400) nextCaps[s] = 200;
        }
        info.scheduleSlotCapacities = JSON.stringify(nextCaps);
        if (!info.scheduleSlotItemCapacity || Number(info.scheduleSlotItemCapacity) === 100 || Number(info.scheduleSlotItemCapacity) === 400) {
          info.scheduleSlotItemCapacity = 200;
        }
      }
    } catch (e) {}

    const savedCustomLogo = localStorage.getItem('balbec_custom_logo_url');
    if (savedCustomLogo && (!info.logoUrl || info.logoUrl === '/logo.svg')) {
      info.logoUrl = savedCustomLogo;
    }
    const savedTvCats = localStorage.getItem('balbec_tv_selected_categories');
    if (savedTvCats) {
      const isCatsEmpty = !info.tvSelectedCategories || 
        (Array.isArray(info.tvSelectedCategories) && info.tvSelectedCategories.length === 0) ||
        info.tvSelectedCategories === '[]';
      if (isCatsEmpty) {
        info.tvSelectedCategories = savedTvCats;
      }
    }
    return info;
  } catch (e) {}
  return defaultStoreInfo;
};

export const initialStoreInfo: StoreInfo = getInitialStoreInfo();

const saveStoreInfoToStorage = (info: StoreInfo) => {
  try {
    localStorage.setItem('balbec_store_info', JSON.stringify(info));
    if (info.logoUrl && info.logoUrl !== '/logo.svg' && info.logoUrl.trim() !== '') {
      localStorage.setItem('balbec_custom_logo_url', info.logoUrl);
    }
    if (info.tvSelectedCategories) {
      const isNotEmpty = Array.isArray(info.tvSelectedCategories) 
        ? info.tvSelectedCategories.length > 0
        : (info.tvSelectedCategories !== '[]' && info.tvSelectedCategories.trim() !== '');
      if (isNotEmpty) {
        const catsStr = typeof info.tvSelectedCategories === 'string'
          ? info.tvSelectedCategories
          : JSON.stringify(info.tvSelectedCategories);
        localStorage.setItem('balbec_tv_selected_categories', catsStr);
      }
    }
  } catch (e) {}
};

const getInitialTvMedia = (): TvMediaItem[] => {
  try {
    const savedBackup = localStorage.getItem('balbec_tv_media_backup');
    if (savedBackup) {
      const parsed = JSON.parse(savedBackup);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((item: any) => !item.url || !item.url.endsWith('...'));
      }
    }
    const saved = localStorage.getItem('balbec_tv_media');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Filter out any corrupted entries with truncated URLs
        return parsed.filter((item: any) => !item.url || !item.url.endsWith('...'));
      }
    }
  } catch (e) {}
  return [];
};

const saveTvMediaToStorage = (list: TvMediaItem[]) => {
  try {
    localStorage.setItem('balbec_tv_media_backup', JSON.stringify(list));
    // For localStorage on mobile devices, avoid storing giant base64 data to prevent QuotaExceededError
    const lightList = list.map(item => {
      if (item.url && (item.url.startsWith('data:') || item.url.length > 200000)) {
        return { ...item, url: item.url.startsWith('data:') ? '[BASE64_DATA]' : item.url };
      }
      return item;
    });
    localStorage.setItem('balbec_tv_media', JSON.stringify(lightList));
  } catch (e) {
    try {
      localStorage.setItem('balbec_tv_media', JSON.stringify(list.map(i => ({ id: i.id, title: i.title, type: i.type, order: i.order, isActive: i.isActive }))));
    } catch (err) {}
  }
};

const safeParseResponse = async (res: Response | null): Promise<any | null> => {
  if (!res || !res.ok) return null;
  try {
    const contentType = res.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      return await res.json();
    }
    const text = await res.text();
    if (text && (text.startsWith('{') || text.startsWith('['))) {
      return JSON.parse(text);
    }
  } catch {
    // ignore parse error
  }
  return null;
};

const localHasCustomValues = (local: StoreInfo): boolean => {
  return Boolean(
    (local.whatsapp && local.whatsapp !== '' && local.whatsapp !== '(11) 99999-9999') ||
    (local.address && local.address !== '' && local.address !== 'Rua das Padarias, 123 - Centro') ||
    (local.name && local.name !== 'BALBEC - REVENDA') ||
    (local.aiAgentCustomPrompt && local.aiAgentCustomPrompt !== '') ||
    (local.weeklySchedule && local.weeklySchedule !== '[]' && local.weeklySchedule !== defaultStoreInfo.weeklySchedule)
  );
};

let activeFetchDataPromise: Promise<void> | null = null;
let activeFetchOrdersPromise: Promise<void> | null = null;
let ordersMutationEpoch = 0;

interface OrderMutationLock {
  status?: Order['status'];
  deliveryStatus?: Order['deliveryStatus'];
  isPrinted?: boolean;
  printedAt?: number;
  paymentConfirmedByOperator?: boolean;
  paymentConfirmedAt?: number;
  paymentConfirmedBy?: string;
  pixReceiptUrl?: string;
  deleted?: boolean;
  updatedAt: number;
  expiresAt: number;
}
const recentOrderMutationLocks = new Map<string, OrderMutationLock>();
let recentOrdersClearedUntil = 0;

const normalizeServerOrder = (o: any): Order => {
  const printedAtVal = Number(o.printedAt || o.printed_at || 0) || undefined;
  const isPrintedVal = Boolean(o.isPrinted || o.is_printed || printedAtVal || o.autoPrinted90Min);
  const bfExportedAtVal = Number(o.blueFocusExportedAt || o.bluefocus_exported_at || 0) || undefined;
  const bfExportedVal = Boolean(o.blueFocusExported || o.bluefocus_exported || bfExportedAtVal);
  const bfExportErrorVal = o.blueFocusExportError ?? o.bluefocus_export_error ?? null;
  const paymentConfirmedAtVal = Number(o.paymentConfirmedAt || o.payment_confirmed_at || 0) || undefined;
  const rawPayConf = o.paymentConfirmedByOperator ?? o.payment_confirmed_by_operator;
  const paymentConfirmedVal =
    rawPayConf === true || Boolean(paymentConfirmedAtVal)
      ? true
      : rawPayConf === false
      ? false
      : null;
  const paymentConfirmedByVal = o.paymentConfirmedBy ?? o.payment_confirmed_by ?? null;
  const pixReceiptUrlVal = o.pixReceiptUrl ?? o.pix_receipt_url ?? undefined;
  const paymentPlanVal = o.paymentPlan ?? o.payment_plan ?? undefined;
  const paidAmountVal = o.paidAmount ?? o.paid_amount;
  const remainingAmountVal = o.remainingAmount ?? o.remaining_amount;

  return {
    ...o,
    id: String(o.id),
    status: o.status || ((o.type === 'delivery' || o.type === 'online' || o.deliveryType === 'delivery' || o.deliveryType === 'pickup') ? 'pending' : 'completed'),
    items: safeParseJsonArray(o.items),
    ...(paymentPlanVal ? { paymentPlan: paymentPlanVal } : {}),
    ...(paidAmountVal !== undefined && paidAmountVal !== null ? { paidAmount: Number(paidAmountVal) } : {}),
    ...(remainingAmountVal !== undefined && remainingAmountVal !== null ? { remainingAmount: Number(remainingAmountVal) } : {}),
    ...(paymentConfirmedVal !== null ? { paymentConfirmedByOperator: paymentConfirmedVal } : {}),
    ...(paymentConfirmedAtVal ? { paymentConfirmedAt: paymentConfirmedAtVal } : {}),
    ...(paymentConfirmedByVal ? { paymentConfirmedBy: String(paymentConfirmedByVal) } : {}),
    ...(pixReceiptUrlVal ? { pixReceiptUrl: String(pixReceiptUrlVal) } : {}),
    isPrinted: isPrintedVal,
    ...(printedAtVal ? { printedAt: printedAtVal } : {}),
    blueFocusExported: bfExportedVal,
    ...(bfExportedAtVal ? { blueFocusExportedAt: bfExportedAtVal } : {}),
    blueFocusExportError: bfExportErrorVal,
    createdAt: Number(o.createdAt) || Date.now(),
    updatedAt: Number(o.updatedAt || o.createdAt) || Date.now(),
    ...(Number(o.preparingAt || o.preparing_at || 0) ? { preparingAt: Number(o.preparingAt || o.preparing_at) } : {}),
    ...(Number(o.readyAt || o.ready_at || 0) ? { readyAt: Number(o.readyAt || o.ready_at) } : {}),
    ...(Number(o.deliveredAt || o.delivered_at || o.deliveryCompletedAt || o.delivery_completed_at || 0)
      ? { deliveredAt: Number(o.deliveredAt || o.delivered_at || o.deliveryCompletedAt || o.delivery_completed_at) }
      : {})
  };
};

const reconcileServerOrders = (
  ordersData: any[],
  requestEpoch: number,
  currentOrders: Order[],
  deletedReg: LocalDeletedRegistry
): Order[] | null => {
  // Se houve mutação local enquanto o GET estava em voo, descarta snapshot potencialmente obsoleto
  if (requestEpoch !== ordersMutationEpoch) {
    return null;
  }

  const now = Date.now();
  // Limpar locks expirados
  for (const [lockId, lock] of recentOrderMutationLocks.entries()) {
    if (now > lock.expiresAt) {
      recentOrderMutationLocks.delete(lockId);
    }
  }

  const ordersClearedAt = Math.max(Number(deletedReg.ordersClearedAt || 0), recentOrdersClearedUntil);
  const orderById = new Map<string, Order>();

  for (const raw of ordersData) {
    if (!raw || !raw.id) continue;
    const oid = String(raw.id).trim();
    const delTs = Number(deletedReg.orders[oid] || 0);
    const createdAt = Number(raw.createdAt || 0);
    const updatedAt = Number(raw.updatedAt || createdAt || 0);

    if (delTs > 0 && (updatedAt === 0 || updatedAt <= delTs)) continue;
    if (ordersClearedAt > 0 && createdAt > 0 && createdAt <= ordersClearedAt) continue;

    const lock = recentOrderMutationLocks.get(oid);
    if (lock && lock.deleted) continue;

    const existingLocal = Array.isArray(currentOrders)
      ? currentOrders.find(lo => lo && String(lo.id).trim() === oid)
      : undefined;

    let normalized = normalizeServerOrder(raw);
    if (lock && (lock.status || lock.isPrinted || lock.paymentConfirmedByOperator) && updatedAt <= lock.updatedAt) {
      normalized = {
        ...normalized,
        ...(lock.status ? { status: lock.status } : {}),
        ...(lock.deliveryStatus ? { deliveryStatus: lock.deliveryStatus } : {}),
        ...(lock.isPrinted ? { isPrinted: true, printedAt: lock.printedAt || normalized.printedAt || lock.updatedAt } : {}),
        ...(lock.paymentConfirmedByOperator ? {
          paymentConfirmedByOperator: true,
          paymentConfirmedAt: lock.paymentConfirmedAt || normalized.paymentConfirmedAt || lock.updatedAt,
          paymentConfirmedBy: lock.paymentConfirmedBy || normalized.paymentConfirmedBy || 'Operador',
          ...(lock.pixReceiptUrl ? { pixReceiptUrl: lock.pixReceiptUrl } : {})
        } : {}),
        updatedAt: lock.updatedAt
      };
    } else if (
      lock &&
      (!lock.status || normalized.status === lock.status) &&
      (!lock.isPrinted || normalized.isPrinted) &&
      (!lock.paymentConfirmedByOperator || normalized.paymentConfirmedByOperator === true)
    ) {
      recentOrderMutationLocks.delete(oid);
    }

    if (existingLocal && (existingLocal.isPrinted || existingLocal.printedAt) && !normalized.isPrinted && lock?.isPrinted) {
      normalized = {
        ...normalized,
        isPrinted: true,
        printedAt: existingLocal.printedAt || lock.printedAt || Date.now(),
      };
    }
    if (existingLocal && (existingLocal.paymentConfirmedByOperator === true || existingLocal.paymentConfirmedAt) && !normalized.paymentConfirmedByOperator) {
      normalized = {
        ...normalized,
        paymentConfirmedByOperator: true,
        paymentConfirmedAt: existingLocal.paymentConfirmedAt || normalized.paymentConfirmedAt || Date.now(),
        paymentConfirmedBy: existingLocal.paymentConfirmedBy || normalized.paymentConfirmedBy || 'Operador'
      };
    }
    if (existingLocal && existingLocal.blueFocusExported && !normalized.blueFocusExported) {
      normalized = {
        ...normalized,
        blueFocusExported: true,
        blueFocusExportedAt: existingLocal.blueFocusExportedAt || normalized.blueFocusExportedAt,
        blueFocusExportError: null,
      };
    }

    orderById.set(oid, normalized);
  }

  // Preserva apenas pedidos recém-criados localmente (nos últimos 20s) enquanto a propagação finaliza
  if (Array.isArray(currentOrders)) {
    for (const lo of currentOrders) {
      if (!lo || !lo.id) continue;
      const oid = String(lo.id).trim();
      if (orderById.has(oid)) continue;
      const lock = recentOrderMutationLocks.get(oid);
      const isFreshCreated = Boolean(lock && !lock.deleted && now - Number(lo.createdAt || 0) < 20000);
      if (isFreshCreated && !deletedReg.orders[oid]) {
        orderById.set(oid, { ...lo, items: safeParseJsonArray(lo.items) });
      }
    }
  }

  return Array.from(orderById.values()).sort(
    (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );
};

const getStoredAdminUser = () => {
  try {
    const raw = localStorage.getItem('balbec_admin_session');
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return null;
};

export const useStore = create<StoreState>((set, get) => ({
  categories: getInitialCategories(),
  products: getInitialProducts(),
  orders: getInitialOrders(),
  tables: [],
  customers: getInitialCustomers(),
  users: [],
  tvMediaList: getInitialTvMedia(),
  storeInfo: getInitialStoreInfo(),
  appInstallsCount: 0,
  appInstallsList: [],
  ordersError: null,
  isOnline: true,
  isInitialized: getInitialProducts().length > 0,
  currentNotification: null,
  auditLogs: (() => {
    try {
      const saved = localStorage.getItem('balbec_audit_logs');
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return [];
  })(),
  addAuditLog: (log) => {
    const newEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: Date.now(),
      ...log
    };
    set(state => {
      const next = [newEntry, ...(state.auditLogs || [])].slice(0, 500);
      try {
        localStorage.setItem('balbec_audit_logs', JSON.stringify(next));
      } catch (e) {}
      return { auditLogs: next };
    });
  },
  clearAuditLogs: () => {
    set({ auditLogs: [] });
    try {
      localStorage.removeItem('balbec_audit_logs');
    } catch (e) {}
  },
  
  setCategories: (categories) => set({ categories }),
  setProducts: (products) => set({ products }),
  setOrders: (orders) => {
    saveOrdersToStorage(orders);
    set({ orders, ordersError: null });
  },
  setTables: (tables) => set({ tables }),
  setCustomers: (customers) => {
    saveCustomersToStorage(customers);
    set({ customers });
  },
  setOrdersError: (error) => set({ ordersError: error }),
  setUsers: (users) => set({ users }),
  setTvMediaList: (tvMediaList) => {
    saveTvMediaToStorage(tvMediaList);
    set({ tvMediaList });
  },
  setIsOnline: (isOnline) => set({ isOnline }),
  setIsInitialized: (isInitialized) => set({ isInitialized }),
  setStoreInfo: (info) => set((state) => {
    const merged = { ...state.storeInfo, ...info };
    saveStoreInfoToStorage(merged);
    return { storeInfo: merged };
  }),
  setCurrentNotification: (currentNotification) => set({ currentNotification }),

  fetchData: async () => {
    if (activeFetchDataPromise) {
      return activeFetchDataPromise;
    }

    activeFetchDataPromise = (async () => {
      try {
        const fetchWithTimeout = (url: string, timeout = 3500) => {
          const controller = new AbortController();
          const id = setTimeout(() => controller.abort(), timeout);
          return fetch(url, { 
            cache: 'no-store',
            signal: controller.signal,
            headers: {
              'Accept': 'application/json',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              'Pragma': 'no-cache'
            }
          }).finally(() => clearTimeout(id));
        };

        const deletedReg = getLocalDeletedRegistry();

        const parseClientBool = (v1: any, v2: any, defaultVal = true): boolean => {
          const v = v1 !== undefined ? v1 : v2;
          if (v === undefined || v === null) return defaultVal;
          if (v === false || v === 0 || v === '0' || v === 'false') return false;
          if (v === true || v === 1 || v === '1' || v === 'true') return true;
          return defaultVal;
        };

        // 1. Fetch Categories (Autoritativo do servidor com fallback de seed permanente)
        const pCat = fetchWithTimeout(`/api/db/categories?_t=${Date.now()}`, 6000)
          .then(safeParseResponse)
          .catch(() => null)
          .then(async (serverCategories) => {
            let catsToMerge: Category[] = Array.isArray(serverCategories) && serverCategories.length > 0 
              ? serverCategories 
              : [];

            // Se o servidor retornou vazio, fallback para seed permanente
            if (catsToMerge.length === 0) {
              const localCats = get().categories || getInitialCategories();
              catsToMerge = localCats.length > 0 ? localCats : (defaultCategoriesSeed as unknown as Category[]);
            }

            if (catsToMerge.length > 0) {
              const serverById = new Map<string, Category>();
              for (const rawCat of catsToMerge) {
                const c = rawCat as any;
                if (c && c.id && !deletedReg.categories[String(c.id)]) {
                  const isVisible = parseClientBool(c.isVisible, c.is_visible, true);
                  const availableInStore = parseClientBool(c.availableInStore, c.available_in_store, true);
                  const availableForDelivery = parseClientBool(c.availableForDelivery, c.available_for_delivery, true);
                  const availableForKiosk = parseClientBool(c.availableForKiosk, c.available_for_kiosk, true);

                  serverById.set(String(c.id), {
                    ...c,
                    availableInStore,
                    availableForDelivery,
                    availableForKiosk,
                    isVisible,
                  });
                }
              }

              // Preserva apenas categorias locais novíssimas criadas offline
              const localCats = get().categories || [];
              if (Array.isArray(localCats)) {
                for (const lc of localCats) {
                  if (lc && lc.id && !deletedReg.categories[String(lc.id)] && !serverById.has(String(lc.id))) {
                    serverById.set(String(lc.id), lc);
                  }
                }
              }

              const mergedCategories = Array.from(serverById.values()).sort(
                (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
              );

              if (mergedCategories.length > 0) {
                saveCategoriesToStorage(mergedCategories);
                set({ categories: mergedCategories });
              }
            }
          });

        // 2. Fetch Products (Autoritativo do servidor com fallback de seed permanente)
        const pProd = fetchWithTimeout(`/api/db/products?_t=${Date.now()}`, 6000)
          .then(safeParseResponse)
          .catch(() => null)
          .then(async (rawProducts) => {
            let prodsToMerge: any[] = Array.isArray(rawProducts) && rawProducts.length > 0 
              ? rawProducts 
              : [];

            // Se o servidor retornou vazio, fallback para seed permanente
            if (prodsToMerge.length === 0) {
              const localProds = get().products || getInitialProducts();
              prodsToMerge = localProds.length > 0 ? localProds : (defaultProductsSeed as unknown as Product[]);
            }

            if (prodsToMerge.length > 0) {
              const normalizeProd = (p: any): Product => {
                let availableForDelivery = parseClientBool(p.availableForDelivery, p.available_for_delivery, true);
                let availableInStore = parseClientBool(p.availableInStore, p.available_in_store, true);
                let availableForKiosk = parseClientBool(p.availableForKiosk, p.available_for_kiosk, true);
                let isVisible = parseClientBool(p.isVisible, p.is_visible, true);
                let isActive = parseClientBool(p.isActive, p.is_active, true);

                if (p.description && typeof p.description === 'string' && p.description.includes('[channels:')) {
                  const match = p.description.match(/\[channels:(.*?)\]/);
                  if (match) {
                    const channels = match[1].split(',');
                    availableForDelivery = channels.includes('delivery');
                    availableInStore = channels.includes('in_store');
                    availableForKiosk = channels.includes('kiosk');
                  }
                }

                const manualFields = Array.isArray(p.manualFields)
                  ? p.manualFields
                  : (Array.isArray(p.manual_fields) ? p.manual_fields : []);

                return {
                  ...p,
                  description: getEnrichedProductDescription(p.name, p.externalId, p.description, manualFields),
                  availableForDelivery,
                  availableInStore,
                  availableForKiosk,
                  isVisible,
                  isActive,
                  manualFields,
                };
              };

              const serverById = new Map<string, Product>();
              for (const raw of prodsToMerge) {
                if (raw && raw.id && !deletedReg.products[String(raw.id)]) {
                  serverById.set(String(raw.id), normalizeProd(raw));
                }
              }

              // Preserva produtos locais criados offline
              const localProds = get().products || [];
              if (Array.isArray(localProds)) {
                for (const lp of localProds) {
                  if (lp && lp.id && !deletedReg.products[String(lp.id)] && !serverById.has(String(lp.id))) {
                    serverById.set(String(lp.id), lp);
                  }
                }
              }

              const products = Array.from(serverById.values());
              saveProductsToStorage(products);
              set({ products, isInitialized: true });
            }
          });

        // 3. Fetch Store Info
        const pStore = fetchWithTimeout(`/api/db/store-info?_t=${Date.now()}`, 6000)
          .then(safeParseResponse)
          .then(storeInfo => {
            if (storeInfo) {
              set(state => {
                const local = state.storeInfo;
                // O servidor é a autoridade máxima e central de sincronização
                const merged: StoreInfo = {
                  ...defaultStoreInfo,
                  ...local,
                  ...storeInfo,
                  deliveryEnabled: false,
                  kioskEnabled: false,
                  requireQrCodeForOrdering: false,
                  paymentConditionsEnabled: storeInfo.paymentConditionsEnabled === true,
                };

                // Fallbacks locais apenas se o servidor não tiver a informação preenchida
                if (!storeInfo.whatsapp && local.whatsapp) merged.whatsapp = local.whatsapp;
                if (!storeInfo.address && local.address) merged.address = local.address;
                if (!storeInfo.hours && local.hours) merged.hours = local.hours;
                if (!storeInfo.instagram && local.instagram) merged.instagram = local.instagram;

                // weeklySchedule: SEMPRE prioriza a escala do servidor se existir, garantindo sincronização imediata entre PC e Celular
                if (storeInfo.weeklySchedule && storeInfo.weeklySchedule !== '[]') {
                  merged.weeklySchedule = storeInfo.weeklySchedule;
                } else if (local.weeklySchedule && local.weeklySchedule !== '[]' && local.weeklySchedule !== defaultStoreInfo.weeklySchedule) {
                  merged.weeklySchedule = local.weeklySchedule;
                }

                // AI Agent: prioriza valores do servidor
                if (storeInfo.aiAgentCustomPrompt !== undefined && storeInfo.aiAgentCustomPrompt !== null) {
                  merged.aiAgentCustomPrompt = storeInfo.aiAgentCustomPrompt;
                } else if (local.aiAgentCustomPrompt) {
                  merged.aiAgentCustomPrompt = local.aiAgentCustomPrompt;
                }

                if (storeInfo.aiAgentKnowledgeBase !== undefined && storeInfo.aiAgentKnowledgeBase !== null) {
                  merged.aiAgentKnowledgeBase = storeInfo.aiAgentKnowledgeBase;
                } else if (local.aiAgentKnowledgeBase) {
                  merged.aiAgentKnowledgeBase = local.aiAgentKnowledgeBase;
                }

                if (storeInfo.aiAgentWhatsAppPhone !== undefined && storeInfo.aiAgentWhatsAppPhone !== null) {
                  merged.aiAgentWhatsAppPhone = storeInfo.aiAgentWhatsAppPhone;
                } else if (local.aiAgentWhatsAppPhone) {
                  merged.aiAgentWhatsAppPhone = local.aiAgentWhatsAppPhone;
                }

                if (storeInfo.aiAgentName !== undefined && storeInfo.aiAgentName !== null) {
                  merged.aiAgentName = storeInfo.aiAgentName;
                } else if (local.aiAgentName) {
                  merged.aiAgentName = local.aiAgentName;
                }

                if (storeInfo.aiAgentTone !== undefined && storeInfo.aiAgentTone !== null) {
                  merged.aiAgentTone = storeInfo.aiAgentTone;
                } else if (local.aiAgentTone) {
                  merged.aiAgentTone = local.aiAgentTone;
                }

                if (storeInfo.aiAgentTrainingExamples !== undefined && storeInfo.aiAgentTrainingExamples !== null) {
                  merged.aiAgentTrainingExamples = storeInfo.aiAgentTrainingExamples;
                } else if (local.aiAgentTrainingExamples) {
                  merged.aiAgentTrainingExamples = local.aiAgentTrainingExamples;
                }

                const customLogo = (storeInfo.logoUrl && storeInfo.logoUrl !== '/logo.svg')
                  ? storeInfo.logoUrl 
                  : (localStorage.getItem('balbec_custom_logo_url') || local.logoUrl);
                if (customLogo && customLogo !== '/logo.svg') {
                  merged.logoUrl = customLogo;
                }

                const customTvCats = (storeInfo.tvSelectedCategories && storeInfo.tvSelectedCategories !== '[]')
                  ? storeInfo.tvSelectedCategories
                  : (localStorage.getItem('balbec_tv_selected_categories') || local.tvSelectedCategories);
                if (customTvCats && customTvCats !== '[]') {
                  merged.tvSelectedCategories = customTvCats;
                }

                if (Object.keys(parseServerBlueFocusConfig(storeInfo)).length > 0) {
                  mirrorBlueFocusConfigToLocalStorage(resolveFullBlueFocusConfig(merged));
                }

                saveStoreInfoToStorage(merged);

                return { storeInfo: merged };
              });
            }
          })
          .catch(() => {});

        // 4. Fetch Tables
        const pTables = fetchWithTimeout('/api/db/tables', 6000)
          .then(safeParseResponse)
          .then(rawTables => {
            if (Array.isArray(rawTables)) {
              set({ tables: rawTables });
            }
          })
          .catch(() => {});

        // 5. Fetch Orders (Servidor autoritativo com proteção de época e locks otimistas)
        const ordersRequestEpoch = ordersMutationEpoch;
        const pOrders = fetchWithTimeout(`/api/db/orders?_t=${Date.now()}`, 6000)
          .then(safeParseResponse)
          .then(ordersData => {
            if (Array.isArray(ordersData)) {
              const reconciled = reconcileServerOrders(
                ordersData,
                ordersRequestEpoch,
                get().orders || [],
                deletedReg
              );
              if (reconciled !== null) {
                saveOrdersToStorage(reconciled);
                set({ orders: reconciled, ordersError: null });
              }
            }
          })
          .catch(() => {
            if ((get().orders || []).length === 0) {
              const cached = getInitialOrders();
              if (cached.length > 0) {
                set({ orders: cached });
              }
            }
          });

        const isAdminRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/admin');
        const isTvOrOperationRoute = typeof window !== 'undefined' && (
          window.location.pathname.startsWith('/tv') ||
          window.location.pathname.startsWith('/caixa') ||
          window.location.pathname.startsWith('/balcao') ||
          window.location.pathname.startsWith('/pedidos')
        );

        let secondaryPromises: Promise<any>[] = [];
        
        // Somente o Admin precisa da lista completa de clientes, instalacões e usuários do sistema
        if (isAdminRoute) {
          const pUsers = fetchWithTimeout('/api/db/users', 7000)
            .then(safeParseResponse)
            .then(users => {
              if (Array.isArray(users)) set({ users });
            })
            .catch(() => {});

          const pInst = fetchWithTimeout('/api/db/app-installs', 7000)
            .then(safeParseResponse)
            .then(instData => {
              if (instData && typeof instData === 'object') {
                const count = typeof instData.count === 'number' ? instData.count : (Array.isArray(instData.installs) ? instData.installs.length : 0);
                const list = Array.isArray(instData.installs) ? instData.installs : [];
                set({ appInstallsCount: count, appInstallsList: list });
              }
            })
            .catch(() => {});

          const pCust = fetchWithTimeout('/api/db/customers', 9000)
            .then(safeParseResponse)
            .then(rawCust => {
              if (Array.isArray(rawCust)) {
                const serverCustomers: Customer[] = rawCust
                  .filter((c: any) => c && c.id && !deletedReg.customers[String(c.id)])
                  .map((c: any) => ({
                    ...c,
                    tags: safeParseJsonArray(c.tags)
                  }));
                const currentCusts = get().customers || getInitialCustomers();
                const custById = new Map<string, Customer>();
                for (const sc of serverCustomers) {
                  custById.set(String(sc.id), sc);
                }

                const missingCustsOnServer: Customer[] = [];
                if (Array.isArray(currentCusts) && currentCusts.length > 0) {
                  for (const lc of currentCusts) {
                    if (!lc || !lc.id) continue;
                    const cid = String(lc.id);
                    if (deletedReg.customers[cid]) continue;
                    if (!custById.has(cid)) {
                      custById.set(cid, lc);
                      missingCustsOnServer.push(lc);
                    }
                  }
                }

                const mergedCustomers = Array.from(custById.values());
                saveCustomersToStorage(mergedCustomers);
                set({ customers: mergedCustomers });

                if (missingCustsOnServer.length > 0) {
                  (async () => {
                    const chunkSize = 50;
                    for (let i = 0; i < missingCustsOnServer.length; i += chunkSize) {
                      const chunk = missingCustsOnServer.slice(i, i + chunkSize);
                      await fetch('/api/db/customers/batch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ customers: chunk })
                      }).catch(() => {});
                    }
                  })();
                }
              }
            })
            .catch(() => {});
          
          secondaryPromises.push(pUsers, pInst, pCust);
        }

        // TV e Operação precisam apenas das mídias e informações básicas, nunca dos dados de clientes
        if (isAdminRoute || isTvOrOperationRoute) {
          const pTv = fetchWithTimeout('/api/db/tv-media', 10000)
            .then(safeParseResponse)
            .then(rawTvMedia => {
              if (Array.isArray(rawTvMedia)) {
                const fetchedList: TvMediaItem[] = rawTvMedia.map((m: any) => ({
                  id: String(m.id),
                  title: String(m.title || 'Vídeo Smart TV'),
                  type: m.type || (m.url?.includes('youtube') || m.url?.includes('youtu.be') ? 'youtube' : 'video'),
                  url: String(m.url || ''),
                  durationSeconds: Number(m.durationSeconds ?? m.duration_seconds ?? 15),
                  order: Number(m.order ?? 0),
                  showCaptions: m.showCaptions !== undefined ? Boolean(m.showCaptions) : (m.show_captions !== undefined ? Boolean(m.show_captions) : false),
                  fitMode: (m.fitMode || m.fit_mode || (m.url?.includes('/shorts/') ? 'vertical_smartphone' : 'fit')) as any,
                  isActive: m.isActive !== undefined ? Boolean(m.isActive) : (m.is_active !== undefined ? Boolean(m.is_active) : true),
                  createdAt: m.createdAt || m.created_at
                }));

                const currentMemory = get().tvMediaList || getInitialTvMedia() || [];
                if (fetchedList.length > 0 || currentMemory.length === 0) {
                  const finalTvMediaList = fetchedList.map(serverItem => {
                    const memItem = currentMemory.find(m => String(m.id) === String(serverItem.id));
                    // Preserve local URL only if server returns a placeholder for large media
                    if (memItem && memItem.url && (!serverItem.url || serverItem.url === '[LARGE_MEDIA]' || serverItem.url === '[BASE64_DATA]' || serverItem.url === '[URL_TRUNCATED]')) {
                      return { ...serverItem, url: memItem.url };
                    }
                    return serverItem;
                  });
                  
                  if (finalTvMediaList.length > 0 || fetchedList.length === 0) {
                    saveTvMediaToStorage(finalTvMediaList);
                    set({ tvMediaList: finalTvMediaList });
                  }
                } else if (fetchedList.length === 0 && currentMemory.length > 0) {
                  // Se o servidor retornou lista vazia e tínhamos algo, atualizamos para vazio (deleção total)
                  saveTvMediaToStorage([]);
                  set({ tvMediaList: [] });
                }
              }
            })
            .catch(() => {});
          
          secondaryPromises.push(pTv);
        }

        // Use Promise.allSettled so that a slow or failing endpoint NEVER blocks the app or TV display
        await Promise.allSettled([pCat, pProd, pStore, pTables, pOrders, ...secondaryPromises]);
        set({ isOnline: true, isInitialized: true });
      } catch {
        set({ isInitialized: true });
      } finally {
        activeFetchDataPromise = null;
      }
    })();

  return activeFetchDataPromise;
},

  fetchOrdersOnly: async () => {
    if (activeFetchOrdersPromise) {
      return activeFetchOrdersPromise;
    }
    const requestEpoch = ordersMutationEpoch;
    activeFetchOrdersPromise = (async () => {
      try {
        const resOrd = await fetch(`/api/db/orders?_t=${Date.now()}`, {
          cache: 'no-store',
          headers: {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache',
            'Expires': '0'
          }
        }).catch(() => null);

        const ordersData = await safeParseResponse(resOrd);
        if (Array.isArray(ordersData)) {
          const reconciled = reconcileServerOrders(
            ordersData,
            requestEpoch,
            get().orders || [],
            getLocalDeletedRegistry()
          );
          if (reconciled !== null) {
            saveOrdersToStorage(reconciled);
            set({ orders: reconciled, ordersError: null });
          }
        }
      } catch {
        // ignore
      } finally {
        activeFetchOrdersPromise = null;
      }
    })();
    return activeFetchOrdersPromise;
  },

  fetchAppInstalls: async () => {
    try {
      const res = await fetch(`/api/db/app-installs?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        }
      });
      const data = await safeParseResponse(res);
      if (data && typeof data === 'object') {
        const count = typeof data.count === 'number' ? data.count : (Array.isArray(data.installs) ? data.installs.length : 0);
        const list = Array.isArray(data.installs) ? data.installs : [];
        set({ appInstallsCount: count, appInstallsList: list });
      }
    } catch {
      // ignore
    }
  },

  recordAppInstall: async (data = {}) => {
    try {
      let installId = localStorage.getItem('balbec_pwa_device_install_id');
      if (!installId) {
        installId = `install_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        localStorage.setItem('balbec_pwa_device_install_id', installId);
      }

      const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
      const isAndroid = /Android/i.test(ua);
      const isIOS = /iPhone|iPad|iPod/i.test(ua);
      const isWindows = /Windows/i.test(ua);
      const isMac = /Macintosh|Mac OS/i.test(ua);
      const isLinux = /Linux/i.test(ua) && !isAndroid;

      const platform = data.platform || (isAndroid ? 'Android' : isIOS ? 'iOS' : isWindows ? 'Windows' : isMac ? 'macOS' : isLinux ? 'Linux' : 'Outro');
      const browser = data.browser || (
        /SamsungBrowser/i.test(ua) ? 'Samsung Internet' :
        /Edg/i.test(ua) ? 'Microsoft Edge' :
        /Chrome/i.test(ua) && !/Edg/i.test(ua) ? 'Google Chrome' :
        /Safari/i.test(ua) && !/Chrome/i.test(ua) ? 'Apple Safari' :
        /Firefox/i.test(ua) ? 'Mozilla Firefox' :
        'Navegador'
      );
      const deviceType = data.deviceType || (
        /Mobile|Android|iP(hone|od)/i.test(ua) ? 'Celular' :
        /iPad|Tablet/i.test(ua) ? 'Tablet' :
        'Computador'
      );

      const payload = {
        id: installId,
        platform,
        browser,
        deviceType,
        installedAt: Date.now(),
        userAgent: ua,
        ...data
      };

      const res = await fetch('/api/db/app-installs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const json = await res.json();
        if (json.count !== undefined) {
          set(state => ({
            appInstallsCount: json.count,
            appInstallsList: [json.install || payload, ...state.appInstallsList.filter(i => i.id !== payload.id)]
          }));
        }
      }
    } catch (e) {
      console.warn('Erro ao registrar instalação PWA:', e);
    }
  },

  addCategory: async (category) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newCat: Category = { id, ...category, updatedAt: Date.now() };
    unmarkLocalItemDeleted('categories', id);
    // Atualização otimista + persistência imediata no storage local
    set(state => {
      const next = [...state.categories.filter(c => c.id !== id), newCat];
      saveCategoriesToStorage(next);
      return { categories: next };
    });
    try {
      const res = await fetch('/api/db/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCat)
      });
      if (res.ok) {
        const saved = await res.json();
        set(state => {
          const next = state.categories.map(c => c.id === id ? { ...c, ...saved, updatedAt: Date.now() } : c);
          saveCategoriesToStorage(next);
          return { categories: next };
        });
      }
    } catch (error) {
      console.error('Error adding category:', error);
    }
  },
  
  updateCategory: async (id, category) => {
    unmarkLocalItemDeleted('categories', id);
    const existing = get().categories.find(c => c.id === id);
    const editedKeys = Object.keys(category).filter(k => k !== 'updatedAt' && k !== 'manualFields');
    const mergedManualFields = Array.from(new Set([...(existing?.manualFields || []), ...(category.manualFields || []), ...editedKeys]));
    const payload: any = { ...category, manualFields: mergedManualFields, updatedAt: Date.now() };
    set(state => {
      const next = state.categories.map(c => c.id === id ? { ...c, ...payload } : c);
      saveCategoriesToStorage(next);
      return { categories: next };
    });
    try {
      const res = await fetch(`/api/db/categories/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const saved = await res.json().catch(() => null);
        set(state => {
          const next = state.categories.map(c => c.id === id ? { ...c, ...payload, ...(saved || {}) } : c);
          saveCategoriesToStorage(next);
          return { categories: next };
        });
      }
    } catch (error) {
      console.error('Error updating category:', error);
    }
  },
  
  deleteCategory: async (id) => {
    markLocalItemDeleted('categories', id);
    set(state => {
      const nextCats = state.categories.filter(c => c.id !== id);
      const nextProds = state.products.filter(p => p.categoryId !== id);
      saveCategoriesToStorage(nextCats);
      saveProductsToStorage(nextProds);
      return {
        categories: nextCats,
        products: nextProds
      };
    });
    try {
      await fetch(`/api/db/categories/${id}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Error deleting category:', error);
    }
  },
  
  addProduct: async (product) => {
    const id = Math.random().toString(36).substring(2, 9);
    unmarkLocalItemDeleted('products', id);
    const cleanDesc = cleanProductDescription(product.description, true);
    const manualFields = Array.from(new Set([...(product.manualFields || []), 'name', 'price', 'description', 'categoryId']));

    const payload: any = {
      id,
      ...product,
      description: cleanDesc,
      availableForDelivery: product.availableForDelivery !== false,
      availableInStore: product.availableInStore !== false,
      availableForKiosk: product.availableForKiosk !== false,
      manualFields,
      updatedAt: Date.now()
    };

    try {
      const res = await fetch('/api/db/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const saved = await res.json();
        set(state => {
          const next = [...state.products, { ...payload, ...saved, description: cleanDesc, updatedAt: Date.now() }];
          saveProductsToStorage(next);
          return { products: next };
        });
      }
    } catch (error) {
      console.error('Error adding product:', error);
    }
  },
  
  updateProduct: async (id, product) => {
    unmarkLocalItemDeleted('products', id);
    const existing = get().products.find(p => p.id === id);
    const merged = existing ? { ...existing, ...product } : { ...product };

    const cleanDesc = cleanProductDescription(merged.description, true);
    const editedKeys = Object.keys(product).filter(k => k !== 'updatedAt' && k !== 'manualFields');
    const mergedManualFields = Array.from(new Set([...(existing?.manualFields || []), ...(product.manualFields || []), ...editedKeys]));

    const payload: any = {
      ...product,
      ...(product.description !== undefined ? { description: cleanDesc } : {}),
      manualFields: mergedManualFields,
      updatedAt: Date.now()
    };

    set(state => {
      const next = state.products.map(p => p.id === id ? { ...p, ...merged, description: cleanDesc, manualFields: mergedManualFields, updatedAt: payload.updatedAt } : p);
      saveProductsToStorage(next);
      return { products: next };
    });

    try {
      const res = await fetch(`/api/db/products/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const saved = await res.json().catch(() => null);
        set(state => {
          const next = state.products.map(p => p.id === id ? { ...p, ...merged, ...(saved || {}), description: cleanDesc, manualFields: mergedManualFields } : p);
          saveProductsToStorage(next);
          return { products: next };
        });
      }
    } catch (error) {
      console.error('Error updating product:', error);
    }
  },
  
  cleanAllProductDescriptions: async () => {
    try {
      const res = await fetch('/api/db/products/clean-barcodes', { method: 'POST' });
      if (res.ok) {
        await get().fetchData();
        return { success: true };
      }
      return { success: false };
    } catch (error) {
      console.error('Error cleaning product descriptions:', error);
      return { success: false };
    }
  },

  deleteProduct: async (id) => {
    markLocalItemDeleted('products', id);
    set(state => {
      const next = state.products.filter(p => p.id !== id);
      saveProductsToStorage(next);
      return { products: next };
    });
    try {
      await fetch(`/api/db/products/${id}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Error deleting product:', error);
    }
  },
  
  addUser: async (user, customId) => {
    const uid = String(customId || user.uid || `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
    const newUser = { uid, ...user };
    const adminUser = getStoredAdminUser();
    get().addAuditLog({
      type: 'approve_user',
      title: 'Novo Usuário Cadastrado / Aprovado',
      description: `Usuário "${user.name}" (${user.email}) criado com cargo [${user.role}]`,
      userName: adminUser?.name || 'Master/Admin',
      userEmail: adminUser?.email || '',
      role: adminUser?.role || 'master',
      details: `Cargo: ${user.role}, Email: ${user.email}`
    });
    try {
      const res = await fetch('/api/db/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newUser)
      });
      if (res.ok) {
        const saved = await res.json();
        set(state => ({
          users: [...state.users.filter(u => u.email?.toLowerCase() !== saved.email?.toLowerCase() && String(u.id) !== String(saved.id)), saved]
        }));
      } else {
        const err = await res.json().catch(() => ({ error: 'Erro ao cadastrar usuário' }));
        throw new Error(err.error || 'Erro ao cadastrar usuário');
      }
    } catch (error) {
      console.error('Error adding user:', error);
      // Fallback local update so user can work immediately
      set(state => ({
        users: [...state.users.filter(u => u.email?.toLowerCase() !== newUser.email?.toLowerCase()), { id: uid, uid, ...user } as User]
      }));
      throw error;
    }
  },
  
  updateUser: async (id, user) => {
    try {
      const res = await fetch(`/api/db/users/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user)
      });
      if (res.ok) {
        const saved = await res.json().catch(() => ({ id, ...user }));
        set(state => ({
          users: state.users.map(u => (String(u.id) === String(id) || u.uid === id) ? { ...u, ...saved } : u)
        }));
      } else {
        throw new Error('Erro ao atualizar usuário');
      }
    } catch (error) {
      console.error('Error updating user:', error);
      set(state => ({
        users: state.users.map(u => (String(u.id) === String(id) || u.uid === id) ? { ...u, ...user } : u)
      }));
    }
  },
  
  deleteUser: async (id) => {
    try {
      const res = await fetch(`/api/db/users/${id}`, { method: 'DELETE' });
      if (res.ok) {
        set(state => ({
          users: state.users.filter(u => String(u.id) !== String(id))
        }));
      }
    } catch (error) {
      console.error('Error deleting user:', error);
    }
  },

  addTvMedia: async (item) => {
    const id = `tv_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    // Auto detect youtube
    let itemType = item.type || 'video';
    if (item.url && (item.url.includes('youtube.com') || item.url.includes('youtu.be'))) {
      itemType = 'youtube';
    }

    const newMedia: TvMediaItem = {
      id,
      ...item,
      type: itemType,
      order: item.order ?? get().tvMediaList.length,
      isActive: item.isActive ?? true
    };

    // 1. Optimistic instant add so the user sees it immediately
    const nextList = [...(get().tvMediaList || []).filter(m => m.id !== id), newMedia];
    saveTvMediaToStorage(nextList);
    set({ tvMediaList: nextList });

    try {
      const res = await fetch('/api/db/tv-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newMedia)
      });
      if (res.ok) {
        const saved = await res.json();
        if (saved && saved.id) {
          const syncedList = get().tvMediaList.map(m => m.id === id ? { ...m, ...saved } : m);
          saveTvMediaToStorage(syncedList);
          set({ tvMediaList: syncedList });
        }
      } else {
        console.warn('Backend responded non-200 on addTvMedia, kept optimistic entry');
      }
    } catch (error) {
      console.error('Error adding tv media on backend, kept optimistic entry:', error);
    }
  },

  updateTvMedia: async (id, item) => {
    // 1. Optimistic update
    const updatedList = (get().tvMediaList || []).map(m => String(m.id) === String(id) ? { ...m, ...item } : m);
    saveTvMediaToStorage(updatedList);
    set({ tvMediaList: updatedList });

    try {
      const res = await fetch(`/api/db/tv-media/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      if (res.ok) {
        const updated = await res.json();
        if (updated && updated.id) {
          const syncedList = get().tvMediaList.map(m => String(m.id) === String(id) ? { ...m, ...updated } : m);
          saveTvMediaToStorage(syncedList);
          set({ tvMediaList: syncedList });
        }
      }
    } catch (error) {
      console.error('Error updating tv media:', error);
    }
  },

  deleteTvMedia: async (id) => {
    // 1. Optimistic deletion
    const filteredList = (get().tvMediaList || []).filter(m => String(m.id) !== String(id));
    saveTvMediaToStorage(filteredList);
    set({ tvMediaList: filteredList });
    try {
      const res = await fetch(`/api/db/tv-media/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        console.warn('Backend returned non-200 for tv-media delete');
      }
    } catch (error) {
      console.error('Error deleting tv media on backend:', error);
    }
  },
  
  placeOrder: async (order) => {
    // Calcula o próximo número sequencial garantido (max + 1)
    const currentOrders = get().orders || [];
    const usedNumbers = new Set<number>();
    let maxNum = 0;
    currentOrders.forEach(o => {
      if (!o || !o.id) return;
      const digits = String(o.id).replace(/\D/g, '');
      if (digits) {
        const num = parseInt(digits, 10);
        if (!isNaN(num) && num >= 1 && num <= 99999) {
          usedNumbers.add(num);
          if (num > maxNum) maxNum = num;
        }
      }
    });

    let candidate = maxNum + 1;
    if (candidate > 99999) {
      candidate = 1;
      while (usedNumbers.has(candidate)) {
        candidate++;
      }
    }
    const id = String(candidate).padStart(4, '0');

    // Regra de Negócio:
    // Pedidos do Totem (type === 'kiosk') e Consumo na Loja (Mesa / dine_in) chegam como 'completed' (Entregue).
    // Pedidos de Delivery e Retirada online chegam sempre como 'pending' (Pendente).
    const isKiosk = order.type === 'kiosk' || (order as any).mode === 'kiosk' || (order.customerName && String(order.customerName).toLowerCase().includes('totem'));
    const isDineIn = Boolean(order.tableNumber) || order.type === 'dine_in' || order.deliveryType === 'dine_in';
    const isTotemOrDineIn = isKiosk || isDineIn;
    const initialStatus = isTotemOrDineIn ? (order.status || 'completed') : 'pending';
    const initialDeliveryStatus = isTotemOrDineIn ? (order.deliveryStatus || 'delivered') : 'pending';

    const newOrder: Order = {
      id,
      ...order,
      createdAt: Date.now(),
      status: initialStatus,
      deliveryStatus: initialDeliveryStatus,
      customerName: order.customerName || (isKiosk ? 'Cliente Totem' : 'Cliente')
    };

    
    let createdOrder = newOrder;

    try {
      const res = await fetch('/api/db/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newOrder)
      });
      
      if (res.ok) {
        const saved = await res.json();
        const parsedSaved: Order = normalizeServerOrder(saved);
        createdOrder = parsedSaved;
        ordersMutationEpoch++;
        const nowTs = Date.now();
        recentOrderMutationLocks.set(String(parsedSaved.id), {
          status: parsedSaved.status,
          deliveryStatus: parsedSaved.deliveryStatus,
          updatedAt: Number((parsedSaved as any).updatedAt || parsedSaved.createdAt || nowTs),
          expiresAt: nowTs + 10000
        });
        unmarkLocalItemDeleted('orders', parsedSaved.id);
        set(state => {
          const next = [parsedSaved, ...state.orders.filter(o => String(o.id) !== String(parsedSaved.id))];
          saveOrdersToStorage(next);
          return { orders: next };
        });

        // Auto-exportação para BlueFocus agora é executada no servidor conforme configuração ("on_create" ou "on_complete").
        // Auto-save or update customer lead record
        // REGRA DE NEGÓCIO: Apenas clientes de delivery e consumo na loja viram leads no sistema.
        // Pedidos feitos pelo totem NÃO viram leads.
        const isTotemOrder = parsedSaved.type === 'kiosk';
        if (!isTotemOrder) {
          const custName = (parsedSaved.customerName || '').trim();
          const custPhone = (parsedSaved.customerPhone || '').trim();
          if (custPhone && custName && custName !== 'Cliente' && custName !== 'Cliente Totem') {
            const isDelivery = parsedSaved.type === 'delivery' || parsedSaved.deliveryType === 'delivery';
            get().saveCustomer({
              name: parsedSaved.customerName,
              phone: parsedSaved.customerPhone,
              address: parsedSaved.deliveryAddress,
              source: isDelivery ? 'delivery' : 'instore',
              tags: isDelivery ? ['Cliente', 'Delivery'] : ['Cliente', 'Consumo Loja']
            }).catch(e => console.warn('Error auto-saving customer from order:', e));
          }
        }
      } else if (res.status === 403 || res.status === 400) {
        let errMessage = res.status === 403
          ? 'Pedidos bloqueados fora do horário permitido.'
          : 'Verifique os campos obrigatórios antes de finalizar o pedido.';
        try {
          const errPayload = await res.json();
          if (errPayload?.error) errMessage = String(errPayload.error);
        } catch {}
        const blockedErr: any = new Error(errMessage);
        blockedErr.isBusinessRuleError = true;
        throw blockedErr;
      }
    } catch (error: any) {
      console.error('Erro ao salvar pedido:', error);
      if (error?.isBusinessRuleError) {
        throw error;
      }
    }

    return createdOrder;
  },
  
  updateOrderStatus: async (id, status, masterPassword) => {
    const targetId = String(id).trim();
    const deliveryStatus: Order['deliveryStatus'] = 
      status === 'out_for_delivery' ? 'in_transit' :
      status === 'completed' ? 'delivered' :
      status === 'ready_for_delivery' ? 'ready' :
      status === 'cancelled' ? 'cancelled' : undefined;

    const prevOrders = get().orders;
    const lockTs = Date.now();
    const trimmedMasterPwd = String(masterPassword || '').trim();
    const isPasswordAuthorizedChange = trimmedMasterPwd.length > 0;

    const stageTimestampPatch: Partial<Order> =
      status === 'preparing'
        ? { preparingAt: lockTs }
        : (status === 'ready' || status === 'ready_for_pickup' || status === 'ready_for_delivery')
        ? { readyAt: lockTs }
        : status === 'completed'
        ? { deliveredAt: lockTs, deliveryCompletedAt: lockTs }
        : {};

    const applyLocalStatusUpdate = () => {
      ordersMutationEpoch++;
      recentOrderMutationLocks.set(targetId, {
        status,
        ...(deliveryStatus ? { deliveryStatus } : {}),
        updatedAt: lockTs,
        expiresAt: lockTs + 8000
      });
      set(state => {
        const next: Order[] = state.orders.map(o => String(o.id).trim() === targetId ? { 
          ...o, 
          status,
          ...(deliveryStatus ? { deliveryStatus } : {}),
          ...stageTimestampPatch,
          updatedAt: lockTs
        } as any : o);
        saveOrdersToStorage(next);
        return { orders: next };
      });
    };

    // Para avanço normal, aplica atualização otimista imediata; quando envolve senha Master (voltar status), aguarda validação do servidor antes de alterar a tela
    if (!isPasswordAuthorizedChange) {
      applyLocalStatusUpdate();
    }

    try {
      const res = await fetch(`/api/db/orders/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(isPasswordAuthorizedChange ? { 'x-master-password': trimmedMasterPwd } : {})
        },
        body: JSON.stringify({ 
          status,
          ...(deliveryStatus ? { deliveryStatus } : {}),
          ...stageTimestampPatch
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }
      if (isPasswordAuthorizedChange) {
        applyLocalStatusUpdate();
      }
    } catch (error) {
      if (!isPasswordAuthorizedChange) {
        recentOrderMutationLocks.delete(targetId);
        ordersMutationEpoch++;
        saveOrdersToStorage(prevOrders);
        set({ orders: prevOrders });
      }
      console.error('Error updating order status:', error);
      throw error;
    }
  },

  confirmOrderPayment: async (id, password, operatorName, pixReceiptUrl) => {
    const targetId = String(id || '').trim();
    if (!targetId) {
      return { success: false, error: 'Pedido inválido.' };
    }
    try {
      const res = await fetch(`/api/db/orders/${encodeURIComponent(targetId)}/confirm-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, operatorName, pixReceiptUrl })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.order) {
        return { success: false, error: data?.error || 'Não foi possível confirmar o pagamento.' };
      }

      const nowTs = Date.now();
      const normalized = normalizeServerOrder(data.order);
      const existingLock = recentOrderMutationLocks.get(targetId);
      ordersMutationEpoch++;
      recentOrderMutationLocks.set(targetId, {
        ...(existingLock || {}),
        paymentConfirmedByOperator: true,
        paymentConfirmedAt: Number(normalized.paymentConfirmedAt) || nowTs,
        paymentConfirmedBy: normalized.paymentConfirmedBy || operatorName || 'Operador',
        ...(normalized.pixReceiptUrl || pixReceiptUrl ? { pixReceiptUrl: normalized.pixReceiptUrl || pixReceiptUrl } : {}),
        updatedAt: nowTs,
        expiresAt: nowTs + 12000
      });

      set(state => {
        const next: Order[] = state.orders.map(o =>
          String(o.id).trim() === targetId || String(o.id).trim() === String(normalized.id).trim()
            ? normalized
            : o
        );
        saveOrdersToStorage(next);
        return { orders: next };
      });

      const adminUser = getStoredAdminUser();
      get().addAuditLog({
        type: 'confirm_payment',
        title: 'Recebimento de Pagamento Pendente',
        description: `Pagamento pendente do pedido #${targetId} confirmado por ${operatorName || adminUser?.name || 'Operador'}`,
        userName: adminUser?.name || operatorName || 'Operador',
        userEmail: adminUser?.email || '',
        role: adminUser?.role || 'admin',
        details: `Pedido: #${targetId}`
      });

      return { success: true, order: normalized };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Erro de conexão ao confirmar pagamento.' };
    }
  },

  markOrderPrinted: async (id) => {
    const targetId = String(id).trim();
    if (!targetId) return;

    const existingOrder = (get().orders || []).find(o => String(o.id).trim() === targetId);
    if (existingOrder?.isPrinted && existingOrder?.printedAt) return;

    const nowTs = Date.now();
    const existingLock = recentOrderMutationLocks.get(targetId);
    ordersMutationEpoch++;
    recentOrderMutationLocks.set(targetId, {
      ...(existingLock || {}),
      isPrinted: true,
      printedAt: nowTs,
      updatedAt: nowTs,
      expiresAt: nowTs + 10000
    });

    set(state => {
      const next: Order[] = state.orders.map(o =>
        String(o.id).trim() === targetId
          ? { ...o, isPrinted: true, printedAt: o.printedAt || nowTs, updatedAt: nowTs }
          : o
      );
      saveOrdersToStorage(next);
      return { orders: next };
    });

    try {
      const res = await fetch(`/api/db/orders/${encodeURIComponent(targetId)}/mark-printed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.order) {
          const normalized = normalizeServerOrder(data.order);
          set(state => {
            const next = state.orders.map(o => String(o.id).trim() === targetId ? normalized : o);
            saveOrdersToStorage(next);
            return { orders: next };
          });
        }
      }
    } catch (error) {
      console.warn('Error marking order printed:', error);
    }
  },

  appendItemsToOrder: async (orderId: string, newItems: OrderItem[]): Promise<{ success: boolean; order?: Order; error?: string }> => {
    try {
      const res = await fetch(`/api/db/orders/${orderId}/append-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newItems })
      });
      const data = await res.json();
      if (res.ok && data.success && data.order) {
        ordersMutationEpoch++;
        const normalized = normalizeServerOrder(data.order);
        set(state => {
          const next = state.orders.map(o => String(o.id) === String(normalized.id) ? normalized : o);
          saveOrdersToStorage(next);
          return { orders: next };
        });
        return { success: true, order: normalized };
      } else {
        return { success: false, error: data.error || 'Erro ao acrescentar itens ao pedido.' };
      }
    } catch (e: any) {
      return { success: false, error: e?.message || 'Erro de conexão ao acrescentar itens.' };
    }
  },
  
  deleteOrder: async (id, masterPassword) => {
    if (!id) return;
    const targetId = String(id).trim();
    const res = await fetch(`/api/db/orders/${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-master-password': String(masterPassword || '').trim()
      },
      body: JSON.stringify({ masterPassword: String(masterPassword || '').trim() })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Senha Master incorreta ou falha ao excluir pedido.');
    }

    const nowTs = Date.now();
    ordersMutationEpoch++;
    recentOrderMutationLocks.set(targetId, {
      deleted: true,
      updatedAt: nowTs,
      expiresAt: nowTs + 25000
    });
    markLocalItemDeleted('orders', targetId);
    console.log(`[Store] Order deleted: ${targetId}`);

    set(state => {
      const currentOrders = state.orders || [];
      const updated = currentOrders.filter(o => String(o.id).trim() !== targetId);
      saveOrdersToStorage(updated);
      return { orders: updated };
    });

    const adminUser = getStoredAdminUser();
    get().addAuditLog({
      type: 'delete_order',
      title: 'Exclusão de Pedido',
      description: `Pedido #${targetId} excluído do sistema`,
      userName: adminUser?.name || 'Master/Admin',
      userEmail: adminUser?.email || '',
      role: adminUser?.role || 'master',
      details: `ID do pedido: ${targetId}`
    });
  },

  clearAllOrders: async (masterPassword) => {
    const res = await fetch('/api/db/orders', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-master-password': String(masterPassword || '').trim()
      },
      body: JSON.stringify({ masterPassword: String(masterPassword || '').trim() })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || 'Senha Master incorreta ou falha ao zerar pedidos.');
    }

    const clearedTs = Date.now();
    ordersMutationEpoch++;
    recentOrdersClearedUntil = clearedTs;
    const reg = getLocalDeletedRegistry();
    reg.ordersClearedAt = clearedTs;
    saveLocalDeletedRegistry(reg);
    saveOrdersToStorage([]);
    set({ orders: [] });
  },
  
  updateStoreInfo: async (info) => {
    const normalizedInfo = { ...info, deliveryEnabled: false };
    // Optimistic update
    set(state => {
      const merged = { ...state.storeInfo, ...normalizedInfo, deliveryEnabled: false };
      saveStoreInfoToStorage(merged);
      return { storeInfo: merged };
    });
    try {
      const res = await fetch('/api/db/store-info', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedInfo)
      });
      if (res.ok) {
        const updated = await res.json();
        set(state => {
          const local = state.storeInfo;
          const merged = { ...local, ...updated, deliveryEnabled: false };

          const customLogo = localStorage.getItem('balbec_custom_logo_url') || local.logoUrl;
          if (customLogo && customLogo !== '/logo.svg' && customLogo.trim() !== '') {
            merged.logoUrl = customLogo;
          }

          const customTvCats = localStorage.getItem('balbec_tv_selected_categories') || local.tvSelectedCategories;
          if (customTvCats && customTvCats !== '[]') {
            merged.tvSelectedCategories = customTvCats;
          }

          if (Object.keys(parseServerBlueFocusConfig(merged)).length > 0) {
            mirrorBlueFocusConfigToLocalStorage(resolveFullBlueFocusConfig(merged));
          }

          saveStoreInfoToStorage(merged);
          return { storeInfo: merged };
        });
      }
    } catch (error) {
      console.error('Error updating store info:', error);
    }
  },
  
  exportOrderToBlueFocus: async (order, config) => {
    const bfCfg = resolveFullBlueFocusConfig(get().storeInfo);
    const response = await fetch('/api/bluefocus/export-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        order,
        orderId: order.id,
        forceReexport: Boolean(config?.forceReexport),
        empresaId: bfCfg.empresaId,
        usuarioId: bfCfg.usuarioId,
        pdvCodigo: bfCfg.pdvCodigo,
        orderUrl: bfCfg.orderUrl,
        authToken: bfCfg.authToken,
        defaultClienteId: bfCfg.defaultClienteId,
        formaDinheiroId: bfCfg.formaDinheiroId,
        formaPixId: bfCfg.formaPixId,
        formaDebitoId: bfCfg.formaDebitoId,
        formaCreditoId: bfCfg.formaCreditoId,
        ...config
      })
    });

    const data = await response.json().catch(() => ({}));
    if (data?.order) {
      ordersMutationEpoch++;
      const normalized = normalizeServerOrder(data.order);
      set(state => {
        const next = state.orders.map(o =>
          String(o.id).trim() === String(normalized.id).trim() ? normalized : o
        );
        saveOrdersToStorage(next);
        return { orders: next };
      });
    }

    if (!response.ok) {
      throw new Error(data?.error || 'Erro ao exportar pedido para BlueFocus');
    }

    return {
      success: true,
      saleNumber: data?.saleNumber,
      order: data?.order ? normalizeServerOrder(data.order) : undefined,
    };
  },

  fetchCustomers: async () => {
    try {
      const res = await fetch(`/api/db/customers?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        }
      });
      const data = await safeParseResponse(res);
      if (Array.isArray(data)) {
        const customers: Customer[] = data.map((c: any) => ({
          ...c,
          tags: safeParseJsonArray(c.tags)
        }));
        const currentCusts = get().customers || getInitialCustomers();
        if (customers.length > 0 || currentCusts.length === 0) {
          saveCustomersToStorage(customers);
          set({ customers });
        }
      }
    } catch (err) {
      console.warn('Erro ao buscar clientes:', err);
    }
  },

  saveCustomer: async (customerData) => {
    try {
      const res = await fetch('/api/db/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customerData)
      });
      if (res.ok) {
        const saved = await res.json();
        const parsedSaved: Customer = {
          ...saved,
          tags: safeParseJsonArray(saved.tags)
        };
        unmarkLocalItemDeleted('customers', parsedSaved.id);
        set(state => {
          const index = state.customers.findIndex(c => c.id === parsedSaved.id);
          let next: Customer[];
          if (index >= 0) {
            next = [...state.customers];
            next[index] = parsedSaved;
          } else {
            next = [parsedSaved, ...state.customers];
          }
          saveCustomersToStorage(next);
          return { customers: next };
        });
        return parsedSaved;
      }
    } catch (err) {
      console.error('Erro ao cadastrar lead:', err);
    }
    return null;
  },

  updateCustomer: async (id, customerData) => {
    unmarkLocalItemDeleted('customers', id);
    try {
      const res = await fetch(`/api/db/customers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customerData)
      });
      if (res.ok) {
        const updated = await res.json();
        const parsedUpdated: Customer = {
          ...updated,
          tags: safeParseJsonArray(updated.tags)
        };
        set(state => {
          const next = state.customers.map(c => c.id === id ? { ...c, ...parsedUpdated } : c);
          saveCustomersToStorage(next);
          return { customers: next };
        });
        return parsedUpdated;
      }
    } catch (err) {
      console.error('Erro ao atualizar cliente:', err);
    }
    return null;
  },

  deleteCustomer: async (id) => {
    markLocalItemDeleted('customers', id);
    set(state => {
      const next = state.customers.filter(c => c.id !== id);
      saveCustomersToStorage(next);
      return { customers: next };
    });
    try {
      const res = await fetch(`/api/db/customers/${id}`, { method: 'DELETE' });
      if (res.ok) {
        return true;
      }
    } catch (err) {
      console.error('Erro ao excluir cliente:', err);
    }
    return false;
  },

  syncCustomersFromOrders: async () => {
    try {
      const res = await fetch('/api/db/customers/sync-from-orders', { method: 'POST' });
      if (res.ok) {
        await get().fetchCustomers();
      }
    } catch (err) {
      console.error('Erro ao sincronizar clientes dos pedidos:', err);
    }
  },

  // Tables / Mesas CRUD Actions
  fetchTables: async () => {
    try {
      const res = await fetch(`/api/db/tables?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
      });
      if (res.ok) {
        const rawTables = await res.json();
        if (Array.isArray(rawTables)) {
          set({ tables: rawTables });
        }
      }
    } catch (err) {
      console.error('Erro ao buscar mesas:', err);
    }
  },

  addTable: async (tableData) => {
    try {
      const res = await fetch('/api/db/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tableData)
      });
      if (res.ok) {
        const saved: DiningTable = await res.json();
        set(state => ({
          tables: [...state.tables.filter(t => t.id !== saved.id), saved].sort((a, b) => (a.number || 0) - (b.number || 0))
        }));
        return saved;
      }
    } catch (err) {
      console.error('Erro ao cadastrar mesa:', err);
    }
    return null;
  },

  addTablesBatch: async (tablesList) => {
    try {
      const res = await fetch('/api/db/tables/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tables: tablesList })
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tables)) {
          set({ tables: data.tables });
        } else {
          await get().fetchTables();
        }
      }
    } catch (err) {
      console.error('Erro ao cadastrar mesas em lote:', err);
    }
  },

  updateTable: async (id, tableData) => {
    try {
      const res = await fetch(`/api/db/tables/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tableData)
      });
      if (res.ok) {
        const updated: DiningTable = await res.json();
        set(state => ({
          tables: state.tables.map(t => t.id === id ? { ...t, ...updated } : t).sort((a, b) => (a.number || 0) - (b.number || 0))
        }));
      }
    } catch (err) {
      console.error('Erro ao atualizar mesa:', err);
    }
  },

  deleteTable: async (id) => {
    try {
      const res = await fetch(`/api/db/tables/${id}`, { method: 'DELETE' });
      if (res.ok) {
        set(state => ({
          tables: state.tables.filter(t => t.id !== id)
        }));
      }
    } catch (err) {
      console.error('Erro ao excluir mesa:', err);
    }
  }
}));
