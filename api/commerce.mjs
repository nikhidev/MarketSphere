import { randomUUID } from 'node:crypto';
import { pool, Problem, requireRow, transaction } from './db.mjs';

export async function checkout(customer, key, address, code) {
  return transaction(async db => {
    await db.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE', [customer]);
    const previous = await db.query('SELECT * FROM orders WHERE customer_id=$1 AND request_key=$2', [customer,key]);
    if (previous.rowCount) {
      const order = previous.rows[0];
      if (order.address !== address || order.promotion_code !== (code || null)) throw new Problem(409,'Checkout key already used for different details');
      return order;
    }
    const { rows: lines } = await db.query(`
      SELECT c.sku_id,c.quantity,s.price,p.name,p.seller_id,v.commission_bps
      FROM cart_items c JOIN skus s ON s.id=c.sku_id JOIN products p ON p.id=s.product_id
      JOIN sellers v ON v.id=p.seller_id WHERE c.customer_id=$1 AND p.active AND v.status='active'
      ORDER BY c.sku_id`, [customer]);
    const cart = await db.query('SELECT sku_id FROM cart_items WHERE customer_id=$1', [customer]);
    if (!lines.length || cart.rowCount !== lines.length) throw new Problem(409, 'Your cart is empty or contains an unavailable product');
    const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
    const promo = code && requireRow(await db.query('SELECT * FROM promotions WHERE code=$1 AND ends_at>now() AND minimum<=$2',[code,subtotal]), 'Promotion is unavailable');
    const discount = promo ? Math.floor(subtotal * promo.bps / 10000) : 0;
    const id = randomUUID();
    const order = requireRow(await db.query(`
      INSERT INTO orders(id,customer_id,request_key,subtotal,total,promotion_code,address,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '15 minutes') RETURNING *`,
      [id,customer,key,subtotal,subtotal-discount,code || null,address]));
    let grossSoFar = 0;
    let discountSoFar = 0;
    for (const line of lines) {
      const allocation = await db.query(`
        UPDATE inventory SET reserved=reserved+$2 WHERE sku_id=$1 AND warehouse_id=1
        AND on_hand-reserved >= $2 RETURNING sku_id`, [line.sku_id,line.quantity]);
      if (!allocation.rowCount) throw new Problem(409, line.name + ' has insufficient stock');
      const gross = line.price * line.quantity;
      grossSoFar += gross;
      const cumulativeDiscount = Number(BigInt(discount) * BigInt(grossSoFar) / BigInt(subtotal));
      const net = gross - cumulativeDiscount + discountSoFar;
      discountSoFar = cumulativeDiscount;
      await db.query(`INSERT INTO order_items(order_id,sku_id,warehouse_id,seller_id,name,price,quantity,net,commission)
        VALUES($1,$2,1,$3,$4,$5,$6,$7,$8)`, [id,line.sku_id,line.seller_id,line.name,line.price,line.quantity,net,Math.floor(net*line.commission_bps/10000)]);
      await ledger(db, { ...line, warehouse_id: 1 }, id, 'reserve', line.quantity);
    }
    await db.query('DELETE FROM cart_items WHERE customer_id=$1', [customer]);
    return order;
  });
}

export function ledger(db, line, reference, operation, quantity) {
  return db.query('INSERT INTO stock_ledger(sku_id,warehouse_id,reference,operation,quantity) VALUES($1,$2,$3,$4,$5)',
    [line.sku_id,line.warehouse_id,reference,operation,quantity]);
}
async function releaseOrCapture(db, order, capture) {
  const { rows } = await db.query('SELECT * FROM order_items WHERE order_id=$1 ORDER BY sku_id', [order.id]);
  for (const line of rows) {
    await db.query(`UPDATE inventory SET reserved=reserved-$3,on_hand=on_hand-$4
      WHERE sku_id=$1 AND warehouse_id=$2`, [line.sku_id,line.warehouse_id,line.quantity,capture ? line.quantity : 0]);
    await ledger(db,line,order.id,capture ? 'capture' : 'release',-line.quantity);
  }
}

