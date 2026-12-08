import { useEffect, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil } from 'lucide-react';
import { ORDER_STATUS_LABELS, productInputSchema, type OrderDetailDTO, type OrderStatus, type ProductDTO, type ReceiptTemplateDTO } from '@fieldops/shared';
import type { z } from 'zod';
import { Badge, Button, Drawer, Switch, TextareaField, TextField, useToast, type BadgeTone } from '@/components/ui';
import { FormError, FormSection } from '@/components/clients';
import { ImageField } from '@/components/files';
import { useSession } from '@/contexts/SessionContext';
import { formatCurrency } from '@/lib/format';
import { usePermissions } from '@/hooks/usePermission';
import { applyApiErrors } from '@/lib/forms';
import { useProductOptions, useSaveProduct } from '@/services/orders';

/* ------------------------------------------------------------------ */
/* Display helpers                                                     */
/* ------------------------------------------------------------------ */

const STATUS_TONE: Record<OrderStatus, BadgeTone> = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' };
export const OrderStatusBadge = ({ status }: { status: OrderStatus }) => <Badge tone={STATUS_TONE[status]}>{ORDER_STATUS_LABELS[status]}</Badge>;

/** Formats a decimal money string in the company currency (display only; amounts are computed on the server). */
export function useMoney() {
  const currency = useSession().session.company.currency;
  return (v: string | null | undefined) => (v == null ? '—' : formatCurrency(Number(v), currency));
}

export const pct = (v: string) => `${Number(v)}%`;
export const stamp = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/* ------------------------------------------------------------------ */
/* Receipt                                                             */
/* ------------------------------------------------------------------ */

type ReceiptText = Pick<ReceiptTemplateDTO, 'title' | 'companyName' | 'address' | 'terms' | 'logoUrl'>;
export type ReceiptField = 'title' | 'companyName' | 'address' | 'terms';

/** Synthetic sample used by the template preview. */
export const SAMPLE_RECEIPT: Pick<OrderDetailDTO, 'invoiceNumber' | 'orderedAt' | 'client' | 'clientDetails' | 'items' | 'subtotal' | 'tax' | 'total' | 'payments' | 'balance' | 'collected'> = {
  invoiceNumber: 'INV-000123',
  orderedAt: new Date().toISOString(),
  client: { id: 'sample', name: 'Sample Client' },
  clientDetails: { address: '12 Sample Road, Sample City', phone: '+91 9000000000' },
  items: [
    { id: 'a', productId: null, name: 'Sample Product A', code: 'SKU-A', quantity: 2, listPrice: '100.00', discountPct: '10.00', sellingPrice: '90.00', discount: '20.00', taxPct: '18.00', tax: '32.40', amount: '212.40' },
    { id: 'b', productId: null, name: 'Sample Product B', code: 'SKU-B', quantity: 1, listPrice: '50.00', discountPct: '0.00', sellingPrice: '50.00', discount: '0.00', taxPct: '0.00', tax: '0.00', amount: '50.00' },
  ],
  subtotal: '230.00',
  tax: '32.40',
  total: '262.40',
  payments: [{ id: 'p', amount: '100.00', paidAt: new Date().toISOString(), mode: 'Cash', reference: null, recordedBy: null }],
  collected: '100.00',
  balance: '162.40',
};

function Editable({ field, onEdit, children, label }: { field: ReceiptField; onEdit?: (f: ReceiptField) => void; children: ReactNode; label: string }) {
  if (!onEdit) return <>{children}</>;
  return (
    <span className="group inline-flex items-start gap-1.5">
      {children}
      <button type="button" onClick={() => onEdit(field)} aria-label={`Edit ${label}`} className="mt-0.5 shrink-0 rounded p-0.5 text-ink-muted hover:bg-gray-100 hover:text-ink print:hidden">
        <Pencil className="h-3.5 w-3.5" aria-hidden />
      </button>
    </span>
  );
}

