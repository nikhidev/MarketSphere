import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pool, Problem, requireRow, transaction } from './db.mjs';
import { allow, credentials, hashPassword, login, logout, setSession } from './auth.mjs';
import { addProduct, addVariant, adjustStock, catalog, categories, getProduct, productInput, skuId } from './catalog.mjs';
import { capturePayment, checkout, orders, refund, shipLine } from './commerce.mjs';

const uuid = z.uuid();
const text = max => z.string().trim().min(2).max(max);
const stock = z.number().int().min(0).max(1000000);
const event = z.object({ eventId: text(120), providerId: text(120), orderId: uuid, amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) });
const shipping = z.object({ eventId: text(120), orderId: uuid, sku: skuId, status: z.enum(['shipped','delivered']) });
const query = z.object({
  q: z.string().trim().max(100).optional(), category: z.enum(categories).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(), sort: z.enum(['featured','price-low','price-high']).optional(),
});
const run = (method, status=200) => async (req,res) => res.status(status).json(await method(req));
const base = '/api/v1';
export function createApp() {
  const app = express();
  const router = express.Router();
  let requests = 0;
  let failures = 0;
  app.disable('x-powered-by');
  app.use(helmet());
  app.use((req,res,next) => {
    requests++;
    const id = randomUUID();
    const start = performance.now();
    res.set('X-Request-Id',id);
    res.on('finish', () => {
      if (res.statusCode >= 500) failures++;
      if (process.env.LOG_REQUESTS !== 'false') console.info(JSON.stringify({ requestId:id, method:req.method, route:req.route?.path || 'unmatched', status:res.statusCode, durationMs:Math.round(performance.now()-start) }));
    });
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.headers.origin && ![process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://127.0.0.1:3000', ...(process.env.DEMO_MODE === 'true' ? ['http://localhost:3000'] : [])].includes(req.headers.origin))
      return next(new Problem(403,'Request origin is not allowed'));
    next();
  });
  app.get('/api/health/live', (_req,res) => res.json({ status:'ok' }));
  app.get('/api/health/ready', async (_req,res) => {
    try { await pool.query('SELECT 1'); res.json({ status:'ready' }); }
    catch { res.status(503).json({ status:'unavailable' }); }
  });
  app.get('/api/metrics',allow('admin'),(_req,res) => res.type('text/plain').send('marketsphere_requests_total '+requests+'\nmarketsphere_failures_total '+failures+'\n'));

  function webhook(provider, schema, handler) {
    app.post(base+'/webhooks/'+provider, express.raw({type:'application/json',limit:'12kb'}), async (req,res) => {
      const secret = process.env.WEBHOOK_SECRET;
      const signature = req.get('x-signature') || '';
      if (!secret || !Buffer.isBuffer(req.body) || !/^[a-f0-9]{64}$/.test(signature)) throw new Problem(401,'Invalid webhook signature');
      const calculated = createHmac('sha256',secret).update(req.body).digest();
      if (!timingSafeEqual(calculated,Buffer.from(signature,'hex'))) throw new Problem(401,'Invalid webhook signature');
      let body;
      try { body = JSON.parse(req.body.toString()); } catch { throw new Problem(400,'Invalid JSON'); }
      res.json(await handler(schema.parse(body)));
    });
  }
  webhook('payment',event,capturePayment);
  webhook('shipping',shipping,input => shipLine(input.orderId,input.sku,input.status,input.eventId));
  app.use(express.json({ limit:'24kb' }));
  app.use(base, rateLimit({windowMs:60000,limit:300,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many requests'}}),router);
  const authLimit = rateLimit({ windowMs:60000,limit:30,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Too many sign-in attempts'} });

  router.get('/catalog',run(req => catalog(query.parse(req.query))));
  router.get('/catalog/:id',run(req => getProduct(skuId.parse(req.params.id))));
  router.get('/recommendations',run(async req => {
    const category = z.enum(categories).optional().parse(req.query.category);
    const { items } = await catalog({});
    if (process.env.PRICING_URL) {
      try {
        const response = await fetch(process.env.PRICING_URL+'/recommendations',{ method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(1500),
          body:JSON.stringify({ candidates:items.map(item => ({ id:item.id,category:item.category,popularity:item.variants.reduce((sum,variant) => sum+variant.available,0) })), history:category ? [category] : [], limit:4 }) });
        if (response.ok) {
          const { items: ranked } = await response.json();
          return ranked.flatMap(({id,reason}) => items.filter(item => item.id === id).map(item => ({...item,reason})));
        }
      } catch (error) { console.warn(JSON.stringify({ event:'recommendation_unavailable',error:error.name })); }
    }
    return items.sort((a,b) => Number(b.category===category)-Number(a.category===category)).slice(0,4).map(item => ({...item,reason:category===item.category ? 'Matches your selected category' : 'Featured in the marketplace'}));
  }));
  router.get('/session',allow(),run(req => req.account));
  router.post('/session',authLimit,async (req,res) => {
    const {email,password} = credentials.parse(req.body);
    await setSession(req,res,await login(email,password));
  });
  router.post('/session/refresh',allow(),(req,res) => setSession(req,res,req.account,true));
  router.delete('/session',logout);
  router.post('/accounts',authLimit,async (req,res) => {
    const {email,password} = credentials.parse(req.body);
    if (email.endsWith('@marketsphere.test')) throw new Problem(409,'That email address is unavailable');
    const account = requireRow(await pool.query("INSERT INTO accounts(email,password_hash,role) VALUES($1,$2,'customer') RETURNING id,email,role",
      [email,hashPassword(password)]));
    await setSession(req,res,account);
  });

  router.get('/cart',allow('customer'),run(async req => (await pool.query(`SELECT c.sku_id::text AS sku,c.quantity,p.name,s.variant,s.price,p.image
    FROM cart_items c JOIN skus s ON s.id=c.sku_id JOIN products p ON p.id=s.product_id WHERE c.customer_id=$1 ORDER BY c.sku_id`,[req.account.id])).rows));
  router.put('/cart/:sku',allow('customer'),run(req => transaction(async db => {
    const sku = skuId.parse(req.params.sku);
    const { quantity } = z.object({quantity:z.number().int().min(0).max(20)}).parse(req.body);
    await db.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[req.account.id]);
    if (!quantity) await db.query('DELETE FROM cart_items WHERE customer_id=$1 AND sku_id=$2',[req.account.id,sku]);
    else {
      requireRow(await db.query(`SELECT s.id FROM skus s JOIN products p ON p.id=s.product_id JOIN sellers v ON p.seller_id=v.id WHERE s.id=$1 AND p.active AND v.status='active'`,[sku]),'SKU not available');
      const count = await db.query('SELECT count(*)::int AS total FROM cart_items WHERE customer_id=$1 AND sku_id<>$2',[req.account.id,sku]);
      if (count.rows[0].total >= 50) throw new Problem(409,'Cart supports up to 50 distinct variants');
      await db.query('INSERT INTO cart_items VALUES($1,$2,$3) ON CONFLICT(customer_id,sku_id) DO UPDATE SET quantity=excluded.quantity',[req.account.id,sku,quantity]);
    }
    return {quantity};
  })));
  router.post('/checkout',allow('customer'),run(req => {
    const { address, code } = z.object({address:text(280).min(10),code:z.string().trim().toUpperCase().max(25).optional()}).parse(req.body);
    return checkout(req.account.id,uuid.parse(req.get('idempotency-key')),address,code);
  },201));
  router.get('/orders',allow('customer'),run(req => orders(req.account.id)));
  router.post('/orders/:id/demo-pay',allow('customer'),run(async req => {
    if (process.env.DEMO_MODE !== 'true') throw new Problem(404,'Sandbox simulator is disabled');
    const id = uuid.parse(req.params.id);
    const order = requireRow(await pool.query('SELECT total FROM orders WHERE id=$1 AND customer_id=$2',[id,req.account.id]));
    return capturePayment({ orderId:id, amount:Number(order.total), eventId:'demo-'+id, providerId:'sandbox-'+id },req.account.id);
  }));
  router.post('/orders/:id/returns',allow('customer'),run(async req => {
    const id = uuid.parse(req.params.id);
    const {sku,reason} = z.object({sku:skuId,reason:text(500)}).parse(req.body);
    return requireRow(await pool.query(`INSERT INTO returns(id,order_id,sku_id,reason)
      SELECT $1,o.id,i.sku_id,$5 FROM orders o JOIN order_items i ON i.order_id=o.id
      WHERE o.id=$2 AND o.customer_id=$3 AND i.sku_id=$4 AND i.shipment='delivered' RETURNING *`,
      [randomUUID(),id,req.account.id,sku,reason]),'Delivered order item not found');
  },201));
  router.put('/catalog/:id/review',allow('customer'),run(async req => {
    const id = skuId.parse(req.params.id);
    const {rating,body} = z.object({rating:z.number().int().min(1).max(5),body:text(600)}).parse(req.body);
    return requireRow(await pool.query(`INSERT INTO reviews(customer_id,product_id,rating,body)
      SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM orders o JOIN order_items i ON i.order_id=o.id JOIN skus s ON s.id=i.sku_id
      WHERE o.customer_id=$1 AND s.product_id=$2 AND i.shipment='delivered')
      ON CONFLICT(customer_id,product_id) DO UPDATE SET rating=excluded.rating,body=excluded.body RETURNING rating,body`,
      [req.account.id,id,rating,body]),'A delivered purchase is required to review this product');
  }));
  router.post('/seller/apply',allow('customer','seller'),run(req => transaction(async db => {
    const {name} = z.object({name:text(80)}).parse(req.body);
    const application = requireRow(await db.query('INSERT INTO sellers(account_id,name) VALUES($1,$2) RETURNING id,status',[req.account.id,name]));
    await db.query("UPDATE accounts SET role='seller' WHERE id=$1",[req.account.id]);
    return application;
  }),201));
  router.get('/seller/dashboard',allow('seller'),run(async req => {
    const profile = requireRow(await pool.query('SELECT id,name,status,commission_bps FROM sellers WHERE account_id=$1',[req.account.id]));
    const { rows: listings } = await pool.query(`SELECT p.id,p.name,p.active,s.id AS sku,s.code,s.variant,s.price,i.on_hand,i.reserved
      FROM products p JOIN skus s ON s.product_id=p.id JOIN inventory i ON s.id=i.sku_id WHERE p.seller_id=$1 ORDER BY p.id,s.id LIMIT 100`,[profile.id]);
    const settlement = requireRow(await pool.query(`SELECT coalesce(sum(i.net),0) AS sales,coalesce(sum(i.commission),0) AS commission,
      coalesce(sum(i.net-i.commission),0) AS payable FROM order_items i JOIN orders o ON o.id=i.order_id
      LEFT JOIN returns r ON r.order_id=i.order_id AND r.sku_id=i.sku_id
      WHERE i.seller_id=$1 AND i.shipment='delivered' AND coalesce(r.status,'') NOT IN ('requested','refunded')`,[profile.id]));
    return {profile,listings,settlement};
  }));
  router.post('/seller/products',allow('seller'),run(req => addProduct(req.account.id,productInput.parse(req.body)),201));
  router.post('/seller/products/:id/variants',allow('seller'),run(req => transaction(async db => {
    const product = skuId.parse(req.params.id);
    const body = productInput.pick({code:true,variant:true,price:true,stock:true}).parse(req.body);
    requireRow(await db.query(`SELECT p.id FROM products p JOIN sellers s ON s.id=p.seller_id WHERE p.id=$1 AND s.account_id=$2 AND s.status='active' FOR UPDATE OF p,s`,[product,req.account.id]));
    return addVariant(db,product,body);
  }),201));
  router.patch('/seller/products/:id',allow('seller'),run(async req => {
    const {active} = z.object({active:z.boolean()}).parse(req.body);
    return requireRow(await pool.query(`UPDATE products p SET active=$3 FROM sellers s WHERE p.seller_id=s.id AND p.id=$1
      AND s.account_id=$2 AND s.status='active' RETURNING p.id,p.active`,[skuId.parse(req.params.id),req.account.id,active]));
  }));
  router.post('/seller/stock/:sku',allow('seller'),run(req => {
    const {delta,key} = z.object({delta:z.number().int().min(-1000000).max(stock.maxValue).refine(value => value!==0),key:uuid}).parse(req.body);
    return adjustStock(req.account.id,skuId.parse(req.params.sku),delta,key);
  }));
  router.get('/ops/fulfillment',allow('admin','warehouse'),run(async () => (await pool.query(`SELECT o.id AS "orderId",i.sku_id AS sku,i.name,i.quantity,i.shipment
    FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.status IN ('paid','partially_shipped','shipped')
    AND i.shipment IS DISTINCT FROM 'delivered' ORDER BY o.created_at LIMIT 100`)).rows));
  router.post('/ops/fulfillment',allow('admin','warehouse'),run(req => {
    const input = shipping.parse(req.body);
    return shipLine(input.orderId,input.sku,input.status,input.eventId);
  }));
  router.get('/ops/returns',allow('admin','support'),run(async () => (await pool.query(`SELECT r.id,r.reason,r.status,i.name,i.net FROM returns r
    JOIN order_items i ON i.order_id=r.order_id AND i.sku_id=r.sku_id WHERE r.status='requested' ORDER BY r.id LIMIT 100`)).rows));
  router.post('/ops/returns/:id',allow('admin','support'),run(req => refund(uuid.parse(req.params.id),z.object({status:z.enum(['refunded','rejected'])}).parse(req.body).status)));
  router.get('/admin/dashboard',allow('admin'),run(async () => {
    const { rows:sellers } = await pool.query('SELECT id,name,status,commission_bps FROM sellers ORDER BY id LIMIT 100');
    const { rows: [totals] } = await pool.query(`SELECT count(*)::int AS orders,count(*) FILTER(WHERE status='reserved')::int AS reserved,
      coalesce(sum(total) FILTER(WHERE status IN ('paid','partially_shipped','shipped','delivered')),0) AS volume FROM orders`);
    return {sellers,totals};
  }));
  router.patch('/admin/sellers/:id',allow('admin'),run(async req => {
    const body = z.object({status:z.enum(['pending','active','suspended']),commission:z.number().int().min(0).max(10000).optional()}).parse(req.body);
    return requireRow(await pool.query('UPDATE sellers SET status=$2,commission_bps=coalesce($3,commission_bps) WHERE id=$1 RETURNING id,status,commission_bps',
      [skuId.parse(req.params.id),body.status,body.commission ?? null]));
  }));
  app.use((_req,res) => res.status(404).json({error:'Endpoint not found',requestId:res.get('X-Request-Id')}));
  app.use((error,_req,res,_next) => {
    const requestId = res.get('X-Request-Id');
    if (error instanceof z.ZodError) return res.status(400).json({error:'Check the submitted fields',fields:error.issues.map(issue=>({path:issue.path,message:issue.message})),requestId});
    if (error instanceof Problem) return res.status(error.status).json({error:error.message,requestId});
    if (error.code === '23505') return res.status(409).json({error:'This action conflicts with an existing record',requestId});
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') return res.status(error.status).json({error:'Invalid request body',requestId});
    console.error(JSON.stringify({ requestId,event:'unhandled_error',code:error.code || error.name }));
    res.status(500).json({error:'Something went wrong',requestId});
  });
  return app;
}