export async function capturePayment(event, customer = null) {
  return transaction(async db => {
    const order = requireRow(await db.query('SELECT *, expires_at > clock_timestamp() AS live FROM orders WHERE id=$1 FOR UPDATE',[event.orderId]));
    if (customer && order.customer_id !== customer) throw new Problem(404,'Order not found');
    if (Number(order.total) !== event.amount || event.providerId !== 'sandbox-' + order.id) throw new Problem(409,'Payment details do not match the order');
    const inserted = await db.query("INSERT INTO webhook_events(provider,event_id) VALUES ('payment',$1) ON CONFLICT DO NOTHING", [event.eventId]);
    if (!inserted.rowCount) return { duplicate: true };
    const payment = await db.query('SELECT provider_id FROM payments WHERE order_id=$1',[order.id]);
    if (payment.rowCount) return { duplicate: true };
    if (order.status !== 'reserved' || !order.live) throw new Problem(409,'Reservation is no longer available');
    await db.query('INSERT INTO payments(order_id,provider_id,amount) VALUES($1,$2,$3)',[order.id,event.providerId,event.amount]);
    await releaseOrCapture(db,order,true);
    await db.query("UPDATE orders SET status='paid' WHERE id=$1",[order.id]);
    return { status: 'paid' };
  });
}

export async function expireOrders() {
  return transaction(async db => {
    const { rows } = await db.query(`SELECT id FROM orders WHERE status='reserved'
      AND expires_at <= now() ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
    for (const order of rows) {
      await releaseOrCapture(db,order,false);
      await db.query("UPDATE orders SET status='expired' WHERE id=$1",[order.id]);
    }
    return rows.length;
  });
}

export async function shipLine(orderId, sku, status, eventId) {
  return transaction(async db => {
    const order = requireRow(await db.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[orderId]));
    if (!['paid','partially_shipped','shipped','delivered'].includes(order.status)) throw new Problem(409,'Order must be paid before fulfillment');
    const event = await db.query("INSERT INTO webhook_events(provider,event_id) VALUES ('shipping',$1) ON CONFLICT DO NOTHING",[eventId]);
    if (!event.rowCount) return { duplicate: true };
    const line = requireRow(await db.query('SELECT shipment FROM order_items WHERE order_id=$1 AND sku_id=$2',[orderId,sku]));
    if (line.shipment === status) return { duplicate: true };
    if ((status === 'shipped' && line.shipment) || (status === 'delivered' && line.shipment !== 'shipped'))
      throw new Problem(409,'Invalid shipment transition');
    await db.query('UPDATE order_items SET shipment=$3 WHERE order_id=$1 AND sku_id=$2',[orderId,sku,status]);
    const { rows: [counts] } = await db.query(`SELECT count(*)::int AS total,count(shipment)::int AS sent,
      count(*) FILTER (WHERE shipment='delivered')::int AS delivered FROM order_items WHERE order_id=$1`,[orderId]);
    const nextStatus = counts.total === counts.delivered ? 'delivered' : counts.total === counts.sent ? 'shipped' : 'partially_shipped';
    await db.query('UPDATE orders SET status=$2 WHERE id=$1',[orderId,nextStatus]);
    return { status: nextStatus };
  });
}

export async function refund(id, decision) {
  return transaction(async db => {
    const item = requireRow(await db.query('SELECT * FROM returns WHERE id=$1 FOR UPDATE',[id]));
    if (item.status === decision) return { status: decision, duplicate: true };
    if (item.status !== 'requested') throw new Problem(409,'Return has already been resolved');
    if (decision === 'refunded') {
      const line = requireRow(await db.query('SELECT * FROM order_items WHERE order_id=$1 AND sku_id=$2',[item.order_id,item.sku_id]));
      await db.query('INSERT INTO refunds VALUES ($1,$2,$3)',[id,'sandbox-refund-'+id,line.net]);
      await db.query('UPDATE inventory SET on_hand=on_hand+$3 WHERE sku_id=$1 AND warehouse_id=$2',[line.sku_id,line.warehouse_id,line.quantity]);
      await ledger(db,line,id,'refund',line.quantity);
    }
    await db.query('UPDATE returns SET status=$2 WHERE id=$1',[id,decision]);
    return { status: decision };
  });
}

export async function orders(customer) {
  const { rows } = await pool.query(`SELECT o.id,o.status,o.total,o.created_at,o.expires_at,
    json_agg(json_build_object('sku',i.sku_id::text,'name',i.name,'quantity',i.quantity,'shipment',i.shipment,'returnStatus',r.status) ORDER BY i.sku_id) AS items
    FROM orders o JOIN order_items i ON i.order_id=o.id
    LEFT JOIN returns r ON r.order_id=o.id AND r.sku_id=i.sku_id
    WHERE o.customer_id=$1 GROUP BY o.id ORDER BY o.created_at DESC LIMIT 50`, [customer]);
  return rows;
}