/** The receipt layout of the reference: header, client information, lines, totals, payments, terms. */
export function ReceiptView({ template, order, onEdit }: { template: ReceiptText; order: typeof SAMPLE_RECEIPT; onEdit?: (f: ReceiptField) => void }) {
  const money = useMoney();
  const cell = 'px-3 py-2 text-right tabular-nums';
  return (
    <article className="receipt mx-auto w-full max-w-[860px] rounded-lg border border-line bg-white text-sm text-ink" aria-label="Receipt">
      <header className="rounded-t-lg bg-gray-50 px-6 py-3 text-center text-xs font-semibold tracking-wide">
        <Editable field="title" onEdit={onEdit} label="receipt title">
          {template.title}
        </Editable>
      </header>
      <div className="flex flex-col gap-6 px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-base font-semibold">
              <Editable field="companyName" onEdit={onEdit} label="company name">
                {template.companyName}
              </Editable>
            </p>
            <p className="mt-2 max-w-md whitespace-pre-line text-xs text-ink-muted">
              <Editable field="address" onEdit={onEdit} label="company address">
                {template.address || (onEdit ? 'Add the company address' : '')}
              </Editable>
            </p>
            <p className="mt-2">{new Date(order.orderedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</p>
            <p className="text-xs text-ink-muted">Invoice {order.invoiceNumber}</p>
          </div>
          {template.logoUrl && <img src={template.logoUrl} alt="Company logo" className="h-20 w-20 shrink-0 rounded border border-dashed border-line object-contain p-1" />}
        </div>

        <section aria-label="Client information">
          <h3 className="mb-1.5 font-semibold">Client Information</h3>
          <p className="text-xs">
            <span className="font-medium">Client Name :</span> {order.client.name}
          </p>
          <p className="text-xs">
            <span className="font-medium">Client Address :</span> {order.clientDetails.address ?? '—'}
          </p>
          <p className="text-xs">
            <span className="font-medium">Client Phone No. :</span> {order.clientDetails.phone ?? '—'}
          </p>
        </section>

        {/* Focusable so keyboard users can scroll the lines sideways on narrow screens. */}
        <div className="overflow-x-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label="Receipt products">
          <table className="w-full min-w-[640px] border-collapse text-xs">
            <caption className="sr-only">Products</caption>
            <thead className="text-ink-muted">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 text-left font-normal">Product Name</th>
                <th scope="col" className="px-3 py-2 text-left font-normal">Id</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">Quantity</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">List Price</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">Selling Price</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">Discount</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">Tax</th>
                <th scope="col" className="px-3 py-2 text-right font-normal">Amount</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.id} className="border-b border-line-subtle last:border-b-0">
                  <td className="px-3 py-2">{i.name}</td>
                  <td className="px-3 py-2">{i.code}</td>
                  <td className={cell}>{i.quantity}</td>
                  <td className={cell}>{money(i.listPrice)}</td>
                  <td className={cell}>{money(i.sellingPrice)}</td>
                  <td className={cell}>{money(i.discount)}</td>
                  <td className={cell}>{money(i.tax)}</td>
                  <td className={cell}>{money(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1.5 text-sm">
          <dt className="text-ink-muted">Sub Total</dt>
          <dd className="text-right tabular-nums">{money(order.subtotal)}</dd>
          <dt className="text-ink-muted">Tax</dt>
          <dd className="text-right tabular-nums">{money(order.tax)}</dd>
          <dt className="border-t border-line pt-1.5 font-semibold">Total</dt>
          <dd className="border-t border-line pt-1.5 text-right font-semibold tabular-nums">{money(order.total)}</dd>
        </dl>

        <section aria-label="Payments made">
          <h3 className="mb-1.5 font-semibold">Payments Made</h3>
          {order.payments.length ? (
            <ul className="flex flex-col gap-1 text-xs">
              {order.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-3">
                  <span>
                    {new Date(p.paidAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
                    {p.mode ? ` · ${p.mode}` : ''}
                    {p.reference ? ` · ${p.reference}` : ''}
                  </span>
                  <span className="tabular-nums">{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-muted">No payments recorded.</p>
          )}
          <dl className="ml-auto mt-2 grid w-full max-w-xs grid-cols-2 gap-y-1.5">
            <dt className="text-ink-muted">Total</dt>
            <dd className="text-right tabular-nums">{money(order.collected)}</dd>
            <dt className="font-semibold">Balance Due</dt>
            <dd className="text-right font-semibold tabular-nums">{money(order.balance)}</dd>
          </dl>
        </section>

        <section aria-label="Terms and conditions">
          <h3 className="mb-1.5 font-semibold">Terms And Conditions</h3>
          <p className="whitespace-pre-line text-xs text-ink-muted">
            <Editable field="terms" onEdit={onEdit} label="terms and conditions">
              {template.terms || (onEdit ? 'Add terms and conditions' : '—')}
            </Editable>
          </p>
        </section>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Product form                                                        */
/* ------------------------------------------------------------------ */

const PRODUCT_FIELDS = ['name', 'code', 'description', 'category', 'listPrice', 'taxApplicable', 'taxPct', 'discountApplicable', 'maxDiscountPct', 'imageFileId'];
type ProductForm = z.input<typeof productInputSchema>;

/** Add, edit or (without orders:edit) view a product. */
export function ProductFormDrawer({ open, product, onClose }: { open: boolean; product: ProductDTO | null; onClose: () => void }) {
  const toast = useToast();
  const { can } = usePermissions();
  const save = useSaveProduct();
  const options = useProductOptions();
  const [formError, setFormError] = useState<string | null>(null);
  // undefined = unchanged; null = remove; otherwise the newly uploaded image.
  const [image, setImage] = useState<{ id: string; url: string } | null | undefined>(undefined);
  const readOnly = !can('orders:edit');
  const { register, control, handleSubmit, reset, setError, formState } = useForm<ProductForm, unknown, z.output<typeof productInputSchema>>({ resolver: zodResolver(productInputSchema) });
  const taxOn = useWatch({ control, name: 'taxApplicable' });
  const discountOn = useWatch({ control, name: 'discountApplicable' });

  const recordId = product?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setImage(undefined);
    reset(
      product
        ? {
            name: product.name,
            code: product.code,
            description: product.description ?? '',
            category: product.category ?? '',
            listPrice: product.listPrice,
            taxApplicable: product.taxApplicable,
            taxPct: product.taxApplicable ? product.taxPct : '',
            discountApplicable: product.discountApplicable,
            maxDiscountPct: product.discountApplicable ? product.maxDiscountPct : '',
          }
        : { name: '', code: '', description: '', category: '', listPrice: '', taxApplicable: false, taxPct: '', discountApplicable: false, maxDiscountPct: '' },
    );
    // Reset only when the drawer opens or shows another product, never on a background refetch.
  }, [open, recordId, reset]);

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      await save.mutateAsync({ id: product?.id, input: { ...v, ...(image !== undefined ? { imageFileId: image?.id ?? null } : {}) } });
      toast.success(product ? 'Product updated' : 'Product added', v.name);
      onClose();
    } catch (e) {
      setFormError(applyApiErrors(e, setError, PRODUCT_FIELDS));
    }
  });

  const e = formState.errors;
  return (
    <Drawer
      open={open}
      onOpenChange={(o) => !o && !formState.isSubmitting && onClose()}
      title={product ? (readOnly ? product.name : 'Edit Product') : 'Add Product'}
      description={product && readOnly ? 'View only.' : undefined}
      width={560}
      footer={
        readOnly ? (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={formState.isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" form="product-form" loading={formState.isSubmitting}>
              {product ? 'Save' : 'Add Product'}
            </Button>
          </>
        )
      }
    >
      <form id="product-form" onSubmit={onSubmit} noValidate className="px-5 py-4">
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
          <FormError message={formError} />
          <FormSection title="Product">
            <TextField label="SKU Name" required maxLength={100} error={e.name?.message} {...register('name')} />
            <TextField label="SKU ID" required maxLength={45} hint="Unique within your company." error={e.code?.message} {...register('code')} />
            <TextareaField label="SKU Description" maxLength={500} error={e.description?.message} {...register('description')} />
            <ImageField
              label="SKU image"
              purpose="product_image"
              url={image === undefined ? (product?.imageUrl ?? null) : (image?.url ?? null)}
              onUploaded={(f) => setImage({ id: f.id, url: f.url })}
              onRemove={() => setImage(null)}
              disabled={readOnly}
            />
            <TextField label="Category" maxLength={50} list="product-categories" error={e.category?.message} {...register('category')} />
            <datalist id="product-categories">
              {(options.data?.categories ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </FormSection>
          <FormSection title="Pricing">
            <TextField label="List Price" required inputMode="decimal" hint="Per unit, before tax." error={e.listPrice?.message} {...register('listPrice')} />
            <Controller control={control} name="taxApplicable" render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} label="Tax applicable" disabled={readOnly} />} />
            {taxOn && <TextField label="Tax %" required inputMode="decimal" hint="Added on top of the selling price." error={e.taxPct?.message} {...register('taxPct')} />}
            <Controller control={control} name="discountApplicable" render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} label="Discount applicable" disabled={readOnly} />} />
            {discountOn && <TextField label="Max Discount Rate %" required inputMode="decimal" hint="The most an employee may discount this product." error={e.maxDiscountPct?.message} {...register('maxDiscountPct')} />}
          </FormSection>
        </fieldset>
      </form>
    </Drawer>
  );
}
