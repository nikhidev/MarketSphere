import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pool, Problem, requireRow, transaction } from './db.mjs';
import { ledger } from './commerce.mjs';

export const skuId = z.string().regex(/^[1-9][0-9]{0,17}$/);
export const categories = ['Home','Tech','Style','Outdoors'];
export const productInput = z.object({
  name: z.string().trim().min(2).max(100), description: z.string().trim().min(8).max(1000),
  category: z.enum(categories), code: z.string().trim().min(3).max(40),
  variant: z.string().trim().min(1).max(60), price: z.number().int().min(1).max(10000000),
  stock: z.number().int().min(0).max(1000000),
});
const selection = `SELECT p.id,p.name,p.description,p.category,p.image,v.name AS seller,
  json_agg(json_build_object('id',s.id::text,'code',s.code,'variant',s.variant,'price',s.price,
  'available',coalesce(i.on_hand-i.reserved,0)) ORDER BY s.price,s.id) AS variants
  FROM products p JOIN sellers v ON p.seller_id=v.id JOIN skus s ON s.product_id=p.id
  LEFT JOIN inventory i ON s.id=i.sku_id AND i.warehouse_id=1`;
export async function catalog({ q='', category='', page=1, sort='featured' }) {
  const order = { featured: 'p.id', 'price-low': 'min(s.price),p.id', 'price-high': 'min(s.price) DESC,p.id' }[sort];
  const { rows } = await pool.query(selection + `
    WHERE p.active AND v.status='active' AND ($2='' OR p.category=$2)
    AND ($1='' OR strpos(lower(p.name || ' ' || p.description || ' ' || v.name),lower($1))>0)
    GROUP BY p.id,v.name ORDER BY ${order} LIMIT 25 OFFSET $3`, [q,category,(page-1)*24]);
  return { items: rows.slice(0,24), hasMore: rows.length>24, page };
}

export function asset(category) {
  return '/products/' + category.toLowerCase() + '.webp';
}

export async function addProduct(account, body) {
  return transaction(async db => {
    const seller = requireRow(await db.query("SELECT id FROM sellers WHERE account_id=$1 AND status='active' FOR UPDATE",[account]), 'Active seller profile required');
    const product = requireRow(await db.query(`INSERT INTO products(seller_id,name,description,category,image)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, [seller.id,body.name,body.description,body.category,asset(body.category)]));
    await addVariant(db,product.id,body);
    return product;
  });
}

export async function addVariant(db, product, body) {
  const sku = requireRow(await db.query('INSERT INTO skus(product_id,code,variant,price) VALUES($1,$2,$3,$4) RETURNING id',
    [product,body.code,body.variant,body.price]));
  await db.query('INSERT INTO inventory(sku_id,warehouse_id,on_hand) VALUES($1,1,$2)',[sku.id,body.stock]);
  if (body.stock) await ledger(db,{ sku_id: sku.id, warehouse_id:1 },randomUUID(),'initial',body.stock);
  return sku;
}

export async function adjustStock(account, sku, quantity, reference) {
  return transaction(async db => {
    const item = requireRow(await db.query(`SELECT i.* FROM inventory i JOIN skus s ON s.id=i.sku_id JOIN products p ON p.id=s.product_id
      JOIN sellers v ON v.id=p.seller_id WHERE i.sku_id=$1 AND i.warehouse_id=1 AND v.account_id=$2 AND v.status='active' FOR UPDATE OF i`,
      [sku,account]), 'SKU not found');
    const previous = await db.query("SELECT quantity FROM stock_ledger WHERE sku_id=$1 AND warehouse_id=1 AND reference=$2 AND operation='adjust'",[sku,reference]);
    if (previous.rowCount) {
      if (previous.rows[0].quantity !== quantity) throw new Problem(409,'Adjustment key already used');
      return { available: item.on_hand - item.reserved, duplicate: true };
    }
    if (item.on_hand + quantity < item.reserved || item.on_hand + quantity > 1000000) throw new Problem(409,'Adjustment exceeds stock limits');
    await ledger(db,item,reference,'adjust',quantity);
    await db.query('UPDATE inventory SET on_hand=on_hand+$2 WHERE sku_id=$1 AND warehouse_id=1',[sku,quantity]);
    return { available: item.on_hand + quantity - item.reserved };
  });
}

export async function getProduct(id) {
  const product = requireRow(await pool.query(selection + " WHERE p.id=$1 AND p.active AND v.status='active' GROUP BY p.id,v.name",[id]));
  const { rows } = await pool.query('SELECT rating,body FROM reviews WHERE product_id=$1 ORDER BY customer_id DESC LIMIT 20',[id]);
  return { ...product, reviews: rows };
}
