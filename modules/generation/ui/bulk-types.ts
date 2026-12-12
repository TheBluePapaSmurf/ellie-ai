import type { ReactNode } from 'react';

/** A product and how many images (or posts) it gets in a bulk batch. */
export interface ProductLine {
  productId: string;
  count: number;
}

/** The batch's limits, handed to the picker so a whole list never overfills the batch. */
export interface BatchLimits {
  perProduct: number;
  total: number;
  products?: number;
}

/** Multi-product picker from the products module, composed in by the page. */
export type RenderBulkProductPicker = (value: ProductLine[], onChange: (next: ProductLine[]) => void, limits: BatchLimits) => ReactNode;
